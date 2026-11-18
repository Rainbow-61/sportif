#!/usr/bin/env python3
"""彻底清除**指定用户**的遗传数据：VCF 密文 + 分析任务 + 报告 + 授权。

为什么需要它：用户注销走的是 ``AuthService.delete_account()``（删账号），但
"只删某个人的基因数据、账号留着"没有入口 —— 而遗传数据是最敏感的一类，
客户支持/合规场景经常需要单点清除。``GeneticFileService.delete_genetic_file()``
也不能用：它只把行标成 ``archived``，**密文原样留在磁盘上**，而且不动
``analysis_jobs`` / ``derived_reports`` / ``genetic_consents``。

覆盖范围（逐项都真实删除，不是打标记）：

| 位置 | 内容 |
|---|---|
| ``derived_reports`` | 报告本体（``findings`` / ``summary`` / ``reinterpret_history`` 全在行内） |
| ``analysis_jobs`` | 分析任务（含 ``job_log`` / ``error_message``） |
| ``genetic_consents`` | 授权记录 |
| ``genetic_files`` | 文件元数据行 |
| 磁盘 ``<storage>/<user_id>/`` | 加密 VCF（``*.vcf.gz.enc``），整目录删除 |
| ``body_map_data`` | ``genetic_highlight`` / ``genetic_injury_risk`` 两个基因标记复位 |
| ``training_plans.genetic_adjustment`` | **可选**（``--include-plan-snapshots``）：计划里的基因快照 |

Usage:
    python purge_genetic_data.py --email a@b.com                 # 交互确认
    python purge_genetic_data.py --email a@b.com --dry-run       # 只看会删什么
    python purge_genetic_data.py --user-id <UUID> --yes          # 不询问
    python purge_genetic_data.py --email a@b.com --yes --include-plan-snapshots

必须从 ``backend/`` 目录运行（``data/genetic_files`` 与 ``.env`` 都按当前目录解析）。

⚠️ 不可撤销。删除顺序是"先提交事务、后删磁盘文件"（与 ``delete_account`` 同一条理由）：
提交失败时文件还在，不会出现"行没了、路径指向空气"的状态。
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional
from uuid import UUID

from dotenv import load_dotenv
from sqlalchemy import null

BACKEND_DIR = Path(__file__).resolve().parent

# ``.env`` is not loaded by Python automatically; loading it here keeps DB_TYPE /
# DB_PATH / DB_* identical to what ``python app.py`` resolves.
load_dotenv(BACKEND_DIR.parent / ".env")

from database import get_database_url, get_session  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    BodyMapData,
    DerivedReport,
    GeneticConsent,
    GeneticFile,
    TrainingPlan,
    User,
)

DEFAULT_STORAGE_BASE = "data/genetic_files"


@dataclass
class Inventory:
    """清除前的存量清单（``--dry-run`` 与确认提示都用它）。"""

    files: int = 0
    consents: int = 0
    jobs: int = 0
    reports: int = 0
    plans_with_snapshot: int = 0
    body_map_flags: int = 0
    disk_files: List[str] = field(default_factory=list)

    @property
    def rows(self) -> int:
        return self.files + self.consents + self.jobs + self.reports

    @property
    def is_empty(self) -> bool:
        return self.rows == 0 and not self.disk_files and self.plans_with_snapshot == 0


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    """Parse command line arguments."""
    parser = argparse.ArgumentParser(
        description="彻底清除指定用户的 VCF 文件与分析内容（不可撤销）"
    )
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--email", help="按邮箱指定用户")
    target.add_argument("--user-id", help="按用户 UUID 指定用户")

    parser.add_argument(
        "--storage-base",
        default=DEFAULT_STORAGE_BASE,
        help=f"加密 VCF 的存储根目录（默认 {DEFAULT_STORAGE_BASE}，相对当前目录）",
    )
    parser.add_argument(
        "--include-plan-snapshots",
        action="store_true",
        help="同时清空训练计划里的基因快照（training_plans.genetic_adjustment）",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="只统计与列出，不删除任何东西"
    )
    parser.add_argument("--yes", action="store_true", help="不询问确认，直接执行")
    return parser.parse_args(argv)


def resolve_user(session, args: argparse.Namespace) -> User:
    """Find the target account; exit with a clear message when it is missing."""
    if args.email:
        user = session.query(User).filter(User.email == args.email.strip()).first()
        if user is None:
            sys.exit(f"找不到账号: {args.email}")
        return user

    raw = args.user_id.strip()
    # ⚠️ 必须解析成 ``UUID`` 再比较：``User.id`` 是 UUID 类型列，
    # 直接拿字符串去 filter 会在方言层报错（不是"查不到"，是抛异常）。
    try:
        target_id = UUID(raw)
    except (ValueError, AttributeError, TypeError):
        sys.exit(f"--user-id 不是合法的 UUID: {raw}")
    user = session.query(User).filter(User.id == target_id).first()
    if user is None:
        sys.exit(f"找不到账号: {raw}")
    return user


def _disk_files(storage_base: str, user_id: str, storage_paths: List[str]) -> List[str]:
    """Every ciphertext attributable to this user.

    Two sources, because they can disagree: the ``storage_path`` column (a row may
    point at a file that was already unlinked) **and** the per-user directory (it
    also holds files whose row was deleted earlier, or whose upload failed midway).
    """
    found = set()
    for path in storage_paths:
        if path and os.path.isfile(path):
            found.add(os.path.realpath(path))

    user_dir = os.path.join(storage_base, str(user_id))
    if os.path.isdir(user_dir):
        for root, _dirs, names in os.walk(user_dir):
            for name in names:
                found.add(os.path.realpath(os.path.join(root, name)))
    return sorted(found)


def collect_inventory(session, user_id, storage_base: str) -> Inventory:
    """Count everything that would be removed for ``user_id``."""
    storage_paths = [
        row[0]
        for row in session.query(GeneticFile.storage_path)
        .filter(GeneticFile.user_id == user_id)
        .all()
        if row[0]
    ]
    return Inventory(
        files=session.query(GeneticFile).filter(GeneticFile.user_id == user_id).count(),
        consents=session.query(GeneticConsent)
        .filter(GeneticConsent.user_id == user_id)
        .count(),
        jobs=session.query(AnalysisJob).filter(AnalysisJob.user_id == user_id).count(),
        reports=session.query(DerivedReport)
        .filter(DerivedReport.user_id == user_id)
        .count(),
        plans_with_snapshot=session.query(TrainingPlan)
        .filter(TrainingPlan.user_id == user_id, TrainingPlan.genetic_adjustment.isnot(None))
        .count(),
        body_map_flags=session.query(BodyMapData)
        .filter(BodyMapData.user_id == user_id)
        .filter(
            (BodyMapData.genetic_highlight.is_(True))
            | (BodyMapData.genetic_injury_risk.isnot(None))
        )
        .count(),
        disk_files=_disk_files(storage_base, user_id, storage_paths),
    )


def print_inventory(
    inventory: Inventory,
    storage_base: str,
    user_id: str,
    include_plan_snapshots: bool = False,
) -> None:
    """Human-readable summary shown before (and inside) the dry run."""
    print("将删除：")
    print(f"  报告 derived_reports        : {inventory.reports}")
    print(f"  分析任务 analysis_jobs      : {inventory.jobs}")
    print(f"  授权 genetic_consents       : {inventory.consents}")
    print(f"  文件记录 genetic_files      : {inventory.files}")
    print(f"  磁盘加密 VCF                : {len(inventory.disk_files)} 个")
    for path in inventory.disk_files:
        print(f"      - {path}")
    print(f"  身体地图基因标记 body_map_data: {inventory.body_map_flags} 行复位")
    snapshot_action = "清除" if include_plan_snapshots else "保留（见 --include-plan-snapshots）"
    print(f"  训练计划基因快照            : {inventory.plans_with_snapshot} 份 → {snapshot_action}")
    print(f"  用户目录                    : {os.path.join(storage_base, str(user_id))}")



def _safe_rmtree(path: str, base: str) -> Optional[str]:
    """``rmtree`` guarded so a bad ``storage_path`` cannot widen the blast radius.

    ``user_id`` comes from the database, but a wrong ``--storage-base`` (or a stray
    symlink) must never turn this into "delete an arbitrary directory".  Refuses
    anything that does not resolve **inside** the storage root, and the root itself.
    """
    resolved = os.path.realpath(path)
    base_resolved = os.path.realpath(base)
    if resolved == base_resolved or not resolved.startswith(base_resolved + os.sep):
        return f"拒绝删除 {resolved}：不在存储根 {base_resolved} 之下"
    try:
        shutil.rmtree(resolved)
    except OSError as exc:
        return f"{resolved}: {exc}"
    return None


def purge(
    session,
    user_id,
    storage_base: str,
    include_plan_snapshots: bool = False,
    dry_run: bool = False,
) -> dict:
    """Delete the user's genetic data. Returns a report dict.

    ``dry_run`` only counts; every query below is scoped to ``user_id`` so a
    mistyped account cannot touch another user's genome.
    """
    inventory = collect_inventory(session, user_id, storage_base)
    report = {
        "inventory": inventory,
        "deleted": {},
        "failures": [],
        "plans_scrubbed": 0,
        "dry_run": dry_run,
    }
    if dry_run:
        return report

    # Children first, then the file row. Explicit bulk deletes (not ORM cascade)
    # so the counts we report are the rows actually removed - the cascade would
    # also sweep rows belonging to *other* files of the same user, which we are
    # deleting anyway, but the arithmetic would then be a guess.
    deleted = report["deleted"]
    deleted["derived_reports"] = (
        session.query(DerivedReport).filter(DerivedReport.user_id == user_id).delete(
            synchronize_session=False
        )
    )
    deleted["analysis_jobs"] = (
        session.query(AnalysisJob).filter(AnalysisJob.user_id == user_id).delete(
            synchronize_session=False
        )
    )
    deleted["genetic_consents"] = (
        session.query(GeneticConsent)
        .filter(GeneticConsent.user_id == user_id)
        .delete(synchronize_session=False)
    )
    deleted["genetic_files"] = (
        session.query(GeneticFile).filter(GeneticFile.user_id == user_id).delete(
            synchronize_session=False
        )
    )

    # Genetic markers on the body map are derived conclusions, not training data.
    deleted["body_map_flags"] = (
        session.query(BodyMapData)
        .filter(BodyMapData.user_id == user_id)
        .update(
            {"genetic_highlight": False, "genetic_injury_risk": None},
            synchronize_session=False,
        )
    )

    if include_plan_snapshots:
        # ⚠️ 必须用 ``sqlalchemy.null()`` 而不是 Python 的 ``None``：
        # ``genetic_adjustment`` 是 JSON 列，JSON 类型默认 ``none_as_null=False``，
        # 写 Python ``None`` 会落成 JSON 文本 ``null``，行依旧"有值" ——
        # ``isnot(None)``（SQL NULL 判断）还能查出来，等于没清干净。
        # 测试 ``test_plan_snapshot_is_kept_by_default_and_cleared_on_request`` 守住。
        report["plans_scrubbed"] = (
            session.query(TrainingPlan)
            .filter(TrainingPlan.user_id == user_id)
            .filter(TrainingPlan.genetic_adjustment.isnot(None))
            .update({"genetic_adjustment": null()}, synchronize_session=False)
        )

    session.commit()

    # Only after the commit: a failed commit must not leave rows pointing at
    # files that are already gone (same ordering rationale as delete_account).
    for path in inventory.disk_files:
        try:
            if os.path.exists(path):
                os.remove(path)
        except OSError as exc:
            report["failures"].append(f"{path}: {exc}")

    user_dir = os.path.join(storage_base, str(user_id))
    if os.path.isdir(user_dir):
        failure = _safe_rmtree(user_dir, storage_base)
        if failure:
            report["failures"].append(failure)

    return report


def _confirm(inventory: Inventory) -> bool:
    """Ask before destroying; refuse to run unattended without ``--yes``."""
    if inventory.is_empty:
        print("\n没有需要清除的数据。")
        return False
    if not sys.stdin.isatty():
        sys.exit(
            "非交互环境：请确认无误后加 --yes 再执行（或先用 --dry-run 查看清单）。"
        )
    answer = input("\n确认彻底删除以上数据？不可撤销。[y/N] ").strip().lower()
    return answer in ("y", "yes")


def main(argv: Optional[List[str]] = None) -> None:
    """Entry point: resolve the user, show the inventory, then purge."""
    args = parse_args(argv)
    storage_base = args.storage_base
    session = get_session()
    try:
        user = resolve_user(session, args)
        user_id = user.id

        print(f"数据库: {get_database_url()}")
        print(f"账号  : {user.email}  ({user_id})")
        print(f"存储根: {os.path.realpath(storage_base)}")

        inventory = collect_inventory(session, user_id, storage_base)
        print()
        print_inventory(
            inventory, storage_base, str(user_id), args.include_plan_snapshots
        )

        if args.dry_run:
            print("\n--dry-run：没有删除任何东西。")
            return

        if not args.yes and not _confirm(inventory):
            sys.exit("已取消，没有删除任何东西。")

        report = purge(
            session,
            user_id,
            storage_base,
            include_plan_snapshots=args.include_plan_snapshots,
            dry_run=False,
        )

        print("\n完成：")
        print(f"  报告 {report['deleted'].get('derived_reports', 0)} 份")
        print(f"  分析任务 {report['deleted'].get('analysis_jobs', 0)} 个")
        print(f"  授权 {report['deleted'].get('genetic_consents', 0)} 条")
        print(f"  文件记录 {report['deleted'].get('genetic_files', 0)} 条")
        print(f"  磁盘文件 {len(inventory.disk_files)} 个")
        print(f"  身体地图标记复位 {report['deleted'].get('body_map_flags', 0)} 行")
        if args.include_plan_snapshots:
            print(f"  计划基因快照已清空 {report['plans_scrubbed']} 份")
        elif inventory.plans_with_snapshot:
            print(
                f"  ⚠️ 仍有 {inventory.plans_with_snapshot} 份训练计划保留着基因快照"
                "（加 --include-plan-snapshots 可一并清除）"
            )

        if report["failures"]:
            # Leftover genetic data is a privacy problem: report it, exit non-zero,
            # never print "完成" and walk away.
            print("\n⚠️ 下列文件未能删除，请手动处理：")
            for failure in report["failures"]:
                print(f"  - {failure}")
            sys.exit(1)
    finally:
        session.close()


if __name__ == "__main__":
    main()
