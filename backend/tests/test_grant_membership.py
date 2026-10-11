"""Tests for ``grant_membership.py`` (the admin upgrade script).

The script is exercised in-process: ``conftest.py`` already points ``DB_PATH`` at a
throwaway SQLite file, so ``main()`` writes to the temp database and never to
``backend/instance/sportif.db``.
"""

import sys
from typing import Optional

import pytest

import grant_membership
from auth_service import AuthService
from database import get_engine, get_session
from models import Base, Membership, User


@pytest.fixture(autouse=True)
def _schema():
    """Make sure the throwaway test database has the tables this script needs."""
    Base.metadata.create_all(get_engine())
    yield


def run_script(monkeypatch, *argv: str) -> None:
    """Invoke the script's entry point as if it were run from the command line."""
    monkeypatch.setattr(sys, "argv", ["grant_membership.py", *argv])
    grant_membership.main()


def load(email: str) -> Optional[dict]:
    """Return plain values for an account (detached ORM objects are unusable)."""
    session = get_session()
    try:
        user = session.query(User).filter(User.email == email).first()
        if user is None:
            return None
        membership = session.query(Membership).filter(Membership.user_id == user.id).first()
        return {
            "user_id": str(user.id),
            "password_hash": user.password_hash,
            "tier": membership.tier,
            "status": membership.status,
        }
    finally:
        session.close()


def test_creates_account_and_upgrades_it(monkeypatch, capsys):
    """A missing account is registered and ends up on the requested tier."""
    email = "script_create@example.com"
    run_script(monkeypatch, "--email", email, "--password", "scripttest123",
               "--tier", "premium", "--days", "30", "--yes")

    account = load(email)
    assert account is not None
    assert (account["tier"], account["status"]) == ("premium", "active")

    out = capsys.readouterr().out
    assert email in out and "premium" in out


def test_existing_account_gets_new_tier_and_password(monkeypatch):
    """Running again on an existing account changes tier and resets the password."""
    email = "script_reset@example.com"
    run_script(monkeypatch, "--email", email, "--password", "firstpass123", "--yes")
    run_script(monkeypatch, "--email", email, "--password", "secondpass123",
               "--tier", "professional", "--yes")

    account = load(email)
    assert account["tier"] == "professional"

    class _User:  # AuthService.verify_password only needs ``password_hash``
        password_hash = account["password_hash"]

    assert AuthService.verify_password(_User(), "secondpass123")
    assert not AuthService.verify_password(_User(), "firstpass123")


def test_short_password_is_rejected(monkeypatch):
    """The password length rule of the register endpoint is enforced up front."""
    with pytest.raises(SystemExit):
        run_script(monkeypatch, "--email", "short@example.com", "--password", "abc", "--yes")

    assert load("short@example.com") is None


def test_invalid_email_is_rejected(monkeypatch):
    """Email validation happens before any database work."""
    with pytest.raises(SystemExit):
        run_script(monkeypatch, "--email", "not-an-email", "--yes")
