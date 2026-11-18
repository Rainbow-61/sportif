"""「我的」页真实数据回归：昵称字段 + 四个统计数字 + 会员等级口径。

修的三件事（都曾在页面上产生**看起来正常**的错误结果）：

1. **昵称是个假字段**：`my.html` 的输入框把 `Alex` 写死在 value 里，`saveAccountInfo()`
   只改内存（`// TODO: 发送到API`），刷新即丢；用户信息卡显示的其实是邮箱前缀。
   `users` 表里此前根本没有 nickname 列 → 这里断言它**真的写进了库**。
2. **四个数据卡是 mock**：`getMockUserStats()` 恒返回 45/68/82/7，与用户是否有训练
   记录无关 → 这里断言真实聚合，尤其是"零训练 = 全 0"而不是任何非零常数。
3. **升级后仍显示 free 卡片**：前端拿不到登录态时会 `getMockUser()` 兜底（email
   `alex@example.com` + tier free），于是一个 premium 账号会看到"当前"落在 Free 卡片上。
   后端这一侧同时收紧了 `tier` 口径：**过期/非 active 的会员记录不再等于付费等级**。
"""

import sys
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from models import Base, Membership, TrainingPlan, TrainingSession, User  # noqa: E402


@pytest.fixture
def client():
    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        yield app.test_client()
        db.session.remove()


def _register(client, password="Original!2345"):
    email = f"mypage+{uuid4().hex[:10]}@example.com"
    response = client.post("/api/v1/auth/register", json={"email": email, "password": password})
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    return email, data["user_id"], {"Authorization": f"Bearer {data['access_token']}"}


def _me(client, headers):
    response = client.get("/api/v1/auth/me", headers=headers)
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def _seed_session(user_id, days_ago, minutes, completed=True):
    """造一条会话记录；`training_plan_id` 是必填外键。"""
    plan = db.session.query(TrainingPlan).filter_by(user_id=UUID(user_id)).first()
    if plan is None:
        plan = TrainingPlan(
            id=uuid4(),
            user_id=UUID(user_id),
            plan_type="strength",
            primary_goal="general_fitness",
            duration_weeks=8,
            started_at=datetime.utcnow(),
        )
        db.session.add(plan)
        db.session.flush()

    db.session.add(TrainingSession(
        id=uuid4(),
        user_id=UUID(user_id),
        training_plan_id=plan.id,
        session_date=datetime.utcnow() - timedelta(days=days_ago),
        session_type="strength",
        duration_minutes=minutes,
        completed=completed,
        created_at=datetime.utcnow(),
    ))
    db.session.commit()


# ── 昵称 ────────────────────────────────────────────────────────────────────

def test_me_exposes_null_nickname_before_the_user_picks_one(client):
    """新建账号没有昵称 → 必须是 null，而不是后端替用户猜一个邮箱前缀。"""
    _, _, headers = _register(client)
    assert _me(client, headers)["nickname"] is None


def test_register_persists_the_nickname(client):
    """注册表单里填的昵称要当场落库。

    症状：注册时填了名字，进「我的」还是邮箱前缀。链路两头都断 ——
    `api-client.register(email, password, name)` 收下 `name` 却只发 email/password，
    后端 `POST /auth/register` 也从来没读过 `nickname`。
    """
    email = f"signup+{uuid4().hex[:10]}@example.com"
    response = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Original!2345", "nickname": "  铁人小王  "},
    )
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    assert data["nickname"] == "铁人小王", "注册响应要把昵称带回来（页头立刻就能显示）"

    headers = {"Authorization": f"Bearer {data['access_token']}"}
    assert _me(client, headers)["nickname"] == "铁人小王"


@pytest.mark.parametrize("nickname", [None, "", "   "])
def test_register_without_nickname_leaves_it_null(client, nickname):
    """没填 / 只有空白 = "还没设过"，必须存 NULL（页面回退成邮箱前缀，不写库）。"""
    email = f"signup+{uuid4().hex[:10]}@example.com"
    payload = {"email": email, "password": "Original!2345"}
    if nickname is not None:
        payload["nickname"] = nickname
    response = client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    assert data["nickname"] is None
    assert _me(client, {"Authorization": f"Bearer {data['access_token']}"})["nickname"] is None


def test_register_rejects_an_unusable_nickname_and_creates_no_account(client):
    """超长昵称要拒掉，而且不能"人建好了、昵称没了"。"""
    email = f"signup+{uuid4().hex[:10]}@example.com"
    response = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Original!2345", "nickname": "x" * 41},
    )
    assert response.status_code == 400, response.get_json()
    assert response.get_json()["error"]["details"]["field"] == "nickname"

    login = client.post("/api/v1/auth/login", json={"email": email, "password": "Original!2345"})
    assert login.status_code == 401, "注册被拒时不该留下半截账号"


def test_patch_me_persists_the_nickname(client):
    """保存后必须落库：重新 GET 到的是新昵称，"刷新即丢"才算真的修好。"""
    _, _, headers = _register(client)

    response = client.patch("/api/v1/auth/me", json={"nickname": "铁人小王"}, headers=headers)
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["nickname"] == "铁人小王"

    assert _me(client, headers)["nickname"] == "铁人小王"


def test_patch_me_trims_surrounding_whitespace(client):
    _, _, headers = _register(client)
    response = client.patch("/api/v1/auth/me", json={"nickname": "  Alex  "}, headers=headers)
    assert response.get_json()["data"]["nickname"] == "Alex"


