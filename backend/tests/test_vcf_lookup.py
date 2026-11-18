"""Lookup regression tests for real whole-genome call sets.

Every test in this file targets a specific defect from the audit of the uploaded
``HG00759.hard-filtered.vcf.gz``:

* the parser kept only the first 1000 records, so a panel site on ``chr11`` was
  invisible and every upload reported 0/28 coverage;
* lookup by rsID found nothing because GATK/GIAB hard-filtered call sets write
  ``.`` in the ID column;
* variant-only call sets omit homozygous-reference sites, which used to be
  reported as "missing" (i.e. a data-quality failure) instead of a reference
  genotype;
* panel alleles are written on mixed strands, and an incompatible panel row must
  be refused rather than silently interpreted.
"""

import gzip
import json
import os
import sys

import pytest

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from gene_panel import load_gene_panel  # noqa: E402
from genetic_analysis_engine import (  # noqa: E402
    STATUS_DETECTED,
    STATUS_INFERRED_HOM_REF,
    STATUS_NOT_CALLED,
    STATUS_PANEL_MISMATCH,
    GeneticAnalysisEngine,
    ReferenceGenomeError,
)
from vcf_parser import VCFParser, VCFQualityChecker  # noqa: E402

PANEL_PATH = os.path.join(BACKEND_DIR, "gene_panel_v3.json")

HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr1,length=248956422>
##contig=<ID=chr11,length=135086622>
##contig=<ID=chr20,length=64444167>
##INFO=<ID=AC,Number=A,Type=Integer,Description="Allele count">
##INFO=<ID=AN,Number=1,Type=Integer,Description="Allele number">
##INFO=<ID=DP,Number=1,Type=Integer,Description="Depth">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG00759
"""

#: The real GRCh38 ACTN3 R577X record seen in HG00759.hard-filtered.vcf.gz.
ACTN3_RECORD = "chr11\t66560624\t.\tC\tT\t164.34\tPASS\tAC=2;AN=2;DP=39\tGT:GQ\t1/1:114"

#: Enough padding to push the ACTN3 record past the old 1000-record preview.
PADDING_RECORDS = 1400


def build_vcf(target_line: int = PADDING_RECORDS, extra_lines=(), sample: bool = True) -> str:
    """Build a chr-prefixed, ID-less VCF with the target at ``target_line``."""
    lines = [HEADER]
    if not sample:
        lines[0] = HEADER.replace("\tFORMAT\tHG00759", "")
    written = 0
    for index in range(1, 200000):
        if written == target_line:
            break
        if sample:
            lines.append(
                f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60"
            )
        else:
            lines.append(f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20")
        written += 1
    lines.extend(extra_lines)
    lines.append(ACTN3_RECORD if sample else ACTN3_RECORD.rsplit("\t", 2)[0])
    return "\n".join(lines) + "\n"


@pytest.fixture(scope="module")
def engine():
    return GeneticAnalysisEngine(PANEL_PATH)


@pytest.fixture
def long_vcf(tmp_path):
    path = tmp_path / "long.vcf"
    path.write_text(build_vcf(), encoding="utf-8")
    return str(path)


def test_target_beyond_the_old_preview_window_is_found(long_vcf, engine):
    """The 1000-record preview must not limit analysis lookups."""
    parser = VCFParser(long_vcf)
    preview = parser.parse(preview_limit=1000)

    assert preview["preview_records"] == 1000
    # This is exactly what used to make every whole-genome upload fail: the
    # preview does not contain the panel position.
    assert parser.get_genotype_at_position("11", 66560624) is None

    index = parser.scan_positions([("11", 66560624)])
    record = index.get("11", 66560624)
    assert record is not None
    assert record.gt_raw == "1/1"
    assert record.rsid is None  # ID column is ".", lookup must not need rsIDs
    assert index.total_records > 1000


def test_analysis_finds_panel_site_beyond_line_1000(long_vcf, engine):
    parser = VCFParser(long_vcf)
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")

    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    actn3 = by_rsid["rs1815739"]
    assert actn3["status"] == STATUS_DETECTED
    assert actn3["user_genotype"] == "TT"  # panel orientation (ref C / alt T)
    assert actn3["vcf_genotype"] == "T/T"
    assert actn3["position"] == 66560624
    assert analysis["callset_kind"] == "variant_only"
    assert analysis["overall_coverage"]["detected_snps"] == 1


def test_gzipped_input_is_detected_by_content(tmp_path, engine):
    plain = build_vcf()
    path = tmp_path / "long.vcf.gz"
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        handle.write(plain)

    parser = VCFParser(str(path))
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")
    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    assert by_rsid["rs1815739"]["status"] == STATUS_DETECTED


def test_variant_only_callset_reports_inferred_hom_ref(long_vcf, engine):
    """Absent sites in a 0/0-free call set are reference, not "missing"."""
    parser = VCFParser(long_vcf)
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")

    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    col5a1 = by_rsid["rs12722"]
    assert col5a1["status"] == STATUS_INFERRED_HOM_REF
    assert col5a1["user_genotype"] == "CC"  # panel ref allele
    # 夹具只写入 ACTN3 一条记录，其余面板位点按纯合参考推定：28 - 1 = 27
    assert analyze_status_counts(analysis)[STATUS_INFERRED_HOM_REF] == 27

    coverage = analysis["overall_coverage"]
    assert coverage["resolved_snps"] == 28
    assert coverage["coverage_rate"] == 1.0


def analyze_status_counts(analysis):
    counts = {}
    for result in analysis["snp_results"]:
        counts[result["status"]] = counts.get(result["status"], 0) + 1
    return counts


def test_all_sites_callset_does_not_infer_reference(tmp_path, engine):
    """When the call set writes 0/0, a missing site means "no call"."""
    extra = [
        "chr1\t200000\t.\tA\tG\t30\tPASS\tAC=0;AN=2;DP=15\tGT:GQ\t0/0:40",
    ]
    path = tmp_path / "all_sites.vcf"
    path.write_text(build_vcf(target_line=20, extra_lines=extra), encoding="utf-8")

    parser = VCFParser(str(path))
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")

    assert analysis["callset_kind"] == "all_sites"
    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    assert by_rsid["rs12722"]["status"] == STATUS_NOT_CALLED
    assert by_rsid["rs1815739"]["status"] == STATUS_DETECTED


def test_hom_ref_call_written_late_is_still_detected(tmp_path, engine):
    """A ``0/0`` record beyond the first 200 lines must still be noticed.

    The call-set kind used to be decided by sampling the leading records, so a
    file that writes decoy/other records first and its homozygous-reference
    calls later was mislabelled ``variant_only`` - and then an absent panel site
    was reported as an inferred reference genotype instead of a no-call.
    """
    lines = [HEADER]
    for index in range(300):  # all 0/1, so the old sampler saw no 0/0 at all
        lines.append(
            f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60"
        )
    lines.append("chr1\t50000\t.\tA\tG\t30\tPASS\tAC=0;AN=2;DP=15\tGT:GQ\t0/0:40")
    lines.append(ACTN3_RECORD)

    path = tmp_path / "late_hom_ref.vcf"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    parser = VCFParser(str(path))
    parser.parse_header()
    index = parser.scan_positions([("1", 50000)])
    assert index.callset_kind == "all_sites"

    analysis = engine.analyze_vcf(parser, "GRCh38")
    assert analysis["callset_kind"] == "all_sites"
    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    assert by_rsid["rs1815739"]["status"] == STATUS_DETECTED
    assert by_rsid["rs12722"]["status"] == STATUS_NOT_CALLED


def test_phased_hom_ref_is_detected(tmp_path, engine):
    """``0|0`` (phased) counts as a written homozygous-reference call too."""
    lines = [HEADER]
    for index in range(300):
        lines.append(
            f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0|1:60"
        )
    lines.append("chr1\t50000\t.\tA\tG\t30\tPASS\tAC=0;AN=2;DP=15\tGT:GQ\t0|0:40")
    lines.append(ACTN3_RECORD.replace("1/1:114", "1|1:114"))

    path = tmp_path / "phased.vcf"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    parser = VCFParser(str(path))
    parser.parse_header()
    assert parser.scan_positions([("1", 50000)]).callset_kind == "all_sites"


def test_sites_only_vcf_uses_info_ac_an(tmp_path, engine):
    """genes.md §5: without GT, fall back to AC/AN."""
    path = tmp_path / "sites_only.vcf"
    path.write_text(build_vcf(target_line=10, sample=False), encoding="utf-8")

    parser = VCFParser(str(path))
    parser.parse_header()
    assert parser.samples == []
    analysis = engine.analyze_vcf(parser, "GRCh38")

    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    actn3 = by_rsid["rs1815739"]
    assert actn3["status"] == STATUS_DETECTED
    assert actn3["genotype_source"] == "INFO_INFERRED"
    assert actn3["user_genotype"] == "TT"  # AC=2, AN=2


def test_grch37_input_is_rejected(tmp_path):
    path = tmp_path / "grch37.vcf"
    path.write_text(
        build_vcf().replace("##reference=GRCh38", "##reference=GRCh37, assembly hg19"),
        encoding="utf-8",
    )
    engine = GeneticAnalysisEngine(PANEL_PATH)
    parser = VCFParser(str(path))
    parser.parse_header()
    assert parser.reference_genome == "GRCh37"
    with pytest.raises(ReferenceGenomeError):
        engine.analyze_vcf(parser, "GRCh37")


def test_build_is_detected_from_contig_lengths(tmp_path):
    """No ##reference line: GRCh38 contig lengths must still identify the build."""
    text = build_vcf(target_line=5).replace("##reference=GRCh38\n", "")
    path = tmp_path / "no_reference_header.vcf"
    path.write_text(text, encoding="utf-8")
    parser = VCFParser(str(path))
    parser.parse_header()
    assert parser.reference_genome == "GRCh38"


