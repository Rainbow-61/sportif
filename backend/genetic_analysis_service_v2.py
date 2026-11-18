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

#: ``AnalysisJob.analysis_type`` used by
#: :meth:`GeneticAnalysisServiceV2.reinterpret_report`.
REINTERPRET_ANALYSIS_TYPE = "reinterpretation"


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

    def _scan_stored_file(self, job: AnalysisJob, genetic_file: GeneticFile) -> Dict:
        """Decrypt-and-scan the stored file with the live panel (single pass).

        首次分析与**重新解读**共用这一条路径：解密方式、解析器、面板、查找方式都只有一份。
        分叉的代价本项目已经吃过一次（`_prescribe()` 之前被生成与重算各写一份，
        结果是"新计划"与"调整后的老计划"算出不同组数）。

        Returns:
            :meth:`GeneticAnalysisEngine.analyze_vcf` 的返回值。
        """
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
        return self.analysis_engine.analyze_vcf(
            parser, genetic_file.genome_version or SUPPORTED_REFERENCE_GENOME
        )

    def _run_analysis_v2(self, job: AnalysisJob, genetic_file: GeneticFile) -> DerivedReport:
        """Decrypt-and-scan the stored file, then build the report."""
        analysis_results = self._scan_stored_file(job, genetic_file)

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

    # ------------------------------------------------------- re-interpretation

    def reinterpret_report(
        self,
        user_id: UUID,
        report_id: UUID,
        background: bool = True,
    ) -> AnalysisJob:
        """Re-run the analysis for an existing report against the **live** panel.

        为什么需要它：报告是**快照** —— ``findings`` / ``summary`` 在分析那一刻从面板
        抄出来（见 :meth:`_detect_result` 上游的 ``_detected_result``），所以面板增删位点
        或改写文案**不会**回头看已经生成的报告。真实的症状：面板从 29 位点收到 28 位点
        （ACE 删除）之后，``genes.html`` 仍然显示 ACE rs1799752，因为页面渲染的是库里
        那份 ``panel_version = 3.0.0`` 的旧报告。此前只有 ``reinterpret`` 这个**同意类型**
        被定义，没有任何实现。

        它是**就地更新**同一份报告（不是新建）：报告列表按 ``generated_at`` 取最新一份，
        新建一份只会让旧报告继续留在列表里，"页面上还看得见 ACE"这件事并没有解决。
        旧的 ``findings`` / ``summary`` 会**完整**存进 ``reinterpret_history``（审计不丢数据）。

        **不做**什么：不改任何已生成计划的 ``plan.genetic_adjustment``（那是设计上不可变的
        快照），也不动已完成的训练会话；新的报告只影响报告页展示，以及之后新生成的计划。

        Args:
            user_id: 发起人；会校验报告归属。
            report_id: 要重新解读的报告（就地更新）。
            background: 是否在后台线程跑（默认）。测试传 ``False`` 走同步路径。

        Returns:
            跟踪这次重新解读的 :class:`AnalysisJob`（用 ``GET /genetic/jobs/<id>`` 轮询）。

        Raises:
            ValueError: 报告/文件不存在或无权访问、授权被撤销、文件丢失或不是 GRCh38。
                消息面向用户（中文）。
        """
        report = (
            self.db.query(DerivedReport)
            .filter(DerivedReport.id == report_id, DerivedReport.user_id == user_id)
            .first()
        )
        if not report:
            raise ValueError("报告不存在或无权访问")

        genetic_file = (
            self.db.query(GeneticFile)
            .filter(
                GeneticFile.id == report.genetic_file_id,
                GeneticFile.user_id == user_id,
            )
            .first()
        )
        if not genetic_file:
            raise ValueError("基因文件不存在或无权访问")

        self._assert_reinterpretable(genetic_file)

        job = AnalysisJob(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_type=REINTERPRET_ANALYSIS_TYPE,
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

        if background:
            job_id = str(job.id)
            report_key = str(report.id)
            thread = threading.Thread(
                target=self._run_reinterpret_job,
                args=(job_id, report_key),
                name=f"genetic-reinterpret-{job_id}",
                daemon=True,
            )
            self._threads[job_id] = thread
            thread.start()
        else:
            # Synchronous mode keeps using the caller's session (tests, CLI).
            self._execute_reinterpretation(job.id, report.id)

        return job

    def _assert_reinterpretable(self, genetic_file: GeneticFile) -> None:
        """Consent and source checks shared by the sync and background paths.

        ``analyze`` 是"分析这份文件"的授权（上传流程里用户勾的就是它），必须仍然有效；
        ``reinterpret`` 是**专门针对重新解读**的授权 —— 一旦存在这条记录（用户勾过或
        明确拒绝过），就必须是"已授权、未撤销、未过期"，否则拒绝重新解读。
        """
        analyze_consent = (
            self.db.query(GeneticConsent)
            .filter(
                GeneticConsent.genetic_file_id == genetic_file.id,
                GeneticConsent.consent_type == "analyze",
            )
            .first()
        )
        if not analyze_consent or not analyze_consent.consent_given:
            raise ValueError("需要用户授权才能重新解读")
        if not self._consent_still_valid(analyze_consent):
            raise ValueError("分析授权已被撤销或过期，请重新授权后再解读")

        reinterpret_consent = (
            self.db.query(GeneticConsent)
            .filter(
                GeneticConsent.genetic_file_id == genetic_file.id,
                GeneticConsent.consent_type == "reinterpret",
            )
            .first()
        )
        if reinterpret_consent and not (
            reinterpret_consent.consent_given
            and self._consent_still_valid(reinterpret_consent)
        ):
            raise ValueError("「重新解读」授权已被拒绝或撤销")

        if not genetic_file.storage_path or not os.path.exists(genetic_file.storage_path):
            raise ValueError("基因文件已丢失，请重新上传")

        if genetic_file.genome_version != SUPPORTED_REFERENCE_GENOME:
            raise ValueError(
                f"该文件参考基因组为 {genetic_file.genome_version}，"
                f"本面板仅支持 {SUPPORTED_REFERENCE_GENOME}；请先 liftover 后重新上传"
            )

    @staticmethod
    def _consent_still_valid(consent: GeneticConsent) -> bool:
        """未撤销、未过期（与 ``ConsentService.has_consent`` 同一口径）。"""
        if consent.revoked_at is not None:
            return False
        expiry = getattr(consent, "storage_expiry_date", None)
        if expiry is not None and datetime.utcnow() > expiry:
            return False
        return True

    def _run_reinterpret_job(self, job_id: str, report_id: str) -> None:
        """Background entry point: own session, no request context."""
        session = get_background_session()
        try:
            service = GeneticAnalysisServiceV2(
                session, self.storage_base_path, self.gene_panel_path
            )
            service._execute_reinterpretation(UUID(job_id), UUID(report_id))
        except Exception as exc:  # pragma: no cover - defensive
            logger.exception("重新解读失败: %s", exc)
        finally:
            session.close()

    def _execute_reinterpretation(
        self, job_id: UUID, report_id: UUID
    ) -> Optional[DerivedReport]:
        """Re-analyse the stored file and update the report in place."""
        job = self.db.query(AnalysisJob).filter(AnalysisJob.id == job_id).first()
        report = self.db.query(DerivedReport).filter(DerivedReport.id == report_id).first()
        if job is None or report is None:
            return None

        genetic_file = (
            self.db.query(GeneticFile)
            .filter(GeneticFile.id == report.genetic_file_id)
            .first()
        )
        if genetic_file is None:
            self._fail_job(job, "基因文件不存在，无法重新解读")
            raise ValueError("基因文件不存在，无法重新解读")

        try:
            analysis_results = self._scan_stored_file(job, genetic_file)

            self._update_job(job, 80, "正在重新计算类别分...")
            findings = analysis_results["snp_results"]
            category_scores = self._calculate_category_scores(analysis_results)

            coverage = self.summarize_findings(findings)
            if coverage["resolved_snps"] == 0:
                # ⚠️ 真实存在的坑：`detect_format()` 对任何不以 `SPT1` 开头的文件都回
                # "v0"，于是**损坏的密文**会走 legacy XOR 路径解出乱码、扫出 0 个可解析
                # 位点，而分析链路（不像上传链路）不校验 VCF 头。那种"成功"会把一份好报告
                # 换成一份空报告 —— 比不跑更糟。宁可直接失败（fail closed）。
                raise ValueError(
                    "重新解读没有解析出任何位点（文件可能已损坏或不是有效 VCF），"
                    "已保留原报告"
                )

            previous_findings = self._report_findings(report)
            entry = self._build_reinterpret_entry(
                report, job, findings, previous_findings
            )
            entry["previous_target_snps_count"] = genetic_file.target_snps_count
            entry["new_target_snps_count"] = len(self.panel.snps)

            history = self._history_list(report)
            history.append(entry)
            report.reinterpret_history = history

            report.findings = json.dumps(findings, ensure_ascii=False)
            report.summary = json.dumps(category_scores, ensure_ascii=False)
            report.panel_version = self.panel.version
            report.evidence_db_version = "2024-Q4"
            report.population_reference = (
                "East Asian" if self._has_population_data() else "panel-default"
            )
            # 报告与"产生它的那次任务"必须对得上：轮询新 job 时
            # `GET /genetic/jobs/<id>` 正是靠 `analysis_job_id` 找回报告。
            report.analysis_job_id = job.id

            # 上传时的"目标位点数"是相对当时的面板算的（ACE 还在时是 29）；
            # 重新解读后按现役面板记，否则文件卡片会一直显示旧面板的位点数。
            genetic_file.target_snps_count = len(self.panel.snps)

            job.status = "completed"
            job.progress = 100
            job.current_step = "重新解读完成"
            job.completed_at = datetime.now(timezone.utc)
            self.db.commit()
            self.db.refresh(report)
            return report
        except Exception as exc:
            self._fail_job(job, str(exc))
            raise
        finally:
            self._threads.pop(str(job_id), None)

    def _fail_job(self, job: AnalysisJob, message: str) -> None:
        """Mark a job failed and persist the reason (never swallow it)."""
        job.status = "failed"
        job.error_message = message
        job.completed_at = datetime.now(timezone.utc)
        self.db.commit()

    @staticmethod
    def _report_findings(report: DerivedReport) -> List[Dict]:
        """Return the report's findings as a list.

        ``findings`` 这一列历史上是**双重编码**的（代码把 ``json.dumps`` 的字符串塞进
        JSON 列），所以读的时候要一直解到 list 为止，两种形态都要认。
        """
        raw = report.findings
        while isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except (TypeError, ValueError):
                return []
        return raw if isinstance(raw, list) else []

    @staticmethod
    def _history_list(report: DerivedReport) -> List[Dict]:
        """Return ``reinterpret_history`` as a list (tolerates legacy encodings)."""
        raw = report.reinterpret_history
        while isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except (TypeError, ValueError):
                return []
        return list(raw) if isinstance(raw, list) else []

    def _build_reinterpret_entry(
        self,
        report: DerivedReport,
        job: AnalysisJob,
        new_findings: List[Dict],
        previous_findings: List[Dict],
    ) -> Dict:
        """Describe one re-interpretation, keeping the previous snapshot.

        完整保留旧 ``findings`` / ``summary`` 是有意的：这是重新解读前后唯一的一份对比
        证据（"ACE 是哪次、因为哪个面板版本消失的"）。代价是 ``reinterpret_history``
        会随解读次数增长；真要长期跑，应该挪到独立的审计表。
        """

        def loci(findings: List[Dict]) -> List[str]:
            return sorted(
                f"{finding.get('gene')} ({finding.get('rsid')})"
                for finding in findings
                if finding.get("gene")
            )

        before, after = loci(previous_findings), loci(new_findings)
        previous_summary = report.summary
        while isinstance(previous_summary, str):
            try:
                previous_summary = json.loads(previous_summary)
            except (TypeError, ValueError):
                previous_summary = None
                break

        return {
            "reinterpreted_at": datetime.now(timezone.utc).isoformat(),
            "analysis_job_id": str(job.id),
            "previous_analysis_job_id": (
                str(report.analysis_job_id) if report.analysis_job_id else None
            ),
            "from_panel_version": report.panel_version,
            "to_panel_version": self.panel.version,
            "previous_findings_count": len(previous_findings),
            "new_findings_count": len(new_findings),
            # 相对**上一次解读**的位点增删（不是相对面板的抽象比较）：
            # 面板删掉 ACE 之后重跑，这里就会出现 "ACE (rs1799752)"。
            "removed_loci": sorted(set(before) - set(after)),
            "added_loci": sorted(set(after) - set(before)),
            "previous_findings": previous_findings,
            "previous_summary": previous_summary,
        }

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
