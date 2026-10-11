"""Verify the genetic analysis pipeline against the real uploaded call set.

Run from ``backend/``::

    python verify_hg00759_analysis.py
    python verify_hg00759_analysis.py --enc data/genetic_files/<user>/<hash>.vcf.gz.enc

It decrypts the stored file as a stream (no plaintext temp file) and prints, for
every panel entry: the record found at the panel's GRCh38 position, the genotype
in VCF terms, the allele orientation between panel and VCF, and the resulting
interpretation status.  This is the end-to-end evidence that the lookup works on
a 5-million-record, ID-less, variant-only whole-genome VCF.
"""

from __future__ import annotations

import argparse
import os
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from genetic_analysis_engine import GeneticAnalysisEngine  # noqa: E402
from genetic_file_crypto import detect_format, open_decrypted  # noqa: E402
from vcf_parser import VCFParser, VCFQualityChecker  # noqa: E402

DB_CANDIDATES = ["instance/sportif.db", "sportif.db"]


def find_stored_file(pattern: str = "HG00759") -> str:
    """Locate the encrypted file of the newest matching upload."""
    for db_path in DB_CANDIDATES:
        if not os.path.exists(db_path):
            continue
        connection = sqlite3.connect(db_path)
        try:
            rows = connection.execute(
                "SELECT original_filename, storage_path, file_size, genome_version "
                "FROM genetic_files WHERE original_filename LIKE ? "
                "ORDER BY uploaded_at DESC",
                (f"%{pattern}%",),
            ).fetchall()
        finally:
            connection.close()
        for original_filename, storage_path, file_size, genome_version in rows:
            if storage_path and os.path.exists(storage_path):
                print(
                    f"找到上传文件: {original_filename} "
                    f"({file_size / 1024 / 1024:.1f} MB, {genome_version})"
                )
                print(f"  存储路径: {storage_path}")
                return storage_path
    raise SystemExit(f"未在数据库中或磁盘上找到匹配 {pattern!r} 的已上传文件")


def update_db_record(storage_path: str, quality: dict, variant_count: int, callset_kind: str) -> None:
    """Refresh the stored quality metrics for an already-uploaded file.

    The HG00759 row was written by the broken position lookup, so it still says
    ``quality_score = 0.0`` / ``analysis_percentage = 0.0``.
    """
    normalized = os.path.normpath(storage_path)
    for db_path in DB_CANDIDATES:
        if not os.path.exists(db_path):
            continue
        connection = sqlite3.connect(db_path)
        try:
            rows = connection.execute(
                "SELECT id, storage_path, quality_score, analysis_percentage "
                "FROM genetic_files"
            ).fetchall()
            for row_id, db_storage_path, old_quality, old_percentage in rows:
                if not db_storage_path or os.path.normpath(db_storage_path) != normalized:
                    continue
                connection.execute(
                    "UPDATE genetic_files SET quality_score = ?, analysis_percentage = ?, "
                    "target_snps_count = ?, status = ? WHERE id = ?",
                    (
                        quality["quality_score"],
                        quality["coverage_rate"],
                        quality["total_targets"],
                        "quality_checked",
                        row_id,
                    ),
                )
                connection.commit()
                print(
                    f"\n已更新数据库记录 {row_id}: quality_score {old_quality} -> "
                    f"{quality['quality_score']:.3f}, analysis_percentage {old_percentage} -> "
                    f"{quality['coverage_rate']:.3f}, variant_count={variant_count}, "
                    f"callset_kind={callset_kind}"
                )
                return
        finally:
            connection.close()
    print("\n⚠️  未找到匹配的数据库记录，未做更新")


