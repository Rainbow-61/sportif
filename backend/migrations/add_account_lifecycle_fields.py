"""Add account-lifecycle columns and the ``auth_tokens`` table.

    cd backend && python migrations/add_account_lifecycle_fields.py

``create_all()`` never alters an existing table, so an already-deployed database
needs this before the new code runs - otherwise every query touching ``users``
fails with ``no such column: users.email_verified_at``.

Idempotent: existing columns/tables are detected and reported, not re-added.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, inspect, text  # noqa: E402

from database import get_database_url  # noqa: E402
from models import AuthToken, User  # noqa: E402

#: (table, column, DDL type). TIMESTAMP is understood by both SQLite and Postgres.
NEW_COLUMNS = (
    ("users", "email_verified_at", "TIMESTAMP"),
    ("users", "password_changed_at", "TIMESTAMP"),
)


def upgrade() -> None:
    engine = create_engine(get_database_url())
    inspector = inspect(engine)

    with engine.begin() as conn:
        for table, column, ddl_type in NEW_COLUMNS:
            existing = {col["name"] for col in inspector.get_columns(table)}
            if column in existing:
                print(f"  = {table}.{column} 已存在，跳过")
                continue
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_type}"))
            print(f"  + {table}.{column} ({ddl_type})")

    # A brand-new table is exactly what create_all() is safe for.
    User.metadata.create_all(engine, tables=[AuthToken.__table__])
    print("  + auth_tokens（已存在则自动跳过）")


if __name__ == "__main__":
    print("为账号生命周期补列 / 建表")
    upgrade()
    print("完成")
