"""邮件通道：SMTP 未配置时必须走控制台兜底，而不是让整个流程失败。

这条路径不是"降级凑合"——在拿到邮件服务商之前，它是找回密码**唯一**可用的通道，
所以它本身要被测到。约束有两条：

1. ``mailer.send()`` 在没配置时把内容写进日志并返回 ``False``，**绝不抛异常**。
   抛了就会让 ``POST /auth/password-reset`` 变成 500，而该接口对"邮箱是否已注册"
   必须给出完全相同的响应 —— 一个 500 就足以泄露出账号是否存在。
2. 日志里必须带收件人与正文，否则开发环境根本拿不到那条重置链接。
"""

import logging
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import mailer  # noqa: E402


@pytest.fixture(autouse=True)
def _clean_smtp_env(monkeypatch):
    """每个用例都从"没有 SMTP 配置"开始，避免受开发机环境变量影响。"""
    for name in ("SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("APP_BASE_URL", raising=False)


def test_missing_smtp_falls_back_to_the_log_without_raising(caplog):
    assert mailer.is_configured() is False

    with caplog.at_level(logging.WARNING):
        delivered = mailer.send("user@example.com", "主题行", "正文里的重置链接")

    assert delivered is False, "没有 SMTP 就不能声称邮件已发送"
    assert "user@example.com" in caplog.text
    assert "正文里的重置链接" in caplog.text, "开发者要能从日志里拿到链接继续流程"


def test_configured_flag_follows_the_environment(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.example.com")
    assert mailer.is_configured() is True


def test_empty_smtp_host_counts_as_unset(monkeypatch):
    """``.env`` 里常见的 `SMTP_HOST=` 空值不能被当成"已配置"。"""
    monkeypatch.setenv("SMTP_HOST", "")
    assert mailer.is_configured() is False


def test_build_link_respects_app_base_url(monkeypatch):
    monkeypatch.setenv("APP_BASE_URL", "https://sportif.example.com/")
    assert mailer.build_link("/reset-password.html", "abc123") == (
        "https://sportif.example.com/reset-password.html?token=abc123"
    )


def test_build_link_defaults_to_localhost():
    assert mailer.build_link("/verify-email.html", "t") == (
        "http://127.0.0.1:8000/verify-email.html?token=t"
    )


def test_password_reset_body_is_chinese_for_zh_users(caplog):
    with caplog.at_level(logging.WARNING):
        mailer.send_password_reset("user@example.com", "https://x/reset-password.html?token=t", "zh_CN")
    assert "密码重置" in caplog.text


def test_password_reset_body_is_english_for_en_users(caplog):
    with caplog.at_level(logging.WARNING):
        mailer.send_password_reset("user@example.com", "https://x/reset-password.html?token=t", "en")
    assert "Reset your Sportif password" in caplog.text
