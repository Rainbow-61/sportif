#!/usr/bin/env python3
"""用**现役面板**重新解读一份已生成的报告（就地更新）。

为什么需要它：报告是快照 —— ``findings`` / ``summary`` 在分析那一刻从面板抄出来，
所以面板增删位点或改写文案都不会回头看已经生成的报告。真实症状：面板从 29 位点收到
28 位点（ACE 被删除）后，``genes.html`` 仍然显示 ACE rs1799752，因为页面渲染的是库里
那份 ``panel_version = 3.0.0`` 的旧报告。同一个原因，面板文案重写（3.0.2 的四层文案）
也不会出现在旧报告里 —— 页面会一直显示 ``"混合特征：…与…"`` 那批旧文案。

Usage:
    python reinterpret_report.py                      # 列出全部报告，交互选择
    python reinterpret_report.py --report <报告ID>
    python reinterpret_report.py --email a@b.com --latest
    python reinterpret_report.py --dry-run            # 只对比报告与现役面板，不重跑
    python reinterpret_report.py --report <ID> --yes  # 不问确认

必须从 ``backend/`` 目录运行（``storage_base_path`` 与 ``.env`` 都按当前目录解析）。
就地更新会保留旧 ``findings`` / ``summary`` 到 ``reinterpret_history``，不丢审计数据。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Optional

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent

# ``.env`` is not loaded by Python automatically; loading it here keeps DB_TYPE /
# DB_PATH / DB_* identical to what ``python app.py`` resolves.
load_dotenv(BACKEND_DIR.parent / ".env")

from database import get_database_url, get_session  # noqa: E402
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2  # noqa: E402
from models import DerivedReport, GeneticFile, User  # noqa: E402


def parse_args() -> argparse.Namespace:
    """Parse command line arguments."""
    parser = argparse.ArgumentParser(description="用现役面板重新解读已有报告")
    parser.add_argument("--report", help="报告 ID；不传则列出全部报告交互选择")
    parser.add_argument("--email", help="只列出该账号的报告（配合 --latest）")
    parser.add_argument("--latest", action="store_true", help="直接选该账号最新的一份报告")
    parser.add_argument("--dry-run", action="store_true", help="只对比报告与现役面板，不重跑")
    parser.add_argument("--yes", action="store_true", help="不询问确认，直接执行")
    return parser.parse_args()


def _as_list(raw) -> List[Dict]:
    """把 ``findings`` 解成 list（这一列历史上是双重编码的）。"""
    while isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            return []
    return raw if isinstance(raw, list) else []


def _loci(findings: List[Dict]) -> List[str]:
    return sorted(
        f"{finding.get('gene')} ({finding.get('rsid')})"
        for finding in findings
        if finding.get("gene")
    )


def _describe(report: DerivedReport, service: GeneticAnalysisServiceV2) -> Dict:
    """对比"报告里存的"与"现役面板会产出的"，返回差异摘要（不重跑分析）。"""
    findings = _as_list(report.findings)
    in_report = _loci(findings)
    in_panel = sorted(f"{snp['gene']} ({snp['rsid']})" for snp in service.panel.snps)
    return {
        "findings": findings,
        "report_panel_version": report.panel_version,
        "live_panel_version": service.panel.version,
        "report_count": len(in_report),
        "panel_count": len(in_panel),
        "only_in_report": sorted(set(in_report) - set(in_panel)),
        "only_in_panel": sorted(set(in_panel) - set(in_report)),
        "history_count": len(report.reinterpret_history or []),
    }


def _print_summary(report: DerivedReport, service: GeneticAnalysisServiceV2) -> Dict:
    info = _describe(report, service)
    print(f"  报告 ID      : {report.id}")
    print(f"  生成时间     : {report.generated_at}")
    print(f"  报告面板版本 : {info['report_panel_version']}（{info['report_count']} 个位点）")
    print(f"  现役面板版本 : {info['live_panel_version']}（{info['panel_count']} 个位点）")
    if info["only_in_report"]:
        print(f"  ⚠️ 只在报告里（面板已删除/改名）: {', '.join(info['only_in_report'])}")
    if info["only_in_panel"]:
        print(f"  ℹ️ 只在面板里（报告没算过）    : {', '.join(info['only_in_panel'])}")
    print(f"  历史解读次数 : {info['history_count']}")
    return info


def _resolve_report(session, args: argparse.Namespace) -> DerivedReport:
    """Find the report to re-interpret (explicit id, --latest, or interactive)."""
    if args.report:
        report = (
            session.query(DerivedReport)
            .filter(DerivedReport.id == args.report.strip())
            .first()
        )
        if report is None:
            sys.exit(f"找不到报告: {args.report}")
        return report

    query = session.query(DerivedReport).order_by(DerivedReport.generated_at.desc())
    if args.email:
        user = session.query(User).filter(User.email == args.email).first()
        if user is None:
            sys.exit(f"找不到账号: {args.email}")
        query = query.filter(DerivedReport.user_id == user.id)

    reports = query.all()
    if not reports:
        sys.exit("没有可重新解读的报告")

    if args.latest:
        return reports[0]

    print("可用报告：")
    for index, item in enumerate(reports, 1):
        markers = "" if item.analysis_job_id else "（缺少分析任务）"
        print(f"  [{index}] {item.id}  生成于 {item.generated_at}  面板 {item.panel_version}{markers}")
    choice = input("选择编号（回车取消）: ").strip()
    if not choice:
        sys.exit("已取消")
    try:
        return reports[int(choice) - 1]
    except (ValueError, IndexError):
        sys.exit(f"无效的编号: {choice!r}")


def main() -> None:
    """Entry point: resolve the report, show the diff, then re-interpret it."""
    args = parse_args()
    session = get_session()
    try:
        service = GeneticAnalysisServiceV2(session)
        report = _resolve_report(session, args)

        print(f"\n数据库: {get_database_url()}")
        print("当前状态：")
        before = _print_summary(report, service)

        if args.dry_run:
            print("\n--dry-run：没有重跑分析。")
            if before["only_in_report"]:
                print("   去掉这些位点需要真正重跑一次（会重新解密并单遍扫描整份 VCF）。")
            return

        if not args.yes and input("\n用现役面板重新解读这份报告（就地更新）？[y/N] ").strip().lower() not in ("y", "yes"):
            sys.exit("已取消")

        print("\n正在重新解读（解密 + 单遍扫描，分钟级）...")
        job = service.reinterpret_report(report.user_id, report.id, background=False)
        print(f"  任务 {job.id}: {job.status} / {job.current_step}")

        session.refresh(report)
        findings = _as_list(report.findings)
        history = list(report.reinterpret_history or [])
        entry = history[-1] if history else {}
        print("\n完成：")
        print(f"  面板版本     : {report.panel_version}")
        print(f"  位点数       : {before['report_count']} -> {len(findings)}")
        print(f"  消失的位点   : {', '.join(entry.get('removed_loci') or []) or '（无）'}")
        print(f"  新增的位点   : {', '.join(entry.get('added_loci') or []) or '（无）'}")
        print(f"  旧 findings 已存入 reinterpret_history 第 {len(history)} 条")
    except ValueError as error:
        sys.exit(f"失败: {error}")
    except Exception as error:  # 解密/扫描阶段的失败（job 上已记录原因）
        sys.exit(f"失败: {type(error).__name__}: {error}")
    finally:
        session.close()


if __name__ == "__main__":
    main()
