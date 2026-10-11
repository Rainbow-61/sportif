"""基因分析 HTTP 集成测试（真实断言版）。

本模块取代了此前的"假测试"：旧版本每个函数都 ``return True``/``return False``，
pytest 因而把它们全部记为通过（只发 ``PytestReturnNotNoneWarning``），
``test_database_models`` 实际返回 False 也照样算通过，``test_vcf_parser_integration``
找不到 ``test_sample.vcf`` 时还静默"跳过"。现在每个测试都用 ``assert`` 校验真实结果，
并在前置条件缺失时直接失败而不是返回 True。

覆盖范围（与维护者的运行方式一致）::

    cd backend
    python -m pytest test_api_integration.py -v

* 服务初始化：``GeneticAnalysisServiceV2`` 必须加载现役面板
  （``DEFAULT_GENE_PANEL_PATH``），位点数与面板文件本身逐一比对；
* VCF 解析：在 ``tmp_path`` 里构造一个小型合法 GRCh38 VCF，断言样本数、
  参考基因组识别与 ``VCFParser.scan_positions`` 命中的面板位点；
* 分析引擎：面板/引擎契约（位点数、类别、已知位点 ACTN3 rs1815739）；
* 数据库模型：在 ``conftest.py`` 的临时库上 ``create_all`` 并做真实查询；
* API 路由：直接检查 ``app.url_map`` 中注册的规则与 HTTP 方法，并验证
  未认证请求经 Flask 测试客户端返回 401；
* 端到端：认证上传生成的 GRCh38 测试 VCF -> 授权 -> 分析 -> 轮询任务 -> 报告有 findings。

数据库始终是 ``conftest.py`` 指向的临时 SQLite 文件，绝不触碰
``backend/instance/sportif.db``；上传产生的密文一律写入 ``tmp_path``。
"""

from __future__ import annotations

import io
import json
import os
import sys
import time
from pathlib import Path
from typing import Dict, List, Tuple
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

BACKEND_DIR = os.path.dirname(os.path.abspath(__file__))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app import app as flask_app  # noqa: E402
from database import get_database_url  # noqa: E402
from gene_panel import normalize_chromosome  # noqa: E402
from genetic_analysis_engine import (  # noqa: E402
    DEFAULT_GENE_PANEL_PATH,
    STATUS_DETECTED,
    GeneticAnalysisEngine,
)
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    DerivedReport,
    GeneticConsent,
    GeneticFile,
    Membership,
    User,
)
from vcf_parser import VCFParser  # noqa: E402

#: 现役面板文件（与 ``DEFAULT_GENE_PANEL_PATH`` 同源，但显式解析成绝对路径）。
PANEL_PATH = os.path.join(BACKEND_DIR, DEFAULT_GENE_PANEL_PATH)

#: 期望注册的基因分析端点：{规则: 允许的方法集合}。
#: ``/api/v1/genetic-files`` 是旧版蓝图（routes/genetic.py），不在本清单内。
EXPECTED_GENETIC_ROUTES: Dict[str, set] = {
    "/api/v1/genetic/files/upload": {"POST"},
    "/api/v1/genetic/files": {"GET"},
    "/api/v1/genetic/files/<file_id>": {"GET", "DELETE"},
    "/api/v1/genetic/files/<file_id>/consent": {"POST"},
    "/api/v1/genetic/files/<file_id>/analyze": {"POST"},
    "/api/v1/genetic/jobs/<job_id>": {"GET"},
    "/api/v1/genetic/reports": {"GET"},
    "/api/v1/genetic/reports/<report_id>": {"GET"},
}

#: 需要一个可替换 ``file_id`` 的合法 UUID，未认证请求会在鉴权阶段被拦下。
UNAUTHENTICATED_CALLS: List[Tuple[str, str, Dict]] = [
    ("GET", "/api/v1/genetic/files", {}),
    ("GET", f"/api/v1/genetic/files/{uuid4()}", {}),
    ("POST", f"/api/v1/genetic/files/{uuid4()}/consent", {"json": {}}),
    ("POST", f"/api/v1/genetic/files/{uuid4()}/analyze", {"json": {}}),
    ("GET", f"/api/v1/genetic/jobs/{uuid4()}", {}),
    ("GET", "/api/v1/genetic/reports", {}),
    ("GET", f"/api/v1/genetic/reports/{uuid4()}", {}),
    ("DELETE", f"/api/v1/genetic/files/{uuid4()}", {}),
]

