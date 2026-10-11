"""Genetic analysis service v2.

Owns the full workflow: upload -> quality check -> consent -> analysis ->
report.  Highlights of the current implementation:

* the uploaded file is streamed to a temp file and encrypted chunk by chunk; the
  plaintext never touches disk and the whole file never sits in memory;
* the quality check and the analysis are both **position based** and share the
  same single-pass lookup (``VCFParser.scan_positions``);
* analysis runs in a background thread so a whole-genome VCF cannot block the
  HTTP request (progress is reported through ``AnalysisJob.progress``).
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import tempfile
import threading
from datetime import datetime, timezone
from typing import Dict, Iterable, List, Optional, Tuple, Union
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from database import get_background_session
from gene_panel import GenePanel, load_gene_panel
from genetic_analysis_engine import (
    DEFAULT_GENE_PANEL_PATH,
    STATUS_DETECTED,
    STATUS_INFERRED_HOM_REF,
    GeneticAnalysisEngine,
    ReferenceGenomeError,
    create_analysis_report,
)
from genetic_file_crypto import encrypt_stream, open_decrypted
from genetic_file_service import GeneticFileService
from models import AnalysisJob, DerivedReport, GeneticConsent, GeneticFile, Membership, User
from vcf_parser import VCFParser, VCFQualityChecker

logger = logging.getLogger(__name__)

SUPPORTED_REFERENCE_GENOME = "GRCh38"
READ_CHUNK_SIZE = 1024 * 1024


class GeneticAnalysisServiceV2:
    """Service for managing the genetic file analysis workflow."""

    def __init__(
        self,
        db_session: Session,
        storage_base_path: str = "data/genetic_files",
        gene_panel_path: Optional[str] = None,
    ):
        """
        Args:
            db_session: SQLAlchemy database session.
            storage_base_path: base path for the encrypted VCF store.
            gene_panel_path: panel JSON to use; defaults to the live panel.
        """
        self.db = db_session
        self.storage_base_path = storage_base_path

        # Single source of truth for the panel: the engine loads the same file.
        self.gene_panel_path = gene_panel_path or DEFAULT_GENE_PANEL_PATH
        self.analysis_engine = GeneticAnalysisEngine(self.gene_panel_path)
        self.panel: GenePanel = self.analysis_engine.panel
        self.gene_panel = self.panel.raw

        os.makedirs(storage_base_path, exist_ok=True)

        #: job_id -> thread, so callers/tests can wait for a background analysis.
        self._threads: Dict[str, threading.Thread] = {}

    # ------------------------------------------------------------------ upload

    def upload_vcf_file(
        self,
        user_id: UUID,
        file_content: Union[bytes, str, os.PathLike],
        original_filename: str,
        file_size: Optional[int] = None,
        file_hash: Optional[str] = None,
        max_file_size: Optional[int] = None,
    ) -> Tuple[GeneticFile, Dict]:
        """Validate, quality check and store an uploaded VCF.

        Args:
            user_id: owning user.
            file_content: raw bytes (legacy callers) **or** the path of a temp
                file the route already streamed the upload into.
            original_filename: client supplied file name.
            file_size: size in bytes; computed when omitted.
            file_hash: SHA256 of the raw upload; computed when omitted.
            max_file_size: override for the size limit (defaults to
                :data:`genetic_file_service.GeneticFileService.MAX_FILE_SIZE`).

        Returns:
            ``(GeneticFile, quality_report)``.

        Raises:
            ValueError: on permission, format, size, reference-build or content
                problems.  The message is user facing (Chinese).
        """
        limit = max_file_size or GeneticFileService.MAX_FILE_SIZE

        user = self.db.query(User).filter(User.id == user_id).first()
        if not user:
            raise ValueError("用户不存在")

        membership = (
            self.db.query(Membership)
            .filter(Membership.user_id == user_id, Membership.status == "active")
            .first()
        )
        if not membership or membership.tier == "free":
            raise ValueError("免费用户无法上传基因文件，请升级至 Premium 或 Professional")

        temp_path: Optional[str] = None
        owns_temp = False
        try:
            if isinstance(file_content, (bytes, bytearray)):
                suffix = ".vcf.gz" if original_filename.endswith(".gz") else ".vcf"
                handle, temp_path = tempfile.mkstemp(suffix=suffix, prefix="vcf_upload_")
                os.close(handle)
                with open(temp_path, "wb") as out:
                    out.write(file_content)
                owns_temp = True
                source_path = temp_path
            else:
                source_path = str(file_content)

            if not os.path.exists(source_path):
                raise ValueError("上传的临时文件不存在")

            actual_size = file_size if file_size is not None else os.path.getsize(source_path)
            if actual_size > limit:
                raise ValueError(
                    f"文件超出大小限制（{actual_size / 1024 / 1024:.1f} MB > "
                    f"{limit / 1024 / 1024:.0f} MB）"
                )

            ok, _ = GeneticFileService.validate_file_type(original_filename)
            if not ok:
                raise ValueError("仅支持 .vcf 或 .vcf.gz 格式")

            digest = file_hash or self._hash_path(source_path)

            existing = (
                self.db.query(GeneticFile)
                .filter(GeneticFile.user_id == user_id, GeneticFile.file_hash == digest)
                .first()
            )
            if existing:
                raise ValueError("该文件已上传，请勿重复上传")

            parser = VCFParser(source_path)
            parser.parse_header()

            is_valid, errors = parser.validate()
            if not is_valid:
                raise ValueError(f"VCF 文件验证失败: {', '.join(errors)}")

            if len(parser.samples) != 1:
                raise ValueError(f"仅支持单样本 VCF，检测到 {len(parser.samples)} 个样本")

            if parser.reference_genome != SUPPORTED_REFERENCE_GENOME:
                raise ValueError(
                    f"仅支持 {SUPPORTED_REFERENCE_GENOME}/hg38 参考基因组的 VCF，"
                    f"检测到 {parser.reference_genome}；请先 liftover 到 hg38"
                )

            checker = VCFQualityChecker(parser, self.panel.snps, panel=self.panel)
            quality_report = checker.assess_quality()
            index = checker.index

            storage_path = self._store_encrypted_file(user_id, source_path, digest)

            genetic_file = GeneticFile(
                id=uuid4(),
                user_id=user_id,
                file_type="vcf.gz" if original_filename.endswith(".gz") else "vcf",
                original_filename=original_filename,
                file_size=actual_size,
                file_hash=digest,
                genome_version=parser.reference_genome,
                sample_count=len(parser.samples),
                target_snps_count=quality_report["total_targets"],
                quality_score=quality_report["quality_score"],
                analysis_percentage=quality_report["coverage_rate"],
                uploaded_at=datetime.now(timezone.utc),
                status="quality_checked",
                storage_path=storage_path,
                storage_encrypted=True,
            )
            self.db.add(genetic_file)
            self.db.commit()
            self.db.refresh(genetic_file)

            response = {
                "genome_version": parser.reference_genome,
                "sample_count": len(parser.samples),
                "variant_count": index.total_records if index else 0,
                "chromosome_count": len(index.chromosomes) if index else 0,
                "callset_kind": index.callset_kind if index else None,
                "coverage_rate": quality_report["coverage_rate"],
                "total_snps": quality_report["total_targets"],
                "covered_snps": quality_report["covered_targets"],
                "inferred_hom_ref_snps": quality_report["inferred_hom_ref_targets"],
                "missing_snps": len(quality_report.get("missing_snps", [])),
                "panel_mismatch_snps": len(quality_report.get("panel_mismatch_targets", [])),
                "quality_score": quality_report["quality_score"],
                "confidence_level": quality_report["confidence_level"],
                "is_sufficient": quality_report["is_sufficient"],
            }
            return genetic_file, response

        finally:
            if owns_temp and temp_path and os.path.exists(temp_path):
                os.remove(temp_path)

    @staticmethod
    def _hash_path(path: str) -> str:
        sha256 = hashlib.sha256()
        with open(path, "rb") as handle:
            for block in iter(lambda: handle.read(READ_CHUNK_SIZE), b""):
                sha256.update(block)
        return sha256.hexdigest()

    @staticmethod
    def _iter_file_chunks(path: str, chunk_size: int = READ_CHUNK_SIZE) -> Iterable[bytes]:
        with open(path, "rb") as handle:
            for block in iter(lambda: handle.read(chunk_size), b""):
                yield block

    def _store_encrypted_file(self, user_id: UUID, source_path: str, file_hash: str) -> str:
        """Encrypt ``source_path`` into the per-user store (streaming, v1)."""
        user_dir = os.path.join(self.storage_base_path, str(user_id))
        os.makedirs(user_dir, exist_ok=True)
        storage_path = os.path.join(user_dir, f"{file_hash}.vcf.gz.enc")
        encrypt_stream(self._iter_file_chunks(source_path), storage_path)
        return storage_path

    def _decrypt_file(self, storage_path: str) -> bytes:
        """Return the full plaintext of a stored file.

        .. deprecated::
            Kept for scripts/debugging.  The analysis path streams through
            :func:`genetic_file_crypto.open_decrypted` instead, so plaintext is
            never materialised in memory or on disk.
        """
        from genetic_file_crypto import iter_plaintext

        return b"".join(iter_plaintext(storage_path))

    # ----------------------------------------------------------------- consent

    def submit_consent(
        self,
        user_id: UUID,
        genetic_file_id: UUID,
        consent_type: str,
        consent_given: bool,
        purpose: Optional[str] = None,
        storage_duration: Optional[str] = None,
    ) -> GeneticConsent:
        """Submit or update a consent record for a genetic file."""
        genetic_file = (
            self.db.query(GeneticFile)
            .filter(GeneticFile.id == genetic_file_id, GeneticFile.user_id == user_id)
            .first()
        )
        if not genetic_file:
            raise ValueError("基因文件不存在或无权访问")

        valid_types = ["save", "analyze", "upgrade", "reinterpret", "share"]
        if consent_type not in valid_types:
            raise ValueError(f"无效的授权类型，必须是: {', '.join(valid_types)}")

        existing = (
            self.db.query(GeneticConsent)
            .filter(
                GeneticConsent.genetic_file_id == genetic_file_id,
                GeneticConsent.consent_type == consent_type,
                GeneticConsent.revoked_at.is_(None),
            )
            .first()
        )
        if existing:
            existing.consent_given = consent_given
            existing.purpose = purpose
            existing.storage_duration = storage_duration
            existing.consent_date = datetime.now(timezone.utc)
            self.db.commit()
            return existing

        consent = GeneticConsent(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file_id,
            consent_type=consent_type,
            consent_given=consent_given,
            purpose=purpose,
            storage_duration=storage_duration,
            consent_date=datetime.now(timezone.utc),
            consent_version="1.0",
        )
        self.db.add(consent)
        self.db.commit()
        self.db.refresh(consent)
        return consent

    # ---------------------------------------------------------------- analysis

    def start_analysis(
        self,
        user_id: UUID,
        genetic_file_id: UUID,
        analysis_type: str = "sports_performance",
        background: bool = True,
    ) -> AnalysisJob:
        """Create an analysis job and (by default) run it in a thread.

        Args:
            user_id: requesting user.
            genetic_file_id: file to analyse.
            analysis_type: report type.
            background: run asynchronously.  Tests pass ``False`` to get a
                deterministic, already-finished job.

        Raises:
            ValueError: when the file is missing, unreadable or unconsented.
        """
        genetic_file = (
            self.db.query(GeneticFile)
            .filter(GeneticFile.id == genetic_file_id, GeneticFile.user_id == user_id)
            .first()
        )
        if not genetic_file:
            raise ValueError("基因文件不存在或无权访问")

        analyze_consent = (
            self.db.query(GeneticConsent)
            .filter(
                GeneticConsent.genetic_file_id == genetic_file_id,
                GeneticConsent.consent_type == "analyze",
                GeneticConsent.consent_given.is_(True),
                GeneticConsent.revoked_at.is_(None),
            )
            .first()
        )
        if not analyze_consent:
            raise ValueError("需要用户授权才能进行基因分析")

        if not genetic_file.storage_path or not os.path.exists(genetic_file.storage_path):
            raise ValueError("基因文件已丢失，请重新上传")

        if genetic_file.genome_version != SUPPORTED_REFERENCE_GENOME:
            raise ValueError(
                f"该文件参考基因组为 {genetic_file.genome_version}，"
                f"本面板仅支持 {SUPPORTED_REFERENCE_GENOME}；请先 liftover 后重新上传"
            )

        job = AnalysisJob(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file_id,
            analysis_type=analysis_type,
            panel_version=self.panel.version,
            evidence_db_version="2024-Q4",
            started_at=datetime.now(timezone.utc),
            status="running",
            progress=0,
            current_step="排队中",
        )
        self.db.add(job)
        self.db.commit()
        self.db.refresh(job)

        job_id = str(job.id)
        file_id = str(genetic_file_id)

        if background:
            thread = threading.Thread(
                target=self._run_job,
                args=(job_id, file_id),
                name=f"genetic-analysis-{job_id}",
                daemon=True,
            )
            self._threads[job_id] = thread
            thread.start()
        else:
            # Synchronous mode keeps using the caller's session (tests, CLI).
            self._execute_analysis(job.id, genetic_file_id)

        return job

    def _run_job(self, job_id: str, genetic_file_id: str) -> None:
        """Background entry point: own session, no request context."""
        session = get_background_session()
        try:
            service = GeneticAnalysisServiceV2(
                session, self.storage_base_path, self.gene_panel_path
            )
            service._execute_analysis(UUID(job_id), UUID(genetic_file_id))
        except Exception as exc:  # pragma: no cover - defensive
            logger.exception("基因分析任务失败: %s", exc)
        finally:
            session.close()

    def _execute_analysis(self, job_id: UUID, genetic_file_id: UUID) -> Optional[DerivedReport]:
        """Run the analysis and persist the report, updating job progress."""
        job = self.db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
        genetic_file = (
            self.db.query(GeneticFile).filter(GeneticFile.id == genetic_file_id).first()
        )
        if job is None or genetic_file is None:
            return None

        try:
            report = self._run_analysis_v2(job, genetic_file)
            job.status = "completed"
            job.progress = 100
            job.current_step = "分析完成"
            job.completed_at = datetime.now(timezone.utc)
            self.db.commit()
            return report
        except ReferenceGenomeError as exc:
            job.status = "failed"
            job.error_message = str(exc)
            job.completed_at = datetime.now(timezone.utc)
            self.db.commit()
            raise
        except Exception as exc:
            job.status = "failed"
            job.error_message = str(exc)
            job.completed_at = datetime.now(timezone.utc)
            self.db.commit()
            raise
        finally:
            self._threads.pop(str(job_id), None)

    def _run_analysis_v2(self, job: AnalysisJob, genetic_file: GeneticFile) -> DerivedReport:
        """Decrypt-and-scan the stored file, then build the report."""
        self._update_job(job, 10, "正在验证文件...")

        # A factory, not a single stream: every pass gets a fresh decrypting
        # reader, so nothing has to be buffered or written out as plaintext.
        storage_path = genetic_file.storage_path

        def source_factory():
            return open_decrypted(storage_path)

        parser = VCFParser(source_factory)

        self._update_job(job, 20, "正在解析基因数据...")
        parser.parse_header()

        self._update_job(job, 40, "正在提取 SNP 位点...")
        analysis_results = self.analysis_engine.analyze_vcf(
            parser, genetic_file.genome_version or SUPPORTED_REFERENCE_GENOME
        )

        self._update_job(job, 60, "正在分析运动表型...")
        recommendations = self.analysis_engine.generate_training_recommendations(analysis_results)

        self._update_job(job, 80, "正在生成分析报告...")
        user_info = {
            "user_id": str(genetic_file.user_id),
            "reference_genome": genetic_file.genome_version,
        }
        report_data = create_analysis_report(analysis_results, recommendations, user_info)
        category_scores = self._calculate_category_scores(analysis_results)

        report = DerivedReport(
            id=uuid4(),
            user_id=genetic_file.user_id,
            genetic_file_id=genetic_file.id,
            analysis_job_id=job.id,
            report_type="sports_performance",
            report_version="2.0",
            panel_version=self.panel.version,
            evidence_db_version="2024-Q4",
            population_reference="East Asian" if self._has_population_data() else "panel-default",
            generated_at=datetime.now(timezone.utc),
            summary=json.dumps(category_scores, ensure_ascii=False),
            findings=json.dumps(report_data["snp_results"], ensure_ascii=False),
        )
        self.db.add(report)
        self.db.commit()
        self.db.refresh(report)
        return report

    @staticmethod
    def summarize_findings(findings: List[Dict]) -> Dict:
        """Derive coverage statistics from stored findings.

        Kept out of ``DerivedReport.summary`` on purpose: that column is the
        category-score map consumed directly by the training plan service and by
        ``frontend/genes-app.js`` (which iterates every key and expects
        ``{score, count}``).
        """
        total = len(findings)
        counts: Dict[str, int] = {}
        for finding in findings:
            status = finding.get("status")
            counts[status] = counts.get(status, 0) + 1

        detected = counts.get(STATUS_DETECTED, 0)
        inferred = counts.get(STATUS_INFERRED_HOM_REF, 0)
        resolved = detected + inferred

        if counts.get("not_called"):
            callset_kind = "all_sites_or_sites_only"
        elif inferred:
            callset_kind = "variant_only"
        else:
            callset_kind = "unknown"

        return {
            "total_snps": total,
            "detected_snps": detected,
            "inferred_hom_ref_snps": inferred,
            "resolved_snps": resolved,
            "panel_mismatch_snps": counts.get("panel_mismatch", 0),
            "not_called_snps": counts.get("not_called", 0),
            "error_snps": counts.get("error", 0),
            "coverage_rate": resolved / total if total else 0.0,
            "callset_kind": callset_kind,
        }

    def _has_population_data(self) -> bool:
        return any(snp.get("population_frequency_east_asian") for snp in self.panel.snps)

    def _update_job(self, job: AnalysisJob, progress: int, step: str) -> None:
        job.progress = progress
        job.current_step = step
        self.db.commit()

    def _calculate_category_scores(self, analysis_results: Dict) -> Dict:
        """Score each panel category on a 0-5 scale.

        **只输出真正有可评分位点的类别**：空类别以前会以
        ``{"score": 0.0, "count": 0}`` 的形式出现在报告里（页面上渲染成
        `🧬 其他 ☆☆☆☆☆ 0.0`），既没有证据支撑、又会被误读成"这一维只有 0 分"。
        面板类别里没有位点的（如历史遗留的 ``other``）不再出现在 summary 中。
        """
        category_data: Dict[str, Dict] = {}

        for result in analysis_results["snp_results"]:
            if result["status"] not in (STATUS_DETECTED, STATUS_INFERRED_HOM_REF):
                continue
            if not result.get("effect_applies", True):
                continue

            category = result.get("category")
            if not category:
                # 未分类位点不参与评分，也不为它造一个空桶
                continue

            data = category_data.setdefault(category, {"scores": [], "count": 0})
            data["scores"].append(self._score_result(result))
            data["count"] += 1

        return {
            category: {
                "score": round(sum(data["scores"]) / len(data["scores"]), 1),
                "count": data["count"],
            }
            for category, data in category_data.items()
        }

    @staticmethod
    def _score_result(result: Dict) -> float:
        """Map a finding onto a 0-5 favorability score.

        For the risk categories the panel text always describes the *reference*
        genotype as the baseline ("风险无额外升高" / "标准结缔组织强度" /
        "无该变异相关的已知心脏风险"), so scoring keys off the genotype class
        instead of substring matching.  The remaining categories only move away
        from neutral when the panel wording is unambiguous - the previous
        implementation inverted several of them (e.g. it rewarded a genotype for
        containing "TT" regardless of what the panel said about it).
        """
        category = result.get("category", "other")
        genotype_class = result.get("genotype_class")
        phenotype = result.get("phenotype_conclusion") or ""
        confidence = result.get("confidence_score", 0.5) or 0.0

        score = 2.5  # neutral

        if category in ("injury_risk", "cardiac_risk"):
            score = {
                "HOM_REF": 4.5,   # 面板文本：参考型 = 无额外风险
                "HET": 3.0,
                "HOM_ALT": 2.0,
            }.get(genotype_class, 3.0)
        elif category == "power":
            if "快肌" in phenotype or "爆发" in phenotype:
                score = 4.0
            elif "慢肌" in phenotype:
                score = 2.0
            elif "平衡" in phenotype:
                score = 3.0
        elif category == "endurance":
            if "耐力" in phenotype:
                score = 4.0
            elif "平衡" in phenotype:
                score = 3.0
        elif category == "recovery":
            if any(token in phenotype for token in ("优秀", "较强", "良好")):
                score = 4.0
            elif any(token in phenotype for token in ("较弱", "不足", "较慢")):
                score = 2.5
        elif category == "metabolism":
            score = 3.0

        return round(score * confidence + 2.5 * (1 - confidence), 3)

    # ------------------------------------------------------------------ query

    def list_genetic_files(self, user_id: UUID) -> List[GeneticFile]:
        """List all genetic files of a user, newest first."""
        return (
            self.db.query(GeneticFile)
            .filter(GeneticFile.user_id == user_id)
            .order_by(GeneticFile.uploaded_at.desc())
            .all()
        )

    def get_report(self, user_id: UUID, report_id: UUID) -> Optional[DerivedReport]:
        """Fetch one derived report."""
        return (
            self.db.query(DerivedReport)
            .filter(DerivedReport.id == report_id, DerivedReport.user_id == user_id)
            .first()
        )

    def list_reports(self, user_id: UUID) -> List[DerivedReport]:
        """List all derived reports of a user, newest first."""
        return (
            self.db.query(DerivedReport)
            .filter(DerivedReport.user_id == user_id)
            .order_by(DerivedReport.generated_at.desc())
            .all()
        )

    def delete_genetic_file(self, user_id: UUID, file_id: UUID) -> bool:
        """Delete a genetic file and its stored ciphertext."""
        genetic_file = (
            self.db.query(GeneticFile)
            .filter(GeneticFile.id == file_id, GeneticFile.user_id == user_id)
            .first()
        )
        if not genetic_file:
            return False

        if genetic_file.storage_path and os.path.exists(genetic_file.storage_path):
            os.remove(genetic_file.storage_path)

        self.db.delete(genetic_file)
        self.db.commit()
        return True