def main() -> int:
    argument_parser = argparse.ArgumentParser(description=__doc__)
    argument_parser.add_argument("--enc", help="直接指定 .vcf.gz.enc 路径")
    argument_parser.add_argument("--skip-quality", action="store_true", help="跳过质量检查扫描")
    argument_parser.add_argument(
        "--update-db",
        action="store_true",
        help="用真实扫描结果刷新 genetic_files 的质量字段（旧代码写入了 0.0）",
    )
    args = argument_parser.parse_args()

    encrypted_path = args.enc or find_stored_file()
    print(f"  加密格式: {detect_format(encrypted_path)}")

    engine = GeneticAnalysisEngine()
    print(f"  面板: {engine.panel.panel_name} v{engine.panel.version}, "
          f"{len(engine.snps)} 个位点, 参考基因组 {engine.panel.reference_genome}")

    parser = VCFParser(lambda: open_decrypted(encrypted_path))

    started = time.perf_counter()
    header = parser.parse_header()
    print(
        f"\n[1/3] 头部解析 {time.perf_counter() - started:.1f}s -> "
        f"{header['reference_genome']}, {header['sample_count']} 样本, {header['samples']}"
    )

    started = time.perf_counter()
    analysis = engine.analyze_vcf(parser, header["reference_genome"])
    scan_seconds = time.perf_counter() - started
    print(
        f"[2/3] 单遍流式按位点扫描 {scan_seconds:.1f}s -> "
        f"callset={analysis['callset_kind']}"
    )

    print("\n" + "=" * 118)
    print(
        f"{'rsid':<13}{'gene':<9}{'pos(GRCh38)':<13}{'VCF GT (hg38)':<15}"
        f"{'panel GT':<10}{'status':<19}{'orientation':<19}{'conf':<5}"
    )
    print("=" * 118)
    for result in analysis["snp_results"]:
        orientation = (result.get("allele_orientation") or {}).get("orientation", "-")
        print(
            f"{result['rsid']:<13}{result['gene']:<9}"
            f"{str(result['position']):<13}"
            f"{(result.get('vcf_genotype') or '-'):<15}"
            f"{(result.get('user_genotype') or '-'):<10}"
            f"{result['status']:<19}{orientation:<19}"
            f"{result['confidence_score']:<5}"
        )
    print("=" * 118)

    coverage = analysis["overall_coverage"]
    print(
        f"[3/3] 覆盖: 命中 {coverage['detected_snps']} | 推定纯合参考 "
        f"{coverage['inferred_hom_ref_snps']} | 未检出 {coverage['not_called_snps']} | "
        f"面板不一致 {coverage['panel_mismatch_snps']} | 错误 {coverage['error_snps']} "
        f"/ 共 {coverage['total_snps']}"
    )
    print(f"      可解读比例 coverage_rate = {coverage['coverage_rate']:.3f}")

    interesting = [
        r
        for r in analysis["snp_results"]
        if r["status"] in ("panel_mismatch", "error")
    ]
    for result in interesting:
        print(f"      ⚠️  {result['rsid']} {result['status']}: {result['interpretation']}")

    # Downstream effect: the training rules consume 'snp_details'.  With the
    # lookup fixed, ACTN3 (TT) + ACE (II) now actually reach the rule engine.
    try:
        from training_recommendation.engine import TrainingRecommendationEngine

        profile = {
            "snp_details": [
                {"gene": r["gene"], "user_genotype": r["user_genotype"], "rsid": r["rsid"]}
                for r in analysis["snp_results"]
                if r["user_genotype"] and r.get("effect_applies", True)
            ]
        }
        recommendations = TrainingRecommendationEngine().generate_recommendations(
            genetic_profile=profile, training_goal="增力"
        )
        print(
            f"\n训练规则: 有氧占比 {recommendations['aerobic_ratio']:.2f} / "
            f"力量占比 {recommendations['strength_ratio']:.2f}, "
            f"休息日 {recommendations['rest_days']}, "
            f"强度系数 {recommendations['intensity_modifier']:.2f}"
        )
        for rule in recommendations.get("triggered_rules", []):
            name = rule.get("name") if isinstance(rule, dict) else rule
            print(f"      ✓ 触发规则: {name}")
    except Exception as exc:  # pragma: no cover - optional integration
        print(f"\n⚠️  训练规则引擎未运行: {exc}")

    if not args.skip_quality:
        started = time.perf_counter()
        checker = VCFQualityChecker(parser, engine.panel.snps, panel=engine.panel)
        quality = checker.assess_quality()
        print(
            f"\n质量检查（复用同一套位置查找）{time.perf_counter() - started:.1f}s: "
            f"覆盖 {quality['covered_targets']}/{quality['total_targets']}, "
            f"推定参考型 {quality['inferred_hom_ref_targets']}, "
            f"可解读 {quality['resolved_targets']}, "
            f"质量分 {quality['quality_score']:.3f} ({quality['confidence_level']})"
        )
        if args.update_db:
            update_db_record(
                encrypted_path,
                quality,
                variant_count=(checker.index.total_records if checker.index else 0),
                callset_kind=(checker.index.callset_kind if checker.index else "unknown"),
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
