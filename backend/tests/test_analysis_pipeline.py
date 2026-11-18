"""End-to-end upload -> consent -> analysis pipeline tests.

Covers the parts that previously could not work on a real file:

* the upload is streamed to disk and stored **encrypted** (no plaintext copy
  anywhere under the storage directory);
* the quality check runs on the real panel positions and reports inferred
  homozygous-reference sites instead of "0/29 coverage";
* the analysis decrypts through a streaming reader and writes a report with the
  correct GRCh38 genotypes.
"""

import gzip
import json
import os
import sys
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from genetic_analysis_service_v2 import GeneticAnalysisServiceV2  # noqa: E402
from genetic_file_crypto import detect_format, open_decrypted  # noqa: E402
from models import AnalysisJob, Base, DerivedReport, GeneticConsent, GeneticFile, Membership, User  # noqa: E402

PANEL_PATH = os.path.join(BACKEND_DIR, "gene_panel_v3.json")

HEADER = """##fileformat=VCFv4.2
##reference=GRCh38
##contig=<ID=chr1,length=248956422>
##contig=<ID=chr11,length=135086622>
##contig=<ID=chr6,length=170805979>
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tHG00759
"""

RECORDS = [
    # Real GRCh38 records from HG00759.hard-filtered.vcf.gz.
    "chr11\t66560624\t.\tC\tT\t164.34\tPASS\tAC=2;AN=2;DP=39\tGT:GQ\t1/1:114",
    "chr6\t159692840\t.\tA\tG\t161.32\tPASS\tAC=2;AN=2;DP=38\tGT:GQ\t1/1:111",
    "chr7\t22726627\t.\tG\tC\t50.00\tPASS\tAC=1;AN=2;DP=31\tGT:GQ\t0/1:48",
]


def build_vcf(padding: int = 1200) -> str:
    lines = [HEADER]
    for index in range(padding):
        lines.append(f"chr1\t{10000 + index}\t.\tA\tG\t50\tPASS\tAC=1;AN=2;DP=20\tGT:GQ\t0/1:60")
    lines.extend(RECORDS)
    return "\n".join(lines) + "\n"


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    Base.metadata.create_all(engine)
    session = sessionmaker(bind=engine)()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def user(db):
    record = User(
        id=uuid4(),
        email="athlete@example.com",
        password_hash="x",
        created_at=datetime.now(timezone.utc),
    )
    db.add(record)
    db.add(
        Membership(
            id=uuid4(),
            user_id=record.id,
            tier="premium",
            status="active",
            started_at=datetime.now(timezone.utc),
        )
    )
    db.commit()
    return record


@pytest.fixture
def storage(tmp_path):
    return str(tmp_path / "store")


def write_upload(tmp_path, text: str, name: str = "sample.vcf.gz", compress=True) -> str:
    path = tmp_path / name
    if compress:
        with gzip.open(path, "wt", encoding="utf-8") as handle:
            handle.write(text)
    else:
        path.write_text(text, encoding="utf-8")
    return str(path)


def test_upload_stores_only_ciphertext(db, user, storage, tmp_path):
    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    upload_path = write_upload(tmp_path, build_vcf())

    genetic_file, quality = service.upload_vcf_file(
        user_id=user.id,
        file_content=upload_path,
        original_filename="HG00759.hard-filtered.vcf.gz",
    )

    # Stored encrypted, v1, and no plaintext left behind.
    stored = [os.path.join(root, name) for root, _, names in os.walk(storage) for name in names]
    assert len(stored) == 1
    assert stored[0].endswith(".vcf.gz.enc")
    assert detect_format(stored[0]) == "v1"
    for path in stored:
        with open(path, "rb") as handle:
            assert b"##fileformat" not in handle.read(4096)

    # Decrypting round-trips the original bytes.
    with open_decrypted(stored[0]) as handle:
        assert handle.read(64).startswith(b"\x1f\x8b")

    assert genetic_file.genome_version == "GRCh38"
    assert genetic_file.sample_count == 1
    assert genetic_file.target_snps_count == 28
    assert genetic_file.status == "quality_checked"
    # 3 observed + 25 inferred homozygous reference = every panel site resolved.
    assert quality["coverage_rate"] == 1.0
    assert quality["covered_snps"] == 3
    assert quality["inferred_hom_ref_snps"] == 25
    assert quality["variant_count"] == 1203
    assert quality["callset_kind"] == "variant_only"


