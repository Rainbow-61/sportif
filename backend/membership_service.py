"""Membership and entitlements management service."""

from datetime import datetime, timedelta
from sqlalchemy.orm import Session
from models import Membership, User


class MembershipService:
    """Handles membership and entitlements operations."""

    TIER_FEATURES = {
        "free": {
            "can_upload_vcf": False,
            "can_analyze_vcf": False,
            "can_create_plans": True,
            "can_record_training": True,
            "can_view_body_map": True,
            "can_access_community": True,
            "max_stored_vcf": 0,
            "report_analysis_type": None
        },
        "premium": {
            "can_upload_vcf": True,
            "can_analyze_vcf": True,
            "can_create_plans": True,
            "can_record_training": True,
            "can_view_body_map": True,
            "can_access_community": True,
            "max_stored_vcf": 1,
            "report_analysis_type": "basic",
            "reports_per_month": 2
        },
        "professional": {
            "can_upload_vcf": True,
            "can_analyze_vcf": True,
            "can_create_plans": True,
            "can_record_training": True,
            "can_view_body_map": True,
            "can_access_community": True,
            "max_stored_vcf": 5,
            "report_analysis_type": "advanced",
            "reports_per_month": 10
        }
    }

    @staticmethod
    def get_user_membership(db: Session, user_id: str) -> Membership:
        """Get user's current membership."""
        membership = db.query(Membership).filter(
            Membership.user_id == user_id,
            Membership.status == "active"
        ).first()
        return membership

    @staticmethod
    def get_user_tier(db: Session, user_id: str) -> str:
        """Get user's current tier (default to free)."""
        membership = MembershipService.get_user_membership(db, user_id)
        return membership.tier if membership else "free"

    @staticmethod
    def can_user_access_feature(db: Session, user_id: str, feature: str) -> bool:
        """Check if user can access a specific feature."""
        tier = MembershipService.get_user_tier(db, user_id)
        features = MembershipService.TIER_FEATURES.get(tier, {})
        return features.get(feature, False)

    @staticmethod
    def upgrade_membership(db: Session, user_id: str, new_tier: str, duration_days: int = 30) -> Membership:
        """Upgrade user membership to a new tier."""
        membership = MembershipService.get_user_membership(db, user_id)

        if not membership:
            membership = Membership(user_id=user_id)
            db.add(membership)

        membership.tier = new_tier
        membership.status = "active"
        membership.started_at = datetime.utcnow()
        membership.expires_at = datetime.utcnow() + timedelta(days=duration_days)
        membership.auto_renew = False

        db.commit()
        db.refresh(membership)
        return membership

    @staticmethod
    def get_features_for_tier(tier: str) -> dict:
        """Get all features available for a tier."""
        return MembershipService.TIER_FEATURES.get(tier, {})

    @staticmethod
    def is_membership_active(membership: Membership) -> bool:
        """Check if membership is currently active."""
        if not membership or membership.status != "active":
            return False
        if membership.expires_at and datetime.utcnow() > membership.expires_at:
            return False
        return True
