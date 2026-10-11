#!/usr/bin/env python3
"""Create tables and seed reference data. Run ONCE before the first start.

Why this is a separate step: ``app.py`` calls ``db.create_all()`` and
``run_migrations_flask()`` inside ``if __name__ == "__main__"``, which never runs
under gunicorn (the app is imported as ``app:app``). Starting gunicorn without
running this first leaves an empty database, and the first registration fails
with "no such table: users".

Idempotent: ``create_all()`` skips existing tables, and
``run_migrations_flask()`` checks for already-seeded muscle groups and exercises
before inserting.

    set -a; . /etc/sportif/sportif.env; set +a
    /srv/sportif/backend/venv/bin/python /srv/sportif/deploy/init_db.py
"""

import sys
from pathlib import Path

# Python puts this script's directory (deploy/) on sys.path, not the working
# directory, so "import app" would fail. Point at backend/ explicitly to make the
# script runnable from anywhere.
BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from migrations import run_migrations_flask  # noqa: E402


def main() -> None:
    with app.app_context():
        db.create_all()
        print("OK   tables created (existing tables left untouched)")
        run_migrations_flask(db)
        print("OK   reference data seeded (idempotent)")
    print("\nNext: sudo systemctl start sportif")


if __name__ == "__main__":
    main()