#: 真实 GRCh38 记录（与 HG00759 / 生成器使用的等位基因一致）；
#: ACTN3 覆盖 forward 方向判定，SOD2 覆盖 reverse_complement（转录本链）判定。
VCF_HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr1,length=248956422>
##contig=<ID=chr6,length=170805979>
##contig=<ID=chr11,length=135086622>
##contig=<ID=chr17,length=83257441>
##INFO=<ID=AC,Number=A,Type=Integer,Description="Allele count">
##INFO=<ID=AN,Number=1,Type=Integer,Description="Allele number">
##INFO=<ID=DP,Number=1,Type=Integer,Description="Approximate read depth">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tTEST_SAMPLE
"""

#: (chrom, pos, ref, alt, GT, GQ) - 面板位点，坐标/等位基因已按 GRCh38 核对。
#: 全部写非 ``0/0`` 的变异记录，因此是 variant-only call set。
PANEL_RECORDS: List[Tuple[str, int, str, str, str, int]] = [
    ("11", 66560624, "C", "T", "1/1", 114),   # ACTN3 rs1815739，面板 C/T
    ("6", 159692840, "A", "G", "1/1", 111),   # SOD2 rs4880，面板 T/C（反向互补）
]

#: 额外的一条显式 ``0/0`` 记录：写 0/0 会把这批记录判定为 all-sites call set。
#: ACE rs1799752 是 I/D 多态（GRCh38 chr17:63488529），面板记法为 II/ID/DD，
#: 因此 VCF 记法（A/G）无法映射成面板键——该行为由
#: ``test_vcf_parser_reads_all_sites_callset`` 显式断言，不做静默处理。
HOM_REF_RECORD: Tuple[str, int, str, str, str, int] = (
    "17", 63488529, "A", "G", "0/0", 90,
)

#: 面板位点之前插入的诱饵记录数：确保必须全量扫描才能命中。
#: 旧实现"只读前 1000 行"会在这里直接得到 0 命中。
DECOY_RECORDS = 1100

#: 生成器（generate_test_panel_vcf.py）里的真实 GRCh38 记录文本，与面板坐标/等位基因一致。
ACTN3_RECORD = "chr11\t66560624\t.\tC\tT\t164.34\tPASS\tAC=2;AN=2;DP=39\tGT:GQ\t1/1:114"
SOD2_RECORD = "chr6\t159692840\t.\tA\tG\t161.32\tPASS\tAC=2;AN=2;DP=38\tGT:GQ\t1/1:111"


def _decoy_line(index: int) -> str:
    return (
        f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60"
    )


def _panel_line(record: Tuple[str, int, str, str, str, int]) -> str:
    chrom, pos, ref, alt, gt, gq = record
    ac = 0 if gt == "0/0" else (1 if gt == "0/1" else 2)
    return (
        f"chr{chrom}\t{pos}\t.\t{ref}\t{alt}\t99\tPASS\tAC={ac};AN=2;DP=30"
        f"\tGT:GQ\t{gt}:{gq}"
    )


def build_vcf(
    decoys: int = DECOY_RECORDS,
    hom_ref: bool = False,
    records: Tuple[Tuple[str, int, str, str, str, int], ...] = tuple(PANEL_RECORDS),
) -> str:
    """构造一个合法的小型 GRCh38 单样本 VCF 文本。

    Args:
        decoys: 插在面板位点之前的诱饵记录数（0 表示精简版）。
        hom_ref: 是否追加一条显式 ``0/0`` 记录（用于验证 all-sites 判定）。
        records: 写入的面板位点（默认全部 ``PANEL_RECORDS``）。

    Returns:
        完整的 VCF 文本（含 ``##reference=GRCh38`` 与 contig 长度）。
    """
    lines = [VCF_HEADER]
    lines.extend(_decoy_line(index) for index in range(decoys))
    lines.extend(_panel_line(record) for record in records)
    if hom_ref:
        lines.append(_panel_line(HOM_REF_RECORD))
    return "\n".join(lines) + "\n"


def load_panel_data() -> Dict:
    """读取现役面板 JSON 原始内容（断言的唯一事实来源）。"""
    if not os.path.isfile(PANEL_PATH):
        pytest.fail(f"现役基因面板缺失: {PANEL_PATH}（DEFAULT_GENE_PANEL_PATH）")
    with open(PANEL_PATH, encoding="utf-8") as handle:
        return json.load(handle)


def parser_targets(
    records: Tuple[Tuple[str, int, str, str, str, int], ...] = tuple(PANEL_RECORDS),
) -> List[Tuple[str, int]]:
    """给定 VCF 记录对应的面板位点 ``(chromosome, position_grch38)``。

    每个位点都必须真实存在于现役面板中，否则测试直接失败（而不是静默跳过）。
    """
    data = load_panel_data()
    by_position = {
        (normalize_chromosome(snp["chromosome"]), int(snp["position_grch38"])): snp["rsid"]
        for snp in data["snps"]
    }
    targets: List[Tuple[str, int]] = []
    for record in records:
        key = (normalize_chromosome(record[0]), int(record[1]))
        assert key in by_position, (
            f"测试 VCF 的位点 {key} 不在现役面板中（面板:{sorted(by_position)}）"
        )
        targets.append(key)
    return targets


@pytest.fixture(scope="module")
def panel_data() -> Dict:
    """现役面板 JSON（模块级，只读）。"""
    return load_panel_data()


@pytest.fixture(scope="module")
def temp_session():
    """直连 conftest 临时库的 SQLAlchemy 会话（非 Flask 会话）。"""
    engine = create_engine(get_database_url(), connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture(scope="module")
def app_context():
    """Flask 应用上下文（不调用 ``drop_all``，避免影响其它测试文件）。"""
    with flask_app.app_context():
        yield flask_app


@pytest.fixture
def isolated_storage(tmp_path, monkeypatch):
    """把上传存储目录重定向到 ``tmp_path``。

    ``routes/genetic_v2.py`` 用默认的相对路径构造服务（``data/genetic_files``）。
    从 ``backend/`` 运行时它会写进仓库；从别处运行时又会写到别的目录。
    这里统一改写到 ``tmp_path``，保证测试不污染开发目录（也不依赖 CWD）。
    """
    storage = tmp_path / "genetic_store"
    original_init = GeneticAnalysisServiceV2.__init__

    def patched_init(self, db_session, storage_base_path="data/genetic_files", gene_panel_path=None):
        original_init(self, db_session, str(storage), gene_panel_path)

    monkeypatch.setattr(GeneticAnalysisServiceV2, "__init__", patched_init)
    return storage


# ---------------------------------------------------------------------------
# 1. 服务初始化
# ---------------------------------------------------------------------------


def test_service_initialization(temp_session, tmp_path, panel_data):
    """``GeneticAnalysisServiceV2`` 必须加载现役面板，且位点数与面板文件一致。"""
    service = GeneticAnalysisServiceV2(
        temp_session, storage_base_path=str(tmp_path / "store")
    )

    assert service.gene_panel_path == DEFAULT_GENE_PANEL_PATH, (
        f"服务应默认加载现役面板 {DEFAULT_GENE_PANEL_PATH}，实际 {service.gene_panel_path}"
    )
    assert service.analysis_engine.gene_panel_path == service.gene_panel_path, (
        "服务与引擎必须使用同一个面板文件，否则报告会与校验用的面板不一致"
    )

    expected_snps = len(panel_data["snps"])
    assert expected_snps > 0, "面板文件里没有任何位点"
    assert len(service.panel.snps) == expected_snps, (
        f"服务面板位点数 {len(service.panel.snps)} != 面板文件 {expected_snps}"
    )
    assert len(service.gene_panel["snps"]) == expected_snps, (
        "service.gene_panel（原始 JSON）与面板文件位点数不一致"
    )
    assert service.panel.version == str(panel_data["version"]), (
        f"面板版本 {service.panel.version} != 文件版本 {panel_data['version']}"
    )
    assert set(service.panel.categories) == set(panel_data["categories"]), (
        "服务加载的面板类别与面板文件不一致"
    )
    assert service.panel.is_grch38, "现役面板必须声明 GRCh38"

    targets = service.panel.target_positions()
    assert len(targets) == expected_snps, (
        f"面板可查找位点 {len(targets)} != 位点数 {expected_snps}（存在重复坐标或缺失坐标）"
    )
    assert all(position > 0 for _, position in targets), "面板存在非正数的 GRCh38 坐标"
    assert service.panel.problems() == [], (
        f"现役面板数据校验未通过: {service.panel.problems()}"
    )


# ---------------------------------------------------------------------------
# 2. VCF 解析集成
# ---------------------------------------------------------------------------


def test_vcf_parser_integration(tmp_path):
    """解析真实的 GRCh38 VCF：样本数、参考基因组、面板位点命中都必须真实成立。"""
    vcf_path = tmp_path / "panel_sample.vcf"
    vcf_path.write_text(build_vcf(), encoding="utf-8")

    parser = VCFParser(str(vcf_path))
    parsed = parser.parse()

    assert parsed["sample_count"] == 1, (
        f"测试 VCF 是单样本，解析出 {parsed['sample_count']} 个样本: {parsed['samples']}"
    )
    assert parsed["samples"] == ["TEST_SAMPLE"], f"样本名解析错误: {parsed['samples']}"
    assert parsed["reference_genome"] == "GRCh38", (
        f"参考基因组识别错误: {parsed['reference_genome']}"
    )
    expected_total = DECOY_RECORDS + len(PANEL_RECORDS)
    assert parsed["variant_count"] == expected_total, (
        f"记录总数 {parsed['variant_count']} != 预期 {expected_total}"
    )
    assert parsed["preview_records"] == 1000, "预览窗口应被限制在 1000 条"

    is_valid, errors = parser.validate()
    assert is_valid is True, f"VCF 校验未通过: {errors}"

    panel_targets = parser_targets(records=PANEL_RECORDS)
    index = parser.scan_positions(panel_targets)

    assert index.total_records == expected_total, (
        f"单遍扫描记录数 {index.total_records} != {expected_total}"
    )
    assert index.callset_kind == "variant_only", (
        f"该 VCF 不写 0/0，应为 variant_only，实际 {index.callset_kind}"
    )
    assert len(index.found_positions()) == len(panel_targets), (
        f"只命中 {sorted(index.found_positions())}，预期 {sorted(panel_targets)}"
    )

    actn3 = index.get("11", 66560624)
    assert actn3 is not None, "ACTN3 rs1815739 (chr11:66560624) 未被 scan_positions 命中"
    assert actn3.chrom == "11", f"染色体归一化错误: {actn3.chrom}"
    assert actn3.gt_raw == "1/1", f"GT 解析错误: {actn3.gt_raw}"
    assert actn3.gq == 114, f"GQ 解析错误: {actn3.gq}"
    assert actn3.ac == [2] and actn3.an == 2, f"INFO AC/AN 解析错误: {actn3.ac}/{actn3.an}"
    # ID 列是 "."：查找必须依赖 (染色体, 位置)，不能依赖 rsID。
    assert actn3.rsid is None, f"ID 列应为 None，实际 {actn3.rsid!r}"

    # 旧实现"只读前 1000 行"会在这里返回 None，这正是本次回归要钉住的行为。
    assert parser.get_genotype_at_position("11", 66560624) is not None, (
        "预览窗口之外的面板位点经 scan_positions 后应可查询"
    )


def test_vcf_parser_reads_all_sites_callset(tmp_path):
    """写 ``0/0`` 的文件必须被判定为 all-sites，未检出位点不能被当成"缺失数据"。"""
    vcf_path = tmp_path / "all_sites.vcf"
    # 只写 SOD2 的变异记录；其余面板位点（含 ACTN3）都不写入。
    vcf_path.write_text(build_vcf(decoys=3, hom_ref=True, records=(PANEL_RECORDS[1],)),
                        encoding="utf-8")

    parser = VCFParser(str(vcf_path))
    parser.parse_header()
    assert parser.reference_genome == "GRCh38"

    index = parser.scan_positions(parser_targets(records=(PANEL_RECORDS[1], HOM_REF_RECORD)))
    assert index.callset_kind == "all_sites", (
        f"文件写入了 0/0，应判定为 all_sites，实际 {index.callset_kind}"
    )
    assert index.is_variant_only is False
    assert index.get("17", 63488529).gt_raw == "0/0", "显式 0/0 记录未被解析"
    assert index.get("6", 159692840).gt_raw == "1/1", "SOD2 变异记录未被解析"
    # all-sites 语义下，文件里没有的位置就是"未检出"，不能推定成纯合参考。
    assert index.get("11", 66560624) is None, "未写入的位点不应出现在索引中"

    engine = GeneticAnalysisEngine()
    analysis = engine.analyze_vcf(parser, "GRCh38")
    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    assert by_rsid["rs1815739"]["status"] == "not_called", (
        f"all-sites 文件中缺失的 ACTN3 应为 not_called: {by_rsid['rs1815739']['status']}"
    )
    assert by_rsid["rs4880"]["status"] == STATUS_DETECTED, "SOD2 应被直接检出"
    # 面板对 ACE 使用 I/D 记法（II/ID/DD），而 VCF 记录是 A/G：等位基因编号
    # 解析出的 "AA" 不在面板键里，引擎正确地拒绝解读（error），绝不臆造基因型。
    # 这是面板记法与 VCF 记法的已知差异，本文件只做记录，不改动面板或引擎。
    ace = by_rsid["rs1799752"]
    assert ace["status"] == "error", (
        f"I/D 面板记法无法映射 0/0 记录时应为 error: {ace['status']}"
    )
    assert ace["genotype_class"] == "HOM_REF", f"0/0 应分类为 HOM_REF: {ace}"
    assert ace["user_genotype"] is None, "无法映射时不得给出基因型"
    assert "面板未定义基因型" in ace["interpretation"], (
        f"错误说明应指出面板缺少该基因型: {ace['interpretation']}"
    )
    assert analysis["overall_coverage"]["inferred_hom_ref_snps"] == 0, (
        "all-sites call set 不得产生推定参考位点"
    )


def test_vcf_parser_infers_reference_for_variant_only_callset(tmp_path):
    """不写 ``0/0`` 的文件：未检出的面板位点按纯合参考推定，覆盖率仍为 100%。"""
    vcf_path = tmp_path / "variant_only.vcf"
    vcf_path.write_text(build_vcf(decoys=3), encoding="utf-8")

    parser = VCFParser(str(vcf_path))
    parser.parse_header()
    index = parser.scan_positions(parser_targets())
    assert index.callset_kind == "variant_only", (
        f"该文件不写 0/0，应为 variant_only，实际 {index.callset_kind}"
    )

    analysis = GeneticAnalysisEngine().analyze_vcf(parser, "GRCh38")
    coverage = analysis["overall_coverage"]
    expected_snps = len(load_panel_data()["snps"])
    assert coverage["total_snps"] == expected_snps
    assert coverage["detected_snps"] == len(PANEL_RECORDS), (
        f"应直接检出 {len(PANEL_RECORDS)} 个位点: {coverage}"
    )
    assert coverage["inferred_hom_ref_snps"] == expected_snps - len(PANEL_RECORDS), (
        f"推定参考位点数异常: {coverage}"
    )
    assert coverage["resolved_snps"] == expected_snps, f"变异型文件的位点应全部可解读: {coverage}"
    assert coverage["not_called_snps"] == 0


def test_generator_output_is_analysable(tmp_path):
    """复用仓库自带的生成器：29/29 位点全部可解读（不静默跳过）。"""
    import subprocess

    output = tmp_path / "test_panel_29_hg38.vcf"
    completed = subprocess.run(
        [sys.executable, str(Path(BACKEND_DIR) / "generate_test_panel_vcf.py"),
         "--output", str(output), "--decoys", "0"],
        cwd=BACKEND_DIR,
        capture_output=True,
        text=True,
    )
    assert completed.returncode == 0, (
        f"生成器退出码 {completed.returncode}\nstdout:\n{completed.stdout}\nstderr:\n{completed.stderr}"
    )
    assert output.is_file(), f"生成器未写出文件: {output}"

    expected_snps = len(load_panel_data()["snps"])
    engine = GeneticAnalysisEngine()
    parser = VCFParser(str(output))
    header = parser.parse_header()
    assert header["reference_genome"] == "GRCh38"
    assert header["sample_count"] == 1

    analysis = engine.analyze_vcf(parser, header["reference_genome"])
    coverage = analysis["overall_coverage"]
    assert coverage["total_snps"] == expected_snps, (
        f"生成文件覆盖 {coverage['total_snps']} 个位点，面板有 {expected_snps} 个"
    )
    assert coverage["resolved_snps"] == expected_snps, (
        f"生成文件只解读了 {coverage['resolved_snps']}/{expected_snps}: "
        f"{[r['rsid'] for r in analysis['snp_results'] if r['status'] != STATUS_DETECTED]}"
    )
    assert analysis["callset_kind"] == "all_sites", (
        f"生成器在面板位点写入 0/0，应为 all_sites，实际 {analysis['callset_kind']}"
    )
    actn3 = next(r for r in analysis["snp_results"] if r["rsid"] == "rs1815739")
    assert actn3["status"] == STATUS_DETECTED, f"ACTN3 未被生成文件覆盖: {actn3['status']}"
    assert actn3["user_genotype"] == "CC", (
        f"生成器对 ACTN3 使用 0/0，面板记法应为 CC: {actn3['user_genotype']}"
    )


# ---------------------------------------------------------------------------
# 3. 分析引擎集成
# ---------------------------------------------------------------------------


def test_analysis_engine_integration(panel_data):
    """引擎与现役面板的契约：位点数、类别、已知位点与基因型定义。"""
    engine = GeneticAnalysisEngine()
    expected_snps = len(panel_data["snps"])

    assert len(engine.snps) == expected_snps, (
        f"引擎加载 {len(engine.snps)} 个位点，面板文件有 {expected_snps} 个"
    )
    assert len(engine.categories) == len(panel_data["categories"]), (
        f"引擎类别数 {len(engine.categories)} != 面板 {len(panel_data['categories'])}"
    )
    assert set(engine.categories) == set(panel_data["categories"]), "引擎类别集合与面板不一致"
    assert engine.panel.is_grch38, "引擎面板必须为 GRCh38"

    by_rsid = {snp["rsid"]: snp for snp in engine.snps}
    assert len(by_rsid) == expected_snps, "面板存在重复 rsID"

    assert "rs1815739" in by_rsid, "已知位点 ACTN3 rs1815739 不在引擎面板中"
    actn3 = by_rsid["rs1815739"]
    assert actn3["gene"] == "ACTN3", f"rs1815739 基因名错误: {actn3['gene']}"
    assert actn3["chromosome"] == "11", f"rs1815739 染色体错误: {actn3['chromosome']}"
    assert actn3["position_grch38"] == 66560624, (
        f"rs1815739 的 GRCh38 坐标错误: {actn3['position_grch38']}"
    )
    assert actn3["category"] in engine.categories, (
        f"rs1815739 使用了未知类别 {actn3['category']!r}"
    )
    assert set(actn3["genotype_effects"]) == {"CC", "CT", "TT"}, (
        f"rs1815739 的基因型键异常: {sorted(actn3['genotype_effects'])}"
    )
    for genotype, effect in actn3["genotype_effects"].items():
        assert effect.get("phenotype"), f"rs1815739 {genotype} 缺少 phenotype"
        assert effect.get("training_impact"), f"rs1815739 {genotype} 缺少 training_impact"

    for snp in engine.snps:
        label = f"{snp.get('gene')} ({snp.get('rsid')})"
        assert snp["position_grch38"] > 0, f"{label} 缺少有效的 GRCh38 坐标"
        assert snp["category"] in engine.categories, (
            f"{label} 使用了未知类别 {snp['category']!r}"
        )
        assert snp["genotype_effects"], f"{label} 没有定义任何基因型效应"

    assert engine.panel.problems() == [], (
        f"面板/引擎契约校验失败: {engine.panel.problems()}"
    )


# ---------------------------------------------------------------------------
# 4. 数据库模型
# ---------------------------------------------------------------------------


def test_database_models(app_context):
    """临时库上建表并做真实查询：``User`` / ``Membership`` 计数必须真实变化。"""
    from app import db

    db.create_all()
    try:
        table_names = set(inspect(db.engine).get_table_names())
        for model in (User, Membership, GeneticFile, GeneticConsent, AnalysisJob, DerivedReport):
            assert model.__tablename__ in table_names, (
                f"表 {model.__tablename__} 未被 db.create_all() 创建；现有表: {sorted(table_names)}"
            )

        users_before = db.session.query(User).count()
        memberships_before = db.session.query(Membership).count()

        user = User(
            id=uuid4(),
            email=f"integration-{uuid4().hex[:8]}@example.com",
            password_hash="x",
            language="zh_CN",
            status="active",
        )
        db.session.add(user)
        db.session.flush()
        db.session.add(
            Membership(id=uuid4(), user_id=user.id, tier="premium", status="active")
        )
        # flush（而非 commit）足以让计数看到真实 INSERT，最后 rollback 复原临时库，
        # 不影响同一临时库上其它测试文件的既有数据。
        db.session.flush()

        assert db.session.query(User).count() == users_before + 1, (
            "写入一个 User 后计数没有 +1，说明查询或写入没有真正落库"
        )
        assert db.session.query(Membership).count() == memberships_before + 1, (
            "写入一个 Membership 后计数没有 +1"
        )

        stored = db.session.query(User).filter(User.id == user.id).one()
        assert stored.email == user.email, "查询回来的 User 不是刚写入的那一行"
        assert isinstance(stored.id, type(uuid4())), f"User.id 类型异常: {type(stored.id)}"
        assert stored.created_at is not None, "User.created_at 应为数据库默认值"

        membership = (
            db.session.query(Membership)
            .filter(Membership.user_id == user.id)
            .one()
        )
        assert membership.tier == "premium", f"Membership.tier 错误: {membership.tier}"
        assert membership.status == "active"
    finally:
        db.session.rollback()


# ---------------------------------------------------------------------------
# 5. API 路由
# ---------------------------------------------------------------------------


def registered_rules() -> Dict[str, set]:
    """``app.url_map`` 中每个规则去掉 HEAD/OPTIONS 后的方法集合。

    Flask 会为同一路径 ``/files/<file_id>`` 的 GET 与 DELETE 各注册一条 Rule，
    因此这里必须把同名规则的方法**合并**，而不是互相覆盖。
    """
    rules: Dict[str, set] = {}
    for rule in flask_app.url_map.iter_rules():
        methods = set(rule.methods or ()) - {"HEAD", "OPTIONS"}
        rules.setdefault(str(rule), set()).update(methods)
    return rules


def registered_endpoints() -> Dict[str, set]:
    """规则 -> 提供该规则的端点名集合（同一路径可能来自多条 Rule）。"""
    endpoints: Dict[str, set] = {}
    for rule in flask_app.url_map.iter_rules():
        endpoints.setdefault(str(rule), set()).add(rule.endpoint)
    return endpoints


def test_api_routes_are_registered():
    """逐个校验基因分析端点确实注册在 url_map 上，且方法集合正确。"""
    rules = registered_rules()

    missing = sorted(rule for rule in EXPECTED_GENETIC_ROUTES if rule not in rules)
    assert missing == [], f"以下基因分析端点未注册: {missing}（已注册: {sorted(rules)}）"

    for rule, expected_methods in EXPECTED_GENETIC_ROUTES.items():
        actual = rules[rule]
        assert expected_methods.issubset(actual), (
            f"{rule} 缺少方法 {sorted(expected_methods - actual)}，实际 {sorted(actual)}"
        )

    # 端点名应指向现役蓝图（不是历史遗留的 /api/v1/genetic-files 蓝图）。
    endpoints = registered_endpoints()
    for rule in EXPECTED_GENETIC_ROUTES:
        assert any(name.startswith("genetic_v2.") for name in endpoints[rule]), (
            f"{rule} 由 {sorted(endpoints[rule])} 提供，预期来自现役蓝图 genetic_v2"
        )

    genetic_rules = sorted(rule for rule in rules if rule.startswith("/api/v1/genetic/"))
    assert len(genetic_rules) >= len(EXPECTED_GENETIC_ROUTES), (
        f"基因分析端点数量异常: {genetic_rules}"
    )


def test_api_routes_require_authentication(app_context):
    """未认证调用必须经 Flask 测试客户端返回 401（JWT 保护真实生效）。"""
    client = flask_app.test_client()

    for method, url, kwargs in UNAUTHENTICATED_CALLS:
        response = client.open(url, method=method, **kwargs)
        assert response.status_code == 401, (
            f"{method} {url} 未认证应返回 401，实际 {response.status_code}: "
            f"{response.get_data(as_text=True)[:200]}"
        )

    upload = client.post(
        "/api/v1/genetic/files/upload",
        data={"file": (io.BytesIO(build_vcf(decoys=0).encode("utf-8")), "sample.vcf")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 401, (
        f"POST /api/v1/genetic/files/upload 未认证应返回 401，实际 {upload.status_code}"
    )


# ---------------------------------------------------------------------------
# 6. 端到端：上传 -> 授权 -> 分析 -> 报告
# ---------------------------------------------------------------------------


@pytest.fixture
def authenticated_client(app_context, isolated_storage):
    """premium 用户 + 真实 JWT 的 Flask 测试客户端（用完只清理自己的行）。"""
    from app import db
    from auth_service import AuthService

    db.create_all()
    user = User(
        id=uuid4(),
        email=f"e2e-{uuid4().hex[:8]}@example.com",
        password_hash=AuthService.hash_password("Test@12345"),
        language="zh_CN",
        status="active",
    )
    db.session.add(user)
    db.session.flush()
    db.session.add(
        Membership(id=uuid4(), user_id=user.id, tier="premium", status="active")
    )
    db.session.commit()

    token = AuthService.generate_tokens(user)["access_token"]
    try:
        yield flask_app.test_client(), {"Authorization": f"Bearer {token}"}, user.id
    finally:
        # 只删除本测试写入的行（后台线程写的是同一条临时库），
        # 不 drop_all：这一临时库是多个测试文件共用的。
        db.session.rollback()
        db.session.query(DerivedReport).filter(
            DerivedReport.user_id == user.id
        ).delete(synchronize_session=False)
        db.session.query(GeneticConsent).filter(
            GeneticConsent.user_id == user.id
        ).delete(synchronize_session=False)
        db.session.query(AnalysisJob).filter(
            AnalysisJob.user_id == user.id
        ).delete(synchronize_session=False)
        db.session.query(GeneticFile).filter(
            GeneticFile.user_id == user.id
        ).delete(synchronize_session=False)
        db.session.query(Membership).filter(
            Membership.user_id == user.id
        ).delete(synchronize_session=False)
        db.session.query(User).filter(User.id == user.id).delete(synchronize_session=False)
        db.session.commit()


def test_end_to_end_upload_consent_analyze_report(authenticated_client, tmp_path):
    """端到端：认证上传测试 VCF -> 授权 -> 分析 -> 轮询任务 -> 报告含 findings。

    分析走真实的 HTTP 端点（后台线程）；轮询有超时上限，不会无限阻塞。
    """
    client, headers, _user_id = authenticated_client

    # 1) 上传：3 条真实 GRCh38 记录（与生成器 / HG00759 一致），不写 0/0。
    vcf_text = (
        VCF_HEADER
        + _decoy_line(0)
        + "\n"
        + SOD2_RECORD
        + "\n"
        + ACTN3_RECORD
        + "\n"
    )
    upload = client.post(
        "/api/v1/genetic/files/upload",
        headers=headers,
        data={"file": (io.BytesIO(vcf_text.encode("utf-8")), "panel_29_test.vcf")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 200, (
        f"上传失败 ({upload.status_code}): {upload.get_data(as_text=True)[:400]}"
    )
    body = upload.get_json()
    assert body["success"] is True, f"上传响应 success=False: {body}"
    file_id = body["data"]["id"]
    quality = body["data"]["quality_report"]
    assert body["data"]["status"] == "quality_checked"
    assert quality["genome_version"] == "GRCh38", f"识别到的参考基因组: {quality}"
    assert quality["sample_count"] == 1, f"样本数错误: {quality}"
    assert quality["total_snps"] == len(load_panel_data()["snps"]), (
        f"质检目标位点数 {quality['total_snps']} 与现役面板不一致"
    )
    assert quality["coverage_rate"] == 1.0, f"覆盖率异常: {quality}"
    assert quality["variant_count"] == 3, f"记录数异常: {quality}"

    # 2) 授权（分析和报告链路的前置条件）。
    consent = client.post(
        f"/api/v1/genetic/files/{file_id}/consent",
        headers=headers,
        json={"consent_type": "analyze", "consent_given": True, "purpose": "sports"},
    )
    assert consent.status_code == 200, (
        f"授权失败 ({consent.status_code}): {consent.get_data(as_text=True)[:400]}"
    )
    consent_body = consent.get_json()
    assert consent_body["success"] is True, f"授权响应异常: {consent_body}"
    assert consent_body["data"]["consent_given"] is True
    assert consent_body["data"]["consent_type"] == "analyze"

    # 3) 启动分析（后台线程）。
    started = client.post(
        f"/api/v1/genetic/files/{file_id}/analyze",
        headers=headers,
        json={"analysis_type": "sports_performance"},
    )
    assert started.status_code == 200, (
        f"启动分析失败 ({started.status_code}): {started.get_data(as_text=True)[:400]}"
    )
    job_id = started.get_json()["data"]["job_id"]
    assert job_id, "分析端点未返回 job_id"

    # 4) 轮询任务状态（上限 30 秒，避免测试挂死）。
    deadline = time.monotonic() + 30.0
    job_data: Dict = {}
    while time.monotonic() < deadline:
        poll = client.get(f"/api/v1/genetic/jobs/{job_id}", headers=headers)
        assert poll.status_code == 200, (
            f"查询任务失败 ({poll.status_code}): {poll.get_data(as_text=True)[:300]}"
        )
        job_data = poll.get_json()["data"]
        if job_data["status"] in ("completed", "failed"):
            break
        time.sleep(0.05)

    assert job_data.get("status") == "completed", (
        f"分析任务未在超时前完成: {job_data}"
    )
    assert job_data["progress"] == 100, f"完成任务的进度应为 100: {job_data}"
    report_id = job_data.get("report_id")
    assert report_id, f"已完成任务应带 report_id: {job_data}"

    # 5) 报告内容：真实 findings，且包含两个已知位点。
    report = client.get(f"/api/v1/genetic/reports/{report_id}", headers=headers)
    assert report.status_code == 200, (
        f"获取报告失败 ({report.status_code}): {report.get_data(as_text=True)[:400]}"
    )
    report_data = report.get_json()["data"]
    assert report_data["panel_version"], "报告缺少面板版本"
    assert report_data["population_reference"], "报告缺少人群参考说明"

    findings = report_data["findings"]
    assert findings, "报告 findings 为空"
    assert len(findings) == len(load_panel_data()["snps"]), (
        f"findings 数量 {len(findings)} 与面板位点数不一致"
    )
    by_rsid = {finding["rsid"]: finding for finding in findings}
    actn3 = by_rsid["rs1815739"]
    assert actn3["status"] == STATUS_DETECTED, f"ACTN3 应被直接检出: {actn3['status']}"
    assert actn3["user_genotype"] == "TT", f"ACTN3 基因型错误: {actn3['user_genotype']}"
    assert actn3["vcf_genotype"] == "T/T", f"ACTN3 VCF 基因型错误: {actn3['vcf_genotype']}"

    sod2 = by_rsid["rs4880"]
    assert sod2["status"] == STATUS_DETECTED, "SOD2 应被直接检出"
    assert sod2["user_genotype"] == "CC", f"SOD2 基因型错误: {sod2['user_genotype']}"
    assert sod2["allele_orientation"]["orientation"] == "reverse_complement", (
        f"SOD2 面板为反向互补链: {sod2['allele_orientation']}"
    )

    # 变异型 VCF 中未写入的面板位点按纯合参考推定（ACE 面板记法 II）。
    ace = by_rsid["rs1799752"]
    assert ace["status"] == "inferred_hom_ref", (
        f"ACE 未写入，应为 inferred_hom_ref: {ace['status']}"
    )
    assert ace["user_genotype"] == "II", f"ACE (I/D) 应为面板记法 II: {ace['user_genotype']}"

    coverage = report_data["coverage"]
    assert coverage["resolved_snps"] == len(findings), (
        f"报告覆盖率与 findings 不一致: {coverage}"
    )
    assert coverage["detected_snps"] == 2, f"应直接检出 2 个位点: {coverage}"
    assert coverage["inferred_hom_ref_snps"] == len(findings) - 2, (
        f"推定参考位点数异常: {coverage}"
    )
    assert coverage["callset_kind"] == "variant_only", (
        f"该文件不写 0/0，应为 variant_only，实际 {coverage['callset_kind']}"
    )

    # 6) 报告列表里应能看到这份报告。
    listed = client.get("/api/v1/genetic/reports", headers=headers)
    assert listed.status_code == 200
    report_ids = [item["report_id"] for item in listed.get_json()["data"]["reports"]]
    assert report_id in report_ids, f"报告列表缺少 {report_id}: {report_ids}"


# ---------------------------------------------------------------------------
# 本模块**必须**由 pytest 从 backend/ 目录收集运行：
#
#     cd backend
#     python -m pytest test_api_integration.py -v
#
# 这里刻意不提供 ``main()`` / ``if __name__ == "__main__"`` 脚本入口。
# 旧版本可以 ``python test_api_integration.py`` 直接运行，那条路径会**绕过
# conftest.py**（pytest 才保证它在测试模块之前导入），于是 ``app`` 会绑定到
# 开发库 ``backend/instance/sportif.db``：脚本内的 ``create_all()``/``drop_all()``
# 会直接改动正在使用的库。这类入口是纯粹的隐患，故删除。
# ---------------------------------------------------------------------------
