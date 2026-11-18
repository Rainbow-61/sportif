"""Database migrations and initialization."""

import os
from pathlib import Path
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import sessionmaker

from database import get_database_url, Base
from models import (
    User, Profile, Membership, GeneticFile, GeneticConsent,
    MuscleGroup, ExerciseLibrary, ExerciseMuscleMapping, BodyMapData, TrainingAdjustmentLog
)


def init_db():
    """Initialize database and create all tables."""
    db_url = get_database_url()
    engine = create_engine(db_url, echo=False)

    # Create all tables
    Base.metadata.create_all(engine)

    print("✓ Database tables created successfully")

    # Check if tables exist
    inspector = inspect(engine)
    tables = inspector.get_table_names()
    print(f"✓ Created {len(tables)} tables: {', '.join(sorted(tables))}")

    return engine


def drop_all_tables():
    """Drop all tables (for development only)."""
    db_url = get_database_url()
    engine = create_engine(db_url, echo=False)
    Base.metadata.drop_all(engine)
    print("✓ All tables dropped")


def get_session():
    """Get a database session."""
    db_url = get_database_url()
    engine = create_engine(db_url)
    Session = sessionmaker(bind=engine)
    return Session()


def migrate_001_initial_schema():
    """
    Migration 001: Create initial schema.

    Tables created:
    - users
    - profiles
    - memberships
    - genetic_files
    - genetic_consents
    """
    engine = init_db()
    print("✓ Migration 001: Initial schema created")


def migrate_002_add_audit_columns():
    """
    Migration 002: Add audit columns to all tables.

    This migration is a placeholder for adding:
    - created_at, updated_at to all tables
    - created_by, updated_by tracking
    """
    print("✓ Migration 002: Audit columns added (already in models)")


