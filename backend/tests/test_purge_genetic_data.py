"""``purge_genetic_data.py`` 的守门测试。

清除遗传数据是不可逆操作，所以这里钉住的不是"能跑"，而是**边界**：

1. 只删目标用户 —— 别人的 VCF / 报告一行都不能少（最容易写错的地方：
   按 ``genetic_file_id`` 连带删除时忘了加 ``user_id`` 过滤）；
2. ``--dry-run`` 一个字节都不动；
3. **磁盘上的密文也必须消失** —— 只删行不删文件，用户的基因组还躺在服务器上，
   这是这个脚本存在的全部意义；
4. 幂等：第二次运行是 0 删除、退出码 0，而不是崩在"文件不存在"；
5. 孤儿密文（行早已删掉、文件还在）也要清掉 —— 靠"遍历用户目录"而不是只看 ``storage_path``；
6. 非交互环境不给 ``--yes`` 必须拒绝执行（否则 CI / cron 里一句笔误就清库）。
"""

import os
import sys
from datetime import datetime
from uuid import uuid4

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import purge_genetic_data  # noqa: E402
from database import get_engine, get_session  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    BodyMapData,
    DerivedReport,
    GeneticConsent,
    GeneticFile,
    MuscleGroup,
    TrainingPlan,
    User,
)


@pytest.fixture(autouse=True)
def _schema():
    """Give the throwaway test database the tables this script touches."""
    Base.metadata.create_all(get_engine())
    yield


def make_user(email):
    """Create an account directly (the script only needs the row)."""
    session = get_session()
    try:
        user = User(id=uuid4(), email=email, password_hash="x")
        session.add(user)
        session.commit()
        return user.id
    finally:
        session.close()


def seed(session, user_id, storage_base, filename="sample.vcf.gz.enc"):
    """Create one file (row + ciphertext) with job / report / consent attached."""
    user_dir = os.path.join(storage_base, str(user_id))
    os.makedirs(user_dir, exist_ok=True)
    path = os.path.join(user_dir, filename)
    with open(path, "wb") as handle:
        handle.write(b"SPT1-fake-ciphertext")

    genetic_file = GeneticFile(
        id=uuid4(),
        user_id=user_id,
        file_type="vcf",
        original_filename="sample.vcf.gz",
        file_size=123,
        file_hash="a" * 64,
        sample_count=1,
        storage_path=path,
        status="uploaded",
    )
    session.add(genetic_file)
    session.flush()

    job = AnalysisJob(
        id=uuid4(),
        user_id=user_id,
        genetic_file_id=genetic_file.id,
        analysis_type="full",
        status="completed",
        job_log="scan log",
    )
    session.add(job)
    session.flush()

    session.add(
        DerivedReport(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_job_id=job.id,
            report_type="training_genetics",
            report_version="1.0",
            panel_version="3.0.2",
            findings=[{"gene": "ACTN3", "rsid": "rs1815739"}],
            summary={"power": {"score": 3.0, "count": 1}},
            reinterpret_history=[],
        )
    )
    session.add(
        GeneticConsent(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            consent_type="save",
            consent_given=True,
        )
    )
    session.add(
        TrainingPlan(
            id=uuid4(),
            user_id=user_id,
            plan_type="strength",
            primary_goal="strength",
            duration_weeks=8,
            genetic_adjustment={"baseline_parameters": {"intensity": 0.9}},
        )
    )
    session.commit()
    return path


def counts(user_id):
    """Row counts for one user, read through a fresh session."""
    session = get_session()
    try:
        return {
            "files": session.query(GeneticFile).filter(GeneticFile.user_id == user_id).count(),
            "jobs": session.query(AnalysisJob).filter(AnalysisJob.user_id == user_id).count(),
            "reports": session.query(DerivedReport)
            .filter(DerivedReport.user_id == user_id)
            .count(),
            "consents": session.query(GeneticConsent)
            .filter(GeneticConsent.user_id == user_id)
            .count(),
            "plans_with_snapshot": session.query(TrainingPlan)
            .filter(TrainingPlan.user_id == user_id, TrainingPlan.genetic_adjustment.isnot(None))
            .count(),
        }
    finally:
        session.close()


