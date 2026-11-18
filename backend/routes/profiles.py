"""User profile API routes.

契约（2026-10-17 重写，配合「我的」页的「个人资料」tab）：

* `GET  /api/v1/profiles/` —— 永远 200。没有资料行时返回 `exists: false` 的空契约，
  前端渲染空表单即可 —— 404 会被前端当成"接口坏了"，而"还没填过"是正常状态。
* `POST /api/v1/profiles/` —— 局部更新（PATCH 语义：只改请求里出现的字段）。
  校验失败 400 + `details.field`，前端据此把错误标在对应输入框。
* `GET/POST` 都返回 `bmi` / `bmi_category` / `risk_flags` / `requires_medical_clearance`
  —— 派生值只在服务端算一次，前端不重复实现（避免两处口径不一致）。

⚠️ 路由是 `/api/v1/profiles/`（**带尾斜杠**）：Flask 的 `strict_slashes` 会对
`/profiles` 发 308 重定向，而 `fetch` 跟随重定向会丢 `Authorization` 头（401）。
"""

from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from uuid import UUID
import uuid

from api_response import APIResponse, ErrorCode
from models import User
from profile_service import (
    ProfileValidationError,
    get_or_create_profile,
    normalize_profile_input,
    serialize_profile,
)

profile_bp = Blueprint("profiles", __name__, url_prefix="/api/v1/profiles")


def _current_user_id():
    """JWT 身份 → UUID；非法时返回 (None, 错误响应)。"""
    try:
        return uuid.UUID(get_jwt_identity()), None
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return None, APIResponse.error(code, msg, status_code=status)


@profile_bp.route("/", methods=["GET"])
@jwt_required()
def get_profile():
    """Get (or empty) the current user's profile."""
    user_id, error = _current_user_id()
    if error:
        return error

    db = current_app.db
    from models import Profile

    profile = db.query(Profile).filter(Profile.user_id == user_id).first()
    payload = serialize_profile(profile)

    # 有没有基因数据仍然要给（「我的」页用它决定要不要提示上传）
    from models import GeneticFile
    payload["has_genetic_data"] = (
        db.query(GeneticFile).filter_by(user_id=user_id).first() is not None
    )
    return APIResponse.success(payload)


@profile_bp.route("/", methods=["POST"])
@jwt_required()
def create_profile():
    """Create or partially update the current user's profile."""
    user_id, error = _current_user_id()
    if error:
        return error

    db = current_app.db
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    data = request.get_json(silent=True) or {}
    try:
        updates = normalize_profile_input(data)
    except ProfileValidationError as exc:
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(
            code, str(exc), {"field": exc.field}, status_code=status
        )

    if not updates:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(
            code, msg, {"fields": "没有任何可更新的字段"}, status_code=status
        )

    profile = get_or_create_profile(db, user_id)
    for field, value in updates.items():
        setattr(profile, field, value)

    db.commit()
    db.refresh(profile)

    return APIResponse.success(serialize_profile(profile), status_code=201)


@profile_bp.route("/language", methods=["PUT"])
@jwt_required()
def update_language():
    """Update user language preference."""
    user_id, error = _current_user_id()
    if error:
        return error

    db = current_app.db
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