@pytest.mark.parametrize("nickname", ["", "   ", "x" * 41, None, 123])
def test_patch_me_rejects_unusable_nicknames(client, nickname):
    _, _, headers = _register(client)
    response = client.patch("/api/v1/auth/me", json={"nickname": nickname}, headers=headers)
    assert response.status_code == 400, response.get_json()
    # 拒绝之后不能留下半截状态
    assert _me(client, headers)["nickname"] is None


def test_patch_me_requires_authentication(client):
    response = client.patch("/api/v1/auth/me", json={"nickname": "nobody"})
    assert response.status_code == 401


def test_nickname_is_not_shared_between_accounts(client):
    """昵称写错行的经典症状：A 改昵称，B 也变了。"""
    _, _, headers_a = _register(client)
    _, _, headers_b = _register(client)

    client.patch("/api/v1/auth/me", json={"nickname": "A 的名字"}, headers=headers_a)

    assert _me(client, headers_a)["nickname"] == "A 的名字"
    assert _me(client, headers_b)["nickname"] is None


# ── 会员等级口径 ─────────────────────────────────────────────────────────────

def _set_membership(user_id, tier, status="active", expires_days=30):
    membership = db.session.query(Membership).filter_by(user_id=UUID(user_id)).first()
    if membership is None:
        membership = Membership(id=uuid4(), user_id=UUID(user_id), started_at=datetime.utcnow())
        db.session.add(membership)
    membership.tier = tier
    membership.status = status
    membership.expires_at = (
        None if expires_days is None else datetime.utcnow() + timedelta(days=expires_days)
    )
    db.session.commit()


def test_me_reports_the_paid_tier_after_upgrade(client):
    _, user_id, headers = _register(client)
    _set_membership(user_id, "premium")

    assert _me(client, headers)["membership"]["tier"] == "premium"


def test_me_downgrades_an_expired_membership_to_free(client):
    """过期会员不能继续显示 PREMIUM：tier 直接回 free。"""
    _, user_id, headers = _register(client)
    _set_membership(user_id, "professional", expires_days=-1)

    assert _me(client, headers)["membership"]["tier"] == "free"


def test_me_downgrades_a_non_active_membership_to_free(client):
    _, user_id, headers = _register(client)
    _set_membership(user_id, "premium", status="cancelled")

    assert _me(client, headers)["membership"]["tier"] == "free"


def test_me_reports_free_tier_for_a_brand_new_account(client):
    """注册时就会建一条 free 会员记录（auth_service），等级必须是 free。"""
    _, _, headers = _register(client)
    assert _me(client, headers)["membership"]["tier"] == "free"


# ── 四个统计数字 ─────────────────────────────────────────────────────────────

def _stats(client, headers):
    response = client.get("/api/v1/training/stats", headers=headers)
    assert response.status_code == 200, response.get_json()
    return response.get_json()["data"]


def test_stats_are_all_zero_without_any_training(client):
    """没有训练记录时必须全是 0 —— 以前这里恒返回 mock 的 45/68/82/7。"""
    _, _, headers = _register(client)
    assert _stats(client, headers) == {
        "total_days": 0,
        "total_sessions": 0,
        "total_hours": 0.0,
        "current_streak": 0,
    }


def test_stats_count_distinct_days_and_sum_duration(client):
    _, user_id, headers = _register(client)
    _seed_session(user_id, days_ago=0, minutes=60)   # 今天，两次 → 算 1 天
    _seed_session(user_id, days_ago=0, minutes=30)
    _seed_session(user_id, days_ago=1, minutes=45)
    _seed_session(user_id, days_ago=5, minutes=15)   # 断连

    stats = _stats(client, headers)
    assert stats["total_days"] == 3
    assert stats["total_sessions"] == 4
    assert stats["total_hours"] == 2.5   # (60+30+45+15)/60
    assert stats["current_streak"] == 2  # 今天 + 昨天


def test_stats_ignore_unfinished_sessions(client):
    """计划里"未完成"的会话不是训练记录，不能算进任何一项。"""
    _, user_id, headers = _register(client)
    _seed_session(user_id, days_ago=0, minutes=60, completed=False)

    assert _stats(client, headers)["total_sessions"] == 0


def test_streak_counts_from_yesterday_when_today_is_not_trained_yet(client):
    """今天还没练不该把连击清零（否则每天上午看都是 0）。"""
    _, user_id, headers = _register(client)
    _seed_session(user_id, days_ago=1, minutes=30)
    _seed_session(user_id, days_ago=2, minutes=30)

    assert _stats(client, headers)["current_streak"] == 2


def test_streak_is_zero_when_last_training_is_older_than_yesterday(client):
    _, user_id, headers = _register(client)
    _seed_session(user_id, days_ago=2, minutes=30)

    assert _stats(client, headers)["current_streak"] == 0


def test_sessions_without_duration_do_not_invent_hours(client):
    """没记时长按 0 算，不按计划时长猜。"""
    _, user_id, headers = _register(client)
    _seed_session(user_id, days_ago=0, minutes=None)

    stats = _stats(client, headers)
    assert stats["total_sessions"] == 1
    assert stats["total_hours"] == 0.0


def test_stats_are_scoped_to_the_signed_in_user(client):
    _, user_a, headers_a = _register(client)
    _, user_b, headers_b = _register(client)
    _seed_session(user_b, days_ago=0, minutes=120)

    assert _stats(client, headers_a)["total_sessions"] == 0
    assert _stats(client, headers_b)["total_sessions"] == 1


def test_stats_require_authentication(client):
    assert client.get("/api/v1/training/stats").status_code == 401
