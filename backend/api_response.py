"""API response formatting and error handling."""

from datetime import datetime, timezone
from typing import Any, Optional, Dict
from flask import jsonify


class APIResponse:
    """Standardized API response formatter."""

    @staticmethod
    def _timestamp() -> str:
        """UTC timestamp in RFC 3339 form (single ``Z``, no ``+00:00``)."""
        return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    @staticmethod
    def success(data: Any = None, message: str = None, status_code: int = 200) -> tuple:
        """
        Return successful response.

        Args:
            data: Response data
            message: Optional message
            status_code: HTTP status code

        Returns:
            Tuple of (response JSON, status code)
        """
        response = {
            "success": True,
            "data": data,
            "error": None,
            "timestamp": APIResponse._timestamp()
        }
        if message:
            response["message"] = message
        return jsonify(response), status_code

    @staticmethod
    def error(code, message: str = None, details: Optional[Dict] = None, status_code: int = None) -> tuple:
        """
        Return error response.

        Args:
            code: Error code string (e.g., 'INVALID_REQUEST') **or** an
                :class:`ErrorCode` tuple ``(code, message, status)``.  Routes pass
                both forms, so the tuple form is unpacked here instead of leaking
                a list into ``error.code`` and losing the intended HTTP status.
            message: Error message; falls back to the one inside ``code``.
            details: Additional error details.
            status_code: HTTP status code; falls back to the one inside ``code``.

        Returns:
            Tuple of (response JSON, status code)
        """
        default_message = None
        default_status = None

        if isinstance(code, (tuple, list)):
            parts = list(code)
            code = parts[0] if parts else "ERROR"
            default_message = parts[1] if len(parts) > 1 else None
            default_status = parts[2] if len(parts) > 2 else None

        error_obj = {
            "code": code,
            "message": message or default_message or "请求失败",
            "details": details or {}
        }
        response = {
            "success": False,
            "data": None,
            "error": error_obj,
            "timestamp": APIResponse._timestamp()
        }
        return jsonify(response), status_code or default_status or 400


class ErrorCode:
    """Standard error codes."""

    # Auth errors
    EMAIL_ALREADY_EXISTS = ("EMAIL_ALREADY_EXISTS", "该邮箱已被注册", 409)
    USER_NOT_FOUND = ("USER_NOT_FOUND", "用户不存在", 404)
    INVALID_PASSWORD = ("INVALID_PASSWORD", "邮箱或密码错误", 401)
    USER_INACTIVE = ("USER_INACTIVE", "用户账户已禁用", 403)
    UNAUTHORIZED = ("UNAUTHORIZED", "未授权的请求", 401)
    TOKEN_EXPIRED = ("TOKEN_EXPIRED", "令牌已过期", 401)
    TOKEN_INVALID = ("TOKEN_INVALID", "令牌无效", 401)

    # Validation errors
    INVALID_REQUEST = ("INVALID_REQUEST", "请求参数无效", 400)
    MISSING_FIELD = ("MISSING_FIELD", "缺少必需字段", 400)
    INVALID_EMAIL = ("INVALID_EMAIL", "邮箱格式无效", 400)
    PASSWORD_TOO_SHORT = ("PASSWORD_TOO_SHORT", "密码长度至少为8位", 400)
    PASSWORD_UNCHANGED = ("PASSWORD_UNCHANGED", "新密码不能与当前密码相同", 400)
    #: One code for "no such address" and "wrong password" on purpose: distinct
    #: answers let an attacker enumerate which emails are registered.
    INVALID_CREDENTIALS = ("INVALID_CREDENTIALS", "邮箱或密码错误", 401)
    INVALID_TOKEN = ("INVALID_TOKEN", "链接无效或已过期，请重新获取", 400)
    #: SMTP_HOST is empty, so a reset/verification mail cannot be delivered.
    MAIL_NOT_CONFIGURED = ("MAIL_NOT_CONFIGURED", "邮件通道未配置，请联系管理员", 503)

    # Permission errors
    PERMISSION_DENIED = ("PERMISSION_DENIED", "没有权限访问该资源", 403)
    MEMBERSHIP_REQUIRED = ("MEMBERSHIP_REQUIRED", "需要付费会员身份", 403)

    # Resource errors
    NOT_FOUND = ("NOT_FOUND", "资源不存在", 404)
    RESOURCE_ALREADY_EXISTS = ("RESOURCE_ALREADY_EXISTS", "资源已存在", 409)

    # VCF/Gene errors
    VCF_UPLOAD_FAILED = ("VCF_UPLOAD_FAILED", "VCF 文件上传失败", 400)
    VCF_INVALID_FORMAT = ("VCF_INVALID_FORMAT", "VCF 文件格式无效", 400)
    VCF_ANALYSIS_FAILED = ("VCF_ANALYSIS_FAILED", "VCF 分析失败", 500)
    VCF_CONSENT_REQUIRED = ("VCF_CONSENT_REQUIRED", "需要 VCF 使用授权", 403)

    # Server errors
    INTERNAL_ERROR = ("INTERNAL_ERROR", "服务器内部错误", 500)
    DATABASE_ERROR = ("DATABASE_ERROR", "数据库错误", 500)
