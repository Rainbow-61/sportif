"""重新解读（re-interpretation）测试。

报告是**快照**：``findings`` / ``summary`` 在分析那一刻从面板抄出来，所以面板增删位点、
改写文案都不会回头看已经生成的报告。真实症状：面板从 29 位点收到 28 位点（ACE 被删除）后，
``genes.html`` 仍然显示 ACE rs1799752（页面渲染的是库里那份 ``panel_version = 3.0.0``
的旧报告）；同一原因，3.0.2 的四层文案重写也不会出现在旧报告里。

这些测试钉住三件事：
1. 重新解读是**就地更新**同一份报告（不是新建一份，否则旧报告还留在列表里）；
2. 旧 ``findings`` / ``summary`` **完整**进 ``reinterpret_history``（审计不丢数据）；
3. 授权与文件校验一个都不放过（撤销授权 / 拒绝重新解读 / 文件丢失 / 别人的报告）。
"""

import gzip
import json
import os
import sys
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from genetic_analysis_service_v2 import (  # noqa: E402
    REINTERPRET_ANALYSIS_TYPE,
    GeneticAnalysisServiceV2,
)
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    DerivedReport,
    GeneticFile,
    Membership,
    User,
)

PANEL_PATH = os.path.join(BACKEND_DIR, "gene_panel_v3.json")

HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr1,length=248956422>
##contig=<ID=chr11,length=135086622>
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG00759
"""

RECORDS = [
    "chr11\t66560624\t.\tC\tT\t164.34\tPASS\tAC=2;AN=2;DP=39\tGT:GQ\t1/1:114",
]


def build_vcf(padding: int = 40) -> str:
    lines = [HEADER]
    for index in range(padding):
        lines.append(f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60")
    lines.extend(RECORDS)
    return "\n".join(lines) + "\n"


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


def _make_user(db, email: str) -> User:
    user = User(
        id=uuid4(), email=email, password_hash="x", created_at=datetime.now(timezone.utc)
    )
    db.add(user)
    db.add(
        Membership(
            id=uuid4(),
            user_id=user.id,
            tier="premium",
            status="active",
            started_at=datetime.now(timezone.utc),
        )
    )
    db.commit()
    return user


@pytest.fixture
def user(db):
    return _make_user(db, "athlete@example.com")


@pytest.fixture
def storage(tmp_path):
    return str(tmp_path / "store")


def write_upload(tmp_path, text: str, name: str = "sample.vcf.gz") -> str:
    path = tmp_path / name
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        handle.write(text)
    return str(path)


def shrunk_panel(tmp_path, drop_gene: str = "ACTN3", version: str = "9.9.9") -> str:
    """写一份"少了某个位点"的面板，用来复现 ACE 那种"面板删了、报告还留着"。"""
    with open(PANEL_PATH, encoding="utf-8") as handle:
        panel = json.load(handle)
    panel["snps"] = [snp for snp in panel["snps"] if snp["gene"] != drop_gene]
    panel["total_snps"] = len(panel["snps"])
    panel["version"] = version
    path = tmp_path / f"panel_without_{drop_gene}.json"
    path.write_text(json.dumps(panel, ensure_ascii=False, indent=2), encoding="utf-8")
    return str(path)


def analyse_once(db, user, storage, tmp_path, panel_path: str = PANEL_PATH):
    """上传 → 授权 → 同步分析，返回 (service, genetic_file, report)。"""
    service = GeneticAnalysisServiceV2(db, storage, panel_path)
    upload_path = write_upload(tmp_path, build_vcf())
    genetic_file, _ = service.upload_vcf_file(user.id, upload_path, "sample.vcf.gz")
    service.submit_consent(user.id, genetic_file.id, "analyze", True, purpose="sports")
    job = service.start_analysis(user.id, genetic_file.id, background=False)
    report = (
        db.query(DerivedReport).filter(DerivedReport.analysis_job_id == job.id).first()
    )
    assert report is not None
    return service, genetic_file, report


def findings_of(report) -> list:
    value = report.findings
    while isinstance(value, str):
        value = json.loads(value)
    return value


# --------------------------------------------------------------- 就地更新同一份报告


def test_reinterpretation_updates_the_same_report_in_place(db, user, storage, tmp_path):
    """面板删掉一个位点后重新解读：同一份报告变少一条，且不新增报告行。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    report_id = report.id
    before = findings_of(report)
    assert any(finding["gene"] == "ACTN3" for finding in before)
    assert db.query(DerivedReport).count() == 1

    smaller = GeneticAnalysisServiceV2(db, storage, shrunk_panel(tmp_path))
    job = smaller.reinterpret_report(user.id, report_id, background=False)

    assert job.status == "completed"
    assert job.analysis_type == REINTERPRET_ANALYSIS_TYPE
    assert job.progress == 100
    assert job.panel_version == "9.9.9"

    db.refresh(report)
    after = findings_of(report)
    assert report.id == report_id, "必须就地更新，不能新建一份"
    assert db.query(DerivedReport).count() == 1, "旧报告不该继续留在列表里"
    assert report.panel_version == "9.9.9"
    assert len(after) == len(before) - 1
    assert not any(finding["gene"] == "ACTN3" for finding in after)
    assert report.analysis_job_id == job.id, "轮询新 job 时要能指回这份报告"


