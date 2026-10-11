"""Database configuration and initialization."""

import os
import sys
from pathlib import Path
from urllib.parse import quote_plus

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from models import Base

#: ``backend/`` - relative SQLite paths live in ``backend/instance`` because that
#: is where Flask-SQLAlchemy puts them.  Resolving them here as well keeps the
#: ORM sessions (including the genetic-analysis background worker) on exactly the
#: same file as the Flask app.
BACKEND_DIR = Path(__file__).resolve().parent
INSTANCE_DIR = BACKEND_DIR / "instance"

# Shared engine so sessions can be handed to background workers without
# rebuilding a connection pool per request.
_ENGINE = None


def _running_test_modules() -> bool:
    """True when the process is executing test modules (pytest or directly)."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return True
    if "pytest" in sys.modules:
        return True
    # A direct ``python test_phase1.py`` run: pytest is not loaded, but the test
    # module itself is.
    return any(
        name.startswith("test_") or name.startswith("conftest")
        for name in list(sys.modules)
    )


def _guard_test_process(db_path: Path) -> None:
    """Refuse to hand a test process the live development database.

    ``backend/conftest.py`` redirects ``DB_PATH`` to a temp file, but that only
    applies under **pytest**.  Running a test module as a script (``python
    test_phase1.py``) skips ``conftest.py`` entirely, so the module's
    ``db.drop_all()`` wipes ``backend/instance/sportif.db`` - which is exactly
    what happened twice (2026-10-10, the second time via
    ``python test_api_integration.py``).  Turning it into a hard error makes the
    failure loud instead of destructive.
    """
    if not _running_test_modules() or os.getenv("DB_PATH"):
        return
    if db_path.resolve() != (INSTANCE_DIR / "sportif.db").resolve():
        return

    raise RuntimeError(
        "检测到测试代码正在使用开发数据库 "
        f"({db_path})，已阻止访问。请通过 pytest 运行测试（backend/conftest.py 会把 "
        "DB_PATH 指向临时文件），或显式设置 DB_PATH=<临时文件>。"
        "直接运行测试脚本会清空开发库。"
    )


def get_database_url():
    """Get database URL from environment or use default."""
    db_type = os.getenv("DB_TYPE", "sqlite")

    if db_type == "postgresql":
        db_user = os.getenv("DB_USER", "sportif")
        db_password = os.getenv("DB_PASSWORD", "sportif_dev")
        db_host = os.getenv("DB_HOST", "localhost")
        db_port = os.getenv("DB_PORT", "5432")
        db_name = os.getenv("DB_NAME", "sportif")
        db_password = quote_plus(db_password)
        return f"postgresql+psycopg2://{db_user}:{db_password}@{db_host}:{db_port}/{db_name}"

    # Default to SQLite for development
    db_path = Path(os.getenv("DB_PATH", "sportif.db"))
    if not db_path.is_absolute():
        db_path = INSTANCE_DIR / db_path
    _guard_test_process(db_path)
    # Forward slashes: a Windows path with backslashes is not a valid SQLAlchemy
    # URL and silently opens a different (empty) database file.
    return f"sqlite:///{db_path.as_posix()}"


def get_engine():
    """Return the process-wide SQLAlchemy engine.

    SQLite connections are opened with ``check_same_thread=False`` because the
    genetic analysis runs in a background thread with its own session.
    """
    global _ENGINE
    if _ENGINE is None:
        url = get_database_url()
        connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        _ENGINE = create_engine(url, connect_args=connect_args, pool_pre_ping=True, future=True)
    return _ENGINE


def init_db():
    """Initialize database with all tables."""
    engine = create_engine(get_database_url(), echo=False)
    Base.metadata.create_all(engine)
    return engine


def get_session():
    """Get a new database session bound to the shared engine."""
    return sessionmaker(bind=get_engine())()


def get_background_session():
    """Session for work that runs outside the request/teardown lifecycle."""
    return sessionmaker(bind=get_engine())()


if __name__ == "__main__":
    init_db()
    print("Database initialized successfully.")
