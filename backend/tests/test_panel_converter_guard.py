"""`convert_snps_to_gene_panel.py` 的守门测试。

这个脚本是面板文案混乱的源头：它把杂合基因型拼成
`"{REF表型}与{ALT表型}中间状态"` / `"混合特征：{甲}...与{乙}..."`，
并把 `interpretation` 当作 `phenotype` 的副本、把整句训练建议塞进 `recommendations`。
现在它只能输出 `待补充` 占位符，等人工按 ACTN3 模板补写。

注意：本测试**不**读取 `snps-2.xlsx`（本环境也没有该文件），只校验纯函数
`build_genotype_effects()`，因此不需要 pandas。
"""

import os
import sys

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from convert_snps_to_gene_panel import (  # noqa: E402
    PLACEHOLDER,
    build_genotype_effects,
)
from gene_panel import INTERPRETATION_PLACEHOLDER, text_contract_problems  # noqa: E402

REF_PHENO = "腰椎间盘突出风险无额外升高"
ALT_PHENO = "腰椎间盘突出易发"
REF_TRAINING = "常规核心稳定与腰背肌训练，保持动作规范"
ALT_TRAINING = "优先核心稳定（腹横肌、多裂肌）训练；减少大重量轴向负荷（深蹲、硬拉）与久坐"


def _effects():
    return build_genotype_effects("C", "A", REF_PHENO, ALT_PHENO, REF_TRAINING, ALT_TRAINING)


def test_placeholder_is_the_same_string_as_the_panel_contract():
    assert PLACEHOLDER == INTERPRETATION_PLACEHOLDER


def test_heterozygous_entry_is_never_assembled_from_the_two_homozygotes():
    effects = _effects()
    het = effects["AC"]

    assert het["interpretation"] == PLACEHOLDER
    assert het["phenotype"] == PLACEHOLDER
    assert het["training_impact"] == PLACEHOLDER
    assert het["recommendations"] == []


def test_homozygous_entries_keep_the_spreadsheet_values():
    """占位符不能把总表已有的信息吃掉（否则转换等于丢数据）。"""
    effects = _effects()

    assert effects["CC"]["phenotype"] == REF_PHENO
    assert effects["CC"]["training_impact"] == REF_TRAINING
    assert effects["AA"]["phenotype"] == ALT_PHENO
    assert effects["AA"]["training_impact"] == ALT_TRAINING


def test_recommendations_are_left_empty_instead_of_copying_a_whole_sentence():
    """`recommendations` 是"2-3 条动作短语"，句子不能整句塞进去。"""
    effects = _effects()
    for genotype, effect in effects.items():
        assert effect["recommendations"] == [], genotype


def test_generated_effects_carry_no_machine_assembly_markers():
    effects = _effects()
    for genotype, effect in effects.items():
        for field in ("interpretation", "phenotype", "training_impact"):
            value = effect[field]
            for marker in ("中间状态", "混合特征", "表现提升", "...", "…"):
                assert marker not in value, f"{genotype}.{field} 残留 {marker!r}"


def test_generated_locus_passes_the_panel_contract_except_missing_text():
    """转换产物仍应满足面板契约的"结构"部分（文案缺失会由占位符说明）。

    `interpretation` 缺机制文案不算问题（就是 `待补充`），但**不允许**出现
    "解读与结论一字不差"这类形状问题——所以这里用同一套守门函数，
    只把"占位符数量"当作预期差异排除掉。
    """
    snp = {
        "rsid": "rs4148941",
        "gene": "CHST3",
        "ref_allele": "C",
        "alt_allele": "A",
        "genotype_effects": _effects(),
    }
    problems = text_contract_problems(snp)

    # 纯合条目的 training_impact 是整句、recommendations 为空 → 这里会有"建议为空"的
    # 提示，那是**故意的**（等人工拆成动作短语）。除此之外不应有形状问题。
    shape_problems = [item for item in problems if "必须是 1-3 条短项" not in item]
    assert shape_problems == [], shape_problems
