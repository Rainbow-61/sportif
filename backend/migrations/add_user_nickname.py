"""Add the ``users.nickname`` column.

    cd backend && python migrations/add_user_nickname.py

「我的」页的"昵称"以前是一个**假字段**：输入框默认值写死在 HTML 里，
保存只改内存（``// TODO: 发送到API``），刷新即丢；用户信息卡显示的其实是
"邮箱前缀"。现在昵称真正落到 ``users.nickname``。

``create_all()`` 不会给已有表加列，所以已部署的库必须先跑这个脚本，
否则任何查询 ``users`` 的语句都会以 ``no such column: users.nickname`` 失败。

幂等：列已存在时只报告，不重复添加。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine, inspect, text  # noqa: E402

from database import get_database_url  # noqa: E402

#: (table, column, DDL type). VARCHAR(40) 与 ``models.User.nickname`` 保持一致。
NEW_COLUMNS = (
    ("users", "nickname", "VARCHAR(40)"),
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

    # 刻意不回填：昵称是用户选的。把"邮箱前缀"写进库等于把一个从未被确认过的
    # 猜测固化成事实，之后用户改掉邮箱前缀也没法区分。


if __name__ == "__main__":
    print("为 users 补 nickname 列")
    upgrade()
    print("完成")
