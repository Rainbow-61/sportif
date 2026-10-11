"""Genetic consent and authorization management service."""

from datetime import datetime, timedelta
from typing import Optional, List
from sqlalchemy.orm import Session
from models import GeneticConsent, GeneticFile


class ConsentService:
    """Handles genetic data consent and authorization."""

    CONSENT_TYPES = [
        "save_original",      # 保存原始 VCF
        "analysis",           # 生成分析报告
        "upgrade_analysis",   # 升级分析
        "reinterpret",        # 重新解读
        "data_sharing"        # 数据分享
    ]

    @staticmethod
    def create_consent(
        db: Session,
        user_id: str,
        genetic_file_id: str,
        consent_type: str,
        consent_given: bool,
        storage_duration: Optional[str] = None,
        purpose: Optional[str] = None,
        consent_version: str = "1.0"
    ) -> GeneticConsent:
        """
        Create or update a genetic consent record.

        Args:
            db: Database session
            user_id: User ID
            genetic_file_id: Genetic file ID
            consent_type: Type of consent (save_original, analysis, etc.)
            consent_given: Whether consent was given
            storage_duration: Duration for storage (days, months, permanent)
            purpose: Purpose of the consent
            consent_version: Version of consent terms

        Returns:
            GeneticConsent object
        """
        # Check if consent already exists
        existing_consent = db.query(GeneticConsent).filter(
            GeneticConsent.genetic_file_id == genetic_file_id,
            GeneticConsent.consent_type == consent_type
        ).first()

        if existing_consent:
            existing_consent.consent_given = consent_given
            existing_consent.consent_date = datetime.utcnow()
            existing_consent.revoked_at = None if consent_given else datetime.utcnow()
        else:
            existing_consent = GeneticConsent(
                user_id=user_id,
                genetic_file_id=genetic_file_id,
                consent_type=consent_type,
                consent_given=consent_given,
                storage_duration=storage_duration,
                purpose=purpose,
                consent_version=consent_version
            )
            db.add(existing_consent)

        # Calculate expiry date if storage_duration is specified
        if consent_given and storage_duration and storage_duration != "permanent":
            if storage_duration == "days":
                existing_consent.storage_expiry_date = datetime.utcnow() + timedelta(days=30)
            elif storage_duration == "months":
                existing_consent.storage_expiry_date = datetime.utcnow() + timedelta(days=90)

        db.commit()
        db.refresh(existing_consent)
        return existing_consent

    @staticmethod
    def get_consent(
        db: Session,
        genetic_file_id: str,
        consent_type: str
    ) -> Optional[GeneticConsent]:
        """Get a specific consent record."""
        return db.query(GeneticConsent).filter(
            GeneticConsent.genetic_file_id == genetic_file_id,
            GeneticConsent.consent_type == consent_type
        ).first()

    @staticmethod
    def get_all_consents(db: Session, genetic_file_id: str) -> List[GeneticConsent]:
        """Get all consents for a genetic file."""
        return db.query(GeneticConsent).filter(
            GeneticConsent.genetic_file_id == genetic_file_id
        ).all()

    @staticmethod
    def has_consent(
        db: Session,
        genetic_file_id: str,
        consent_type: str
    ) -> bool:
        """Check if user has given consent for a specific type."""
        consent = ConsentService.get_consent(db, genetic_file_id, consent_type)
        if not consent or not consent.consent_given:
            return False

        # Check if consent has expired
        if consent.storage_expiry_date and datetime.utcnow() > consent.storage_expiry_date:
            return False

        # Check if consent has been revoked
        if consent.revoked_at:
            return False

        return True

    @staticmethod
    def revoke_consent(
        db: Session,
        genetic_file_id: str,
        consent_type: str
    ) -> bool:
        """Revoke a consent."""
        consent = ConsentService.get_consent(db, genetic_file_id, consent_type)
        if not consent:
            return False

        consent.revoked_at = datetime.utcnow()
        db.commit()
        return True

    @staticmethod
    def requires_save_original_consent(db: Session, genetic_file_id: str) -> bool:
        """Check if file needs save_original consent to be stored."""
        genetic_file = db.query(GeneticFile).filter(
            GeneticFile.id == genetic_file_id
        ).first()

        if not genetic_file:
            return False

        # If file is already stored, check if consent was given before
        return genetic_file.status in ["uploaded", "quality_checked"]

    @staticmethod
    def get_consent_summary(db: Session, genetic_file_id: str) -> dict:
        """Get a summary of all consents for a genetic file."""
        consents = ConsentService.get_all_consents(db, genetic_file_id)
        summary = {}

        for consent_type in ConsentService.CONSENT_TYPES:
            consent = next((c for c in consents if c.consent_type == consent_type), None)
            summary[consent_type] = {
                "given": consent.consent_given if consent else False,
                "date": consent.consent_date.isoformat() if consent and consent.consent_date else None,
                "revoked": consent.revoked_at is not None if consent else False,
                "expires": consent.storage_expiry_date.isoformat() if consent and consent.storage_expiry_date else None
            }

        return summary
