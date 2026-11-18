"""文案字段契约（ACTN3 模板）的守门测试。

背景：`gene_panel_v3.json` 的 `genotype_effects` 文案曾被
`convert_snps_to_gene_panel.py` 批量拼装，症状全都"看起来像正常文案"：

* 杂合条目一律是 `"{REF表型}与{ALT表型}中间状态"` +
  `"混合特征：{甲}...与{乙}..."`（带省略号的残句，还会串味，
  例如 VEGFA 的有氧建议里挂着"注意落地与变向控制以保护膝关节"）；
* `interpretation` 被整列复制成 `phenotype` —— 详情页"解读"与①"一句话结论"一字不差；
* `recommendations` 被填成 `training_impact` 的整句拷贝（`genes.html` 渲染成
  "建议：<一整句>"）；
* `"表现提升"` 被追加到 `interpretation` 尾部，连风险位点也没放过
  （SMOC1 GG 曾写成"骨密度降低倾向，骨质疏松易发，表现提升"）。

契约全文见 `backend/GENETIC_ANALYSIS_LOGIC.md` 的「文案字段契约」，
实现见 `gene_panel.text_contract_problems()`。
"""

import json
import os
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from gene_panel import (  # noqa: E402
    INTERPRETATION_PLACEHOLDER,
    normalize_snp,
    text_contract_problems,
)
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH  # noqa: E402
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2  # noqa: E402

PANEL_PATH = os.path.join(BACKEND_DIR, DEFAULT_GENE_PANEL_PATH)

#: 关键词分支里"中性"的那一档：`_score_result()` 在没有命中任何关键词时给 2.5。
NEUTRAL_SCORE = 2.5

#: 雷达图关键词分支的快照（只列**不是**中性 2.5 的条目）。
#:
#: `phenotype` 不只是文案：`genetic_analysis_service_v2._score_result()` 按关键词
#: （power: 快肌/爆发/慢肌/平衡；endurance: 耐力/平衡；recovery: 优秀/较强/良好/较弱/不足/较慢）
#: 决定 0-5 有利度。改文案时顺手删掉一个关键词，就会**静默**改掉用户看到的雷达图分数。
#: 这张表把当前结果钉住：要改分数就必须同时改这里，改不动就说明是误伤。
KEYWORD_SCORE_SNAPSHOT = {
    "ACTN3 CC": 4.0,   # 快肌/爆发
    "ACTN3 TT": 2.0,   # 慢肌
    "ACTN3 CT": 2.0,   # "快慢肌纤维平衡" 里含"慢肌" —— 先命中慢肌，这是既有行为
    "HIF1A CC": 4.0,
    "HIF1A TT": 4.0,
    "HIF1A CT": 4.0,
    "AMPD1 CC": 4.0,   # 表型层改写后命中"耐力"（旧文案是分子层的"AMPD1酶活性正常"→2.5）
    "VEGFA GG": 4.0,
    "VEGFA CC": 4.0,
    "VEGFA CG": 4.0,
    "PPARD TT": 4.0,
    "PPARD CC": 4.0,
    "PPARD CT": 4.0,
    "MYBPC3 GG": 4.0,
    "PPARA GG": 4.0,
    "PPARA CG": 4.0,
    "PPARGC1A AA": 4.0,
    "PPARGC1A AG": 4.0,
    "SOD2 CC": 4.0,    # 优秀
    "IL6 GG": 4.0,     # 较强
}

#: 关键词分支只作用于这三类；其余类别按 genotype_class 或固定值评分，与文案无关。
KEYWORD_CATEGORIES = ("power", "endurance", "recovery")


@pytest.fixture(scope="module")
def panel():
    with open(PANEL_PATH, encoding="utf-8") as handle:
        return json.load(handle)


def _score_genotype(snp, genotype):
    """用生产代码 `_score_result()` 算该基因型的关键词分支（置信度取 1.0）。"""
    effect = snp["genotype_effects"][genotype]
    ref, alt = snp["ref_allele"], snp["alt_allele"]
    if genotype == ref + ref:
        genotype_class = "HOM_REF"
    elif genotype == alt + alt:
        genotype_class = "HOM_ALT"
    else:
        genotype_class = "HET"
    return GeneticAnalysisServiceV2._score_result({
        "category": snp["category"],
        "genotype_class": genotype_class,
        "phenotype_conclusion": effect["phenotype"],
        "confidence_score": 1.0,
    })


def test_live_panel_satisfies_the_text_contract(panel):
    problems = []
    for snp in panel["snps"]:
        problems.extend(text_contract_problems(snp))
    assert problems == [], "面板文案不符合 ACTN3 模板契约：\n  " + "\n  ".join(problems)


