"""Authentication API routes."""

import logging
import uuid
from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy.orm import Session

import mailer
from api_response import APIResponse, ErrorCode
from auth_service import AuthService
from models import User

logger = logging.getLogger(__name__)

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

    # 昵称在注册表单里是可填可不填的：缺省/空串 = "还没设过"（NULL），
    # 页面按渲染时回退成邮箱前缀，不把猜测写进库（见 my-app.js 的同一条规则）。
    # ⚠️ 以前这里**根本没读 nickname**，前端也把它丢了 —— 用户填的名字就这么消失了。
    raw_nickname = data.get("nickname")
    nickname = None
    if isinstance(raw_nickname, str) and raw_nickname.strip():
        nickname, nickname_error = normalize_nickname(raw_nickname)
        if nickname_error:
            code, msg, status = nickname_error
            return APIResponse.error(
                code,
                msg,
                {"field": "nickname", "max_length": NICKNAME_MAX_LENGTH},
                status_code=status,
            )

    db = current_app.db
    user, error = AuthService.register_user(db, email, password, language, nickname=nickname)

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
            "nickname": user.nickname,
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
        if error == "USER_INACTIVE":
            code, msg, status = ErrorCode.USER_INACTIVE
            return APIResponse.error(code, msg, status_code=status)
        # Unknown address and wrong password answer identically (401). Replying
        # 404 for one of them would let anyone test whether an email is
        # registered without knowing its password.
        code, msg, status = ErrorCode.INVALID_CREDENTIALS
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

    return APIResponse.success(_serialize_me(db, user))


def _serialize_me(db, user) -> dict:
    """``/auth/me`` 的响应体（GET 与 PATCH 共用同一份形状）。

    会员部分：``tier`` 只在会员**确实有效**（``status == active`` 且未过期）时才给出
    真实等级，否则一律 ``"free"``。以前这里直接回 ``membership.tier``，于是一个
    过期（或 refunded/cancelled）的会员记录仍会让界面显示 PREMIUM —— 权益中间层
    ``MembershipService.get_user_tier()`` 用的是 ``get_user_membership()``（只按
    ``status == active`` 过滤），到期后同样会把它当有效会员。
    """
    from membership_service import MembershipService
    from models import Membership

    membership = db.query(Membership).filter(Membership.user_id == user.id).first()
    membership_active = bool(membership) and MembershipService.is_membership_active(membership)
    effective_tier = "free"
    if membership_active:
        effective_tier = (
            membership.tier if membership.tier in MembershipService.TIER_FEATURES else "free"
        )

    membership_data = None
    if membership:
        membership_data = {
            "tier": effective_tier,
            "status": membership.status,
            "expires_at": membership.expires_at.isoformat() if membership.expires_at else None,
            "auto_renew": membership.auto_renew
        }

    return {
        "user_id": str(user.id),
        "email": user.email,
        # NULL = 用户还没选过昵称；前端此时显示邮箱前缀作为占位（不写库）。
        "nickname": user.nickname,
        "language": user.language,
        "status": user.status,
        "email_verified": user.email_verified_at is not None,
        "email_verified_at": user.email_verified_at.isoformat() if user.email_verified_at else None,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login": user.last_login.isoformat() if user.last_login else None,
        "membership": membership_data
    }


#: 昵称长度上限（与 ``models.User.nickname`` 的 VARCHAR(40) 一致）。
NICKNAME_MAX_LENGTH = 40


def normalize_nickname(raw) -> tuple:
    """把入参整理成可以入库的昵称，返回 ``(nickname, error_code)``。

    只做两件必要的事：去首尾空白、拒绝控制字符与超长。**不**限制字符集 ——
    昵称可以是中文、emoji、空格，做正则白名单只会误伤真实用户。
    """
    if not isinstance(raw, str):
        return None, ErrorCode.INVALID_REQUEST

    nickname = raw.strip()
    if not nickname:
        return None, ErrorCode.MISSING_FIELD
    if len(nickname) > NICKNAME_MAX_LENGTH:
        return None, ErrorCode.INVALID_REQUEST
    if any(ch.isprintable() is False for ch in nickname):
        return None, ErrorCode.INVALID_REQUEST
    return nickname, None


@auth_bp.route("/me", methods=["PATCH"])
@jwt_required()
def update_current_user():
    """更新当前用户的可编辑资料（目前只有昵称）。

    邮箱不可改（它是账号标识且未验证），密码走 ``POST /auth/password``。
    """
    data = request.get_json(silent=True) or {}
    if "nickname" not in data:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, {"field": "nickname"}, status_code=status)

    user = _current_user()
    if user is None:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    nickname, error = normalize_nickname(data.get("nickname"))
    if error:
        code, msg, status = error
        details = {"field": "nickname", "max_length": NICKNAME_MAX_LENGTH}
        return APIResponse.error(code, msg, details, status_code=status)

    db = current_app.db
    user.nickname = nickname
    db.commit()
    db.refresh(user)

    return APIResponse.success(_serialize_me(db, user))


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
    """Logout user.

    JWTs are stateless, so this cannot invalidate the presented token - the
    client just drops it. What *does* revoke already-issued tokens is changing
    or resetting the password: ``app.py``'s blocklist loader rejects any token
    minted before ``users.password_changed_at``.
    """
    return APIResponse.success({"message": "Successfully logged out"})


# ── Account lifecycle helpers ────────────────────────────────────────────────

def _client_ip():
    """Best-effort client IP, recorded on issued tokens as an audit trail."""
    return request.remote_addr


