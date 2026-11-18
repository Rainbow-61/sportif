#!/usr/bin/env python3
"""删除**所有账号**下已生成的基因报告（``derived_reports`` 整表）。

为什么需要它：报告是**快照** —— ``findings`` / ``summary`` 是分析那一刻从面板抄出来的。
面板 v3.1.0 给每条基因型效应加了结论倾向 ``classification``（`genes.html` 的卡片
分组与色标依赖它），而旧报告里没有这个字段。与其让老报告在页面上"没有颜色"，
不如清空后由用户重新上传（产品 2026-10-17 的决定）。

⚠️ 为什么**不做明文备份**：报告里有基因型结论，属于最敏感的一类数据。把它导出成
明文 JSON 会绕过「基因数据必须加密存储」这条硬约束，比"删掉"更糟。所以这个脚本
只删，不导出；执行前请用 ``--dry-run`` 看清范围。

⚠️ 不动的东西：
* ``genetic_files``（加密 VCF 与文件行）—— 用户重新分析/重新上传都还要它；
* ``genetic_consents``（授权记录）—— 授权是对"分析"这件事的同意，删报告不等于撤回；
* ``analysis_jobs`` —— 历史任务记录，默认保留（``--include-jobs`` 才删）；
* ``training_plans.genetic_adjustment`` —— 计划里的基因快照是**不可变**的训练数据。

Usage:
    python clear_derived_reports.py --dry-run      # 只看会删多少
    python clear_derived_reports.py --yes          # 直接执行（不可撤销）
    python clear_derived_reports.py --yes --include-jobs

必须从 ``backend/`` 目录运行（``.env`` 与 SQLite 相对路径都按当前目录解析）。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Dict, List, Optional

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent

# ``.env`` 不会被 Python 自动加载；这里加载一次，保证 DB_TYPE / DB_PATH 与
# ``python app.py`` 解析到同一个库。
load_dotenv(BACKEND_DIR.parent / ".env")

from database import get_database_url, get_session  # noqa: E402
from models import AnalysisJob, DerivedReport  # noqa: E402

#: 只删这两个任务状态：running/pending 的任务可能正在写报告，删它的行会让
#: 后台线程在 commit 时炸掉（而且那本来也不是"旧报告"）。
FINISHED_JOB_STATUSES = ("completed", "failed", "cancelled")


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    """Parse command line arguments."""
    parser = argparse.ArgumentParser(
        description="删除所有账号下的基因报告（不可撤销，只删不导出）"
    )
    parser.add_argument(
        "--include-jobs", action="store_true", help="同时删除已结束的分析任务记录"
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="只统计，不删除任何东西"
    )
    parser.add_argument("--yes", action="store_true", help="不询问确认，直接执行")
    return parser.parse_args(argv)


def collect_counts(session) -> Dict[str, int]:
    """Deletion inventory: reports (all users) and finished jobs."""
    jobs_query = session.query(AnalysisJob).filter(
        AnalysisJob.status.in_(FINISHED_JOB_STATUSES)
    )
    return {
        "reports": session.query(DerivedReport).count(),
        "jobs": jobs_query.count(),
        "running_jobs": session.query(AnalysisJob)
        .filter(~AnalysisJob.status.in_(FINISHED_JOB_STATUSES))
        .count(),
    }


def clear(session, include_jobs: bool = False) -> Dict[str, int]:
    """Delete every derived report; optionally the finished job records."""
    deleted = {
        "reports": session.query(DerivedReport).delete(synchronize_session=False),
        "jobs": 0,
    }
    if include_jobs:
        deleted["jobs"] = (
            session.query(AnalysisJob)
            .filter(AnalysisJob.status.in_(FINISHED_JOB_STATUSES))
            .delete(synchronize_session=False)
        )
    session.commit()
    return deleted


def _confirm(counts: Dict[str, int]) -> bool:
    """Ask before destroying; refuse to run unattended without ``--yes``."""
    if counts["reports"] == 0 and counts["jobs"] == 0:
        print("\n没有需要删除的报告。")
        return False
    if not sys.stdin.isatty():
        sys.exit(
            "非交互环境：请确认无误后加 --yes 再执行（或先用 --dry-run 查看范围）。"
        )
    answer = input("\n确认删除以上报告？不可撤销。[y/N] ").strip().lower()
    return answer in ("y", "yes")


def main(argv: Optional[List[str]] = None) -> None:
    """Entry point: show the inventory, then delete."""
    args = parse_args(argv)
    session = get_session()
    try:
        counts = collect_counts(session)
        print(f"数据库: {get_database_url()}")
        print("将删除：")
        print(f"  基因报告 derived_reports      : {counts['reports']} 份")
        print(
            f"  已结束的分析任务 analysis_jobs: {counts['jobs']} 个"
            f" → {'删除' if args.include_jobs else '保留（加 --include-jobs 才删）'}"
        )
        if counts["running_jobs"]:
            print(f"  ⚠️ 还有 {counts['running_jobs']} 个未结束的任务（不删，建议等它们跑完）")

        if args.dry_run:
            print("\n--dry-run：没有删除任何东西。")
            return

        if not args.yes and not _confirm(counts):
            sys.exit("已取消，没有删除任何东西。")

        deleted = clear(session, include_jobs=args.include_jobs)
        print("\n完成：")
        print(f"  删除报告 {deleted['reports']} 份")
        if args.include_jobs:
            print(f"  删除分析任务 {deleted['jobs']} 个")
        print(
            "\n下一步（两种都行）：\n"
            "  · 已有加密 VCF 的账号会看到知情同意页，同意后用现役面板重算；\n"
            "  · 想彻底重新上传（页面上出现上传框）就先清掉文件：\n"
            "      python purge_genetic_data.py --email <邮箱> --yes"
        )
    finally:
        session.close()


if __name__ == "__main__":
    main()
