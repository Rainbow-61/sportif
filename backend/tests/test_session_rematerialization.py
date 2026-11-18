"""反馈调整必须把新参数**物化到未完成的未来会话**上。

**这个测试是为了堵住第三层缺口**：`plan.*`（当前生效值）会随反馈调整变化，
但用户在计划页（`{sets} 组 × {reps} 次`）与训练页（"目标: {sets}组 × {reps}次"）
看到的数字读的是 `training_sessions.exercises`。只改 `plan.*` 就会出现
"卡片说训练量 0.70、动作列表还是按 0.80 算的" —— 那条反馈等于没发生。

这是同一类缺陷的第三个实例：① `volume_modifier` 从未落地 → ② 基因基线数值从未保存
→ ③ 参数变了、物化结果没跟着变。所以断言的对象是**会话内容**，不是参数。
"""

import sys
from datetime import datetime, timedelta
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from migrations import run_migrations_flask  # noqa: E402
from models import Base, TrainingSession  # noqa: E402
from training_plan_service import (  # noqa: E402
    _build_exercises_data,
    _prescribe,
    _session_week,
    generate_plan,
    rematerialize_future_sessions,
)

#: 中级基线（与 INTENSITY_BASELINE 一致）
BASELINE = 0.7


def _prescriptions(sessions):
    return [
        [(item.get('name'), item.get('sets'), item.get('reps'), item.get('rpe'))
         for item in (row.exercises or [])]
        for row in sessions
    ]


@pytest.fixture
def plan_with_sessions(flask_app, user_factory):
    """一个 1 周 3 次的计划 + 手工补上"生成期输入"（模拟有基因优化的计划）。

    不依赖 VCF/报告：`generate_plan` 在无基因数据时不写 `genetic_adjustment`，
    这里直接补上 `generation_inputs`，好把 `rematerialize_future_sessions` 单独隔离测。
    """
    user_id = user_factory()
    plan = generate_plan(session=flask_app.db, user_id=str(user_id), goal='增肌',
                         duration_weeks=1, available_days_per_week=3, fitness_level='中级')
    plan.genetic_adjustment = {
        'generation_inputs': {
            'fitness_level': '中级',
            'intensity_baseline': BASELINE,
            'available_days_per_week': 3,
            'duration_weeks': 1,
        }
    }
    flask_app.db.commit()

    sessions = (flask_app.db.query(TrainingSession)
                .filter_by(training_plan_id=plan.id)
                .order_by(TrainingSession.session_date).all())
    # 显式给一个与墙上时钟无关的截止点：默认截止是"今天"，
    # 跨 UTC 午夜时 fixture 里"今天"的会话会被判成过去 → 偶发失败。
    return {'user_id': user_id, 'plan': plan, 'sessions': sessions,
            'cutoff': plan.started_at or plan.created_at}


def test_prescribe_matches_generated_exercises(flask_app, plan_with_sessions):
    """`_prescribe` 与 `_build_exercises_data` 必须给出同一份处方（一份公式，不许分叉）。"""
    session = plan_with_sessions['sessions'][0]
    built = _build_exercises_data(flask_app.db, ['卧推', '深蹲'], BASELINE, 0.8)
    assert built, '动作必须能在动作库里解析出来'

    expected = _prescribe(BASELINE, 0.8)
    for item in built:
        assert (item['sets'], item['reps'], item['rpe'], item['intensity']) == (
            expected['sets'], expected['reps'], expected['rpe'], expected['intensity']
        )


def test_session_week_follows_generation_layout(plan_with_sessions):
    """周序号必须与 `generate_plan` 的 `起点 + (week-1)*7 + idx` 对应。"""
    plan = plan_with_sessions['plan']
    start = plan.started_at or plan.created_at
    assert _session_week(start + timedelta(days=0), plan) == 1
    assert _session_week(start + timedelta(days=6), plan) == 1
    assert _session_week(start + timedelta(days=7), plan) == 2
    assert _session_week(start + timedelta(days=20), plan) == 3