def test_upload_rejects_grch37_and_oversize(db, user, storage, tmp_path):
    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)

    grch37 = write_upload(
        tmp_path,
        build_vcf(10).replace("##reference=GRCh38", "##reference=GRCh37 hg19"),
        name="grch37.vcf.gz",
    )
    with pytest.raises(ValueError, match="GRCh38"):
        service.upload_vcf_file(user.id, grch37, "grch37.vcf.gz")

    tiny = write_upload(tmp_path, build_vcf(2), name="tiny.vcf.gz")
    with pytest.raises(ValueError, match="大小限制"):
        service.upload_vcf_file(user.id, tiny, "tiny.vcf.gz", max_file_size=10)


def test_duplicate_upload_is_rejected(db, user, storage, tmp_path):
    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    upload_path = write_upload(tmp_path, build_vcf(10))

    service.upload_vcf_file(user.id, upload_path, "a.vcf.gz")
    with pytest.raises(ValueError, match="已上传"):
        service.upload_vcf_file(user.id, upload_path, "a.vcf.gz")


def test_free_user_cannot_upload(db, storage, tmp_path):
    free_user = User(id=uuid4(), email="free@example.com", password_hash="x")
    db.add(free_user)
    db.add(
        Membership(
            id=uuid4(), user_id=free_user.id, tier="free", status="active",
            started_at=datetime.now(timezone.utc),
        )
    )
    db.commit()

    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    upload_path = write_upload(tmp_path, build_vcf(5))
    with pytest.raises(ValueError, match="免费用户"):
        service.upload_vcf_file(free_user.id, upload_path, "a.vcf.gz")


def test_full_analysis_produces_report(db, user, storage, tmp_path):
    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    upload_path = write_upload(tmp_path, build_vcf())
    genetic_file, _ = service.upload_vcf_file(user.id, upload_path, "sample.vcf.gz")

    # Analysis requires explicit consent.
    with pytest.raises(ValueError, match="授权"):
        service.start_analysis(user.id, genetic_file.id, background=False)

    service.submit_consent(user.id, genetic_file.id, "analyze", True, purpose="sports")

    job = service.start_analysis(user.id, genetic_file.id, background=False)
    assert job.status == "completed"
    assert job.progress == 100

    report = (
        db.query(DerivedReport)
        .filter(DerivedReport.analysis_job_id == job.id)
        .first()
    )
    assert report is not None

    findings = json.loads(report.findings)
    by_rsid = {finding["rsid"]: finding for finding in findings}

    actn3 = by_rsid["rs1815739"]
    assert actn3["status"] == "detected"
    assert actn3["user_genotype"] == "TT"
    assert actn3["vcf_genotype"] == "T/T"
    assert actn3["position"] == 66560624

    sod2 = by_rsid["rs4880"]
    assert sod2["vcf_genotype"] == "G/G"
    assert sod2["user_genotype"] == "CC"
    assert sod2["allele_orientation"]["orientation"] == "reverse_complement"

    # An absent site in a variant-only call set is still an interpretable call.
    col5a1 = by_rsid["rs12722"]
    assert col5a1["status"] == "inferred_hom_ref"
    assert col5a1["user_genotype"] == "CC"

    summary = json.loads(report.summary)
    # `summary` stays the category-score map: frontend/genes-app.js iterates
    # every key expecting {score, count}, and training_plan_service passes it to
    # the recommendation engine as `category_scores`.
    assert "cardiac_risk" in summary
    assert set(summary) >= {"power", "endurance", "recovery", "metabolism", "injury_risk"}
    for category, data in summary.items():
        assert "score" in data and "count" in data, category

    # 空类别不进报告：以前恒有一个 `other: {score: 0.0, count: 0}`，
    # 页面上渲染成"🧬 其他 ☆☆☆☆☆ 0.0"（没有证据支撑，还会被读成"这一维只有 0 分"）
    assert "other" not in summary
    assert all(data["count"] > 0 for data in summary.values()), summary

    coverage = GeneticAnalysisServiceV2.summarize_findings(findings)
    assert coverage["resolved_snps"] == 28
    assert coverage["callset_kind"] == "variant_only"
    assert coverage["coverage_rate"] == 1.0

    # No plaintext temp files survive the analysis.
    leftovers = [
        os.path.join(root, name)
        for root, _, names in os.walk(storage)
        for name in names
        if not name.endswith(".enc")
    ]
    assert leftovers == []


