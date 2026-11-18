"""训练量系数（``volume_modifier``）必须真的改变生成的动作。

**这个测试是为了堵住一类已经发生过、而且潜伏很久的缺陷**：规则引擎算出
``volume_modifier``，写进 ``plan.volume_modifier``，然后只被"参数卡片"展示 ——
生成动作时 ``_build_exercises_data`` 只读 ``intensity``，
``_build_exercises_data`` 里既没有 ``volume`` 参数、也没有任何调用方传它。

后果：规则说"训练量 -15%"，动作的组数一次都没变过。而当时的测试只断言了
引擎输出（``assert result['volume_modifier'] < 1.0``，见 ``test_feedback_layer.py``），
**从来没有断言过计划内容**，所以这个缺口一直没被发现。

因此这里断言的是"计划里动作的 组 × 次"，不是"引擎输出的数字"。
"""

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from migrations import run_migrations_flask  # noqa: E402
from models import Base  # noqa: E402
from training_plan_service import (  # noqa: E402
    TRAINING_TEMPLATES,
    _build_exercises_data,
    _scale_volume,
)

#: 组 × 次的取整误差上限。组数只能是整数，余量由每组次数吸收，
#: 所以实际总量只能逼近系数，不可能逐位相等（实测最大偏差 ≈3.2pp）。
VOLUME_TOLERANCE = 0.06


def _legacy_sets_reps(intensity: float) -> tuple:
    """历史实现（只看 intensity）算出的组次，用于对照"系数没生效"的样子。"""
    return int(3 + intensity * 2), int(10 + (1 - intensity) * 5)


# --------------------------------------------------------------- _scale_volume


def test_scale_volume_one_reproduces_legacy_values_exactly():
    """``volume=1.0`` 必须与旧实现逐位一致（否则会悄悄改动所有无基因数据的计划）。"""
    for step in range(0, 14):
        intensity = 0.35 + step * 0.05
        legacy = _legacy_sets_reps(intensity)
        assert _scale_volume(*legacy, 1.0) == legacy


def test_scale_volume_applies_to_total_not_just_sets():
    """系数作用在"组 × 次"的总量上，不能只看组数。"""
    for planned_sets, planned_reps in [(3, 12), (4, 11), (4, 12), (5, 10), (3, 13)]:
        for volume in (1.0, 0.95, 0.85, 0.7):
            sets, reps = _scale_volume(planned_sets, planned_reps, volume)
            legacy_total = planned_sets * planned_reps
            actual = sets * reps / legacy_total
            assert abs(actual - volume) <= VOLUME_TOLERANCE, (
                f"{planned_sets}x{planned_reps} @ {volume} -> {sets}x{reps} "
                f"(实际 {actual:.3f})"
            )


def test_small_reduction_is_not_swallowed_by_integer_sets():
    """回归：``round(3 × 0.85) == 3``，只改组数时 -15% 会完全消失。

    这正是当初"系数不生效"的那类缺陷，所以单独钉一条。
    """
    assert round(3 * 0.85) == 3, "前提：只按组数四舍五入会得到原值"

    sets, reps = _scale_volume(3, 12, 0.85)
    assert (sets, reps) != (3, 12), "训练量系数被整数取整吃掉了"
    assert sets * reps < 3 * 12


def test_scale_volume_never_returns_non_positive():
    """退化输入（None / 0 / 负数 / 极小值）不得产出 0 组或 0 次。"""
    for volume in (None, 0, -1, 0.001, 0.01):
        sets, reps = _scale_volume(3, 12, volume)
        assert sets >= 1 and reps >= 1


def test_scale_volume_reduction_never_increases_total():
    """降低训练量不得让总量变大（次数补偿可以有，总量不能涨）。"""
    for planned_sets, planned_reps in [(3, 12), (4, 11), (5, 10), (2, 15)]:
        for volume in (0.7, 0.8, 0.85, 0.9):
            sets, reps = _scale_volume(planned_sets, planned_reps, volume)
            assert sets * reps <= planned_sets * planned_reps


# ------------------------------------------------------- _build_exercises_data


@pytest.fixture
def library_session():
    """临时库 + 动作库（动作名解析需要真的查 ExerciseLibrary）。"""
    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        run_migrations_flask(db)
        yield db.session


def _template_exercise_names(goal: str, days: int) -> list:
    names = []
    for _session_type, exercise_names in TRAINING_TEMPLATES[goal]["sessions_per_week"][days]:
        names.extend(exercise_names)
    return names


def test_builder_defaults_to_no_volume_change(library_session):
    """不传 ``volume`` 时结果必须与历史实现一致（其他调用方不受影响）。"""
    intensity = 0.49
    data = _build_exercises_data(library_session, ["卧推", "深蹲"], intensity)
    assert data, "动作必须能在动作库里解析出来"

    expected = _legacy_sets_reps(intensity)
    for item in data:
        assert (item["sets"], item["reps"]) == expected


def test_builder_scales_real_template_exercises(library_session):
    """真实模板动作：系数必须落到每一个动作的组次上。"""
    names = _template_exercise_names("增肌", 3)
    intensity = 0.49

    baseline = _build_exercises_data(library_session, names, intensity, 1.0)
    reduced = _build_exercises_data(library_session, names, intensity, 0.85)

    assert len(baseline) == len(names), "模板动作应全部能解析到动作库"
    assert len(reduced) == len(names)

    for original, scaled in zip(baseline, reduced):
        assert scaled["name"] == original["name"]
        assert scaled["sets"] * scaled["reps"] < original["sets"] * original["reps"], (
            f"{scaled['name']} 的训练量没有随系数下降"
        )

    # 具体数值：3 组 × 12 次 → 3 组 × 10 次（只改组数时会原封不动）
    first = reduced[0]
    assert (first["sets"], first["reps"]) == (3, 10)
    assert (baseline[0]["sets"], baseline[0]["reps"]) == (3, 12)


def test_builder_keeps_intensity_and_rpe_untouched(library_session):
    """训练量系数不得篡改强度语义（组次之外的值必须原样）。"""
    names = ["卧推", "深蹲"]
    baseline = _build_exercises_data(library_session, names, 0.61, 1.0)
    reduced = _build_exercises_data(library_session, names, 0.61, 0.7)

    for original, scaled in zip(baseline, reduced):
        assert scaled["intensity"] == original["intensity"] == 0.61
        assert scaled["rpe"] == original["rpe"]
        assert scaled["exercise_id"] == original["exercise_id"]
