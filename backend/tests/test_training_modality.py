"""动作处方按 `modality` 分支：有氧给时长/心率区，力量给组×次，**都不给建议重量**。

产品问题（2026-10-17）：「训练计划执行页面的 UI 和整体不统一，并且动作和组数等还是很像
mock 数据。比如跑步依旧有重量和组数」。

根因是三个阶段串起来的：

1. `_prescribe()` 是**唯一的处方公式**，但它只会算"组 × 次"（当年为力量动作写的）；
2. `_build_exercises_data()` 对每个动作都套这份处方 —— 跑步、跳绳、骑行一视同仁，
   于是"跑步 4 组 × 10 次"；
3. 页面照着 `sets/reps/weight` 渲染，**没有第二套界面**，所以有氧也被画成力量动作。

现在 `ExerciseLibrary.category`（注意取值是 **英文**：compound/isolation/cardio/core）
决定 `modality`，有氧/活动度走 `_cardio_prescription()`（时长 + 心率区），并且
**任何动作都不再带建议重量** —— 重量要 1RM/体重/器械，系统没有这些数据。
"""

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from models import TrainingSession  # noqa: E402
from training_plan_service import (  # noqa: E402
    MODALITY_CARDIO,
    MODALITY_MOBILITY,
    MODALITY_STRENGTH,
    _build_exercises_data,
    _cardio_prescription,
    _modality_for,
    generate_plan,
)


def _build(name, intensity=0.85, volume=1.0):
    rows = _build_exercises_data(db.session, [name], intensity, volume)
    assert rows, f"{name} 应该能在动作库里解析出来"
    return rows[0]


@pytest.fixture
def seeded(flask_app):
    """动作库已由 migrations 播种（26 条，含 cardio/compound/isolation/core）。"""
    return flask_app


# ── 分类 ────────────────────────────────────────────────────────────────────

def test_cardio_actions_get_duration_instead_of_sets(flask_app):
    for name in ("跑步", "跳绳", "骑行"):
        row = _build(name)
        assert row["modality"] == MODALITY_CARDIO, f"{name} 应该是有氧"
        assert row["sets"] is None and row["reps"] is None, f"{name} 不该有组数/次数"
        assert row["duration_minutes"] >= 15
        assert row["target_zone"] in {"Z2", "Z2-Z3", "Z3"}
        assert row.get("weight") is None, "有氧不该有重量"


def test_strength_actions_keep_sets_and_reps_without_weight(flask_app):
    for name in ("卧推", "深蹲", "弯举"):
        row = _build(name)
        assert row["modality"] == MODALITY_STRENGTH
        assert row["sets"] > 0 and row["reps"] > 0
        assert row.get("rpe") is not None
        # ⚠️ 刻意**没有** weight 字段：系统不猜重量，用户自己填
        assert "weight" not in row, f"{name} 不应该带建议重量"


def test_modality_reads_the_english_categories_used_by_the_seed():
    """动作库的 category 是 compound/isolation/cardio/core，不是中文那套。"""

    class Row:
        def __init__(self, category):
            self.category = category

    assert _modality_for(Row("cardio")) == MODALITY_CARDIO
    assert _modality_for(Row("有氧")) == MODALITY_CARDIO
    assert _modality_for(Row("mobility")) == MODALITY_MOBILITY
    assert _modality_for(Row("compound")) == MODALITY_STRENGTH
    assert _modality_for(Row("isolation")) == MODALITY_STRENGTH
    assert _modality_for(Row("core")) == MODALITY_STRENGTH
    assert _modality_for(Row(None)) == MODALITY_STRENGTH, "认不出的按力量，别乱判成有氧"


def test_cardio_prescription_scales_with_intensity():
    base = _cardio_prescription(0.7)
    hard = _cardio_prescription(1.0)
    assert base["target_zone"] == "Z2"
    assert hard["target_zone"] == "Z3"
    assert hard["duration_minutes"] < base["duration_minutes"], "强度更高 → 时间更短"
    assert _cardio_prescription(0.0)["duration_minutes"] >= 15, "低强度也要有个下限"
    assert _cardio_prescription(0.8, mobility=True) == {"duration_minutes": 10, "target_zone": None}


# ── 生成出来的计划里真的生效 ────────────────────────────────────────────────

def test_generated_plan_carries_modality_on_every_exercise(flask_app, user_factory):
    """只断言 `_build_exercises_data` 不够：必须看**落库的会话内容**。"""
    user_id = user_factory()
    plan = generate_plan(
        session=flask_app.db, user_id=str(user_id), goal="减脂",
        duration_weeks=2, available_days_per_week=3, fitness_level="中级",
    )
    flask_app.db.commit()

    rows = (flask_app.db.query(TrainingSession)
            .filter_by(training_plan_id=plan.id).all())
    assert rows

    exercises = [item for row in rows for item in (row.exercises or [])]
    assert exercises
    assert all("modality" in item for item in exercises), "每条动作都要带处方类型"

    cardio = [item for item in exercises if item["modality"] == MODALITY_CARDIO]
    assert cardio, "减脂计划里应该有有氧动作"
    for item in cardio:
        assert item["sets"] is None and item["reps"] is None
        assert item["duration_minutes"] > 0
        assert "weight" not in item or item["weight"] is None
