"""账号生命周期回归：密码找回、修改密码、邮箱验证、注销。

这些流程的失败模式都很隐蔽，所以每条都断言**结果**，而不只是"接口返回 200"：

* 重置链接必须**单次可用**、会过期，且新请求会让旧链接失效；
* 改密码 / 重置密码后，**已签发的 JWT 必须立刻失效** —— 在此之前
  ``token_in_blocklist_loader`` 恒返回 ``False``，所以"登出"和"改密码"都踢不掉任何会话；
* 注销必须同时删掉**磁盘上的加密 VCF**，只删数据库行等于把基因组留在服务器上；
* 请求重置时，邮箱是否已注册**不能**从响应里看出来。
"""

import os
import re
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import mailer  # noqa: E402
from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from models import AuthToken, Base, GeneticFile, User  # noqa: E402

PASSWORD = "Original!2345"
NEW_PASSWORD = "Replaced!2345"


@pytest.fixture
def client():
    """Flask 测试客户端；表建在 conftest 指定的临时库里。"""
    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        yield app.test_client()
        db.session.remove()


@pytest.fixture
def outbox(monkeypatch):
    """拦截出站邮件（不发信），把正文留给测试解析链接。"""
    captured = []

    def fake_send(to, subject, body):
        captured.append({"to": to, "subject": subject, "body": body})
        return True

    monkeypatch.setattr(mailer, "send", fake_send)
    return captured


def _token_from(body: str) -> str:
    match = re.search(r"token=([A-Za-z0-9_\-]+)", body)
    assert match, f"邮件正文里没有 token：{body!r}"
    return match.group(1)


def _headers(access_token: str) -> dict:
    return {"Authorization": f"Bearer {access_token}"}


