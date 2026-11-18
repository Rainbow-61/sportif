"""Authentication service for user registration, login and JWT."""

import hashlib
import logging
import os
import secrets
import shutil
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Tuple
from werkzeug.security import generate_password_hash, check_password_hash
from flask_jwt_extended import create_access_token, create_refresh_token
from sqlalchemy.orm import Session

import mailer
from models import AuthToken, Membership, User

logger = logging.getLogger(__name__)


class AuthService:
    """Handles user authentication operations."""

    @staticmethod
    def register_user(
        db: Session,
        email: str,
        password: str,
        language: str = "zh_CN",
        nickname: Optional[str] = None,
    ) -> Tuple[Optional[User], Optional[str]]:
        """
        Register a new user.

        Args:
            db: Database session
            email: User email
            password: User password (plain text)
            language: User language preference
            nickname: Optional display name from the sign-up form. ``None``/``""``
                means "not chosen yet" and is stored as NULL (the UI falls back to
                the email local part at render time, never writing that guess).

        Returns:
            Tuple of (User object, error message) - one will be None
        """
        existing_user = db.query(User).filter(User.email == email).first()
        if existing_user:
            return None, "EMAIL_ALREADY_EXISTS"

        password_hash = generate_password_hash(password, method="pbkdf2:sha256")
        new_user = User(
            email=email,
            password_hash=password_hash,
            language=language,
            status="active",
            nickname=(nickname or None),
        )
        db.add(new_user)
        db.flush()

        free_membership = Membership(
            user_id=new_user.id,
            tier="free",
            status="active"
        )
        db.add(free_membership)
        db.commit()
        db.refresh(new_user)

        return new_user, None

    @staticmethod
    def authenticate_user(db: Session, email: str, password: str) -> Tuple[Optional[User], Optional[str]]:
        """
        Authenticate user with email and password.

        Args:
            db: Database session
            email: User email
            password: User password (plain text)

        Returns:
            Tuple of (User object, error message) - one will be None
        """
        user = db.query(User).filter(User.email == email).first()
        if not user:
            return None, "USER_NOT_FOUND"

        if user.status != "active":
            return None, "USER_INACTIVE"

        if not check_password_hash(user.password_hash, password):
            return None, "INVALID_PASSWORD"

        user.last_login = datetime.now(timezone.utc)
        db.commit()
        db.refresh(user)

        return user, None

    @staticmethod
    def generate_tokens(user: User) -> dict:
        """
        Generate JWT access and refresh tokens.

        Args:
            user: User object

        Returns:
            Dictionary with access_token and refresh_token
        """
        access_token = create_access_token(
            identity=str(user.id),
            expires_delta=timedelta(hours=24)
        )
        refresh_token = create_refresh_token(
            identity=str(user.id),
            expires_delta=timedelta(days=30)
        )
        return {
            "access_token": access_token,
            "refresh_token": refresh_token,
            "token_type": "Bearer",
            "expires_in": 86400
        }

    @staticmethod
    def refresh_access_token(user_id: str) -> str:
        """
        Generate a new access token from refresh token.

        Args:
            user_id: User ID

        Returns:
            New access token
        """
        return create_access_token(
            identity=user_id,
            expires_delta=timedelta(hours=24)
        )

    @staticmethod
    def hash_password(password: str) -> str:
        """
        Hash a plain text password.

        Args:
            password: Plain text password

        Returns:
            Hashed password
        """
        return generate_password_hash(password, method="pbkdf2:sha256")

    @staticmethod
    def verify_password(user: User, password: str) -> bool:
        """
        Verify if password matches user's password hash.

        Args:
            user: User object
            password: Plain text password to verify

        Returns:
            True if password matches, False otherwise
        """
        return check_password_hash(user.password_hash, password)

    # ── Password policy ─────────────────────────────────────────────────────

    #: Shared by registration, reset and change-password so the rule cannot drift.
    MIN_PASSWORD_LENGTH = 8

    @staticmethod
    def validate_password(password: str) -> Optional[str]:
        """Return an error code, or None when the password is acceptable."""
        if not password or len(password) < AuthService.MIN_PASSWORD_LENGTH:
            return "PASSWORD_TOO_SHORT"
        return None

    # ── Single-use tokens (password reset / email verification) ─────────────

    @staticmethod
    def _hash_token(raw_token: str) -> str:
        """Store only this: a database dump must not yield working reset links."""
        return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()

    @staticmethod
    def _issue_token(db: Session, user: User, purpose: str, ttl: timedelta,
                     requested_ip: Optional[str] = None) -> str:
        """Issue a token and invalidate any previous unused one of the same purpose.

        Only one live link per purpose may exist: if requesting a second reset
        left the first one working, an old email would stay a valid credential.
        """
        now = datetime.utcnow()
        db.query(AuthToken).filter(
            AuthToken.user_id == user.id,
            AuthToken.purpose == purpose,
            AuthToken.used_at.is_(None),
        ).update({"used_at": now}, synchronize_session=False)

        raw_token = secrets.token_urlsafe(32)
        db.add(AuthToken(
            user_id=user.id,
            purpose=purpose,
            token_hash=AuthService._hash_token(raw_token),
            # Naive UTC on purpose: the columns are timezone-naive, and mixing
            # aware/naive values makes comparisons raise on SQLite.
            expires_at=now + ttl,
            requested_ip=requested_ip,
        ))
        db.commit()
        return raw_token

    @staticmethod
    def _load_token(db: Session, raw_token: str, purpose: str) -> Optional[AuthToken]:
        """Return a usable token, or None when unknown / used / expired."""
        if not raw_token:
            return None
        token = (
            db.query(AuthToken)
            .filter(
                AuthToken.token_hash == AuthService._hash_token(raw_token),
                AuthToken.purpose == purpose,
            )
            .first()
        )
        if token is None or token.used_at is not None:
            return None
        if token.expires_at and token.expires_at < datetime.utcnow():
            return None
        return token

    # ── Password reset ─────────────────────────────────────────────────────

    @staticmethod
    def request_password_reset(db: Session, email: str,
                              requested_ip: Optional[str] = None) -> bool:
        """Generate a reset link for ``email`` when the account exists.

        Returns True if a link was produced. The caller must NOT surface this:
        answering differently for an unknown address turns the endpoint into an
        account-enumeration oracle.

        An SMTP failure is logged, not raised - the HTTP response is identical
        either way, and the operator sees the real problem in the log.
        """
        user = db.query(User).filter(User.email == email).first()
        if user is None or user.status != "active":
            return False

        raw_token = AuthService._issue_token(
            db, user, AuthToken.PURPOSE_PASSWORD_RESET,
            timedelta(minutes=mailer.PASSWORD_RESET_TTL_MINUTES), requested_ip,
        )
        link = mailer.build_link("/reset-password.html", raw_token)
        try:
            mailer.send_password_reset(user.email, link, user.language or "zh_CN")
        except Exception:  # noqa: BLE001 - smtplib raises a wide range
            logger.exception("发送密码重置邮件失败：%s", user.email)
        return True

    @staticmethod
    def confirm_password_reset(db: Session, raw_token: str,
                               new_password: str) -> Tuple[Optional[User], Optional[str]]:
        """Consume a reset token and set the new password."""
        error = AuthService.validate_password(new_password)
        if error:
            return None, error

        token = AuthService._load_token(db, raw_token, AuthToken.PURPOSE_PASSWORD_RESET)
        if token is None:
            return None, "INVALID_TOKEN"

        user = token.user
        if user is None or user.status != "active":
            return None, "USER_INACTIVE"

        AuthService._set_password(db, user, new_password)
        token.used_at = datetime.utcnow()
        db.commit()
        return user, None

    # ── Password change (signed in) ─────────────────────────────────────────

    @staticmethod
    def _set_password(db: Session, user: User, new_password: str) -> None:
        """Set the hash and bump ``password_changed_at``.

        The bump is what revokes already-issued JWTs: ``app.py``'s blocklist
        loader rejects any token minted before this instant.
        """
        user.password_hash = AuthService.hash_password(new_password)
        user.password_changed_at = datetime.utcnow()
        db.commit()

    @staticmethod
    def change_password(db: Session, user: User, current_password: str,
                        new_password: str) -> Tuple[bool, Optional[str]]:
        """Change a password after re-checking the current one."""
        if not AuthService.verify_password(user, current_password):
            return False, "INVALID_PASSWORD"

        error = AuthService.validate_password(new_password)
        if error:
            return False, error

        if check_password_hash(user.password_hash, new_password):
            return False, "PASSWORD_UNCHANGED"

        AuthService._set_password(db, user, new_password)
        return True, None

    # ── Email verification ─────────────────────────────────────────────────

    @staticmethod
    def request_email_verification(db: Session, user: User,
                                  requested_ip: Optional[str] = None) -> bool:
        """Send a verification link. False when already verified."""
        if user.email_verified_at is not None:
            return False

        raw_token = AuthService._issue_token(
            db, user, AuthToken.PURPOSE_EMAIL_VERIFY,
            timedelta(hours=mailer.EMAIL_VERIFY_TTL_HOURS), requested_ip,
        )
        link = mailer.build_link("/verify-email.html", raw_token)
        try:
            mailer.send_email_verification(user.email, link, user.language or "zh_CN")
        except Exception:  # noqa: BLE001
            logger.exception("发送邮箱验证邮件失败：%s", user.email)
        return True

    @staticmethod
    def confirm_email_verification(db: Session,
                                   raw_token: str) -> Tuple[Optional[User], Optional[str]]:
        """Consume an email-verification token."""
        token = AuthService._load_token(db, raw_token, AuthToken.PURPOSE_EMAIL_VERIFY)
        if token is None:
            return None, "INVALID_TOKEN"

        user = token.user
        if user is None:
            return None, "USER_NOT_FOUND"

        user.email_verified_at = datetime.utcnow()
        token.used_at = datetime.utcnow()
        db.commit()
        return user, None

    # ── Account deletion ───────────────────────────────────────────────────

    @staticmethod
    def delete_account(db: Session, user: User,
                       storage_base_path: str = "data/genetic_files") -> Tuple[int, List[str]]:
        """Hard-delete the account and everything derived from it.

        Rows cascade from ``users``, but the encrypted VCFs live on **disk**: a
        row-only delete would leave the user's genome on the server after they
        asked us to erase it. Files are unlinked after the commit, so a failed
        commit cannot leave rows pointing at files that are already gone.

        Returns ``(removed_file_count, failures)``. Failures are returned rather
        than swallowed - leftover genetic data is a privacy problem, so the
        caller should log and alert on a non-empty list.
        """
        user_id = str(user.id)
        storage_paths = {f.storage_path for f in user.genetic_files if f.storage_path}
        # The per-user directory can also hold files whose rows were removed
        # earlier (or left behind by a failed upload).
        user_dir = os.path.join(storage_base_path, user_id)

        db.delete(user)
        db.commit()

        removed = 0
        failures: List[str] = []

        for path in storage_paths:
            try:
                if os.path.exists(path):
                    os.remove(path)
                    removed += 1
            except OSError as exc:
                failures.append(f"{path}: {exc}")

        if os.path.isdir(user_dir):
            try:
                shutil.rmtree(user_dir)
                removed += 1
            except OSError as exc:
                failures.append(f"{user_dir}: {exc}")

        logger.info("已注销账号 %s：删除 %d 个文件，失败 %d 个",
                    user_id, removed, len(failures))
        return removed, failures