def test_reverse_complement_panel_entry_is_interpreted(tmp_path, engine):
    """SOD2 rs4880: panel writes T/C, GRCh38 carries A/G."""
    path = tmp_path / "sod2.vcf"
    path.write_text(
        build_vcf(
            target_line=3,
            extra_lines=["chr6\t159692840\t.\tA\tG\t161\tPASS\tAC=2;AN=2;DP=38\tGT:GQ\t1/1:111"],
        ),
        encoding="utf-8",
    )
    parser = VCFParser(str(path))
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")

    by_rsid = {result["rsid"]: result for result in analysis["snp_results"]}
    sod2 = by_rsid["rs4880"]
    assert sod2["status"] == STATUS_DETECTED
    assert sod2["allele_orientation"]["orientation"] == "reverse_complement"
    assert sod2["vcf_genotype"] == "G/G"
    assert sod2["user_genotype"] == "CC"  # panel orientation


def test_incompatible_panel_entry_is_refused(tmp_path):
    """A wrong panel row must produce panel_mismatch, never a silent genotype."""
    panel = json.load(open(PANEL_PATH, encoding="utf-8"))
    for snp in panel["snps"]:
        if snp["rsid"] == "rs1815739":
            # Same position, alleles that are neither equal, swapped nor the
            # reverse complement of the record (chr11:66560624 C>T).
            snp["ref_allele"] = "A"
            snp["alt_allele"] = "C"
            snp["genotype_effects"] = {
                "AA": {"phenotype": "p", "interpretation": "i", "training_impact": "t", "recommendations": []},
                "AC": {"phenotype": "p", "interpretation": "i", "training_impact": "t", "recommendations": []},
                "CC": {"phenotype": "p", "interpretation": "i", "training_impact": "t", "recommendations": []},
            }
    panel_path = tmp_path / "bad_panel.json"
    panel_path.write_text(json.dumps(panel, ensure_ascii=False), encoding="utf-8")

    vcf_path = tmp_path / "one.vcf"
    vcf_path.write_text(build_vcf(target_line=1), encoding="utf-8")

    engine = GeneticAnalysisEngine(str(panel_path))
    parser = VCFParser(str(vcf_path))
    parser.parse_header()
    analysis = engine.analyze_vcf(parser, "GRCh38")

    actn3 = next(r for r in analysis["snp_results"] if r["rsid"] == "rs1815739")
    assert actn3["status"] == STATUS_PANEL_MISMATCH
    assert actn3["user_genotype"] is None
    assert actn3["effect_applies"] is False


