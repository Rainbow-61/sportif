"""API routes for genetic file management and analysis."""

import hashlib
import os
import tempfile
from functools import lru_cache

from flask import Blueprint, request, jsonify, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from uuid import UUID
from datetime import datetime

from api_response import APIResponse, ErrorCode
from gene_panel import GenePanel, load_gene_panel
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2
from genetic_file_service import GeneticFileService
from models import GeneticFile, AnalysisJob, DerivedReport


genetic_bp = Blueprint('genetic_v2', __name__, url_prefix='/api/v1/genetic')


@lru_cache(maxsize=1)
def get_live_panel() -> GenePanel:
    """Load (once per process) the live panel used by the analysis engine."""
    return load_gene_panel(DEFAULT_GENE_PANEL_PATH)

#: Read the upload in 1 MiB pieces: a whole-genome VCF must never be pulled into
#: memory (`file.read()` on a 428 MB upload is what the previous version did).
UPLOAD_CHUNK_SIZE = 1024 * 1024


@genetic_bp.route('/files/upload', methods=['POST'])
@jwt_required()
def upload_genetic_file():
    """Upload a VCF file (streamed to a temp file, then encrypted at rest)."""
    temp_path = None
    try:
        user_id = UUID(get_jwt_identity())

        if 'file' not in request.files:
            return APIResponse.error(ErrorCode.INVALID_REQUEST, "缺少文件")

        file = request.files['file']
        if file.filename == '':
            return APIResponse.error(ErrorCode.INVALID_REQUEST, "未选择文件")

        max_size = GeneticFileService.MAX_FILE_SIZE
        suffix = '.vcf.gz' if file.filename.lower().endswith('.gz') else '.vcf'
        handle, temp_path = tempfile.mkstemp(suffix=suffix, prefix='vcf_upload_')

        hasher = hashlib.sha256()
        size = 0
        with os.fdopen(handle, 'wb') as out:
            while True:
                chunk = file.stream.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                size += len(chunk)
                if size > max_size:
                    return APIResponse.error(
                        ErrorCode.INVALID_REQUEST,
                        f"文件超出大小限制（{max_size / 1024 / 1024:.0f} MB）",
                    )
                hasher.update(chunk)
                out.write(chunk)

        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        genetic_file, quality_report = service.upload_vcf_file(
            user_id=user_id,
            file_content=temp_path,
            original_filename=file.filename,
            file_size=size,
            file_hash=hasher.hexdigest(),
        )

        return APIResponse.success({
            'id': str(genetic_file.id),  # 统一使用 id
            'status': genetic_file.status,
            'original_filename': genetic_file.original_filename,
            'quality_report': quality_report,
            'uploaded_at': genetic_file.uploaded_at.isoformat()
        })

    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, f"上传失败: {str(e)}")
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


@genetic_bp.route('/files/<file_id>', methods=['GET'])
@jwt_required()
def get_genetic_file_info(file_id: str):
    """Get genetic file info."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db

        genetic_file = db.query(GeneticFile).filter(
            GeneticFile.id == UUID(file_id),
            GeneticFile.user_id == user_id
        ).first()

        if not genetic_file:
            return APIResponse.error(ErrorCode.NOT_FOUND, "基因文件不存在")

        return APIResponse.success({
            'id': str(genetic_file.id),
            'original_filename': genetic_file.original_filename,
            'file_size': genetic_file.file_size,
            'genome_version': genetic_file.genome_version,
            'quality_score': genetic_file.quality_score,
            'analysis_percentage': genetic_file.analysis_percentage,
            'status': genetic_file.status,
            'uploaded_at': genetic_file.uploaded_at.isoformat()
        })

    except ValueError:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, "无效的文件 ID")
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/files', methods=['GET'])
@jwt_required()
def list_genetic_files():
    """List all genetic files."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        files = service.list_genetic_files(user_id)

        return APIResponse.success({
            'files': [
                {
                    'id': str(f.id),
                    'original_filename': f.original_filename,
                    'file_size': f.file_size,
                    'genome_version': f.genome_version,
                    'quality_score': f.quality_score,
                    'status': f.status,
                    'uploaded_at': f.uploaded_at.isoformat()
                }
                for f in files
            ]
        })

    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/files/<file_id>/consent', methods=['POST'])
