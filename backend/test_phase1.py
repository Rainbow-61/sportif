"""Unit tests for Phase 1 functionality."""

import pytest
import json
from datetime import datetime
from pathlib import Path

# 必须在导入 app 之前执行：conftest 把 DB_PATH 指向临时文件。
# `python test_phase1.py`（不经 pytest）会跳过 conftest 的自动加载，这个 import
# 保证直接运行脚本时依然是隔离的（本模块会调用 db.drop_all()）。
import conftest  # noqa: F401  # isort: skip

from app import app, db
from models import User, Profile, Membership, GeneticFile, GeneticConsent
from auth_service import AuthService
from membership_service import MembershipService
from genetic_file_service import GeneticFileService
from consent_service import ConsentService
from migrations import init_db


@pytest.fixture(scope="function")
def client():
    """Create test client."""
    app.config["TESTING"] = True
    app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///:memory:"
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

    with app.app_context():
        db.create_all()
        yield app.test_client()
        db.session.remove()
        db.drop_all()


@pytest.fixture
def test_user(client):
    """Create test user."""
    with app.app_context():
        user = User(
            email="test@example.com",
            password_hash=AuthService.hash_password("Test@12345"),
            language="zh_CN",
            status="active"
        )
        db.session.add(user)
        db.session.flush()

        membership = Membership(
            user_id=user.id,
            tier="free",
            status="active"
        )
        db.session.add(membership)
        db.session.commit()
        db.session.refresh(user)
        return user


class TestAuthentication:
    """Test user authentication endpoints."""

    def test_register_success(self, client):
        """Test successful user registration."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": "newuser@example.com",
                "password": "Password@123",
                "language": "zh_CN"
            }
        )
        assert response.status_code == 201
        data = json.loads(response.data)
        assert data["success"] is True
        assert "access_token" in data["data"]
        assert data["data"]["email"] == "newuser@example.com"

    def test_register_missing_email(self, client):
        """Test registration with missing email."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "password": "Password@123"
            }
        )
        assert response.status_code == 400
        data = json.loads(response.data)
        assert data["success"] is False

    def test_register_invalid_email(self, client):
        """Test registration with invalid email."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": "invalid-email",
                "password": "Password@123"
            }
        )
        assert response.status_code == 400

    def test_register_short_password(self, client):
        """Test registration with short password."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": "test@example.com",
                "password": "short"
            }
        )
        assert response.status_code == 400

    def test_login_success(self, client, test_user):
        """Test successful login."""
        response = client.post(
            "/api/v1/auth/login",
            json={
                "email": "test@example.com",
                "password": "Test@12345"
            }
        )
        assert response.status_code == 200
        data = json.loads(response.data)
        assert data["success"] is True
        assert "access_token" in data["data"]

    def test_login_wrong_password(self, client, test_user):
        """Test login with wrong password."""
        response = client.post(
            "/api/v1/auth/login",
            json={
                "email": "test@example.com",
                "password": "WrongPassword"
            }
        )
        assert response.status_code == 401

    def test_login_user_not_found(self, client):
        """Unknown address must be indistinguishable from a wrong password.

        This used to assert 404, which made the endpoint an account-enumeration
        oracle: anyone could check whether an address is registered without
        knowing its password.
        """
        response = client.post(
            "/api/v1/auth/login",
            json={
                "email": "nonexistent@example.com",
                "password": "Password@123"
            }
        )
        assert response.status_code == 401
        assert json.loads(response.data)["error"]["code"] == "INVALID_CREDENTIALS"


class TestMembership:
    """Test membership management."""

    def test_free_tier_features(self):
        """Test free tier features."""
        with app.app_context():
            features = MembershipService.get_features_for_tier("free")
            assert features["can_upload_vcf"] is False
            assert features["can_analyze_vcf"] is False
            assert features["can_create_plans"] is True
            assert features["max_stored_vcf"] == 0

    def test_premium_tier_features(self):
        """Test premium tier features."""
        with app.app_context():
            features = MembershipService.get_features_for_tier("premium")
            assert features["can_upload_vcf"] is True
            assert features["can_analyze_vcf"] is True
            assert features["max_stored_vcf"] == 1
            assert features["reports_per_month"] == 2

    def test_upgrade_membership(self, test_user):
        """Test membership upgrade."""
        with app.app_context():
            membership = MembershipService.upgrade_membership(
                db.session,
                test_user.id,
                "premium",
                duration_days=30
            )
            assert membership.tier == "premium"
            assert membership.status == "active"

    def test_user_tier_free_default(self, test_user):
        """Test that default user tier is free."""
        with app.app_context():
            tier = MembershipService.get_user_tier(db.session, test_user.id)
            assert tier == "free"


