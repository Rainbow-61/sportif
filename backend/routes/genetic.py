"""Genetic file management API routes."""

from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
import hashlib
import os
import tempfile
import uuid

from api_response import APIResponse, ErrorCode
from models import GeneticFile
from genetic_file_service import GeneticFileService
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2
from consent_service import ConsentService
from membership_service import MembershipService

genetic_bp = Blueprint("genetic", __name__, url_prefix="/api/v1/genetic-files")

#: Read the upload in 1 MiB pieces; never pull a whole-genome VCF into memory.
UPLOAD_CHUNK_SIZE = 1024 * 1024


@genetic_bp.route("/upload", methods=["POST"])
@jwt_required()
def upload_vcf():
    """Upload a VCF file with consent validation (legacy path).

    This is the original ``/api/v1/genetic-files/upload`` endpoint.  It used to
    ``file.save()`` the raw upload into ``routes/uploads/genetic`` - a
    **plaintext** copy on disk - record that path as the stored file, and then
    delete it in ``finally``, leaving a row whose ``storage_path`` never existed.

    It now streams the request into a temp file and delegates to
    :class:`GeneticAnalysisServiceV2`, i.e. the same streaming + encrypted-at-rest
    pipeline as ``/api/v1/genetic/files/upload`` (which the front-end uses).
    """
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    # Check membership
    if not MembershipService.can_user_access_feature(db, user_id, "can_upload_vcf"):
        code, msg, status = ErrorCode.MEMBERSHIP_REQUIRED
        return APIResponse.error(code, msg, status_code=status)

    # Get file from request
    if "file" not in request.files:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, {"field": "file"}, status_code=status)

    file = request.files["file"]
    if not file.filename:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, {"field": "file"}, status_code=status)

    # Validate file type
    is_valid, _ = GeneticFileService.validate_file_type(file.filename)
    if not is_valid:
        code, msg, status = ErrorCode.VCF_INVALID_FORMAT
        return APIResponse.error(code, msg, status_code=status)

    max_size = GeneticFileService.MAX_FILE_SIZE
    suffix = ".vcf.gz" if file.filename.lower().endswith(".gz") else ".vcf"
    handle, temp_path = tempfile.mkstemp(suffix=suffix, prefix="vcf_legacy_upload_")

    try:
        hasher = hashlib.sha256()
        file_size = 0
        with os.fdopen(handle, "wb") as out:
            while True:
                chunk = file.stream.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                file_size += len(chunk)
                if file_size > max_size:
                    code, msg, status = ErrorCode.VCF_UPLOAD_FAILED
                    return APIResponse.error(
                        code,
                        f"文件超出大小限制（{max_size / 1024 / 1024:.0f} MB）",
                        status_code=status,
                    )
                hasher.update(chunk)
                out.write(chunk)

        service = GeneticAnalysisServiceV2(db)
        genetic_file, quality_report = service.upload_vcf_file(
            user_id=user_id,
            file_content=temp_path,
            original_filename=file.filename,
            file_size=file_size,
            file_hash=hasher.hexdigest(),
        )

        return APIResponse.success(
            {
                "file_id": str(genetic_file.id),
                "filename": genetic_file.original_filename,
                "file_size": genetic_file.file_size,
                "file_hash": genetic_file.file_hash,
                "genome_version": genetic_file.genome_version,
                "status": genetic_file.status,
                "quality_report": quality_report,
                "uploaded_at": genetic_file.uploaded_at.isoformat() if genetic_file.uploaded_at else None
            },
            status_code=201
        )

    except ValueError as e:
        code, msg, status = ErrorCode.VCF_UPLOAD_FAILED
        return APIResponse.error(code, msg, {"error": str(e)}, status_code=status)
    except Exception as e:
        code, msg, status = ErrorCode.VCF_UPLOAD_FAILED
        return APIResponse.error(code, msg, {"error": str(e)}, status_code=status)
    finally:
        # The temp file only ever holds the upload long enough for the service to
        # validate and encrypt it; no plaintext copy survives the request.
        try:
            if os.path.exists(temp_path):
                os.remove(temp_path)
        except OSError:
            pass