def run(monkeypatch, *argv):
    """Invoke ``main()`` as if from the command line."""
    monkeypatch.setattr(sys, "argv", ["purge_genetic_data.py", *argv])
    purge_genetic_data.main()


def test_purges_rows_and_ciphertext_for_target_user_only(monkeypatch, tmp_path):
    """目标用户被清空；另一个用户的每一行、每一个文件都还在。"""
    storage = str(tmp_path / "genetic_files")
    target = make_user("purge_target@example.com")
    other = make_user("purge_other@example.com")

    session = get_session()
    try:
        target_path = seed(session, target, storage)
        other_path = seed(session, other, storage)
    finally:
        session.close()

    assert os.path.isfile(target_path) and os.path.isfile(other_path)

    run(
        monkeypatch,
        "--email", "purge_target@example.com",
        "--storage-base", storage,
        "--yes",
    )

    assert counts(target) == {
        "files": 0, "jobs": 0, "reports": 0, "consents": 0, "plans_with_snapshot": 1,
    }
    # The other user is untouched.
    assert counts(other) == {
        "files": 1, "jobs": 1, "reports": 1, "consents": 1, "plans_with_snapshot": 1,
    }

    # Disk: target's ciphertext gone, other's still readable.
    assert not os.path.exists(target_path)
    assert not os.path.isdir(os.path.join(storage, str(target)))
    assert os.path.isfile(other_path)


def test_disk_ciphertext_is_actually_removed(monkeypatch, tmp_path):
    """只删行不删文件等于没删 —— 单独钉住磁盘这一半。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_disk@example.com")

    session = get_session()
    try:
        path = seed(session, user_id, storage)
    finally:
        session.close()
    assert os.path.getsize(path) > 0

    run(monkeypatch, "--email", "purge_disk@example.com", "--storage-base", storage, "--yes")

    assert not os.path.exists(path)
    assert not os.path.exists(os.path.join(storage, str(user_id)))


def test_orphan_ciphertext_is_removed_even_without_a_row(monkeypatch, tmp_path):
    """行被删过、文件却留在用户目录里（失败的清理）—— 也必须扫掉。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_orphan@example.com")

    session = get_session()
    try:
        path = seed(session, user_id, storage)
        # Simulate a previous cleanup that only dropped the row.
        session.query(DerivedReport).filter(DerivedReport.user_id == user_id).delete()
        session.query(AnalysisJob).filter(AnalysisJob.user_id == user_id).delete()
        session.query(GeneticConsent).filter(GeneticConsent.user_id == user_id).delete()
        session.query(GeneticFile).filter(GeneticFile.user_id == user_id).delete()
        session.commit()
    finally:
        session.close()
    assert os.path.isfile(path)

    run(monkeypatch, "--email", "purge_orphan@example.com", "--storage-base", storage, "--yes")

    assert not os.path.exists(path)


def test_dry_run_changes_nothing(monkeypatch, tmp_path, capsys):
    """--dry-run 只统计：行数、文件、输出都能看出"将要删除"的数量，但一个字节都不动。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_dry@example.com")

    session = get_session()
    try:
        path = seed(session, user_id, storage)
    finally:
        session.close()

    run(monkeypatch, "--email", "purge_dry@example.com", "--storage-base", storage, "--dry-run")

    assert counts(user_id)["files"] == 1
    assert counts(user_id)["reports"] == 1
    assert os.path.isfile(path)

    out = capsys.readouterr().out
    assert "将删除" in out
    assert "dry-run" in out
    assert "完成：" not in out  # no purge summary in a dry run


def test_second_run_is_idempotent(monkeypatch, tmp_path, capsys):
    """第二次运行是 0 删除、退出码 0（不能崩在"文件不存在"）。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_idem@example.com")

    session = get_session()
    try:
        seed(session, user_id, storage)
    finally:
        session.close()

    run(monkeypatch, "--email", "purge_idem@example.com", "--storage-base", storage, "--yes")
    capsys.readouterr()

    # Must not raise / must not exit non-zero.
    run(monkeypatch, "--email", "purge_idem@example.com", "--storage-base", storage, "--yes")

    assert counts(user_id)["files"] == 0
    assert counts(user_id)["reports"] == 0
    out = capsys.readouterr().out
    assert "完成：" in out
    assert "报告 0 份" in out