@jwt_required()
def submit_consent(file_id: str):
    """Submit consent."""
    try:
        user_id = UUID(get_jwt_identity())
        data = request.json

        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        consent = service.submit_consent(
            user_id=user_id,
            genetic_file_id=UUID(file_id),
            consent_type=data['consent_type'],
            consent_given=data['consent_given'],
            purpose=data.get('purpose'),
            storage_duration=data.get('storage_duration')
        )

        return APIResponse.success({
            'consent_id': str(consent.id),
            'consent_type': consent.consent_type,
            'consent_given': consent.consent_given,
            'consent_date': consent.consent_date.isoformat()
        })

    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/files/<file_id>/analyze', methods=['POST'])
@jwt_required()
def start_analysis(file_id: str):
    """Start genetic analysis.

    The job is queued immediately and runs in a background thread: a
    whole-genome VCF takes minutes to decrypt and scan, which cannot happen
    inside the request.  Poll ``GET /api/v1/genetic/jobs/<job_id>`` for progress.
    """
    try:
        user_id = UUID(get_jwt_identity())
        data = request.json or {}

        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        job = service.start_analysis(
            user_id=user_id,
            genetic_file_id=UUID(file_id),
            analysis_type=data.get('analysis_type', 'sports_performance')
        )

        return APIResponse.success({
            'job_id': str(job.id),
            'status': job.status,
            'progress': job.progress or 0,
            'current_step': job.current_step,
            'started_at': job.started_at.isoformat()
        })

    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/jobs/<job_id>', methods=['GET'])
@jwt_required()
def get_analysis_job(job_id: str):
    """Get analysis job status."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db

        job = db.query(AnalysisJob).filter(
            AnalysisJob.id == UUID(job_id),
            AnalysisJob.user_id == user_id
        ).first()

        if not job:
            return APIResponse.error(ErrorCode.NOT_FOUND, "分析任务不存在")

        response_data = {
            'job_id': str(job.id),
            'status': job.status,
            'started_at': job.started_at.isoformat(),
            'analysis_type': job.analysis_type,
            'progress': job.progress or 0,
            'current_step': job.current_step or '准备开始分析'
        }

        if job.completed_at:
            response_data['completed_at'] = job.completed_at.isoformat()

        if job.status == 'failed':
            response_data['error_message'] = job.error_message

        if job.status == 'completed':
            report = db.query(DerivedReport).filter(
                DerivedReport.analysis_job_id == job.id
            ).first()
            if report:
                response_data['report_id'] = str(report.id)

        return APIResponse.success(response_data)

    except ValueError:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, "无效的任务 ID")
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/reports', methods=['GET'])
@jwt_required()
def list_reports():
    """List all analysis reports for the user."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        reports = service.list_reports(user_id)

        return APIResponse.success({
            'reports': [
                {
                    'report_id': str(r.id),
                    'report_type': r.report_type,
                    'generated_at': r.generated_at.isoformat(),
                    'panel_version': r.panel_version,
                    'genetic_file_id': str(r.genetic_file_id)
                }
                for r in reports
            ]
        })

    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/reports/<report_id>', methods=['GET'])
