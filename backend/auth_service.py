"""Authentication service for user registration, login and JWT."""

import os
from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
from werkzeug.security import generate_password_hash, check_password_hash
from flask_jwt_extended import create_access_token, create_refresh_token
from sqlalchemy.orm import Session

from models import User, Membership


class AuthService:
    """Handles user authentication operations."""

    @staticmethod
    def register_user(db: Session, email: str, password: str, language: str = "zh_CN") -> Tuple[Optional[User], Optional[str]]:
        """
        Register a new user.

        Args:
            db: Database session
            email: User email
            password: User password (plain text)
            language: User language preference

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
            status="active"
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