def test_reinterpretation_keeps_the_previous_snapshot_in_history(db, user, storage, tmp_path):
    """旧 findings / summary 必须完整进 reinterpret_history（审计不丢数据）。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    before = findings_of(report)
    before_summary = json.loads(report.summary) if isinstance(report.summary, str) else report.summary

    smaller = GeneticAnalysisServiceV2(db, storage, shrunk_panel(tmp_path))
    smaller.reinterpret_report(user.id, report.id, background=False)

    db.refresh(report)
    history = report.reinterpret_history
    assert isinstance(history, list) and len(history) == 1

    entry = history[0]
    assert entry["from_panel_version"] == service.panel.version
    assert entry["to_panel_version"] == "9.9.9"
    assert entry["previous_findings_count"] == len(before)
    assert entry["new_findings_count"] == len(before) - 1
    assert entry["removed_loci"] == ["ACTN3 (rs1815739)"]
    assert entry["added_loci"] == []
    assert entry["previous_findings"] == before
    assert entry["previous_summary"] == before_summary
    assert entry["previous_analysis_job_id"]
    assert entry["reinterpreted_at"].endswith("+00:00")
    assert entry["previous_target_snps_count"] == len(service.panel.snps)
    assert entry["new_target_snps_count"] == len(service.panel.snps) - 1


def test_reinterpretation_refreshes_the_file_target_count(db, user, storage, tmp_path):
    """文件卡片上的"目标位点数"要跟着现役面板走，否则一直显示旧面板的位点数。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    assert genetic_file.target_snps_count == len(service.panel.snps)

    smaller = GeneticAnalysisServiceV2(db, storage, shrunk_panel(tmp_path))
    smaller.reinterpret_report(user.id, report.id, background=False)

    db.refresh(genetic_file)
    assert genetic_file.target_snps_count == len(smaller.panel.snps)


