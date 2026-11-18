"""``clear_derived_reports.py`` 的守门测试。

这个脚本删的是**所有账号**的基因报告，所以钉住的不是"能跑"，而是边界：

1. ``--dry-run`` 一份都不删；
2. ``--yes`` 删掉所有账号的报告，但**不碰**加密文件、授权与未结束的任务；
3. ``--include-jobs`` 只删已结束的任务（running 的任务行还在 —— 删掉它会让
   后台线程 commit 时炸掉）；
4. 非交互环境不给 ``--yes`` 必须拒绝执行；
5. 幂等：第二次运行 0 删除、退出码 0。
"""

import os
import sys
from datetime import datetime
from uuid import uuid4

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import clear_derived_reports  # noqa: E402
from database import get_engine, get_session  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    DerivedReport,
    GeneticConsent,
    GeneticFile,
    User,
)


CLEANUP_EMAIL_PREFIX = "clear_"


@pytest.fixture(autouse=True)
def _schema():
    """Create the tables this script touches, and clean up **this file's** rows.

    这个脚本删的是"所有账号"，所以断言只能看自己造的数据；测试库是共用的文件，
    不清理就会让后面的用例看到前面留下的报告（曾经让 ``before == 2`` 变成 3）。
    只清 ``clear_*@`` 这一批账号，别人的数据一律不动。
    """
    Base.metadata.create_all(get_engine())
    yield

    session = get_session()
    try:
        ids = [
            row[0]
            for row in session.query(User.id)
            .filter(User.email.like(f"{CLEANUP_EMAIL_PREFIX}%"))
            .all()
        ]
        if not ids:
            return
        for model in (DerivedReport, AnalysisJob, GeneticConsent, GeneticFile):
            session.query(model).filter(model.user_id.in_(ids)).delete(
                synchronize_session=False
            )
        session.query(User).filter(User.id.in_(ids)).delete(synchronize_session=False)
        session.commit()
    finally:
        session.close()


def run(monkeypatch, *argv):
    """Invoke ``main()`` as if from the command line."""
    monkeypatch.setattr(sys, "argv", ["clear_derived_reports.py", *argv])
    clear_derived_reports.main()


def seed(email: str, *, report: bool = True, job_status: str = "completed"):
    """One account with a file, a consent, a job and (optionally) a report."""
    session = get_session()
    try:
        user = User(id=uuid4(), email=email, password_hash="x")
        session.add(user)
        session.flush()

        genetic_file = GeneticFile(
            id=uuid4(),
            user_id=user.id,
            file_type="vcf",
            original_filename="sample.vcf.gz",
            file_size=100,
            file_hash="deadbeef",
            sample_count=1,
            status="quality_checked",
            storage_path=None,
        )
        session.add(genetic_file)
        session.flush()

        session.add(
            GeneticConsent(
                id=uuid4(),
                user_id=user.id,
                genetic_file_id=genetic_file.id,
                consent_type="analyze",
                consent_given=True,
                consent_date=datetime.utcnow(),
            )
        )
        job = AnalysisJob(
            id=uuid4(),
            user_id=user.id,
            genetic_file_id=genetic_file.id,
            analysis_type="sports_performance",
            panel_version="3.0.2",
            started_at=datetime.utcnow(),
            status=job_status,
        )
        session.add(job)
        session.flush()
        if report:
            session.add(
                DerivedReport(
                    id=uuid4(),
                    user_id=user.id,
                    genetic_file_id=genetic_file.id,
                    analysis_job_id=job.id,
                    report_type="sports_performance",
                    report_version="1.0",
                    panel_version="3.0.2",
                    evidence_db_version="2024-Q4",
                    findings="[]",
                    summary="{}",
                    generated_at=datetime.utcnow(),
                )
            )
        session.commit()
        return genetic_file.id
    finally:
        session.close()


def counts():
    session = get_session()
    try:
        return {
            "reports": session.query(DerivedReport).count(),
            "jobs": session.query(AnalysisJob).count(),
            "files": session.query(GeneticFile).count(),
            "consents": session.query(GeneticConsent).count(),
        }
    finally:
        session.close()


def test_dry_run_changes_nothing(monkeypatch, capsys):
    seed("clear_dry@example.com")
    before = counts()

    run(monkeypatch, "--dry-run")

    assert counts() == before
    assert "没有删除任何东西" in capsys.readouterr().out


def test_deletes_reports_of_every_account_but_keeps_files_and_consents(monkeypatch, capsys):
    seed("clear_a@example.com")
    seed("clear_b@example.com")
    before = counts()
    assert before["reports"] == 2

    run(monkeypatch, "--yes")

    after = counts()
    assert after["reports"] == 0, "所有账号的报告都应被删除"
    assert after["files"] == before["files"], "加密文件与文件行必须保留（可重新分析）"
    assert after["consents"] == before["consents"], "授权记录不属于报告，不能连带删除"
    assert after["jobs"] == before["jobs"], "默认不删分析任务"
    assert "删除报告 2 份" in capsys.readouterr().out


def test_include_jobs_only_removes_finished_jobs(monkeypatch):
    seed("clear_done@example.com", job_status="completed")
    seed("clear_run@example.com", job_status="running")

    run(monkeypatch, "--yes", "--include-jobs")

    session = get_session()
    try:
        statuses = sorted(job.status for job in session.query(AnalysisJob).all())
    finally:
        session.close()
    # 未结束的任务行必须保留：后台线程还在写它，删掉会让 commit 抛异常
    assert statuses == ["running"]


def test_second_run_is_idempotent(monkeypatch, capsys):
    seed("clear_idem@example.com")

    run(monkeypatch, "--yes")
    capsys.readouterr()
    run(monkeypatch, "--yes")

    assert counts()["reports"] == 0
    assert "删除报告 0 份" in capsys.readouterr().out


def test_refuses_to_run_unattended_without_yes(monkeypatch):
    seed("clear_noyes@example.com")

    # 没有 TTY：不能"等着别人确认"，必须直接拒绝
    monkeypatch.setattr(sys.stdin, "isatty", lambda: False, raising=False)
    with pytest.raises(SystemExit) as excinfo:
        run(monkeypatch)

    assert excinfo.value.code not in (0, None)
    assert counts()["reports"] == 1, "拒绝执行时一份都不许删"