def _register(client) -> tuple:
    """建一个账号，返回 (email, access_token)。"""
    email = f"lifecycle+{uuid4().hex[:10]}@example.com"
    response = client.post("/api/v1/auth/register", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.get_json()
    return email, response.get_json()["data"]["access_token"]


def _request_reset(client, email, outbox) -> str:
    """走一遍"请求重置"，返回邮件里的原始 token。"""
    response = client.post("/api/v1/auth/password-reset", json={"email": email})
    assert response.status_code == 200
    return _token_from(outbox[-1]["body"])


def _wait_for_next_second() -> None:
    """``iat`` 只有秒精度。

    若"改密码"与"旧令牌签发"落在同一秒，二者无法区分（这正是实现里做秒截断的原因）。
    等过这一秒，测试才能稳定地断言"旧令牌确实早于改密码"。
    """
    time.sleep(max(0.0, 1.05 - (time.time() % 1.0)))


# ── 密码找回 ────────────────────────────────────────────────────────────────

def test_password_reset_does_not_reveal_whether_email_exists(client, outbox):
    """已注册与未注册必须给出**完全相同**的响应，否则就是枚举接口。"""
    email, _ = _register(client)

    known = client.post("/api/v1/auth/password-reset", json={"email": email})
    unknown = client.post("/api/v1/auth/password-reset", json={"email": "nobody@example.com"})

    assert known.status_code == unknown.status_code == 200
    assert known.get_json()["data"]["message"] == unknown.get_json()["data"]["message"]
    # 只有真实存在的账号才会产生邮件
    assert [item["to"] for item in outbox] == [email]


def test_reset_link_works_once_and_changes_the_password(client, outbox):
    email, _ = _register(client)
    token = _request_reset(client, email, outbox)

    first = client.post("/api/v1/auth/password-reset/confirm",
                        json={"token": token, "new_password": NEW_PASSWORD})
    assert first.status_code == 200, first.get_json()

    assert client.post("/api/v1/auth/login",
                       json={"email": email, "password": NEW_PASSWORD}).status_code == 200
    assert client.post("/api/v1/auth/login",
                       json={"email": email, "password": PASSWORD}).status_code == 401

    # 同一链接不能二次使用
    again = client.post("/api/v1/auth/password-reset/confirm",
                        json={"token": token, "new_password": "Another!2345"})
    assert again.status_code == 400
    assert again.get_json()["error"]["code"] == "INVALID_TOKEN"


def test_new_reset_request_invalidates_the_previous_link(client, outbox):
    """否则旧邮件里的链接会一直是一份有效凭证。"""
    email, _ = _register(client)
    old_token = _request_reset(client, email, outbox)
    new_token = _request_reset(client, email, outbox)
    assert old_token != new_token

    stale = client.post("/api/v1/auth/password-reset/confirm",
                        json={"token": old_token, "new_password": NEW_PASSWORD})
    assert stale.status_code == 400

    fresh = client.post("/api/v1/auth/password-reset/confirm",
                        json={"token": new_token, "new_password": NEW_PASSWORD})
    assert fresh.status_code == 200


def test_expired_reset_link_is_rejected(client, outbox):
    email, _ = _register(client)
    token = _request_reset(client, email, outbox)

    # 直接把它改成过期，而不是等 30 分钟
    stored = db.session.query(AuthToken).filter(
        AuthToken.purpose == AuthToken.PURPOSE_PASSWORD_RESET
    ).order_by(AuthToken.created_at.desc()).first()
    stored.expires_at = datetime.utcnow() - timedelta(minutes=1)
    db.session.commit()

    response = client.post("/api/v1/auth/password-reset/confirm",
                           json={"token": token, "new_password": NEW_PASSWORD})
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "INVALID_TOKEN"


def test_reset_rejects_short_password(client, outbox):
    email, _ = _register(client)
    token = _request_reset(client, email, outbox)

    response = client.post("/api/v1/auth/password-reset/confirm",
                           json={"token": token, "new_password": "short"})
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "PASSWORD_TOO_SHORT"

    # 密码没被改动，原密码仍然可用
    assert client.post("/api/v1/auth/login",
                       json={"email": email, "password": PASSWORD}).status_code == 200


# ── 令牌吊销 ────────────────────────────────────────────────────────────────

def test_reset_revokes_tokens_issued_before_it(client, outbox):
    """重置密码必须踢掉所有旧会话 —— 否则"被盗后重置"毫无意义。"""
    email, old_token = _register(client)
    assert client.get("/api/v1/auth/me", headers=_headers(old_token)).status_code == 200

    _wait_for_next_second()
    token = _request_reset(client, email, outbox)
    client.post("/api/v1/auth/password-reset/confirm",
                json={"token": token, "new_password": NEW_PASSWORD})

    revoked = client.get("/api/v1/auth/me", headers=_headers(old_token))
    assert revoked.status_code == 401

    # 用新密码重新登录后应立刻可用（同秒签发的 token 不能被误伤）
    fresh = client.post("/api/v1/auth/login", json={"email": email, "password": NEW_PASSWORD})
    assert fresh.status_code == 200
    new_token = fresh.get_json()["data"]["access_token"]
    assert client.get("/api/v1/auth/me", headers=_headers(new_token)).status_code == 200


def test_change_password_checks_current_password(client):
    email, access_token = _register(client)

    wrong = client.post("/api/v1/auth/password", headers=_headers(access_token),
                        json={"current_password": "NotMyPassword1!", "new_password": NEW_PASSWORD})
    assert wrong.status_code == 401
    assert wrong.get_json()["error"]["code"] == "INVALID_CREDENTIALS"

    same = client.post("/api/v1/auth/password", headers=_headers(access_token),
                       json={"current_password": PASSWORD, "new_password": PASSWORD})
    assert same.status_code == 400
    assert same.get_json()["error"]["code"] == "PASSWORD_UNCHANGED"


def test_change_password_revokes_old_tokens(client):
    email, old_token = _register(client)

    _wait_for_next_second()
    ok = client.post("/api/v1/auth/password", headers=_headers(old_token),
                     json={"current_password": PASSWORD, "new_password": NEW_PASSWORD})
    assert ok.status_code == 200, ok.get_json()

    assert client.get("/api/v1/auth/me", headers=_headers(old_token)).status_code == 401
    assert client.post("/api/v1/auth/login",
                       json={"email": email, "password": NEW_PASSWORD}).status_code == 200


def test_token_without_password_change_stays_valid(client):
    """没改密码就不该被吊销 —— 免得把所有人都登出。"""
    _, access_token = _register(client)
    assert client.get("/api/v1/auth/me", headers=_headers(access_token)).status_code == 200


# ── 注销账号 ────────────────────────────────────────────────────────────────

def test_deletion_requires_password_and_explicit_confirmation(client):
    email, access_token = _register(client)

    no_confirm = client.delete("/api/v1/auth/account", headers=_headers(access_token),
                               json={"password": PASSWORD})
    assert no_confirm.status_code == 400

    wrong_password = client.delete("/api/v1/auth/account", headers=_headers(access_token),
                                   json={"password": "NotMyPassword1!", "confirm": "DELETE"})
    assert wrong_password.status_code == 401

    # 两次失败都不该删掉任何东西
    assert db.session.query(User).filter(User.email == email).first() is not None


def test_deletion_removes_rows_and_encrypted_files_from_disk(client, tmp_path):
    """只删数据库行会把加密基因组留在服务器上 —— 这正是要防的。"""
    email, access_token = _register(client)
    user = db.session.query(User).filter(User.email == email).first()

    stored_file = tmp_path / "secret.vcf.gz.enc"
    stored_file.write_bytes(b"ciphertext")
    db.session.add(GeneticFile(
        id=uuid4(),
        user_id=user.id,
        file_type="vcf.gz",
        original_filename="genome.vcf.gz",
        file_size=stored_file.stat().st_size,
        file_hash="0" * 64,
        sample_count=1,
        storage_path=str(stored_file),
    ))
    db.session.commit()
    user_id = str(user.id)

    response = client.delete("/api/v1/auth/account", headers=_headers(access_token),
                             json={"password": PASSWORD, "confirm": "DELETE"})
    assert response.status_code == 200, response.get_json()
    body = response.get_json()["data"]
    assert body["cleanup_failures"] == []
    assert body["removed_files"] >= 1

    assert not os.path.exists(stored_file), "磁盘上的加密 VCF 必须被删除"
    assert db.session.query(User).filter(User.id == UUID(user_id)).first() is None
    assert db.session.query(GeneticFile).filter(GeneticFile.user_id == UUID(user_id)).count() == 0


def test_deleted_users_token_stops_working_immediately(client):
    """没有用户行的 token 必须立刻失效，而不是等到过期。"""
    email, access_token = _register(client)
    assert client.get("/api/v1/auth/me", headers=_headers(access_token)).status_code == 200

    client.delete("/api/v1/auth/account", headers=_headers(access_token),
                  json={"password": PASSWORD, "confirm": "DELETE"})

    assert client.get("/api/v1/auth/me", headers=_headers(access_token)).status_code == 401


# ── 邮箱验证 ────────────────────────────────────────────────────────────────

def test_email_verification_flow(client, outbox):
    email, access_token = _register(client)

    me = client.get("/api/v1/auth/me", headers=_headers(access_token)).get_json()["data"]
    assert me["email_verified"] is False

    sent = client.post("/api/v1/auth/email-verification", headers=_headers(access_token))
    assert sent.status_code == 200, sent.get_json()
    assert sent.get_json()["data"]["already_verified"] is False

    token = _token_from(outbox[-1]["body"])
    confirmed = client.post("/api/v1/auth/email-verification/confirm", json={"token": token})
    assert confirmed.status_code == 200
    assert confirmed.get_json()["data"]["email_verified"] is True

    me = client.get("/api/v1/auth/me", headers=_headers(access_token)).get_json()["data"]
    assert me["email_verified"] is True

    # 已验证后再请求：不再发信，且明确告知
    again = client.post("/api/v1/auth/email-verification", headers=_headers(access_token))
    assert again.get_json()["data"]["already_verified"] is True
    assert len(outbox) == 1


def test_email_verification_rejects_bad_token(client):
    response = client.post("/api/v1/auth/email-verification/confirm",
                           json={"token": "not-a-real-token"})
    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "INVALID_TOKEN"
