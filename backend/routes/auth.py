"""Authentication API routes."""

import uuid
from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy.orm import Session

from api_response import APIResponse, ErrorCode
from auth_service import AuthService
from models import User

auth_bp = Blueprint("auth", __name__, url_prefix="/api/v1/auth")


@auth_bp.route("/register", methods=["POST", "OPTIONS"])
def register():
    """Register a new user."""
    from flask import make_response

    # Handle OPTIONS preflight
    if request.method == "OPTIONS":
        response = make_response('', 200)
        return response

    data = request.get_json() or {}

    # Validate input
    email = data.get("email", "").strip()
    password = data.get("password", "").strip()
    language = data.get("language", "zh_CN").strip()

    if not email or not password:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    if "@" not in email or "." not in email:
        code, msg, status = ErrorCode.INVALID_EMAIL
        return APIResponse.error(code, msg, status_code=status)

    if len(password) < 8:
        code, msg, status = ErrorCode.PASSWORD_TOO_SHORT
        return APIResponse.error(code, msg, status_code=status)

    db = current_app.db
    user, error = AuthService.register_user(db, email, password, language)

    if error:
        if error == "EMAIL_ALREADY_EXISTS":
            code, msg, status = ErrorCode.EMAIL_ALREADY_EXISTS
            return APIResponse.error(code, msg, status_code=status)
        else:
            code, msg, status = ErrorCode.INTERNAL_ERROR
            return APIResponse.error(code, msg, status_code=status)

    tokens = AuthService.generate_tokens(user)
    return APIResponse.success(
        {
            "user_id": str(user.id),
            "email": user.email,
            "language": user.language,
            **tokens
        },
        status_code=201
    )


@auth_bp.route("/login", methods=["POST", "OPTIONS"])
def login():
    """Login user and return JWT tokens."""
    from flask import make_response

    # Handle OPTIONS preflight
    if request.method == "OPTIONS":
        response = make_response('', 200)
        return response

    data = request.get_json() or {}

    email = data.get("email", "").strip()
    password = data.get("password", "").strip()

    if not email or not password:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    db = current_app.db
    user, error = AuthService.authenticate_user(db, email, password)

    if error:
        if error == "USER_NOT_FOUND":
            code, msg, status = ErrorCode.USER_NOT_FOUND
            return APIResponse.error(code, msg, status_code=status)
        elif error == "USER_INACTIVE":
            code, msg, status = ErrorCode.USER_INACTIVE
            return APIResponse.error(code, msg, status_code=status)
        else:
            code, msg, status = ErrorCode.INVALID_PASSWORD
            return APIResponse.error(code, msg, status_code=status)

    tokens = AuthService.generate_tokens(user)
    return APIResponse.success(
        {
            "user_id": str(user.id),
            "email": user.email,
            "language": user.language,
            **tokens
        }
    )


@auth_bp.route("/me", methods=["GET"])
@jwt_required()
def get_current_user():
    """Get current authenticated user."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    # 查询会员信息
    from models import Membership
    membership = db.query(Membership).filter(Membership.user_id == user.id).first()

    membership_data = None
    if membership:
        membership_data = {
            "tier": membership.tier,
            "status": membership.status,
            "expires_at": membership.expires_at.isoformat() if membership.expires_at else None,
            "auto_renew": membership.auto_renew
        }

    return APIResponse.success(
        {
            "user_id": str(user.id),
            "email": user.email,
            "language": user.language,
            "status": user.status,
            "created_at": user.created_at.isoformat() if user.created_at else None,
            "last_login": user.last_login.isoformat() if user.last_login else None,
            "membership": membership_data
        }
    )


@auth_bp.route("/refresh", methods=["POST"])
@jwt_required(refresh=True)
def refresh_token():
    """Refresh access token."""
    user_id_str = get_jwt_identity()

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    new_access_token = AuthService.refresh_access_token(str(user_id))

    return APIResponse.success(
        {
            "access_token": new_access_token,
            "token_type": "Bearer",
            "expires_in": 86400
        }
    )


@auth_bp.route("/logout", methods=["POST"])
@jwt_required()
def logout():
    """Logout user (token revocation would need Redis in production)."""
    return APIResponse.success({"message": "Successfully logged out"})