def test_plan_snapshot_is_kept_by_default_and_cleared_on_request(monkeypatch, tmp_path):
    """计划里的基因快照默认保留（那是训练数据），显式要求时才清空。"""
    storage = str(tmp_path / "genetic_files")
    keep_user = make_user("purge_plan_keep@example.com")
    clear_user = make_user("purge_plan_clear@example.com")

    session = get_session()
    try:
        seed(session, keep_user, storage, filename="keep.vcf.gz.enc")
        seed(session, clear_user, storage, filename="clear.vcf.gz.enc")
    finally:
        session.close()

    run(monkeypatch, "--email", "purge_plan_keep@example.com", "--storage-base", storage, "--yes")
    assert counts(keep_user)["plans_with_snapshot"] == 1

    run(
        monkeypatch,
        "--email", "purge_plan_clear@example.com",
        "--storage-base", storage,
        "--yes",
        "--include-plan-snapshots",
    )
    assert counts(clear_user)["plans_with_snapshot"] == 0


def test_body_map_genetic_flags_are_reset(monkeypatch, tmp_path):
    """身体地图上的基因标记是"分析结论"，要复位；非基因字段不许动。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_bodymap@example.com")

    session = get_session()
    try:
        seed(session, user_id, storage)
        muscle = MuscleGroup(id=uuid4(), name="股四头肌", name_en="Quadriceps")
        session.add(muscle)
        session.flush()
        session.add(
            BodyMapData(
                id=uuid4(),
                user_id=user_id,
                muscle_group_id=muscle.id,
                view_type="front",
                genetic_highlight=True,
                genetic_injury_risk=0.42,
                last_training_focus=True,
            )
        )
        session.commit()
    finally:
        session.close()

    run(monkeypatch, "--email", "purge_bodymap@example.com", "--storage-base", storage, "--yes")

    session = get_session()
    try:
        row = session.query(BodyMapData).filter(BodyMapData.user_id == user_id).one()
        assert row.genetic_highlight is False
        assert row.genetic_injury_risk is None
        # Training focus is not genetic data.
        assert row.last_training_focus is True
    finally:
        session.close()


def test_refuses_to_run_unattended_without_yes(monkeypatch, tmp_path):
    """非交互 + 没有 --yes 必须拒绝（CI/cron 里一句笔误不能清库）。"""
    storage = str(tmp_path / "genetic_files")
    user_id = make_user("purge_noyes@example.com")

    session = get_session()
    try:
        path = seed(session, user_id, storage)
    finally:
        session.close()

    monkeypatch.setattr(sys.stdin, "isatty", lambda: False, raising=False)
    with pytest.raises(SystemExit) as excinfo:
        run(monkeypatch, "--email", "purge_noyes@example.com", "--storage-base", storage)

    assert excinfo.value.code != 0
    assert counts(user_id)["files"] == 1
    assert os.path.isfile(path)


def test_unknown_user_exits_without_touching_anything(monkeypatch, tmp_path):
    """邮箱不存在：报错退出，不创建、不删除。"""
    storage = str(tmp_path / "genetic_files")
    with pytest.raises(SystemExit) as excinfo:
        run(
            monkeypatch,
            "--email", "nobody@example.com",
            "--storage-base", storage,
            "--yes",
        )
    assert "找不到账号" in str(excinfo.value.code)


def test_target_must_be_unique(monkeypatch):
    """--email 与 --user-id 同时给是错的。"""
    with pytest.raises(SystemExit):
        purge_genetic_data.parse_args(["--email", "a@b.com", "--user-id", str(uuid4())])


def test_storage_base_guard_rejects_paths_outside_root(tmp_path):
    """``_safe_rmtree`` 不能删存储根之外的目录（--storage-base 填错时的兜底）。"""
    storage = tmp_path / "genetic_files"
    storage.mkdir()
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (outside / "keep.txt").write_text("keep", encoding="utf-8")

    assert purge_genetic_data._safe_rmtree(str(outside), str(storage)) is not None
    assert (outside / "keep.txt").exists()

    # And the storage root itself is never removed.
    assert purge_genetic_data._safe_rmtree(str(storage), str(storage)) is not None
    assert storage.exists()