def test_category_scores_skip_categories_without_usable_loci(db, storage):
    """空类别（含恒空的 `other`）不得出现在类别分里。

    规则：只有 ``status`` 为 detected/inferred_hom_ref 且 ``effect_applies`` 不为 False
    的位点参与评分；位点全部被门控掉的类别，以及没有位点的类别，都不出现在结果中。
    """
    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    analysis_results = {
        "snp_results": [
            # 唯一可评分位点
            {"status": "detected", "effect_applies": True, "category": "power",
             "genotype_class": "HOM_ALT", "phenotype_conclusion": "快肌纤维优势，爆发力倾向",
             "confidence_score": 0.9},
            # 报告里"拒绝解读"的位点不参与评分 → motivation 不该出现
            {"status": "panel_mismatch", "effect_applies": True, "category": "motivation",
             "genotype_class": "HET", "phenotype_conclusion": "x", "confidence_score": 0.1},
            # 影响不适用的位点不参与评分 → cardiac_risk 不该出现
            {"status": "detected", "effect_applies": False, "category": "cardiac_risk",
             "genotype_class": "HET", "phenotype_conclusion": "x", "confidence_score": 0.5},
            # 未分类位点也不该造出一个 other 桶
            {"status": "detected", "effect_applies": True, "category": None,
             "genotype_class": "HOM_REF", "phenotype_conclusion": "x", "confidence_score": 0.9},
        ]
    }

    scores = service._calculate_category_scores(analysis_results)

    assert set(scores) == {"power"}, scores
    assert scores["power"]["count"] == 1
    assert scores["power"]["score"] > 0
    assert "other" not in scores


def test_v0_stored_files_are_still_readable(db, user, storage, tmp_path):
    """Files written by the legacy XOR format must keep working."""
    import hashlib
    import secrets

    from genetic_file_crypto import LEGACY_KEY_LENGTH

    plaintext = build_vcf(20).encode("utf-8")
    key = secrets.token_bytes(LEGACY_KEY_LENGTH)
    keystream = key * (len(plaintext) // LEGACY_KEY_LENGTH + 1)
    encrypted = bytes(a ^ b for a, b in zip(plaintext, keystream))

    legacy_path = os.path.join(storage, "legacy.vcf.gz.enc")
    os.makedirs(storage, exist_ok=True)
    with open(legacy_path, "wb") as handle:
        handle.write(key + encrypted)

    assert detect_format(legacy_path) == "v0"
    with open_decrypted(legacy_path) as handle:
        assert handle.read() == plaintext

    digest = hashlib.sha256(plaintext).hexdigest()
    genetic_file = GeneticFile(
        id=uuid4(),
        user_id=user.id,
        file_type="vcf.gz",
        original_filename="legacy.vcf.gz",
        file_size=len(plaintext),
        file_hash=digest,
        genome_version="GRCh38",
        sample_count=1,
        status="quality_checked",
        storage_path=legacy_path,
        storage_encrypted=True,
    )
    db.add(genetic_file)
    db.add(
        GeneticConsent(
            id=uuid4(),
            user_id=user.id,
            genetic_file_id=genetic_file.id,
            consent_type="analyze",
            consent_given=True,
            consent_date=datetime.now(timezone.utc),
        )
    )
    db.commit()

    service = GeneticAnalysisServiceV2(db, storage, PANEL_PATH)
    job = service.start_analysis(user.id, genetic_file.id, background=False)
    assert job.status == "completed"

    report = db.query(DerivedReport).filter(DerivedReport.analysis_job_id == job.id).first()
    assert report is not None
    findings = json.loads(report.findings)
    actn3 = next(f for f in findings if f["rsid"] == "rs1815739")
    assert actn3["user_genotype"] == "TT"
