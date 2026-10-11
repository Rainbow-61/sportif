"""User profile API routes."""

from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy.orm import Session
from uuid import UUID
import uuid

from api_response import APIResponse, ErrorCode
from models import User, Profile

profile_bp = Blueprint("profiles", __name__, url_prefix="/api/v1/profiles")


@profile_bp.route("/", methods=["POST"])
@jwt_required()
def create_profile():
    """Create or update user profile."""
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

    data = request.get_json() or {}

    # Check if profile already exists
    profile = db.query(Profile).filter(Profile.user_id == user_id).first()
    if not profile:
        profile = Profile(user_id=user_id)
        db.add(profile)

    # Update profile fields
    if "age" in data:
        profile.age = data.get("age")
    if "gender" in data:
        profile.gender = data.get("gender")
    if "height_cm" in data:
        profile.height_cm = data.get("height_cm")
    if "weight_kg" in data:
        profile.weight_kg = data.get("weight_kg")
    if "fitness_level" in data:
        profile.fitness_level = data.get("fitness_level")
    if "current_goals" in data:
        profile.current_goals = data.get("current_goals", [])
    if "sports_experience" in data:
        profile.sports_experience = data.get("sports_experience")

    db.commit()
    db.refresh(profile)

    return APIResponse.success(
        {
            "profile_id": str(profile.id),
            "user_id": str(profile.user_id),
            "age": profile.age,
            "gender": profile.gender,
            "height_cm": profile.height_cm,
            "weight_kg": profile.weight_kg,
            "fitness_level": profile.fitness_level,
            "current_goals": profile.current_goals,
            "sports_experience": profile.sports_experience,
            "created_at": profile.created_at.isoformat() if profile.created_at else None,
            "updated_at": profile.updated_at.isoformat() if profile.updated_at else None
        },
        status_code=201
    )


@profile_bp.route("/", methods=["GET"])
@jwt_required()
def get_profile():
    """Get user profile."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    profile = db.query(Profile).filter(Profile.user_id == user_id).first()
    if not profile:
        return APIResponse.error("NOT_FOUND", "Profile not found", status_code=404)

    # Check if user has genetic data
    from models import GeneticFile
    has_genetic = db.query(GeneticFile).filter_by(user_id=user_id).first() is not None

    return APIResponse.success({
        "profile_id": str(profile.id),
        "user_id": str(profile.user_id),
        "age": profile.age,
        "gender": profile.gender,
        "height_cm": profile.height_cm,
        "weight_kg": profile.weight_kg,
        "fitness_level": profile.fitness_level,
        "current_goals": profile.current_goals,
        "sports_experience": profile.sports_experience,
        "has_genetic_data": has_genetic,
        "created_at": profile.created_at.isoformat() if profile.created_at else None,
        "updated_at": profile.updated_at.isoformat() if profile.updated_at else None
    })
    """Get current user's profile."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    profile = db.query(Profile).filter(Profile.user_id == user_id).first()
    if not profile:
        code, msg, status = ErrorCode.NOT_FOUND
        return APIResponse.error(code, msg, {"resource": "profile"}, status_code=status)

    # Check if user has genetic data
    from models import GeneticFile
    has_genetic = db.query(GeneticFile).filter_by(user_id=user_id).first() is not None

    return APIResponse.success(
        {
            "profile_id": str(profile.id),
            "user_id": str(profile.user_id),
            "age": profile.age,
            "gender": profile.gender,
            "height_cm": profile.height_cm,
            "weight_kg": profile.weight_kg,
            "fitness_level": profile.fitness_level,
            "current_goals": profile.current_goals,
            "sports_experience": profile.sports_experience,
            "has_genetic_data": has_genetic,
            "created_at": profile.created_at.isoformat() if profile.created_at else None,
            "updated_at": profile.updated_at.isoformat() if profile.updated_at else None
        }
    )


@profile_bp.route("/language", methods=["PUT"])
@jwt_required()
def update_language():
    """Update user language preference."""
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

    data = request.get_json() or {}
    language = data.get("language", "").strip()

    if not language or language not in ["zh_CN", "en_US"]:
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, {"field": "language"}, status_code=status)

    user.language = language
    db.commit()

    return APIResponse.success(
        {
            "user_id": str(user.id),
            "language": user.language
        }
    )