def _auth_error(error: str):
    """Map an AuthService error token onto the standard error envelope."""
    mapping = {
        "PASSWORD_TOO_SHORT": ErrorCode.PASSWORD_TOO_SHORT,
        "PASSWORD_UNCHANGED": ErrorCode.PASSWORD_UNCHANGED,
        "INVALID_PASSWORD": ErrorCode.INVALID_CREDENTIALS,
        "INVALID_TOKEN": ErrorCode.INVALID_TOKEN,
        "USER_INACTIVE": ErrorCode.USER_INACTIVE,
        "USER_NOT_FOUND": ErrorCode.USER_NOT_FOUND,
        "MISSING_FIELD": ErrorCode.MISSING_FIELD,
    }
    code, message, status = mapping.get(error, ErrorCode.INVALID_REQUEST)
    return APIResponse.error(code, message, status_code=status)


def _current_user():
    """Load the signed-in user, or None when the token is unusable."""
    db = current_app.db
    try:
        user_id = uuid.UUID(get_jwt_identity())
    except (ValueError, TypeError):
        return None
    return db.query(User).filter(User.id == user_id).first()


# ── Password reset ──────────────────────────────────────────────────────────

@auth_bp.route("/password-reset", methods=["POST", "OPTIONS"])
def request_password_reset():
    """Start a password reset.

    Always answers 200 with the same body, whether or not the address exists -
    a different answer would make this an account-enumeration oracle.
    ``mail_configured`` reports a *deployment* fact (SMTP_HOST unset, so nothing
    was actually delivered), never an account fact.
    """
    if request.method == "OPTIONS":
        from flask import make_response
        return make_response('', 200)

    data = request.get_json() or {}
    email = (data.get("email") or "").strip()
    if not email:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    AuthService.request_password_reset(current_app.db, email, _client_ip())
    return APIResponse.success({
        "message": "如果该邮箱已注册，我们已发送重置链接。",
        "mail_configured": mailer.is_configured(),
    })


@auth_bp.route("/password-reset/confirm", methods=["POST"])
def confirm_password_reset():
    """Finish a reset using the token from the emailed link."""
    data = request.get_json() or {}
    token = (data.get("token") or "").strip()
    new_password = (data.get("new_password") or "").strip()

    if not token or not new_password:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    user, error = AuthService.confirm_password_reset(current_app.db, token, new_password)
    if error:
        return _auth_error(error)

    return APIResponse.success({
        "message": "密码已重置，请用新密码登录。",
        "email": user.email,
    })


# ── Password change (signed in) ─────────────────────────────────────────────

@auth_bp.route("/password", methods=["POST"])
@jwt_required()
def change_password():
    """Change the password of the signed-in user.

    Re-checks the current password, so a stolen access token alone cannot lock
    the owner out. On success every other session dies (password_changed_at).
    """
    data = request.get_json() or {}
    current_password = (data.get("current_password") or "").strip()
    new_password = (data.get("new_password") or "").strip()

    if not current_password or not new_password:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    user = _current_user()
    if user is None:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    ok, error = AuthService.change_password(current_app.db, user, current_password, new_password)
    if not ok:
        return _auth_error(error)

    return APIResponse.success({"message": "密码已更新，其他设备上的登录已失效。"})


# ── Email verification ─────────────────────────────────────────────────────

@auth_bp.route("/email-verification", methods=["POST"])
@jwt_required()
def request_email_verification():
    """Send (or resend) the address-verification link for the signed-in user."""
    user = _current_user()
    if user is None:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    if user.email_verified_at is not None:
        return APIResponse.success({
            "message": "邮箱已验证。",
            "already_verified": True,
            "email_verified": True,
        })

    AuthService.request_email_verification(current_app.db, user, _client_ip())
    return APIResponse.success({
        "message": "验证邮件已发送。",
        "already_verified": False,
        "email_verified": False,
        "mail_configured": mailer.is_configured(),
    })


@auth_bp.route("/email-verification/confirm", methods=["POST"])
def confirm_email_verification():
    """Consume a verification token from the emailed link."""
    data = request.get_json() or {}
    token = (data.get("token") or "").strip()
    if not token:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    user, error = AuthService.confirm_email_verification(current_app.db, token)
    if error:
        return _auth_error(error)

    return APIResponse.success({
        "message": "邮箱已验证。",
        "email": user.email,
        "email_verified": True,
    })


# ── Account deletion ───────────────────────────────────────────────────────

@auth_bp.route("/account", methods=["DELETE"])
@jwt_required()
def delete_account():
    """Permanently delete the account and all its data.

    Requires the current password **and** an explicit ``confirm=DELETE``: a
    stolen access token must not be enough to destroy someone's genome data.
    The encrypted VCFs are removed from disk as well as the rows.
    """
    data = request.get_json(silent=True) or {}
    password = (data.get("password") or "").strip()
    confirm = (data.get("confirm") or "").strip().upper()

    user = _current_user()
    if user is None:
        code, msg, status = ErrorCode.USER_NOT_FOUND
        return APIResponse.error(code, msg, status_code=status)

    if not password:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    if not AuthService.verify_password(user, password):
        code, msg, status = ErrorCode.INVALID_CREDENTIALS
        return APIResponse.error(code, msg, status_code=status)

    if confirm != "DELETE":
        return APIResponse.error(
            ErrorCode.INVALID_REQUEST, "请输入 DELETE 以确认注销", status_code=400
        )

    email = user.email
    user_id = str(user.id)
    removed, failures = AuthService.delete_account(current_app.db, user)

    if failures:
        # The account is gone; some files survived. Say so instead of reporting
        # a clean erasure - leftover genetic data is a privacy problem.
        logger.error("注销 %s(%s) 时未能删除部分基因文件：%s", email, user_id, failures)

    return APIResponse.success({
        "message": "账号已注销，数据已删除。",
        "email": email,
        "removed_files": removed,
        "cleanup_failures": failures,
    })