def migrate_003_initialize_exercise_library():
    """
    Migration 003: Initialize exercise library and muscle groups.

    Tables created:
    - muscle_groups
    - exercise_library
    - exercise_muscle_mappings
    - body_map_data
    - training_adjustment_logs
    """
    from uuid import uuid4
    from datetime import datetime

    session = get_session()

    # Check if muscle groups already exist
    existing_groups = session.query(MuscleGroup).count()
    if existing_groups > 0:
        print("✓ Migration 003: Exercise library already initialized")
        session.close()
        return

    # Define muscle groups (Chinese + English)
    muscle_groups_data = [
        ("胸", "Chest", "前胸部"),
        ("背", "Back", "后背部"),
        ("肩", "Shoulders", "肩部"),
        ("肱二头肌", "Biceps", "手臂前侧"),
        ("肱三头肌", "Triceps", "手臂后侧"),
        ("前臂", "Forearms", "前臂"),
        ("腹肌", "Abs", "腹部核心"),
        ("腰背", "Lower Back", "腰部"),
        ("腿部", "Legs", "下肢"),
        ("股四头肌", "Quadriceps", "大腿前侧"),
        ("腘绳肌", "Hamstrings", "大腿后侧"),
        ("小腿", "Calves", "小腿"),
        ("臀部", "Glutes", "臀肌"),
        ("手腕", "Wrists", "手腕关节"),
        ("肘", "Elbows", "肘关节"),
        ("膝", "Knees", "膝关节"),
        ("踝", "Ankles", "踝关节"),
    ]

    muscle_groups = {}
    for name_cn, name_en, position in muscle_groups_data:
        mg = MuscleGroup(
            id=uuid4(),
            name=name_cn,
            name_en=name_en,
            anatomical_position=position,
            created_at=datetime.utcnow()
        )
        session.add(mg)
        muscle_groups[name_cn] = mg

    session.commit()

    # Define exercises (Chinese + English)
    exercises_data = [
        # 增肌类
        ("卧推", "Bench Press", "器械", "胸", [("胸", "primary"), ("肱三头肌", "secondary"), ("肩", "secondary")]),
        ("俯卧撑", "Push-ups", "自重", "胸", [("胸", "primary"), ("肱三头肌", "secondary"), ("肩", "secondary")]),
        ("哑铃卧推", "Dumbbell Press", "器械", "胸", [("胸", "primary"), ("肱三头肌", "secondary")]),
        ("上斜卧推", "Incline Press", "器械", "胸", [("胸", "primary"), ("肩", "secondary")]),

        # 背部
        ("引体向上", "Pull-ups", "自重", "背", [("背", "primary"), ("肱二头肌", "secondary")]),
        ("划船", "Rowing", "器械", "背", [("背", "primary"), ("肱二头肌", "secondary")]),
        ("杠铃硬拉", "Deadlift", "器械", "背", [("背", "primary"), ("腿部", "primary"), ("腰背", "secondary")]),
        ("高位下拉", "Lat Pulldown", "器械", "背", [("背", "primary"), ("肱二头肌", "secondary")]),

        # 肩部
        ("侧平举", "Lateral Raise", "器械", "肩", [("肩", "primary")]),
        ("推举", "Shoulder Press", "器械", "肩", [("肩", "primary"), ("肱三头肌", "secondary")]),
        ("哑铃推举", "Dumbbell Shoulder Press", "器械", "肩", [("肩", "primary"), ("肱三头肌", "secondary")]),
        ("前平举", "Front Raise", "器械", "肩", [("肩", "primary")]),

        # 手臂
        ("弯举", "Bicep Curls", "器械", "肱二头肌", [("肱二头肌", "primary")]),
        ("三头肌下拉", "Tricep Pushdown", "器械", "肱三头肌", [("肱三头肌", "primary")]),
        ("窄握卧推", "Close-grip Press", "器械", "肱三头肌", [("肱三头肌", "primary"), ("胸", "secondary")]),

        # 腹肌
        ("仰卧起坐", "Crunches", "自重", "腹肌", [("腹肌", "primary")]),
        ("卷腹", "Ab Crunches", "自重", "腹肌", [("腹肌", "primary")]),
        ("平板支撑", "Plank", "自重", "腹肌", [("腹肌", "primary"), ("腰背", "secondary")]),

        # 腿部
        ("深蹲", "Squats", "器械", "腿部", [("股四头肌", "primary"), ("臀部", "primary"), ("腘绳肌", "secondary")]),
        ("腿部下压", "Leg Press", "器械", "腿部", [("股四头肌", "primary"), ("臀部", "secondary")]),
        ("跨步蹲", "Lunges", "自重", "腿部", [("股四头肌", "primary"), ("臀部", "primary")]),
        ("腿部屈伸", "Leg Extension", "器械", "股四头肌", [("股四头肌", "primary")]),
        ("腿部弯举", "Leg Curl", "器械", "腘绳肌", [("腘绳肌", "primary")]),

        # 有氧
        ("跑步", "Running", "有氧", "腿部", [("腿部", "primary"), ("心肺", "primary")]),
        ("骑行", "Cycling", "有氧", "腿部", [("腿部", "primary"), ("心肺", "primary")]),
        ("跳绳", "Rope Jumping", "自重", "小腿", [("小腿", "primary"), ("心肺", "primary")]),
    ]

    for name_cn, name_en, category, primary_muscle, muscle_roles in exercises_data:
        primary_muscle_obj = muscle_groups.get(primary_muscle)
        exercise = ExerciseLibrary(
            id=uuid4(),
            name=name_cn,
            name_en=name_en,
            category=category,
            primary_muscle_group_id=primary_muscle_obj.id if primary_muscle_obj else None,
            difficulty_level=3,
            form_tips=f"标准 {name_cn} 动作形式。确保动作标准，避免受伤。",
            equipment_required=[],
            external_dataset_id=None,
            external_dataset_source=None,
            created_at=datetime.utcnow()
        )
        session.add(exercise)
        session.flush()

        # Add muscle group mappings
        for muscle_name, role in muscle_roles:
            muscle_obj = muscle_groups.get(muscle_name)
            if muscle_obj:
                mapping = ExerciseMuscleMapping(
                    id=uuid4(),
                    exercise_id=exercise.id,
                    muscle_group_id=muscle_obj.id,
                    role=role
                )
                session.add(mapping)

    session.commit()
    print(f"✓ Migration 003: Initialized {len(muscle_groups)} muscle groups and {len(exercises_data)} exercises")
    session.close()


if __name__ == "__main__":
    init_db()
    migrate_003_initialize_exercise_library()