def test_reinterpretation_can_be_run_twice(db, user, storage, tmp_path):
    """可以连续重新解读：历史逐条累积，且每次都能自洽。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    smaller = GeneticAnalysisServiceV2(db, storage, shrunk_panel(tmp_path))

    smaller.reinterpret_report(user.id, report.id, background=False)
    smaller.reinterpret_report(user.id, report.id, background=False)

    db.refresh(report)
    assert len(report.reinterpret_history) == 2
    assert report.reinterpret_history[1]["removed_loci"] == [], "第二遍没有位点变化"
    assert report.reinterpret_history[1]["from_panel_version"] == "9.9.9"


# ------------------------------------------------------------------ 授权与数据校验


def test_reinterpretation_needs_the_analyze_consent(db, user, storage, tmp_path):
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    service.submit_consent(user.id, genetic_file.id, "analyze", False)

    with pytest.raises(ValueError, match="需要用户授权"):
        service.reinterpret_report(user.id, report.id, background=False)


def test_declined_reinterpret_consent_blocks_reinterpretation(db, user, storage, tmp_path):
    """用户明确拒绝过「重新解读」就不能再解读（同意类型此前只有枚举、没有实现）。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    service.submit_consent(user.id, genetic_file.id, "reinterpret", False)

    with pytest.raises(ValueError, match="重新解读"):
        service.reinterpret_report(user.id, report.id, background=False)

    # 明确同意之后放行
    service.submit_consent(user.id, genetic_file.id, "reinterpret", True)
    job = service.reinterpret_report(user.id, report.id, background=False)
    assert job.status == "completed"


def test_reinterpretation_rejects_another_users_report(db, user, storage, tmp_path):
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    other = _make_user(db, "other@example.com")

    with pytest.raises(ValueError, match="报告不存在或无权访问"):
        service.reinterpret_report(other.id, report.id, background=False)


def test_reinterpretation_fails_when_the_stored_file_is_gone(db, user, storage, tmp_path):
    """文件丢失是**前置校验**：必须在建 job 之前就拦住（fail closed，不做半截事）。"""
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    os.remove(genetic_file.storage_path)

    with pytest.raises(ValueError, match="基因文件已丢失"):
        service.reinterpret_report(user.id, report.id, background=False)

    assert (
        db.query(AnalysisJob)
        .filter(AnalysisJob.analysis_type == REINTERPRET_ANALYSIS_TYPE)
        .count()
        == 0
    )


def test_corrupted_ciphertext_does_not_wipe_the_report(db, user, storage, tmp_path):
    """密文损坏必须拒绝覆盖原报告（否则"重新解读"会把好报告换成空报告）。

    根因是 `detect_format()` 对任何不以 `SPT1` 开头的文件都回 "v0"：损坏的内容会按
    legacy XOR 解出乱码、扫出 **0 个可解析位点**，而分析链路（不像上传链路）不校验
    VCF 头 —— 于是一次"成功"的重新解读会把 28 条判定清空。
    """
    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)
    before = findings_of(report)
    with open(genetic_file.storage_path, "wb") as handle:
        handle.write(b"not-a-valid-encrypted-container")

    with pytest.raises(ValueError, match="没有解析出任何位点"):
        service.reinterpret_report(user.id, report.id, background=False)

    db.refresh(report)
    assert findings_of(report) == before, "原报告必须原样保留"
    assert report.reinterpret_history == []

    job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.analysis_type == REINTERPRET_ANALYSIS_TYPE)
        .order_by(AnalysisJob.started_at.desc())
        .first()
    )
    assert job is not None
    assert job.status == "failed"
    assert "没有解析出任何位点" in job.error_message


def test_failed_reinterpretation_records_the_reason_on_the_job(
    db, user, storage, tmp_path, monkeypatch
):
    """跑起来之后才失败的（解密抛错），失败必须落在 job 上、且不能改坏报告。"""
    import genetic_analysis_service_v2 as service_module

    service, genetic_file, report = analyse_once(db, user, storage, tmp_path)

    def boom(_path):
        raise RuntimeError("解密失败（测试注入）")

    monkeypatch.setattr(service_module, "open_decrypted", boom)

    with pytest.raises(RuntimeError):
        service.reinterpret_report(user.id, report.id, background=False)

    job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.analysis_type == REINTERPRET_ANALYSIS_TYPE)
        .order_by(AnalysisJob.started_at.desc())
        .first()
    )
    assert job is not None
    assert job.status == "failed"
    assert "解密失败" in job.error_message, "失败原因要能通过 GET /genetic/jobs/<id> 看到"

    db.refresh(report)
    assert report.panel_version == service.panel.version
    assert report.reinterpret_history == []
