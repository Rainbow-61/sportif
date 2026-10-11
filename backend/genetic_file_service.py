"""Genetic file management and validation service."""

import os
import hashlib
from datetime import datetime
from typing import Optional, Tuple
from pathlib import Path
from sqlalchemy.orm import Session

from models import GeneticFile


class GeneticFileService:
    """Handles genetic file upload, validation and storage."""

    ALLOWED_FILE_TYPES = ["vcf", "vcf.gz"]
    MAX_FILE_SIZE = 500 * 1024 * 1024  # 500 MB

    @staticmethod
    def calculate_file_hash(file_path: str) -> str:
        """Calculate SHA256 hash of a file."""
        sha256_hash = hashlib.sha256()
        with open(file_path, "rb") as f:
            for byte_block in iter(lambda: f.read(4096), b""):
                sha256_hash.update(byte_block)
        return sha256_hash.hexdigest()

    @staticmethod
    def validate_file_type(filename: str) -> Tuple[bool, Optional[str]]:
        """Validate file type based on extension."""
        extension = filename.split(".")[-1] if "." in filename else ""
        if filename.endswith(".vcf.gz"):
            return True, "vcf.gz"
        elif filename.endswith(".vcf"):
            return True, "vcf"
        else:
            return False, None

    @staticmethod
    def validate_file_size(file_size: int) -> bool:
        """Validate file size."""
        return file_size <= GeneticFileService.MAX_FILE_SIZE

    @staticmethod
    def validate_vcf_format(file_path: str) -> Tuple[bool, Optional[str]]:
        """
        Basic VCF format validation.

        Returns:
            Tuple of (is_valid, error_message)
        """
        try:
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                # Check for VCF header
                for line in f:
                    if line.startswith("##fileformat=VCF"):
                        return True, None
                    if line.startswith("#CHROM"):
                        # Found header without fileformat line
                        return True, None
                    if not line.startswith("#"):
                        # Data line without header
                        break

            return False, "VCF_INVALID_FORMAT"
        except Exception as e:
            return False, f"VCF_READ_ERROR: {str(e)}"

    @staticmethod
    def create_genetic_file(
        db: Session,
        user_id: str,
        filename: str,
        file_size: int,
        file_hash: str,
        genome_version: Optional[str] = None,
        sample_count: int = 1,
        storage_path: Optional[str] = None
    ) -> GeneticFile:
        """Create a genetic file record in database."""
        file_type = filename.split(".")[-1]
        if filename.endswith(".vcf.gz"):
            file_type = "vcf.gz"

        genetic_file = GeneticFile(
            user_id=user_id,
            file_type=file_type,
            original_filename=filename,
            file_size=file_size,
            file_hash=file_hash,
            genome_version=genome_version,
            sample_count=sample_count,
            status="uploaded",
            storage_path=storage_path,
            storage_encrypted=True
        )
        db.add(genetic_file)
        db.commit()
        db.refresh(genetic_file)
        return genetic_file

    @staticmethod
    def get_genetic_file(db: Session, file_id: str) -> Optional[GeneticFile]:
        """Get genetic file by ID."""
        return db.query(GeneticFile).filter(GeneticFile.id == file_id).first()

    @staticmethod
    def get_user_genetic_files(db: Session, user_id: str) -> list:
        """Get all genetic files for a user."""
        return db.query(GeneticFile).filter(GeneticFile.user_id == user_id).all()

    @staticmethod
    def update_file_quality_check(
        db: Session,
        file_id: str,
        quality_score: float,
        analysis_percentage: float,
        target_snps_count: int
    ) -> GeneticFile:
        """Update file quality check results."""
        genetic_file = GeneticFileService.get_genetic_file(db, file_id)
        if genetic_file:
            genetic_file.quality_score = quality_score
            genetic_file.analysis_percentage = analysis_percentage
            genetic_file.target_snps_count = target_snps_count
            genetic_file.status = "quality_checked"
            db.commit()
            db.refresh(genetic_file)
        return genetic_file

    @staticmethod
    def update_file_status(db: Session, file_id: str, status: str) -> GeneticFile:
        """Update file status."""
        genetic_file = GeneticFileService.get_genetic_file(db, file_id)
        if genetic_file:
            genetic_file.status = status
            db.commit()
            db.refresh(genetic_file)
        return genetic_file

    @staticmethod
    def delete_genetic_file(db: Session, file_id: str) -> bool:
        """
        Mark genetic file as deleted and remove storage.

        In production, this should:
        1. Remove from object storage
        2. Mark records as archived
        3. Revoke all related analysis permissions
        """
        genetic_file = GeneticFileService.get_genetic_file(db, file_id)
        if genetic_file:
            # Remove storage file if exists
            if genetic_file.storage_path:
                try:
                    # In production: delete from S3/COS
                    pass
                except Exception as e:
                    print(f"Error deleting storage: {e}")

            # Mark as archived instead of hard delete
            genetic_file.status = "archived"
            db.commit()
            return True
        return False
