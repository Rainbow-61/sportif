"""Genotype classification tests - the membership table from genes.md §4-§7.

These cases come straight out of ``genes.md``: the parser used to map any
non-zero allele index onto a single panel ALT and to treat ``0/.`` as a
heterozygous call, so every row below is a regression guard.
"""

import os
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from genotype_classifier import (  # noqa: E402
    HAPLOID,
    HET,
    HOM_ALT,
    HOM_REF,
    MISSING,
    ORIENTATION_FORWARD,
    ORIENTATION_MISMATCH,
    ORIENTATION_REVERSE,
    ORIENTATION_SWAPPED,
    PARTIAL_MISSING,
    classify_genotype,
    genotype_key_from_alleles,
    infer_from_info,
    resolve_alleles,
    resolve_orientation,
    sort_genotype,
)


@pytest.mark.parametrize(
    "gt_raw,expected",
    [
        # genes.md §4.1 membership table.
        ("0/0", HOM_REF),
        ("0|0", HOM_REF),
        ("0/1", HET),
        ("1/0", HET),
        ("1/1", HOM_ALT),
        ("1|1", HOM_ALT),
        ("1/2", HET),
        ("0/2", HET),
        ("2/2", HOM_ALT),
        ("./.", MISSING),
        (".|.", MISSING),
        (".", MISSING),
        ("./1", PARTIAL_MISSING),
        ("0/.", PARTIAL_MISSING),
        ("1/.", PARTIAL_MISSING),
        # genes.md §7 edge cases.
        ("1", HAPLOID),
        ("0", HAPLOID),
        ("0/0/1", HET),
        ("1/1/1", HOM_ALT),
        ("0/0/0", HOM_REF),
        # Defensive: unusable GT is never a confident call.
        (None, MISSING),
        ("", MISSING),
        ("x/y", MISSING),
    ],
)
def test_genotype_classification(gt_raw, expected):
    call = classify_genotype(gt_raw)
    assert call.genotype_class == expected
    assert call.gt_raw == gt_raw


def test_hom_and_het_flags_follow_genes_md():
    assert classify_genotype("0/0").is_hom
    assert classify_genotype("1/1").is_hom
    assert not classify_genotype("0/1").is_hom
    assert classify_genotype("0/1").is_het
    assert classify_genotype("1/2").is_het
    assert classify_genotype("1").genotype_class == HAPLOID
    assert not classify_genotype("1").is_hom
    assert not classify_genotype("1").is_het


def test_duplicate_alleles_are_collapsed_before_deciding():
    # genes.md §4.2 "先去除重复等位基因".
    assert classify_genotype("1/1").distinct_indices == (1,)
    assert classify_genotype("1/2").distinct_indices == (1, 2)
    assert classify_genotype("2/1").genotype_class == HET


def test_partial_missing_is_not_a_heterozygous_call():
    call = classify_genotype("0/.")
    assert call.genotype_class == PARTIAL_MISSING
    assert not call.is_het
    assert not call.is_hom
    assert not call.carries_variant


def test_partial_missing_flag_does_not_leak_into_determinate_calls():
    assert not classify_genotype("0/1").is_partial_missing
    assert classify_genotype("./.").is_missing


def test_resolve_alleles_maps_indices_onto_record_alleles():
    assert resolve_alleles((0, 1), "C", ["T"]) == ["C", "T"]
    assert resolve_alleles((1, 1), "C", ["T"]) == ["T", "T"]
    assert resolve_alleles((0, 2), "A", ["C", "G"]) == ["A", "G"]
    assert resolve_alleles((0, None), "A", ["C"]) == ["A", None]
    # 3 does not exist in a two-allele record.
    assert resolve_alleles((0, 3), "A", ["C"]) is None


def test_genotype_key_is_order_insensitive():
    # 面板键一律按碱基排序，因此 C/T 与 T/C 落在同一个键上。
    assert sort_genotype("T", "C") == "CT"
    assert sort_genotype("C", "T") == "CT"
    assert genotype_key_from_alleles(["C", "T"]) == "CT"
    assert genotype_key_from_alleles(["T", "C"]) == "CT"
    assert genotype_key_from_alleles(["C"]) is None


@pytest.mark.parametrize(
    "ac,an,expected",
    [
        ([0], 2, HOM_REF),
        ([2], 2, HOM_ALT),
        ([1], 2, HET),
        ([1, 1], 2, HET),  # compound heterozygous
        ([0, 2], 2, HOM_ALT),
        ([0], 0, None),
        (None, 2, None),
    ],
)
def test_info_inference(ac, an, expected):
    inferred = infer_from_info(ac, an)
    if expected is None:
        assert inferred is None
    else:
        assert inferred[0] == expected


class TestAlleleOrientation:
    """The panel mixes strands; only compatible relations may be interpreted."""

    def test_forward(self):
        orientation = resolve_orientation("C", "T", "C", "T")
        assert orientation.orientation == ORIENTATION_FORWARD
        assert orientation.translate("T") == "T"

    def test_swapped_ref_alt(self):
        orientation = resolve_orientation("T", "C", "C", "T")
        assert orientation.orientation == ORIENTATION_SWAPPED
        assert orientation.translate("T") == "T"

    def test_reverse_complement(self):
        # Panel SOD2 T/C, GRCh38 record A/G (same variant, opposite strand).
        orientation = resolve_orientation("T", "C", "A", "G")
        assert orientation.orientation == ORIENTATION_REVERSE
        assert orientation.translate("G") == "C"
        assert orientation.translate("A") == "T"

    def test_mismatch_is_rejected(self):
        # A/G vs C/T is a *complement*, so it must NOT be reported as a
        # mismatch; A/C vs C/T shares no consistent relation at all.
        orientation = resolve_orientation("A", "C", "C", "T")
        assert orientation.orientation == ORIENTATION_MISMATCH
        assert not orientation.is_compatible

    def test_complement_is_not_a_mismatch(self):
        assert resolve_orientation("A", "G", "C", "T").orientation == ORIENTATION_REVERSE

    def test_non_nucleotide_panel_allele_is_a_mismatch(self):
        """面板写成非碱基等位基因时，普通一致性校验会直接判为不一致。

        若给非碱基等位基因开豁免（跳过 REF/ALT 校验并标成 compatible），
        一个面板写错的位点会一路走到"面板未定义基因型"才失败；
        在**方向判定这一步**就拒绝，错误信息更准确（面板与记录不一致，而不是面板缺基因型）。

        注：``("I", "D", "I", "D")`` 这种字面相同的组合仍会判 forward —— 那不代表支持
        非碱基位点，只是两个字符串相等；面板侧由 ``GenePanel.problems()`` 拦截
        （见 ``test_gene_panel.py``）。
        """
        orientation = resolve_orientation("I", "D", "A", "G")
        assert orientation.orientation == ORIENTATION_MISMATCH
        assert not orientation.is_compatible
