#!/usr/bin/env python3
"""Grant a membership tier to a user, registering the account if it is missing.

The script talks to the same database as the Flask app (``backend/instance/sportif.db``
for the default SQLite setup, resolved by ``database.get_database_url``).

Usage:
    python grant_membership.py                                    # interactive
    python grant_membership.py --email a@b.com                    # 自动生成密码
    python grant_membership.py --email a@b.com --password secret123
    python grant_membership.py --email a@b.com --tier professional --days 90 --yes

For an existing account the password is only touched when ``--password`` is given,
so ``--password`` doubles as a password reset for an account whose password was lost.
"""

from __future__ import annotations

import argparse
import secrets
import sys
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent

# ``.env`` is not loaded by Python automatically; loading it here keeps DB_TYPE /
# DB_PATH / DB_* identical to what ``python app.py`` resolves.
load_dotenv(BACKEND_DIR.parent / ".env")

from auth_service import AuthService  # noqa: E402  (import after load_dotenv)
from database import get_database_url, get_session  # noqa: E402
from membership_service import MembershipService  # noqa: E402
from models import Membership, User  # noqa: E402

TIERS = tuple(MembershipService.TIER_FEATURES)
MIN_PASSWORD_LENGTH = 8


def parse_args() -> argparse.Namespace:
    """Parse command line arguments."""
    parser = argparse.ArgumentParser(description="注册/升级某个账号的会员等级")
    parser.add_argument("--email", help="账号邮箱；不传则交互式询问")
    parser.add_argument("--password", help="密码；新账号不传则自动生成，老账号传了则重置密码")
    parser.add_argument("--tier", default="premium", choices=TIERS, help="目标等级，默认 premium")
    parser.add_argument("--days", type=int, default=365, help="有效期天数，默认 365")
    parser.add_argument("--language", default="zh_CN", help="新账号的语言偏好")
    parser.add_argument("--yes", action="store_true", help="不询问确认，直接执行")
    return parser.parse_args()


def validate_password(password: str) -> str:
    """Reject passwords the register endpoint would reject."""
    if len(password) < MIN_PASSWORD_LENGTH:
        sys.exit(f"密码至少需要 {MIN_PASSWORD_LENGTH} 位")
    return password


def resolve_email(value: Optional[str]) -> str:
    """Return a validated email, asking for it when not supplied."""
    email = (value or input("邮箱: ")).strip()
    if "@" not in email:
        sys.exit(f"邮箱格式不正确: {email!r}")
    return email


def create_account(session, email: str, args: argparse.Namespace) -> "tuple[User, str]":
    """Register a new user (with the default free membership).

    Returns the user together with the plain password, which is only known here.
    """
    password = validate_password(args.password) if args.password else secrets.token_urlsafe(9)
    user, error = AuthService.register_user(session, email, password, args.language)
    if error:
        sys.exit(f"注册失败: {error}")
    print(f"已创建账号: {email}")
    return user, password


def apply_membership(session, args: argparse.Namespace, email: str) -> None:
    """Register the account if needed, then upgrade its membership."""
    user = session.query(User).filter(User.email == email).first()
    password: Optional[str] = None

    if user is None:
        user, password = create_account(session, email, args)
    elif args.password:
        user.password_hash = AuthService.hash_password(validate_password(args.password))
        session.commit()
        print("账号已存在，已重置密码")
    else:
        print(f"账号已存在，直接升级: {email}")

    existing = session.query(Membership).filter(Membership.user_id == user.id).all()
    if existing and not any(m.status == "active" for m in existing):
        print(f"提示: 该账号有 {len(existing)} 条非 active 会员记录，将新增一条 active 记录")

    membership = MembershipService.upgrade_membership(session, user.id, args.tier, args.days)

    print("\n升级完成")
    print(f"  用户 ID   : {user.id}")
    print(f"  邮箱      : {user.email}")
    if password:
        print(f"  登录密码  : {password}  ← 请立即记录")
    print(f"  等级      : {membership.tier} ({membership.status})")
    print(f"  到期时间  : {membership.expires_at}")
    print(f"  权益      : {MembershipService.get_features_for_tier(membership.tier)}")


def main() -> None:
    """Entry point: collect the registration info and upgrade the account."""
    args = parse_args()
    if args.days < 1:
        sys.exit("--days 必须大于 0")
    email = resolve_email(args.email)

    print(f"数据库: {get_database_url()}")
    print(f"目标: {email} -> {args.tier} / {args.days} 天")
    if not args.yes and input("确认执行？[y/N] ").strip().lower() not in ("y", "yes"):
        sys.exit("已取消")

    session = get_session()
    try:
        apply_membership(session, args, email)
    finally:
        session.close()


if __name__ == "__main__":
    main()
