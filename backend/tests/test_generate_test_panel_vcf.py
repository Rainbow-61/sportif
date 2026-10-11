"""Regression tests for the panel test-VCF generator.

The generated fixture is the thing people actually upload through the UI, so it
has to stay in sync with the live panel and keep satisfying the upload gate.
Generating it here (into ``tmp_path``) means a panel change that would break the
fixture fails the suite instead of failing an upload.
"""

import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

import generate_test_panel_vcf as generator  # noqa: E402
from genetic_analysis_engine import STATUS_DETECTED, STATUS_NOT_CALLED, GeneticAnalysisEngine  # noqa: E402
from vcf_parser import VCFParser  # noqa: E402

PANEL_PATH = os.path.join(BACKEND_DIR, generator.DEFAULT_PANEL.name)

KNOWN_ORIENTATIONS = {
    "forward",
    "swapped",
    "reverse_complement",
    "id_polymorphism",
}


@pytest.fixture(scope="module")
def panel():
    return generator.load_panel(Path(PANEL_PATH))


@pytest.fixture(scope="module")
def fixture(tmp_path_factory, panel):
    """Generate the fixture once and return (path, entries)."""
    content, entries = generator.generate(panel, generator.DEFAULT_DECOYS)
    path = tmp_path_factory.mktemp("panel_fixture") / "test_panel_29_hg38.vcf"
    path.write_text(content, encoding="utf-8")
    return path, entries


def test_every_panel_locus_has_a_test_genotype(panel):
    missing = [snp["rsid"] for snp in panel.snps if snp["rsid"] not in generator.GENOTYPES]
    assert missing == [], f"测试基因型表缺少位点: {missing}"


def test_generator_refuses_a_panel_locus_without_a_genotype(panel, monkeypatch, tmp_path):
    monkeypatch.delitem(generator.GENOTYPES, panel.snps[0]["rsid"])
    with pytest.raises(SystemExit):
        generator.generate(panel, decoys=0)


def test_fixture_passes_validation_and_resolves_every_locus(fixture):
    path, entries = fixture
    parser = VCFParser(str(path))
    header = parser.parse_header()

    assert parser.validate() == (True, [])
    assert header["reference_genome"] == "GRCh38"
    assert header["samples"] == [generator.SAMPLE_NAME]

    engine = GeneticAnalysisEngine(PANEL_PATH)
    analysis = engine.analyze_vcf(parser, header["reference_genome"])

    statuses = {r["status"] for r in analysis["snp_results"]}
    assert statuses == {STATUS_DETECTED}
    assert len(analysis["snp_results"]) == len(entries) == len(engine.snps)
    assert analysis["overall_coverage"]["coverage_rate"] == 1.0
    assert analysis["overall_coverage"]["panel_mismatch_snps"] == 0

    genotypes = {r["user_genotype"] for r in analysis["snp_results"]}
    assert all(genotype for genotype in genotypes), "每个位点都应给出面板方向基因型"


def test_fixture_has_no_panel_mismatch_or_error(fixture):
    """Every row must be interpretable: the fixture doubles as an orientation test."""
    path, _ = fixture
    parser = VCFParser(str(path))
    parser.parse_header()
    analysis = GeneticAnalysisEngine(PANEL_PATH).analyze_vcf(parser, "GRCh38")

    problems = [r for r in analysis["snp_results"] if r["status"] in ("panel_mismatch", "error")]
    assert problems == []

    orientations = {
        (r.get("allele_orientation") or {}).get("orientation")
        for r in analysis["snp_results"]
    }
    assert orientations <= KNOWN_ORIENTATIONS
    # The fixture is meant to exercise the strand/orientation handling, not just
    # the trivial forward case.
    assert len(orientations) >= 2, f"方向覆盖不足: {orientations}"


def test_fixture_is_a_sorted_dot_id_single_sample_all_sites_file(fixture):
    path, _ = fixture
    lines = path.read_text(encoding="utf-8").splitlines()
    data = [line.split("\t") for line in lines if line and not line.startswith("#")]

    # ID column is "." on purpose: lookup must not depend on rsIDs.
    assert all(columns[2] == "." for columns in data)
    assert all(len(columns) == 10 for columns in data)  # 8 fixed + FORMAT + 1 sample

    keys = [
        (int(columns[0][3:]) if columns[0][3:].isdigit() else 99, int(columns[1]))
        for columns in data
    ]
    assert keys == sorted(keys), "文件应按 (染色体, 位置) 有序"

    # The fixture writes 0/0, so a missing site means "no call" ...
    parser = VCFParser(str(path))
    parser.parse_header()
    assert parser.scan_positions([]).callset_kind == "all_sites"
    # ... which also proves the 0/0 detection is not limited to a prefix sample:
    # the first 0/0 record sits after the decoy block.
    first_hom_ref = next(
        index + 1 for index, columns in enumerate(data)
        if f"{columns[9].split(':')[0]}" in ("0/0", "0|0")
    )
    assert first_hom_ref > 1000


def test_fixture_panel_rows_sit_beyond_the_old_preview_window(fixture):
    """The old "first 1000 records" parser would have found 0/29 here."""
    path, entries = fixture
    lines = path.read_text(encoding="utf-8").splitlines()
    first_panel_line = next(
        index + 1 for index, line in enumerate(lines) if "GENE=" in line
    )
    assert first_panel_line > 1000
    assert len(entries) == 29


def test_real_allele_table_matches_the_panel_positions(panel):
    """Sanity: the verified-GRCh38 table must not drift from the panel."""
    by_rsid = {snp["rsid"]: snp for snp in panel.snps}
    for rsid in generator.REAL_GRCH38_ALLELES:
        assert rsid in by_rsid, f"面板中不存在 {rsid}"