#: 动作库播种数据（**单一来源**，应用启动与测试都读它）。
#: 曾经这份数据在 ``run_migrations_flask`` 与 ``migrate_003_initialize_exercise_library``
#: 里各存一份且内容不同，导致规则里的替换目标（哑铃推举）只补进了没被使用的那一份，
#: 于是"用哑铃推举替代推举"在运行时静默失效。
#: 结构：(中文名, 英文名, 分类, 主肌群, [(肌群, 角色)])
EXERCISE_SEED = [
    ("卧推", "Bench Press", "compound", "胸", [("胸", "primary"), ("肱三头肌", "secondary"), ("肩", "secondary")]),
    ("俯卧撑", "Push-ups", "compound", "胸", [("胸", "primary"), ("肱三头肌", "secondary")]),
    ("哑铃卧推", "Dumbbell Bench Press", "compound", "胸", [("胸", "primary"), ("肱三头肌", "secondary")]),
    ("上斜卧推", "Incline Bench Press", "compound", "胸", [("胸", "primary"), ("肩", "secondary")]),
    ("窄握卧推", "Close-Grip Bench Press", "compound", "胸", [("胸", "primary"), ("肱三头肌", "primary")]),
    ("引体向上", "Pull-ups", "compound", "背", [("背", "primary"), ("肱二头肌", "secondary")]),
    ("划船", "Barbell Row", "compound", "背", [("背", "primary"), ("肱二头肌", "secondary")]),
    ("杠铃硬拉", "Deadlift", "compound", "背", [("背", "primary"), ("腿", "primary"), ("臀部", "primary")]),
    ("高位下拉", "Lat Pulldown", "compound", "背", [("背", "primary"), ("肱二头肌", "secondary")]),
    ("侧平举", "Lateral Raise", "isolation", "肩", [("肩", "primary")]),
    ("前平举", "Front Raise", "isolation", "肩", [("肩", "primary")]),
    ("推举", "Overhead Press", "compound", "肩", [("肩", "primary"), ("肱三头肌", "secondary")]),
    # 规则 safety_002 的替换目标（肩关节保护：推举 -> 哑铃推举）
    ("哑铃推举", "Dumbbell Shoulder Press", "compound", "肩", [("肩", "primary"), ("肱三头肌", "secondary")]),
    ("弯举", "Bicep Curl", "isolation", "肱二头肌", [("肱二头肌", "primary")]),
    ("三头肌下拉", "Tricep Pushdown", "isolation", "肱三头肌", [("肱三头肌", "primary")]),
    ("深蹲", "Squat", "compound", "腿", [("腿", "primary"), ("臀部", "secondary")]),
    # 规则 safety_001 的替换目标经别名解析到本条目（腿举 -> 腿部下压，同为 Leg Press）
    ("腿部下压", "Leg Press", "compound", "腿", [("腿", "primary")]),
    ("腿部屈伸", "Leg Extension", "isolation", "腿", [("腿", "primary")]),
    ("腿部弯举", "Leg Curl", "isolation", "腿", [("腿", "primary")]),
    ("跑步", "Running", "cardio", "腿", [("腿", "primary")]),
    ("骑行", "Cycling", "cardio", "腿", [("腿", "primary")]),
    ("平板支撑", "Plank", "core", "腹部", [("腹部", "primary")]),
    ("卷腹", "Crunches", "isolation", "腹部", [("腹部", "primary")]),
    ("仰卧起坐", "Sit-ups", "isolation", "腹部", [("腹部", "primary")]),
    ("跳绳", "Jump Rope", "cardio", "小腿", [("小腿", "primary"), ("腿", "secondary")]),
]


#: 模型里**后加**、老库可能缺的列。
#:
#: `create_all()` 只建**不存在的表**，绝不会给已有表加列 —— 而 `app.py` 每次启动都会
#: `create_all()` + `run_migrations_flask()`，看起来"迁移跑过了"，其实缺的列一列都没补。
#: 2026-10-17 就踩在这上面：`profiles.medical_history` 只写了独立迁移脚本、没跑，
#: 于是「我的 → 个人资料」GET/POST 全 500（前端只看到 "Request failed"）。
#: 现在把这些列并进启动迁移，老库启动一次就自愈。
_MISSING_COLUMNS = (
    ("users", "nickname", "VARCHAR(40)"),
    ("users", "email_verified_at", "DATETIME"),
    ("users", "password_changed_at", "DATETIME"),
    ("profiles", "medical_history", "JSON"),
)


