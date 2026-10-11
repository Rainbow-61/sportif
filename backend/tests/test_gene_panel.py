"""Tests for the live sport gene panel.

`GeneticAnalysisEngine` and the API service must agree on which panel is live
(see `DEFAULT_GENE_PANEL_PATH`). These tests guard that contract, so a report can
never be produced from one panel and validated against a different one, and they
catch a panel that is structurally unusable before it reaches an analysis run.
"""

import json
import os
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from genetic_analysis_engine import (  # noqa: E402
    DEFAULT_GENE_PANEL_PATH,
    GeneticAnalysisEngine,
)

PANEL_PATH = os.path.join(BACKEND_DIR, DEFAULT_GENE_PANEL_PATH)


@pytest.fixture(scope="module")
def panel():
    with open(PANEL_PATH, encoding="utf-8") as handle:
        return json.load(handle)


def test_live_panel_file_exists():
    assert os.path.isfile(PANEL_PATH), (
        f"live gene panel is missing: {DEFAULT_GENE_PANEL_PATH}"
    )


def test_engine_loads_the_live_panel_by_default(panel):
    engine = GeneticAnalysisEngine()
    assert len(engine.snps) == len(panel["snps"])
    assert engine.categories


def test_every_snp_is_resolvable(panel):
    """Each SNP needs a GRCh38 position and a category the panel declares."""
    for snp in panel["snps"]:
        label = f"{snp.get('gene')} ({snp.get('rsid')})"
        assert snp.get("gene"), f"SNP without a gene name: {snp}"
        assert snp.get("position_grch38", 0) > 0, f"{label} has no GRCh38 position"
        assert snp.get("category") in panel["categories"], (
            f"{label} uses unknown category {snp.get('category')!r}"
        )


def test_every_genotype_effect_is_interpretable(panel):
    """The engine reads phenotype and training_impact for each genotype."""
    for snp in panel["snps"]:
        effects = snp.get("genotype_effects") or {}
        assert effects, f"{snp.get('gene')} defines no genotype effects"
        for genotype, effect in effects.items():
            for field in ("phenotype", "training_impact"):
                assert effect.get(field), (
                    f"{snp.get('gene')} {genotype} is missing {field}"
                )


#: Coordinates confirmed against Ensembl (GRCh38) *and* against the GRCh38 call
#: set HG00759.hard-filtered.vcf.gz, which carries the matching REF/ALT at each
#: position.  rs1815739 is the regression case: its GRCh38 and GRCh37 fields were
#: transposed in the v1 panel, so the engine (which uses position_grch38 only)
#: never found the most important power/endurance locus.
GRCH38_GOLDEN_COORDINATES = {
    "rs1815739": ("11", 66560624),
    "rs4880": ("6", 159692840),
    "rs1800795": ("7", 22726627),
}


def test_golden_grch38_coordinates(panel):
    by_rsid = {snp["rsid"]: snp for snp in panel["snps"]}
    for rsid, (chromosome, position) in GRCH38_GOLDEN_COORDINATES.items():
        snp = by_rsid[rsid]
        assert snp["chromosome"] == chromosome, f"{rsid} chromosome"
        assert snp["position_grch38"] == position, f"{rsid} position_grch38"


def test_grch37_and_grch38_fields_are_never_identical(panel):
    """A transposed pair is the exact bug that hid ACTN3."""
    for snp in panel["snps"]:
        if snp.get("position_grch37"):
            assert snp["position_grch37"] != snp["position_grch38"], (
                f"{snp['rsid']} has identical GRCh37/GRCh38 coordinates"
            )


def test_alleles_are_plain_nucleotides_and_hom_marker_is_a_flag(panel):
    for snp in panel["snps"]:
        for field in ("ref_allele", "alt_allele"):
            allele = snp[field]
            assert allele in ("I", "D") or (
                len(allele) == 1 and allele.upper() in "ACGTN"
            ), f"{snp['rsid']} has a non-nucleotide {field}={allele!r}"
            assert "(Hom)" not in allele
        if snp.get("alt_requires_homozygous"):
            assert snp["genotype_effects"], snp["rsid"]


def test_genotype_effect_keys_are_valid_diploid_pairs(panel):
    for snp in panel["snps"]:
        ref, alt = snp["ref_allele"], snp["alt_allele"]
        expected = {ref + ref, alt + alt}
        expected.add("".join(sorted([ref, alt])) if "I" not in (ref, alt) and "D" not in (ref, alt)
                     else ref + alt)
        assert set(snp["genotype_effects"]) == expected, snp["rsid"]


def test_live_panel_reports_no_data_problems():
    from gene_panel import load_gene_panel

    panel = load_gene_panel(PANEL_PATH)
    assert panel.problems() == []
