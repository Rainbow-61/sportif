"""启动迁移必须给**老库**补上模型里后加的列。

**这条守的是 2026-10-17 的真实事故**：`profiles.medical_history` 只写了一个独立脚本
（`migrations/add_profile_medical_history.py`）却没在开发库上跑过。`create_all()` 只建
不存在的表，`run_migrations_flask()` 以前只播种动作库 —— 于是启动日志一路"迁移完成"，
而 `/api/v1/profiles/` 的 GET 和 POST 全 500：

    sqlite3.OperationalError: no such column: profiles.medical_history

前端只看到一句 ``Request failed``（500 返回的是 HTML），用户报告"保存个人资料失败"。
事后修法不是"再跑一次脚本"，而是**把补列并进启动迁移**，让任何老库启动一次就自愈。

这里用 SQLite 的 ``ALTER TABLE ... DROP COLUMN``（3.35+）造一个"老库"，
再跑 `run_migrations_flask` 验证列被补回来，顺带验证幂等。
"""

import sqlite3
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from migrations import _MISSING_COLUMNS, ensure_missing_columns, run_migrations_flask  # noqa: E402
from models import Base  # noqa: E402


def _columns(engine, table: str) -> set:
    with engine.connect() as conn:
        rows = conn.exec_driver_sql(f"PRAGMA table_info({table})").fetchall()
    return {row[1] for row in rows}


@pytest.fixture
def schema(flask_app):
    engine = get_engine()
    Base.metadata.create_all(engine)
    return engine


def _drop_column(engine, table: str, column: str) -> None:
    """把列删掉，模拟"这个库建于加列之前"。SQLite 3.35+ 支持 DROP COLUMN。"""
    with engine.begin() as conn:
        conn.exec_driver_sql(f"ALTER TABLE {table} DROP COLUMN {column}")


def test_missing_columns_list_covers_the_columns_we_added_late():
    """清单本身也要守：新加的列如果忘了登记，老库就永远补不上。"""
    listed = {(table, column) for table, column, _ in _MISSING_COLUMNS}
    assert ("profiles", "medical_history") in listed, "medical_history 必须在启动补列清单里"
    assert ("users", "nickname") in listed
    assert ("users", "email_verified_at") in listed
    assert ("users", "password_changed_at") in listed


def test_startup_repair_adds_the_missing_profile_column(schema):
    """老库缺列 → 启动迁移把它补回来（这就是那次 500 的根因）。"""
    assert "medical_history" in _columns(schema, "profiles"), "新库本来就该有这列"

    _drop_column(schema, "profiles", "medical_history")
    assert "medical_history" not in _columns(schema, "profiles"), "造老库失败（SQLite 太旧？）"

    run_migrations_flask(db)

    assert "medical_history" in _columns(schema, "profiles"), "启动迁移没有补回 medical_history"


def test_startup_repair_is_idempotent(schema):
    """列都在时什么也不做（不能因为"没有要补的"就报错或重复 ALTER）。"""
    _drop_column(schema, "profiles", "medical_history")

    assert ensure_missing_columns(db) == ["profiles.medical_history"]
    assert ensure_missing_columns(db) == []
    assert ensure_missing_columns(db) == []


def test_profile_api_works_after_the_repair(schema, client, user_factory, auth_headers):
    """接口层回归：补完列之后 GET / POST 都要真的能用（不是"列存在"就算完）。"""
    _drop_column(schema, "profiles", "medical_history")
    run_migrations_flask(db)

    headers = auth_headers(user_factory())

    empty = client.get("/api/v1/profiles/", headers=headers)
    assert empty.status_code == 200, empty.get_json()
    assert empty.get_json()["data"]["exists"] is False

    saved = client.post("/api/v1/profiles/", headers=headers, json={
        "height_cm": 178, "weight_kg": 72,
        "medical_history": {"cardiovascular": {"diagnosed": True}},
    })
    assert saved.status_code == 201, saved.get_json()
    data = saved.get_json()["data"]
    assert data["bmi"] == 22.7
    assert data["requires_medical_clearance"] is True


def test_column_repair_skips_tables_that_do_not_exist_yet(flask_app, monkeypatch):
    """首次建库时表还不存在：跳过而不是抛异常（那张表由 create_all 建，自带全部列）。"""
    import migrations as migrations_module

    monkeypatch.setattr(
        migrations_module, "_MISSING_COLUMNS", (("no_such_table", "x", "INTEGER"),),
    )
    assert migrations_module.ensure_missing_columns(db) == []