class TestGeneticFileService:
    """Test genetic file management."""

    def test_validate_vcf_file_type(self):
        """Test VCF file type validation."""
        is_valid, file_type = GeneticFileService.validate_file_type("sample.vcf")
        assert is_valid is True
        assert file_type == "vcf"

        is_valid, file_type = GeneticFileService.validate_file_type("sample.vcf.gz")
        assert is_valid is True
        assert file_type == "vcf.gz"

        is_valid, _ = GeneticFileService.validate_file_type("sample.txt")
        assert is_valid is False

    def test_validate_file_size(self):
        """Test file size validation."""
        assert GeneticFileService.validate_file_size(100 * 1024 * 1024) is True
        assert GeneticFileService.validate_file_size(600 * 1024 * 1024) is False

    def test_create_genetic_file(self, test_user):
        """Test creating genetic file record."""
        with app.app_context():
            genetic_file = GeneticFileService.create_genetic_file(
                db.session,
                user_id=test_user.id,
                filename="sample.vcf",
                file_size=10485760,
                file_hash="abc123def456",
                genome_version="GRCh38"
            )
            assert genetic_file.user_id == test_user.id
            assert genetic_file.original_filename == "sample.vcf"
            assert genetic_file.status == "uploaded"
            assert genetic_file.storage_encrypted is True


class TestConsent:
    """Test genetic consent management."""

    def test_create_consent(self, test_user):
        """Test creating consent record."""
        with app.app_context():
            genetic_file = GeneticFileService.create_genetic_file(
                db.session,
                user_id=test_user.id,
                filename="sample.vcf",
                file_size=10485760,
                file_hash="abc123def456"
            )

            consent = ConsentService.create_consent(
                db.session,
                user_id=test_user.id,
                genetic_file_id=genetic_file.id,
                consent_type="save_original",
                consent_given=True,
                storage_duration="permanent"
            )
            assert consent.consent_given is True
            assert consent.consent_type == "save_original"

    def test_revoke_consent(self, test_user):
        """Test revoking consent."""
        with app.app_context():
            genetic_file = GeneticFileService.create_genetic_file(
                db.session,
                user_id=test_user.id,
                filename="sample.vcf",
                file_size=10485760,
                file_hash="abc123def456"
            )

            ConsentService.create_consent(
                db.session,
                user_id=test_user.id,
                genetic_file_id=genetic_file.id,
                consent_type="analysis",
                consent_given=True
            )

            ConsentService.revoke_consent(
                db.session,
                genetic_file_id=genetic_file.id,
                consent_type="analysis"
            )

            has_consent = ConsentService.has_consent(
                db.session,
                genetic_file_id=genetic_file.id,
                consent_type="analysis"
            )
            assert has_consent is False

    def test_has_consent(self, test_user):
        """Test checking if consent exists."""
        with app.app_context():
            genetic_file = GeneticFileService.create_genetic_file(
                db.session,
                user_id=test_user.id,
                filename="sample.vcf",
                file_size=10485760,
                file_hash="abc123def456"
            )

            ConsentService.create_consent(
                db.session,
                user_id=test_user.id,
                genetic_file_id=genetic_file.id,
                consent_type="save_original",
                consent_given=True
            )

            has_consent = ConsentService.has_consent(
                db.session,
                genetic_file_id=genetic_file.id,
                consent_type="save_original"
            )
            assert has_consent is True

    def test_get_consent_summary(self, test_user):
        """Test getting consent summary."""
        with app.app_context():
            genetic_file = GeneticFileService.create_genetic_file(
                db.session,
                user_id=test_user.id,
                filename="sample.vcf",
                file_size=10485760,
                file_hash="abc123def456"
            )

            ConsentService.create_consent(
                db.session,
                user_id=test_user.id,
                genetic_file_id=genetic_file.id,
                consent_type="save_original",
                consent_given=True
            )

            summary = ConsentService.get_consent_summary(db.session, genetic_file.id)
            assert "save_original" in summary
            assert summary["save_original"]["given"] is True


class TestAuthServiceUnit:
    """Test authentication service utilities."""

    def test_password_hashing(self):
        """Test password hashing."""
        password = "MyPassword@123"
        hashed = AuthService.hash_password(password)
        assert hashed != password

        from werkzeug.security import check_password_hash
        assert check_password_hash(hashed, password) is True
        assert check_password_hash(hashed, "WrongPassword") is False

    def test_generate_tokens(self, test_user):
        """Test JWT token generation."""
        with app.app_context():
            tokens = AuthService.generate_tokens(test_user)
            assert "access_token" in tokens
            assert "refresh_token" in tokens
            assert tokens["token_type"] == "Bearer"