def ensure_missing_columns(db) -> list:
    """给已存在的表补上模型新增的列（幂等）。返回实际新增的 ``"table.column"``。

    用原生 ``ALTER TABLE``：SQLAlchemy 没有"加列"的可移植 API，而 SQLite / PostgreSQL
    都接受这条 DDL。缺表时跳过 —— 那张表由 ``create_all()`` 建，自带全部列。
    """
    from sqlalchemy import inspect, text

    inspector = inspect(db.engine)
    added = []

    for table, column, ddl_type in _MISSING_COLUMNS:
        try:
            existing = {col["name"] for col in inspector.get_columns(table)}
        except Exception:  # 表还不存在（首次建库）
            continue
        if column in existing:
            continue
        db.session.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl_type}"))
        added.append(f"{table}.{column}")

    if added:
        db.session.commit()
        print(f"✓ 补列: {', '.join(added)}")

    return added


def run_migrations_flask(db):
    """
    Run migrations using Flask-SQLAlchemy's db.session.
    This is called from app.py during startup.

    **幂等补齐**：不只"空库才播种"。已存在的数据库也要：
    ① 补上模型后加的列（:func:`ensure_missing_columns`，见那里的注释）；
    ② 补上 ``EXERCISE_SEED`` 里新增的动作（例如 2026-10-10 为修复"动作替换落不了地"
       而补的 ``哑铃推举``）—— 否则新动作永远进不了老库，规则里的替换会继续失效。
    """
    from uuid import uuid4
    from datetime import datetime

    ensure_missing_columns(db)

    # Define muscle groups (Chinese + English)
    muscle_groups_data = [
        ("胸", "Chest", "前胸部"),
        ("背", "Back", "后背部"),
        ("肩", "Shoulders", "肩部"),
        ("肱二头肌", "Biceps", "手臂前侧"),
        ("肱三头肌", "Triceps", "手臂后侧"),
        ("前臂", "Forearms", "小臂"),
        ("腹部", "Abs", "腹肌"),
        ("腿", "Legs", "大腿"),
        ("臀部", "Glutes", "臀肌"),
        ("小腿", "Calves", "小腿")
    ]

    existing_groups = {
        group.name: group
        for group in db.session.query(MuscleGroup).all()
    }
    muscle_groups = dict(existing_groups)
    created_groups = 0
    for name_cn, name_en, description in muscle_groups_data:
        if name_cn in muscle_groups:
            continue
        mg = MuscleGroup(
            id=uuid4(),
            name=name_cn,
            name_en=name_en,
            anatomical_position=description,
            created_at=datetime.utcnow()
        )
        db.session.add(mg)
        muscle_groups[name_cn] = mg
        created_groups += 1
    db.session.flush()

    # Define exercises (Chinese + English) —— 单一来源见模块级 EXERCISE_SEED
    existing_exercises = {
        name for (name,) in db.session.query(ExerciseLibrary.name).all()
    }
    created_exercises = 0
    for name_cn, name_en, category, primary_muscle, muscle_roles in EXERCISE_SEED:
        if name_cn in existing_exercises:
            continue
        primary_muscle_obj = muscle_groups.get(primary_muscle)
        exercise = ExerciseLibrary(
            id=uuid4(),
            name=name_cn,
            name_en=name_en,
            category=category,
            primary_muscle_group_id=primary_muscle_obj.id if primary_muscle_obj else None,
            difficulty_level=3,
            equipment_required=["杠铃", "哑铃"],
            form_tips=f"{name_en} - {category}",
            created_at=datetime.utcnow()
        )
        db.session.add(exercise)
        created_exercises += 1

        # Create muscle mappings
        for muscle_name, role in muscle_roles:
            muscle_obj = muscle_groups.get(muscle_name)
            if muscle_obj:
                mapping = ExerciseMuscleMapping(
                    id=uuid4(),
                    exercise_id=exercise.id,
                    muscle_group_id=muscle_obj.id,
                    role=role
                )
                db.session.add(mapping)

    db.session.commit()
    print(
        f"✓ Migration 003: 肌群 +{created_groups}（共 {len(muscle_groups)}）、"
        f"动作 +{created_exercises}（共 {len(existing_exercises) + created_exercises}）"
    )
