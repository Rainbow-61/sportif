"""基因相关 HTTP 端点的回归测试。

覆盖两处曾经有问题的地方：
1. ``GET /api/v1/genetic/panel/<rsid>``：新的面板参考数据端点（详情页不再硬编码面板）。
2. ``POST /api/v1/genetic-files/upload``：旧端点曾经把明文写盘并留下指向已删除文件的记录。
"""

import hashlib
import json
import os
import sys
from pathlib import Path
from uuid import UUID, uuid4
from datetime import datetime

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from flask_jwt_extended import create_access_token  # noqa: E402
from models import Base, GeneticFile, Membership, User  # noqa: E402
from database import get_engine  # noqa: E402
from gene_panel import load_gene_panel  # noqa: E402
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH  # noqa: E402
import genetic_file_crypto as crypto  # noqa: E402

HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr11,length=135086622>
##INFO=<ID=AC,Number=A,Type=Integer,Description="Allele count">
##INFO=<ID=AN,Number=1,Type=Integer,Description="Allele number">
##INFO=<ID=DP,Number=1,Type=Integer,Description="Depth">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG00759
"""

#: 真实 GRCh38 ACTN3 R577X 记录 + 一个诱饵记录。
VCF_BODY = "\n".join([
    "chr11\t66560624\t.\tC\tT\t164.34\tPASS\tAC=2;AN=2;DP=39\tGT:GQ\t1/1:114",
    "chr11\t70000000\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60",
]) + "\n"


@pytest.fixture
def client():
    """Flask 测试客户端；表建在 conftest 指定的临时库里。"""
    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        yield app.test_client()
        db.session.remove()


def _make_user(tier: str) -> str:
    """建一个用户（含会员记录），返回 user_id 字符串。"""
    user_id = uuid4()
    db.session.add(User(
        id=user_id,
        email=f"http_{user_id.hex[:8]}@example.com",
        password_hash="x",
        created_at=datetime.utcnow(),
    ))
    db.session.flush()
    db.session.add(Membership(
        id=uuid4(),
        user_id=user_id,
        tier=tier,
        status="active",
        started_at=datetime.utcnow(),
    ))
    db.session.commit()
    return str(user_id)


@pytest.fixture
def premium_user(client):
    with app.app_context():
        user_id = _make_user("premium")
        yield user_id
        # 只清掉本测试创建的数据，不动其它测试共享的表结构
        key = UUID(user_id)
        db.session.query(GeneticFile).filter_by(user_id=key).delete()
        db.session.query(Membership).filter_by(user_id=key).delete()
        db.session.query(User).filter_by(id=key).delete()
        db.session.commit()


@pytest.fixture
def free_user(client):
    with app.app_context():
        user_id = _make_user("free")
        yield user_id
        key = UUID(user_id)
        db.session.query(Membership).filter_by(user_id=key).delete()
        db.session.query(User).filter_by(id=key).delete()
        db.session.commit()


def _auth(user_id: str) -> dict:
    return {"Authorization": f"Bearer {create_access_token(identity=user_id)}"}


# --------------------------------------------------------------- 面板参考数据端点


def test_panel_locus_returns_reference_data(client, premium_user):
    """面板端点返回的数据必须与现役面板文件一致（详情页据此渲染，不能走样）。"""
    response = client.get("/api/v1/genetic/panel/rs1815739", headers=_auth(premium_user))
    assert response.status_code == 200

    data = response.get_json()["data"]
    panel = load_gene_panel(DEFAULT_GENE_PANEL_PATH)
    locus = panel.by_rsid["rs1815739"]

    assert data["gene"] == "ACTN3"
    assert data["chromosome"] == "11"
    assert data["position_grch38"] == locus["position_grch38"] == 66560624
    assert data["category"] == locus["category"]
    assert set(data["genotype_effects"]) == set(locus["genotype_effects"])
    assert data["population_frequency_east_asian"] == (
        locus.get("population_frequency_east_asian") or {}
    )
    assert data["references"] == locus["references"]
    assert data["panel_version"] == panel.version
    assert data["evidence_strength"] == locus["evidence_strength"]


def test_panel_locus_supports_non_rsid_keys(client, premium_user):
    """LMNA 的面板键是 ``c.427T>C`` 这种非 rsID 写法，也必须能取到。"""
    response = client.get("/api/v1/genetic/panel/c.427T%3EC", headers=_auth(premium_user))
    assert response.status_code == 200
    assert response.get_json()["data"]["gene"] == "LMNA"


def test_panel_locus_unknown_rsid_is_404_with_string_code(client, premium_user):
    """未知位点要返回 404 且 error.code 是字符串（曾经是元组 + 400）。"""
    response = client.get("/api/v1/genetic/panel/rs0000000", headers=_auth(premium_user))
    assert response.status_code == 404

    payload = response.get_json()
    assert payload["success"] is False
    assert payload["error"]["code"] == "NOT_FOUND"
    assert "rs0000000" in payload["error"]["message"]
    assert payload["timestamp"].endswith("Z")


def test_panel_locus_requires_auth(client):
    assert client.get("/api/v1/genetic/panel/rs1815739").status_code == 401


# ------------------------------------------------------------- 旧上传端点不再落明文


def test_legacy_upload_route_stores_ciphertext_only(client, premium_user, tmp_path, monkeypatch):
    """旧端点必须走流式加密存储，且不在磁盘上留下明文或僵尸记录。"""
    from routes import genetic as genetic_routes

    store = tmp_path / "store"
    real_service = genetic_routes.GeneticAnalysisServiceV2
    monkeypatch.setattr(
        genetic_routes,
        "GeneticAnalysisServiceV2",
        lambda session: real_service(session, storage_base_path=str(store)),
    )

    vcf_bytes = (HEADER + VCF_BODY).encode("utf-8")
    response = client.post(
        "/api/v1/genetic-files/upload",
        data={"file": (__import__("io").BytesIO(vcf_bytes), "sample.vcf")},
        headers=_auth(premium_user),
        content_type="multipart/form-data",
    )

    assert response.status_code == 201, response.get_json()
    payload = response.get_json()["data"]
    assert payload["genome_version"] == "GRCh38"
    assert payload["file_hash"] == hashlib.sha256(vcf_bytes).hexdigest()

    with app.app_context():
        record = db.session.query(GeneticFile).filter_by(id=UUID(payload["file_id"])).one()

        assert record.storage_encrypted is True
        stored = Path(record.storage_path)
        assert stored.exists(), "记录的 storage_path 必须真实存在（旧实现会在 finally 里删掉它）"
        assert crypto.detect_format(str(stored)) == "v1"

        # 存的是密文，且能解回原始字节
        raw = stored.read_bytes()
        assert not raw.startswith(b"##fileformat"), "磁盘上出现了明文 VCF"
        with crypto.open_decrypted(str(stored)) as handle:
            assert handle.read() == vcf_bytes

    # 旧的明文目录不应该再出现
    assert not (BACKEND_DIR / "routes" / "uploads" / "genetic").exists()
    assert list(Path(tmp_path).glob("vcf_legacy_upload_*")) == []


def test_legacy_upload_rejects_free_user(client, free_user):
    """免费用户不能上传（权限在流式读取之前就拦住）。"""
    response = client.post(
        "/api/v1/genetic-files/upload",
        data={"file": (__import__("io").BytesIO(b"##fileformat=VCFv4.2\n"), "sample.vcf")},
        headers=_auth(free_user),
        content_type="multipart/form-data",
    )

    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "MEMBERSHIP_REQUIRED"


# --------------------------------------------------------------- 重新解读端点


def test_reinterpret_requires_auth(client):
    """重新解读是写操作（就地改报告），未登录必须 401。"""
    response = client.post(f"/api/v1/genetic/reports/{uuid4()}/reinterpret")
    assert response.status_code == 401


def test_reinterpret_unknown_report_is_rejected(client, premium_user):
    """不存在的报告统一回「不存在或无权访问」，不泄露归属。"""
    response = client.post(
        f"/api/v1/genetic/reports/{uuid4()}/reinterpret", headers=_auth(premium_user)
    )

    assert response.status_code == 400
    payload = response.get_json()
    assert payload["success"] is False
    assert payload["error"]["code"] == "INVALID_REQUEST"
    assert "无权访问" in payload["error"]["message"]


def test_reinterpret_malformed_report_id_is_rejected(client, premium_user):
    """报告 ID 不是 UUID 时给 INVALID_REQUEST，而不是 500。"""
    response = client.post(
        "/api/v1/genetic/reports/not-a-uuid/reinterpret", headers=_auth(premium_user)
    )

    assert response.status_code == 400
    assert response.get_json()["error"]["code"] == "INVALID_REQUEST"