def test_contract_gate_catches_the_old_machine_text():
    """守门测试必须能失败：喂进改写前的真实形状，要逐条报出来。"""
    legacy_snp = {
        "rsid": "rs4148941",
        "gene": "CHST3",
        "ref_allele": "C",
        "alt_allele": "A",
        "genotype_effects": {
            "CC": {
                "phenotype": "腰椎间盘突出风险无额外升高",
                "training_impact": "常规核心稳定与腰背肌训练，保持动作规范",
                "recommendations": ["常规核心稳定与腰背肌训练，保持动作规范"],
                "interpretation": "腰椎间盘突出风险无额外升高",
            },
            "AC": {
                "phenotype": "腰椎间盘突出风险无额外升高",
                "training_impact": "混合特征：常规核心稳定与腰背肌训练...与优先核心稳定...",
                "recommendations": ["常规核心稳定与腰背肌训练...", "优先核心稳定（腹横肌、多裂肌）训练；减少大重量轴向负荷（深蹲、硬拉）与久坐，负荷循序渐进..."],
                "interpretation": "腰椎间盘突出风险无额外升高与腰椎间盘突出易发中间状态",
            },
            "AA": {
                "phenotype": "腰椎间盘突出易发",
                "training_impact": "优先核心稳定（腹横肌、多裂肌）训练；减少大重量轴向负荷（深蹲、硬拉）与久坐，负荷循序渐进",
                "recommendations": ["优先核心稳定（腹横肌、多裂肌）训练；减少大重量轴向负荷（深蹲、硬拉）与久坐，负荷循序渐进"],
                "interpretation": "腰椎间盘突出易发，需要注意",
            },
        },
    }

    problems = text_contract_problems(legacy_snp)
    joined = "\n".join(problems)

    assert any("中间状态" in item for item in problems), joined
    assert any("混合特征" in item for item in problems), joined
    assert any("逐字相同" in item for item in problems), joined
    assert any("整句拷贝" in item for item in problems), joined
    assert any("过长" in item for item in problems), joined


def test_contract_gate_catches_appended_marketing_words():
    """改写前的 `interpretation` 尾部被追加过"表现提升"（连风险位点也有）。"""
    snp = {
        "rsid": "rs227425",
        "gene": "SMOC1",
        "ref_allele": "T",
        "alt_allele": "G",
        "genotype_effects": {
            "GG": {
                "interpretation": "骨密度降低倾向，骨质疏松易发，表现提升",
                "phenotype": "骨密度降低倾向，骨质疏松易发",
                "training_impact": "增加负重与抗阻训练",
                "recommendations": ["增加负重与抗阻训练"],
            }
        },
    }
    problems = text_contract_problems(snp)
    assert any("表现提升" in item for item in problems), problems


def test_placeholder_spelling_is_exactly_one_way():
    """机制层未补齐时只允许 `待补充` 一种写法，便于全库搜索。"""
    base = {
        "rsid": "rs1",
        "gene": "GENE1",
        "ref_allele": "C",
        "alt_allele": "T",
        "genotype_effects": {
            "CT": {
                "interpretation": "待补",
                "phenotype": "某表型中等",
                "training_impact": "常规训练安排",
                "recommendations": ["常规训练"],
            }
        },
    }
    assert any("占位符写法不统一" in item for item in text_contract_problems(base))

    base["genotype_effects"]["CT"]["interpretation"] = INTERPRETATION_PLACEHOLDER
    assert text_contract_problems(base) == []

    # 三层都是占位符（未补写）不算"逐字复述"——那是待办，不是症状
    base["genotype_effects"]["CT"].update({
        "phenotype": INTERPRETATION_PLACEHOLDER,
        "training_impact": INTERPRETATION_PLACEHOLDER,
        "recommendations": [],
    })
    problems = text_contract_problems(base)
    assert [item for item in problems if "逐字相同" in item] == []


def test_interpretation_and_phenotype_are_two_different_layers(panel):
    """逐字相同的 `interpretation`/`phenotype` 是这次要修的原始症状，不得回归。"""
    offenders = []
    for snp in panel["snps"]:
        for genotype, effect in snp["genotype_effects"].items():
            if effect["interpretation"] == effect["phenotype"]:
                offenders.append(f"{snp['gene']} {genotype}")
    assert offenders == [], f"解读与一句话结论重复：{offenders}"


