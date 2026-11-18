"""Outbound email for the account lifecycle (password reset, email verification).

Deliberately pluggable and **non-fatal**: configure ``SMTP_*`` to actually
deliver mail, and with no SMTP configured the message is written to the log
instead of raising. That keeps the whole flow (issue token -> link -> confirm)
testable before an email provider exists, and it is why ``is_configured()`` is
exposed: callers can tell the user "邮件通道未配置" instead of silently
pretending a message went out.

Configuration (all optional):

    SMTP_HOST        empty => console fallback
    SMTP_PORT        587
    SMTP_USER / SMTP_PASSWORD
    SMTP_FROM        defaults to SMTP_USER
    SMTP_USE_TLS     true  (STARTTLS on 587)
    SMTP_USE_SSL     false (implicit TLS on 465)
    APP_BASE_URL     used to build the links, e.g. https://sportif.example.com
"""

import logging
import os
import smtplib
from email.message import EmailMessage
from typing import Optional

logger = logging.getLogger(__name__)

#: Short by design: a reset link is a bearer credential.
PASSWORD_RESET_TTL_MINUTES = 30
#: Longer: verifying a mailbox is not urgent and users may read mail late.
EMAIL_VERIFY_TTL_HOURS = 24


def _env(name: str, default: Optional[str] = None) -> Optional[str]:
    """Read an env var, treating empty string as unset."""
    value = os.getenv(name)
    return value if value not in (None, "") else default


def is_configured() -> bool:
    """True when SMTP_HOST is set, i.e. mail can actually be delivered."""
    return bool(_env("SMTP_HOST"))


def base_url() -> str:
    """Public base URL used inside links (no trailing slash)."""
    return (_env("APP_BASE_URL", "http://127.0.0.1:8000") or "").rstrip("/")


def build_link(path: str, token: str) -> str:
    """Absolute link for a frontend page, e.g. /reset-password.html?token=..."""
    separator = "&" if "?" in path else "?"
    return f"{base_url()}{path}{separator}token={token}"


def _from_address() -> str:
    return _env("SMTP_FROM") or _env("SMTP_USER") or "noreply@localhost"


def send(to: str, subject: str, body: str) -> bool:
    """Deliver one plain-text message.

    Returns True when SMTP accepted it, False when the console fallback was used
    instead. Never raises for a missing configuration; a real SMTP failure does
    propagate so the caller can decide (the flows here treat it as non-fatal).
    """
    if not is_configured():
        # Loud on purpose: without this line the reset flow is untestable in dev.
        logger.warning(
            "SMTP 未配置（SMTP_HOST 为空）——邮件未真正发送，内容如下：\n"
            "收件人: %s\n主题: %s\n%s",
            to, subject, body,
        )
        return False

    message = EmailMessage()
    message["From"] = _from_address()
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)

    host = _env("SMTP_HOST")
    port = int(_env("SMTP_PORT", "587"))
    timeout = 15

    if _env("SMTP_USE_SSL", "false").lower() in ("1", "true", "yes"):
        server = smtplib.SMTP_SSL(host, port, timeout=timeout)
    else:
        server = smtplib.SMTP(host, port, timeout=timeout)
        if _env("SMTP_USE_TLS", "true").lower() in ("1", "true", "yes"):
            server.starttls()

    try:
        user, password = _env("SMTP_USER"), _env("SMTP_PASSWORD")
        if user and password:
            server.login(user, password)
        server.send_message(message)
    finally:
        try:
            server.quit()
        except smtplib.SMTPException:
            pass

    logger.info("已发送邮件到 %s（主题：%s）", to, subject)
    return True


def _is_chinese(language: Optional[str]) -> bool:
    return (language or "zh").lower().startswith("zh")


def send_password_reset(to: str, link: str, language: str = "zh_CN") -> bool:
    """Send the password-reset link. Returns False when only logged."""
    if _is_chinese(language):
        subject = "Sportif 密码重置"
        body = (
            "我们收到了重置你 Sportif 账户密码的请求。\n\n"
            f"请在 {PASSWORD_RESET_TTL_MINUTES} 分钟内打开下面的链接设置新密码：\n{link}\n\n"
            "重置后，其他设备上已登录的会话会失效。\n"
            "如果这不是你本人操作，可以忽略本邮件，密码不会改变。\n"
        )
    else:
        subject = "Reset your Sportif password"
        body = (
            "We received a request to reset the password for your Sportif account.\n\n"
            f"Open this link within {PASSWORD_RESET_TTL_MINUTES} minutes to choose a new one:\n{link}\n\n"
            "Sessions signed in on other devices will be signed out.\n"
            "If you did not request this, you can ignore this email - your password is unchanged.\n"
        )
    return send(to, subject, body)


def send_email_verification(to: str, link: str, language: str = "zh_CN") -> bool:
    """Send the address-verification link. Returns False when only logged."""
    if _is_chinese(language):
        subject = "验证你的 Sportif 邮箱"
        body = (
            "请点击下面的链接验证这个邮箱地址：\n"
            f"{link}\n\n"
            f"链接 {EMAIL_VERIFY_TTL_HOURS} 小时内有效。\n"
            "如果这不是你本人操作，忽略本邮件即可。\n"
        )
    else:
        subject = "Verify your Sportif email"
        body = (
            "Open this link to verify this email address:\n"
            f"{link}\n\n"
            f"The link is valid for {EMAIL_VERIFY_TTL_HOURS} hours.\n"
            "If you did not create an account, you can ignore this email.\n"
        )
    return send(to, subject, body)