@genetic_bp.route("/<file_id>", methods=["GET"])
@jwt_required()
def get_genetic_file(file_id):
    """Get genetic file details."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    genetic_file = GeneticFileService.get_genetic_file(db, file_id)
    if not genetic_file or genetic_file.user_id != user_id:
        code, msg, status = ErrorCode.NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    return APIResponse.success(
        {
            "file_id": str(genetic_file.id),
            "filename": genetic_file.original_filename,
            "file_size": genetic_file.file_size,
            "file_hash": genetic_file.file_hash,
            "genome_version": genetic_file.genome_version,
            "sample_count": genetic_file.sample_count,
            "target_snps_count": genetic_file.target_snps_count,
            "quality_score": genetic_file.quality_score,
            "analysis_percentage": genetic_file.analysis_percentage,
            "status": genetic_file.status,
            "uploaded_at": genetic_file.uploaded_at.isoformat() if genetic_file.uploaded_at else None
        }
    )


@genetic_bp.route("", methods=["GET"])
@jwt_required()
def list_genetic_files():
    """List all genetic files for current user."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    files = GeneticFileService.get_user_genetic_files(db, user_id)
    return APIResponse.success(
        [
            {
                "file_id": str(f.id),
                "filename": f.original_filename,
                "file_size": f.file_size,
                "genome_version": f.genome_version,
                "status": f.status,
                "quality_score": f.quality_score,
                "analysis_percentage": f.analysis_percentage,
                "uploaded_at": f.uploaded_at.isoformat() if f.uploaded_at else None
            }
            for f in files
        ]
    )


@genetic_bp.route("/<file_id>/consent", methods=["POST"])
@jwt_required()
def submit_consent(file_id):
    """Submit consent for genetic file."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    genetic_file = GeneticFileService.get_genetic_file(db, file_id)
    if not genetic_file or genetic_file.user_id != user_id:
        code, msg, status = ErrorCode.NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    data = request.get_json() or {}
    consent_type = data.get("consent_type", "").strip()
    consent_given = data.get("consent_given", False)

    if consent_type not in ConsentService.CONSENT_TYPES:
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, {"field": "consent_type"}, status_code=status)

    storage_duration = data.get("storage_duration")
    purpose = data.get("purpose")

    consent = ConsentService.create_consent(
        db,
        user_id=user_id,
        genetic_file_id=file_id,
        consent_type=consent_type,
        consent_given=consent_given,
        storage_duration=storage_duration,
        purpose=purpose
    )

    return APIResponse.success(
        {
            "consent_id": str(consent.id),
            "file_id": str(consent.genetic_file_id),
            "consent_type": consent.consent_type,
            "consent_given": consent.consent_given,
            "storage_duration": consent.storage_duration,
            "storage_expiry_date": consent.storage_expiry_date.isoformat() if consent.storage_expiry_date else None,
            "consent_date": consent.consent_date.isoformat() if consent.consent_date else None
        }
    )


@genetic_bp.route("/<file_id>/consent", methods=["GET"])
@jwt_required()
def get_consents(file_id):
    """Get all consents for a genetic file."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    genetic_file = GeneticFileService.get_genetic_file(db, file_id)
    if not genetic_file or genetic_file.user_id != user_id:
        code, msg, status = ErrorCode.NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    summary = ConsentService.get_consent_summary(db, file_id)
    return APIResponse.success(summary)


@genetic_bp.route("/<file_id>/delete", methods=["POST"])
@jwt_required()
def delete_genetic_file(file_id):
    """Request deletion of genetic file."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    genetic_file = GeneticFileService.get_genetic_file(db, file_id)
    if not genetic_file or genetic_file.user_id != user_id:
        code, msg, status = ErrorCode.NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    # Delete file
    success = GeneticFileService.delete_genetic_file(db, file_id)

    if success:
        return APIResponse.success({
            "message": "Genetic file has been deleted",
            "file_id": file_id
        })
    else:
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, msg, status_code=status)
