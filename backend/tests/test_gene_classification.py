"""结论倾向（``classification``）的契约测试。

`genes.html` 按**面板类别**分组展示位点卡片，再用底色/色条/角标标出"这个结果
对你意味着什么"。这一层判定必须只有一个真相来源 —— 面板
``genotype_effects[X].classification`` —— 由引擎抄进 findings，前端只做映射。

这个文件守住四件事：

1. 面板里 84 条基因型效应**全部**带合法标签（缺一条 = 卡片没有颜色）；
2. 三条不变式：纯合参考型不得是 ``risk``、``effect_applies=false``（杂合携带者）
   必须是 ``neutral``、风险只出现在真正有变异的基因型上；
3. 引擎把标签抄进 findings，并且"未检出/无法解读"是 ``not_tested`` ——
   **不是**中性（"没测到"与"测了没事"是两件事，产品明确要求分开）；
4. 产品边界：ACTN3 TT（慢肌纤维优势）是中性，不是风险。把"某方面不突出"
   染成红色会让用户以为自己有毛病。
"""

import copy
import json
import os
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from gene_panel import (  # noqa: E402
    CLASSIFICATIONS,
    CLASSIFICATION_NOT_TESTED,
    GenePanel,
)
from genetic_analysis_engine import (  # noqa: E402
    STATUS_DETECTED,
    STATUS_INFERRED_HOM_REF,
    STATUS_NOT_CALLED,
    GeneticAnalysisEngine,
)
from vcf_parser import VCFParser  # noqa: E402

PANEL_PATH = os.path.join(BACKEND_DIR, "gene_panel_v3.json")

HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr1,length=248956422>
##contig=<ID=chr6,length=170805979>
##contig=<ID=chr11,length=135086622>
##contig=<ID=chr16,length=90338345>
##INFO=<ID=AC,Number=A,Type=Integer,Description="Allele count">
##INFO=<ID=AN,Number=1,Type=Integer,Description="Allele number">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG00759
"""

#: GT -> (AC, AN)，与真实 GATK 输出一致（GT 才是判定依据，INFO 只是后备）
AC_AN = {"0/0": (0, 2), "0/1": (1, 2), "1/1": (2, 2)}


def load_raw_panel():
    with open(PANEL_PATH, encoding="utf-8") as handle:
        return json.load(handle)


@pytest.fixture(scope="module")
def raw_panel():
    return load_raw_panel()


@pytest.fixture(scope="module")
def panel(raw_panel):
    return GenePanel(raw_panel)


@pytest.fixture(scope="module")
def engine():
    return GeneticAnalysisEngine(PANEL_PATH)


def snapshot_by_rsid(panel):
    return {snp["rsid"]: snp for snp in panel.snps}


def record_for(panel, rsid, gt):
    """用面板自己的 REF/ALT 生成一条与该位点同向的 VCF 记录。"""
    snp = snapshot_by_rsid(panel)[rsid]
    ac, an = AC_AN[gt]
    return (
        f"chr{snp['chromosome']}\t{snp['position_grch38']}\t.\t"
        f"{snp['ref_allele']}\t{snp['alt_allele']}\t50\tPASS\tAC={ac};AN={an}\t"
        f"GT:GQ\t{gt}:60"
    )


def analyze(engine, panel, tmp_path, entries, name="case.vcf"):
    """entries: ``[(rsid, gt), ...]`` -> ``{rsid: finding}``。"""
    lines = [HEADER] + [record_for(panel, rsid, gt) for rsid, gt in entries]
    path = tmp_path / name
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    parser = VCFParser(str(path))
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")
    return {result["rsid"]: result for result in analysis["snp_results"]}, analysis


# --------------------------------------------------------------- 面板标注


def test_panel_labels_every_genotype_effect(panel):
    """84 条基因型效应一条都不能漏：漏了就有一张卡片没有颜色。"""
    missing = []
    total = 0
    for snp in panel.snps:
        for genotype, effect in snp["genotype_effects"].items():
            total += 1
            if effect.get("classification") not in CLASSIFICATIONS:
                missing.append(f"{snp['gene']} {snp['rsid']} {genotype}: {effect.get('classification')!r}")

    assert total == 84, f"面板基因型效应条数变了（{total}），本文件的期望值要跟着改"
    assert missing == [], "这些基因型没有合法的 classification：\n  " + "\n  ".join(missing)
    assert panel.problems() == []


def test_panel_risk_never_on_reference_genotype(panel):
    """纯合参考型是基线（"无额外升高"），标成 risk 就是"你没有变异但有风险"。"""
    offenders = []
    for snp in panel.snps:
        ref_hom = snp["ref_allele"] + snp["ref_allele"]
        effect = snp["genotype_effects"].get(ref_hom) or {}
        if effect.get("classification") == "risk":
            offenders.append(f"{snp['gene']} {snp['rsid']} {ref_hom}")
    assert offenders == [], f"参考型被标成风险：{offenders}"


def test_panel_carrier_entries_are_not_applicable_and_neutral(panel):
    """``ALT(Hom)`` 的杂合携带者：影响不表现，因此永远中性。"""
    checked = 0
    for snp in panel.snps:
        if not snp.get("alt_requires_homozygous"):
            continue
        ref, alt = snp["ref_allele"], snp["alt_allele"]
        het = "".join(sorted([ref, alt]))
        effect = snp["genotype_effects"][het]
        checked += 1
        assert effect.get("effect_applies") is False, f"{snp['gene']} {het} 未标 effect_applies=false"
        assert effect.get("classification") == "neutral", (
            f"{snp['gene']} {het} 是携带者，classification 却是 {effect.get('classification')!r}"
        )

    assert checked >= 4, "面板里 (Hom) 位点数量变了，检查是否还在正确地走携带者分支"


def test_carrier_is_forced_neutral_even_when_panel_says_risk():
    """面板写错一格（把携带者标成风险）不能变成用户看到的红卡。"""
    data = copy.deepcopy(load_raw_panel())
    target = next(snp for snp in data["snps"] if snp["rsid"] == "rs970547")  # COL12A1 (Hom)
    target["genotype_effects"]["AG"]["classification"] = "risk"

    panel = GenePanel(data)
    normalized = next(snp for snp in panel.snps if snp["rsid"] == "rs970547")
    assert normalized["genotype_effects"]["AG"]["classification"] == "neutral"

    problems = panel.problems()
    assert any("AG" in problem and "neutral" in problem for problem in problems), (
        f"策展错误必须被 problems() 报出来，实际：{problems}"
    )


def test_problems_report_missing_classification():
    data = copy.deepcopy(load_raw_panel())
    target = next(snp for snp in data["snps"] if snp["rsid"] == "rs1815739")  # ACTN3
    del target["genotype_effects"]["CC"]["classification"]

    problems = GenePanel(data).problems()
    assert any("rs1815739" in problem and "classification" in problem for problem in problems), (
        f"缺失标注必须被报出来，实际：{problems}"
    )


def test_problems_report_risk_on_reference_genotype():
    data = copy.deepcopy(load_raw_panel())
    target = next(snp for snp in data["snps"] if snp["rsid"] == "rs12722")  # COL5A1 ref C
    target["genotype_effects"]["CC"]["classification"] = "risk"

    problems = GenePanel(data).problems()
    assert any("rs12722" in problem and "纯合参考" in problem for problem in problems)


def test_problems_report_risk_on_not_applicable_effect():
    data = copy.deepcopy(load_raw_panel())
    target = next(snp for snp in data["snps"] if snp["rsid"] == "rs17602729")  # AMPD1 (Hom)
    target["genotype_effects"]["CT"].update({"effect_applies": False, "classification": "risk"})

    problems = GenePanel(data).problems()
    assert any("rs17602729" in problem and "neutral" in problem for problem in problems), (
        f"把不适用条目标成风险必须被报出来，实际：{problems}"
    )


# ------------------------------------------------------- 引擎把标签抄进 findings


def test_engine_copies_classification_for_detected_loci(engine, panel, tmp_path):
    findings, _ = analyze(engine, panel, tmp_path, [
        ("rs12722", "1/1"),   # COL5A1 TT -> 风险
        ("rs4880", "1/1"),    # SOD2 CC -> 优势
        ("rs1815739", "1/1"),  # ACTN3 TT -> 中性（慢肌型，不是风险）
        ("rs1421085", "1/1"),  # FTO CC -> 风险（代谢）
    ], name="detected.vcf")

    assert findings["rs12722"]["status"] == STATUS_DETECTED
    assert findings["rs12722"]["classification"] == "risk"
    assert findings["rs4880"]["classification"] == "advantage"
    assert findings["rs1815739"]["classification"] == "neutral"
    assert findings["rs1421085"]["classification"] == "risk"

    # 参考型不是风险：COL5A1 CC 是"无额外升高"
    ref_findings, _ = analyze(engine, panel, tmp_path, [
        ("rs12722", "0/0"),
    ], name="reference.vcf")
    assert ref_findings["rs12722"]["genotype_class"] == "HOM_REF"
    assert ref_findings["rs12722"]["classification"] == "neutral"


def test_slow_twitch_is_neutral_not_risk(engine, panel, tmp_path):
    """产品边界：ACTN3 TT 是"耐力倾向"，不是健康风险。"""
    findings, _ = analyze(engine, panel, tmp_path, [("rs1815739", "0/0")], name="actn3-cc.vcf")
    assert findings["rs1815739"]["genotype_class"] == "HOM_REF"
    findings, _ = analyze(engine, panel, tmp_path, [("rs1815739", "1/1")], name="actn3-tt.vcf")
    actn3 = findings["rs1815739"]
    assert actn3["user_genotype"] == "TT"
    assert actn3["classification"] == "neutral"


def test_inferred_reference_keeps_panel_classification(engine, panel, tmp_path):
    """变异型 call set：缺位点 = 纯合参考，标签必须来自参考型，且永远不是风险。"""
    findings, analysis = analyze(engine, panel, tmp_path, [
        ("rs12722", "0/1"),   # 唯一的变异记录 -> 整份文件是 variant-only
    ], name="variant-only.vcf")
    assert analysis["callset_kind"] == "variant_only"

    inferred = [
        finding for finding in findings.values()
        if finding["status"] == STATUS_INFERRED_HOM_REF
    ]
    assert len(inferred) >= 20

    for finding in inferred:
        assert finding["genotype_class"] == "HOM_REF"
        assert finding["classification"] in CLASSIFICATIONS
        assert finding["classification"] != "risk", (
            f"{finding['gene']} 是推定的纯合参考，不该是风险"
        )

    # 参考型的正面标签也要保留（FTO TT = 肥胖风险较低）
    assert findings["rs1421085"]["classification"] == "advantage"


def test_unresolved_loci_are_not_tested_not_neutral(engine, panel, tmp_path):
    """all-sites/call set：位点缺失 = 未检出，必须与"测了是中性的"分开。"""
    findings, analysis = analyze(engine, panel, tmp_path, [
        # 一条 0/0 记录让整份文件不是 variant-only，因此缺失位点是 not_called
        ("rs1815739", "0/0"),
    ], name="all-sites.vcf")
    assert analysis["callset_kind"] != "variant_only"

    not_called = [
        finding for finding in findings.values()
        if finding["status"] == STATUS_NOT_CALLED
    ]
    assert len(not_called) >= 20
    for finding in not_called:
        assert finding["classification"] == CLASSIFICATION_NOT_TESTED
        assert finding["classification"] != "neutral"


def test_finding_always_carries_category_and_classification(engine, panel, tmp_path):
    """两个字段必须同时存在：分组看 category，颜色看 classification。"""
    findings, _ = analyze(engine, panel, tmp_path, [("rs1815739", "0/1")], name="both.vcf")
    for finding in findings.values():
        assert finding["category"] in panel.categories
        assert finding["classification"] in (
            CLASSIFICATIONS + (CLASSIFICATION_NOT_TESTED,)
        ), f"{finding['gene']} 的 classification 非法：{finding['classification']!r}"