def test_rematerialize_rewrites_incomplete_future_sessions(flask_app, plan_with_sessions):
    """参数变了 → 未完成会话的组次必须跟着变，且等于按新参数复算的结果。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']
    before = _prescriptions(sessions)

    result = rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 0.7, 'volume_modifier': 0.7},
        cutoff=plan_with_sessions['cutoff'],
    )
    flask_app.db.commit()

    assert result['skipped_reason'] is None
    assert result['rewritten'] == len(sessions)

    for row in sessions:
        flask_app.db.refresh(row)

    after = _prescriptions(sessions)
    assert after != before, '会话内容没有随参数变化（这正是要修的缺口）'

    # 逐条与"按新参数复算"对齐
    for row in sessions:
        week = _session_week(row.session_date, plan)
        intensity = min(BASELINE * 0.7 + (week - 1) * 0.05, 1.0)
        expected = _prescribe(intensity, 0.7)
        for item in row.exercises:
            assert (item['sets'], item['reps']) == (expected['sets'], expected['reps'])


def test_volume_reduction_actually_shrinks_the_written_sessions(flask_app, plan_with_sessions):
    """只降训练量（强度不变）也必须体现在会话上 —— 这是上次漏掉的那一半。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']

    def totals():
        return [sum(item['sets'] * item['reps'] for item in row.exercises) for row in sessions]

    before = totals()
    rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 1.0, 'volume_modifier': 0.7},
        cutoff=plan_with_sessions['cutoff'],
    )
    flask_app.db.commit()
    for row in sessions:
        flask_app.db.refresh(row)

    after = totals()
    assert all(after[i] < before[i] for i in range(len(before))), (before, after)


def test_completed_sessions_are_never_rewritten(flask_app, plan_with_sessions):
    """已完成的会话是历史记录：参数怎么变都不许改。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']

    done = sessions[0]
    done.completed = True
    flask_app.db.commit()
    done_before = _prescriptions([done])[0]

    result = rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 0.7, 'volume_modifier': 0.7},
        cutoff=plan_with_sessions['cutoff'],
    )
    flask_app.db.commit()
    flask_app.db.refresh(done)

    assert result['rewritten'] == len(sessions) - 1
    assert str(done.id) not in result['session_ids']
    assert _prescriptions([done])[0] == done_before, '已完成的会话被改写了'


def test_past_sessions_are_not_rewritten(flask_app, plan_with_sessions):
    """过去日期且未完成的会话（用户跳过没练）也不动，避免"翻旧账"。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']

    stale = sessions[0]
    stale.session_date = datetime.utcnow() - timedelta(days=3)
    flask_app.db.commit()
    stale_before = _prescriptions([stale])[0]

    result = rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 0.7, 'volume_modifier': 0.7},
    )
    flask_app.db.commit()
    flask_app.db.refresh(stale)

    assert str(stale.id) not in result['session_ids']
    assert _prescriptions([stale])[0] == stale_before


def test_extra_keys_are_preserved(flask_app, plan_with_sessions):
    """只重算处方，动作名/weight/note 等附加字段必须原样保留。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']

    target = sessions[-1]
    exercises = [dict(item) for item in target.exercises]
    exercises.append({'name': '平板支撑', 'sets': 3, 'reps': 30, 'weight': 0,
                      'note': '基因建议：支持肌群训练'})
    target.exercises = exercises
    flask_app.db.commit()

    rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 0.7, 'volume_modifier': 0.7},
        cutoff=plan_with_sessions['cutoff'],
    )
    flask_app.db.commit()
    flask_app.db.refresh(target)

    support = [item for item in target.exercises if item.get('note')]
    assert support, '附加字段所在的动作不能丢'
    assert support[0]['name'] == '平板支撑'
    assert support[0]['weight'] == 0
    assert support[0]['sets'] >= 1 and support[0]['reps'] >= 1


def test_missing_generation_inputs_skips_instead_of_guessing(flask_app, plan_with_sessions):
    """没有生成期输入（无基因数据 / 老计划）时显式跳过，并给出原因 —— 不按比例瞎猜。

    为什么不能猜：`week_intensity = min(基线 × 强度系数 + (周-1)×0.05, 1.0)`，
    那个加法项**不随系数缩放**，所以拿会话里存的旧强度按系数比例缩放会算错。
    """
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']
    before = _prescriptions(sessions)

    plan.genetic_adjustment = {}   # 没有 generation_inputs
    flask_app.db.commit()

    result = rematerialize_future_sessions(
        flask_app.db, plan,
        {'intensity_modifier': 0.7, 'volume_modifier': 0.7},
    )
    flask_app.db.commit()
    for row in sessions:
        flask_app.db.refresh(row)

    assert result['rewritten'] == 0
    assert result['skipped_reason'] == 'missing_generation_inputs'
    assert _prescriptions(sessions) == before


def test_missing_parameters_skips(flask_app, plan_with_sessions):
    """推荐结果缺字段时同样跳过，不写入半个处方。"""
    plan = plan_with_sessions['plan']
    sessions = plan_with_sessions['sessions']
    before = _prescriptions(sessions)

    result = rematerialize_future_sessions(flask_app.db, plan, {'intensity_modifier': 0.7})
    flask_app.db.commit()
    for row in sessions:
        flask_app.db.refresh(row)

    assert result['skipped_reason'] == 'missing_parameters'
    assert _prescriptions(sessions) == before
