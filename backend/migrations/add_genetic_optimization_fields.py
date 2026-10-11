"""
添加基因优化字段到 training_plans 表
运行: cd backend && python migrations/add_genetic_optimization_fields.py
"""
import sys
import os

# 添加父目录到 Python 路径
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import text, create_engine
from database import get_database_url

def upgrade():
    """添加字段"""
    print("=" * 80)
    print("🔧 添加基因优化字段到 training_plans")
    print("=" * 80)
    print()

    # 创建数据库引擎
    engine = create_engine(get_database_url())

    with engine.begin() as conn:
        try:
            # SQLite 不支持 ADD COLUMN IF NOT EXISTS，需要分别处理
            conn.execute(text("""
                ALTER TABLE training_plans
                ADD COLUMN aerobic_ratio FLOAT DEFAULT 0.4
            """))
            print("  ✅ 添加 aerobic_ratio")

        except Exception as e:
            if 'duplicate column name' in str(e).lower() or 'already exists' in str(e).lower():
                print("  ℹ️  aerobic_ratio 已存在")
            else:
                print(f"  ⚠️  aerobic_ratio: {e}")

        try:
            conn.execute(text("""
                ALTER TABLE training_plans
                ADD COLUMN strength_ratio FLOAT DEFAULT 0.6
            """))
            print("  ✅ 添加 strength_ratio")

        except Exception as e:
            if 'duplicate column name' in str(e).lower() or 'already exists' in str(e).lower():
                print("  ℹ️  strength_ratio 已存在")
            else:
                print(f"  ⚠️  strength_ratio: {e}")

        try:
            conn.execute(text("""
                ALTER TABLE training_plans
                ADD COLUMN rest_days_per_week INTEGER DEFAULT 2
            """))
            print("  ✅ 添加 rest_days_per_week")

        except Exception as e:
            if 'duplicate column name' in str(e).lower() or 'already exists' in str(e).lower():
                print("  ℹ️  rest_days_per_week 已存在")
            else:
                print(f"  ⚠️  rest_days_per_week: {e}")

        try:
            conn.execute(text("""
                ALTER TABLE training_plans
                ADD COLUMN intensity_modifier FLOAT DEFAULT 1.0
            """))
            print("  ✅ 添加 intensity_modifier")

        except Exception as e:
            if 'duplicate column name' in str(e).lower() or 'already exists' in str(e).lower():
                print("  ℹ️  intensity_modifier 已存在")
            else:
                print(f"  ⚠️  intensity_modifier: {e}")

        try:
            conn.execute(text("""
                ALTER TABLE training_plans
                ADD COLUMN volume_modifier FLOAT DEFAULT 1.0
            """))
            print("  ✅ 添加 volume_modifier")

        except Exception as e:
            if 'duplicate column name' in str(e).lower() or 'already exists' in str(e).lower():
                print("  ℹ️  volume_modifier 已存在")
            else:
                print(f"  ⚠️  volume_modifier: {e}")

    print()
    print("=" * 80)
    print("✅ 迁移完成")
    print("=" * 80)
    print()
    print("新增字段:")
    print("  - aerobic_ratio (Float, default=0.4)")
    print("  - strength_ratio (Float, default=0.6)")
    print("  - rest_days_per_week (Integer, default=2)")
    print("  - intensity_modifier (Float, default=1.0)")
    print("  - volume_modifier (Float, default=1.0)")
    print()

if __name__ == '__main__':
    upgrade()