@jwt_required()
def get_report(report_id: str):
    """Get analysis report."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        report = service.get_report(user_id, UUID(report_id))

        if not report:
            return APIResponse.error(ErrorCode.NOT_FOUND, "报告不存在")

        # Parse JSON fields
        import json
        summary = json.loads(report.summary) if isinstance(report.summary, str) else report.summary
        findings = json.loads(report.findings) if isinstance(report.findings, str) else report.findings

        return APIResponse.success({
            'report_id': str(report.id),
            'report_type': report.report_type,
            'report_version': report.report_version,
            'generated_at': report.generated_at.isoformat(),
            'panel_version': report.panel_version,
            'evidence_db_version': report.evidence_db_version,
            'population_reference': report.population_reference,
            'summary': summary,
            'coverage': service.summarize_findings(findings or []),
            'findings': findings
        })

    except ValueError:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, "无效的报告 ID")
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/reports/<report_id>/reinterpret', methods=['POST'])
@jwt_required()
def reinterpret_report(report_id: str):
    """Re-interpret an existing report against the **live** gene panel.

    报告是快照：``findings`` / ``summary`` 在分析那一刻从面板抄出来，所以面板增删位点或
    改写文案都不会回头看已经生成的报告（真实的症状：面板删掉 ACE 之后，``genes.html``
    仍显示 ACE rs1799752，因为页面渲染的是库里那份 ``panel_version = 3.0.0`` 的旧报告）。

    这里用现役面板重跑一次并**就地更新同一份报告**（旧内容完整进
    ``reinterpret_history``）。与 ``/files/<id>/analyze`` 一样在后台线程跑：
    整份 VCF 要解密+单遍扫描，分钟级，不能占着请求；用 ``GET /genetic/jobs/<job_id>``
    轮询进度，完成后同一个 job 会指回这份报告。
    """
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        job = service.reinterpret_report(user_id=user_id, report_id=UUID(report_id))

        return APIResponse.success({
            'job_id': str(job.id),
            'report_id': report_id,
            'status': job.status,
            'progress': job.progress or 0,
            'current_step': job.current_step,
            'started_at': job.started_at.isoformat()
        })

    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))


@genetic_bp.route('/panel/<rsid>', methods=['GET'])
@jwt_required()
def get_panel_locus(rsid: str):
    """Return the reference data of a single panel locus.

    This is **static reference data** (which genotypes exist, what the panel says
    about them, the evidence and the population reference), not user data.  It
    exists so the front-end detail page can render a locus without carrying a
    hard-coded copy of the panel that silently drifts from ``gene_panel_v3.json``.
    """
    try:
        panel = get_live_panel()
    except Exception as e:  # pragma: no cover - configuration error
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, f"面板加载失败: {e}")

    locus = panel.by_rsid.get(rsid)
    if locus is None:
        return APIResponse.error(
            ErrorCode.NOT_FOUND, f"面板中不存在位点 {rsid}"
        )

    # 面板的 `references` 历史上类型不一致（6 个位点是数组、23 个是字符串，字符串里还混着
    # "候选基因研究，结果不一致" 这类证据说明）——统一归一化后再给前端，
    # 否则详情页只能把字符串当作"没有参考文献"而整行隐藏。
    from gene_panel import split_references
    raw_references = locus.get('references')
    if isinstance(raw_references, list):
        references = [str(item) for item in raw_references]
        evidence_note = locus.get('evidence_note') or ''
    else:
        references, evidence_note = split_references(raw_references)
        evidence_note = locus.get('evidence_note') or evidence_note

    return APIResponse.success({
        'rsid': locus.get('rsid'),
        'gene': locus.get('gene'),
        'chromosome': locus.get('chromosome'),
        'position_grch38': locus.get('position_grch38'),
        'category': locus.get('category'),
        'phenotype': locus.get('phenotype'),
        'description': locus.get('description'),
        'evidence_strength': locus.get('evidence_strength'),
        'references': references,
        'evidence_note': evidence_note,
        'source_label': locus.get('source_label'),
        'alt_requires_homozygous': locus.get('alt_requires_homozygous'),
        'population_frequency_east_asian': locus.get('population_frequency_east_asian') or {},
        'genotype_effects': locus.get('genotype_effects') or {},
        'panel_name': panel.panel_name,
        'panel_version': panel.version,
        'reference_genome': panel.reference_genome,
    })


@genetic_bp.route('/files/<file_id>', methods=['DELETE'])
@jwt_required()
def delete_genetic_file(file_id: str):
    """Delete genetic file."""
    try:
        user_id = UUID(get_jwt_identity())
        db = current_app.db
        service = GeneticAnalysisServiceV2(db)

        success = service.delete_genetic_file(user_id, UUID(file_id))

        if not success:
            return APIResponse.error(ErrorCode.NOT_FOUND, "基因文件不存在")

        return APIResponse.success({'message': '基因文件已删除'})

    except ValueError:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, "无效的文件 ID")
    except Exception as e:
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, str(e))