def test_quality_checker_works_without_rsids(long_vcf, engine):
    """Upload-time coverage must not depend on the ID column."""
    parser = VCFParser(long_vcf)
    parser.parse_header()
    checker = VCFQualityChecker(parser, engine.panel.snps, panel=engine.panel)
    report = checker.assess_quality()

    assert report["total_targets"] == 28
    assert report["covered_targets"] == 1
    assert report["inferred_hom_ref_targets"] == 27
    assert report["resolved_targets"] == 28
    assert report["coverage_rate"] == 1.0
    assert report["missing_snps"] == []
    assert report["is_sufficient"] is True


def test_hom_marker_allele_is_normalized(engine):
    """``ALT(Hom)`` must not leak into genotype keys or rule matching."""
    col12a1 = next(snp for snp in engine.snps if snp["rsid"] == "rs970547")
    assert col12a1["alt_allele"] == "A"
    assert col12a1["alt_requires_homozygous"] is True
    assert set(col12a1["genotype_effects"]) == {"GG", "AG", "AA"}
    # The heterozygous carrier must not inherit the ALT phenotype.
    assert col12a1["genotype_effects"]["AG"]["effect_applies"] is False
    # And the training rule for MMP3 must now be reachable: the panel key is a
    # plain nucleotide pair instead of "T(Hom)T(Hom)".
    mmp3 = next(snp for snp in engine.snps if snp["rsid"] == "rs679620")
    assert set(mmp3["genotype_effects"]) == {"CC", "CT", "TT"}


def test_normalize_snp_strips_the_hom_marker():
    """Normalisation is idempotent and works on raw spreadsheet values."""
    from gene_panel import normalize_snp

    raw = {
        "rsid": "rsX",
        "gene": "GENE",
        "chromosome": "chr6",
        "position_grch38": 100,
        "position_grch37": 0,
        "ref_allele": "G",
        "alt_allele": "A(Hom)",
        "genotype_effects": {
            "GG": {"phenotype": "ref", "interpretation": "ref", "training_impact": "ref",
                   "recommendations": ["r"]},
            "A(Hom)G": {"phenotype": "mid", "interpretation": "mid", "training_impact": "mid",
                        "recommendations": ["m"]},
            "A(Hom)A(Hom)": {"phenotype": "alt", "interpretation": "alt", "training_impact": "alt",
                             "recommendations": ["a"]},
        },
    }
    normalized = normalize_snp(raw)

    assert normalized["chromosome"] == "6"
    assert normalized["ref_allele"] == "G"
    assert normalized["alt_allele"] == "A"
    assert normalized["alt_allele_raw"] == "A(Hom)"
    assert normalized["alt_requires_homozygous"] is True
    assert normalized["genotype_effects"]["AA"]["phenotype"] == "alt"
    assert normalized["genotype_effects"]["AG"]["effect_applies"] is False
    # Idempotent.
    assert normalize_snp(normalized)["genotype_effects"] == normalized["genotype_effects"]


def test_actn3_panel_coordinate_is_grch38(engine):
    """Regression for the transposed rs1815739 coordinates."""
    actn3 = next(snp for snp in engine.snps if snp["rsid"] == "rs1815739")
    assert actn3["position_grch38"] == 66560624
    assert actn3["position_grch37"] == 66328095


def test_panel_has_no_data_problems():
    panel = load_gene_panel(PANEL_PATH)
    assert panel.problems() == []
    assert panel.is_grch38
