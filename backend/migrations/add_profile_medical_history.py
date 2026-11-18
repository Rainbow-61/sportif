"""Add the ``profiles.medical_history`` column.

    cd backend && python migrations/add_profile_medical_history.py

「我的」页新增的「个人资料」tab 要登记伤病史 / 心血管 / 呼吸 / 备注（**不含用药**），
所以 `profiles` 需要一列 JSON 存这块。``create_all()`` 不会给**已有表**加列，
已部署的库必须先跑这个脚本，否则任何查询 `profiles` 的语句都会以
``no such column: profiles.medical_history`` 失败。

幂等：列已存在时只报告，不重复添加。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, inspect, text  # noqa: E402

from database import get_database_url  # noqa: E402

#: (table, column, DDL type)。SQLite 与 PostgreSQL 都接受 `JSON` 类型名。
NEW_COLUMNS = (
    ("profiles", "medical_history", "JSON"),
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

    # 刻意不回填：病史只有本人知道。给老用户写一个"无病史"的默认值
    # 等于替用户做了医学陈述，之后也无法区分"没填"和"填了没有"。


if __name__ == "__main__":
    print("给 profiles 表加 medical_history 列")
    upgrade()
    print("完成")