def test_hom_loci_carrier_entries_are_kept_and_idempotent(panel):
    """`(Hom)` 位点的杂合条目：手写正文**保留**，但两个安全标志必须被强制。

    这一段是踩过两次的坑：加载器以前会整段重写携带者条目（换成参考型文案 + 自动
    `note`），于是面板里手改的四行是**死文字** —— `note` 末尾少一个「（Hom）」就被静默
    覆盖，改的人看不到任何反馈。现在 `_normalize_genotype_effects()` 保留手写正文，
    只强制 `effect_applies=False` / `carrier=True`，所以这里守的是：

    ① 归一化幂等（跑 `normalize_gene_panel.py` 不会改写文件）；
    ② 携带者不会冒充 ALT 纯合型（`effect_applies` / `carrier`）。
    """
    checked = 0
    for snp in panel["snps"]:
        if not snp.get("alt_requires_homozygous"):
            continue
        checked += 1
        het = "".join(sorted([snp["ref_allele"], snp["alt_allele"]]))
        effect = snp["genotype_effects"][het]
        assert effect == normalize_snp(snp)["genotype_effects"][het], (
            f"{snp['gene']} {het} 归一化后发生了变化（跑一次 normalize_gene_panel.py 就会改写）"
        )
        assert effect["effect_applies"] is False
        assert effect["carrier"] is True
        assert effect["phenotype"] != snp["genotype_effects"][snp["alt_allele"] * 2]["phenotype"]
    assert checked == 4, f"带 (Hom) 标记的位点应为 4 个，实际 {checked} 个"


def test_hand_written_carrier_text_survives_normalization():
    """回归：手写的携带者正文（含自定义 `note`）不得被加载器覆盖成参考型文案。"""
    snp = {
        "rsid": "rs970547",
        "gene": "COL12A1",
        "ref_allele": "G",
        "alt_allele": "A",
        "alt_requires_homozygous": True,
        "genotype_effects": {
            "GG": {
                "interpretation": "成纤维细胞增殖能力正常",
                "phenotype": "ACL损伤风险无额外升高",
                "training_impact": "常规力量训练",
                "recommendations": ["常规力量训练"],
            },
            "AA": {
                "interpretation": "成纤维细胞增殖、迁移和存活受损",
                "phenotype": "ACL损伤易发",
                "training_impact": "强化腘绳肌与臀肌",
                "recommendations": ["强化腘绳肌与臀肌"],
            },
            "AG": {
                "interpretation": "成纤维细胞增殖能力正常",
                "phenotype": "ACL损伤风险无额外升高",
                "training_impact": "常规力量训练",
                "recommendations": ["常规力量训练"],
                "effect_applies": False,
                "carrier": True,
                "note": "手写的说明（故意不带「（Hom）」后缀）",
            },
        },
    }

    normalized = normalize_snp(snp)["genotype_effects"]["AG"]

    assert normalized["note"] == "手写的说明（故意不带「（Hom）」后缀）"
    assert normalized["interpretation"] == "成纤维细胞增殖能力正常"
    assert normalized["effect_applies"] is False
    assert normalized["carrier"] is True
    # 幂等：再归一化一次结果不变
    assert normalize_snp(normalize_snp(snp))["genotype_effects"]["AG"] == normalized


def test_carrier_must_not_copy_the_alt_phenotype():
    """携带者把 ALT 的结论抄过来是最容易犯的错，必须被守门抓住。"""
    snp = {
        "rsid": "rs679620",
        "gene": "MMP3",
        "ref_allele": "C",
        "alt_allele": "T",
        "alt_requires_homozygous": True,
        "genotype_effects": {
            "CC": {"phenotype": "软组织损伤风险无额外升高", "interpretation": "待补充",
                   "training_impact": "常规训练", "recommendations": ["常规训练"]},
            "TT": {"phenotype": "韧带损伤风险较高", "interpretation": "待补充",
                   "training_impact": "延长热身", "recommendations": ["延长热身"]},
            "CT": {"phenotype": "韧带损伤风险较高", "interpretation": "待补充",
                   "training_impact": "常规训练", "recommendations": ["常规训练"],
                   "effect_applies": False, "carrier": True, "note": "x"},
        },
    }
    problems = text_contract_problems(snp)
    assert any("不能写在携带者身上" in item for item in problems), problems


def test_phenotype_keyword_scores_do_not_drift(panel):
    """`phenotype` 的关键词就是雷达图分数：快照之外的位点必须仍是中性 2.5。"""
    actual = {}
    for snp in panel["snps"]:
        if snp["category"] not in KEYWORD_CATEGORIES:
            continue
        for genotype, effect in snp["genotype_effects"].items():
            # 携带者条目（`(Hom)` 位点的杂合）不参与评分，其表型只是参考型文案的镜像
            if effect.get("effect_applies", True) is False:
                continue
            score = _score_genotype(snp, genotype)
            if score != NEUTRAL_SCORE:
                actual[f"{snp['gene']} {genotype}"] = score

    assert actual == KEYWORD_SCORE_SNAPSHOT, (
        "关键词分支与快照不一致（会静默改变用户看到的雷达图分数）："
        f"\n  新增/变化：{ {k: v for k, v in actual.items() if KEYWORD_SCORE_SNAPSHOT.get(k) != v} }"
        f"\n  消失：{sorted(set(KEYWORD_SCORE_SNAPSHOT) - set(actual))}"
    )
