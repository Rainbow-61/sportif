"""训练日期可以改：单次改期（`PATCH /sessions/<id>`）+ 整份重排（`POST /plans/<id>/reschedule`）。

为什么需要守门（2026-10-17，产品报的"生成计划后无法更改训练日期"）：

* 日期是**生成时算死**的：`session_date = 起点 + (week-1)*7 + session_idx`，
  `PATCH /sessions` 的白名单里**没有** `session_date`，计划页也没有任何日期控件 ——
  于是"这周出差、想把周三挪到周五"在系统里根本做不到。
* 改期只能动**未完成 + 今天及以后**的会话。已完成的改期会与训练统计/反馈/周进度
  全部对不上；过去的漏练被挪到未来也不是"改期"，是"补练"。
* `plan.current_week` 是用 `started_at` 反推的，所以**挪起点必须连 `started_at` 一起挪**，
  否则整份计划的"第 N 周"会整体错一周（这条是这组测试的重点）。
"""

import sys
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from models import TrainingPlan, TrainingSession  # noqa: E402
from training_plan_service import (  # noqa: E402
    generate_plan,
    reschedule_plan_sessions,
    _weekday_dates,
)


@pytest.fixture
def plan_fixture(flask_app, user_factory):
    """一份 4 周 × 每周 3 练的计划（真的走 `generate_plan`，日期与周次都是真数据）。"""
    user_id = user_factory()
    plan = generate_plan(
        session=flask_app.db,
        user_id=str(user_id),
        goal="增肌",
        duration_weeks=4,
        available_days_per_week=3,
        fitness_level="中级",
    )
    flask_app.db.commit()
    sessions = (flask_app.db.query(TrainingSession)
                .filter_by(training_plan_id=plan.id)
                .order_by(TrainingSession.session_date).all())
    return {"user_id": user_id, "plan": plan, "sessions": sessions}


def _session_dates(plan_id):
    rows = (db.session.query(TrainingSession)
            .filter_by(training_plan_id=plan_id)
            .order_by(TrainingSession.session_date).all())
    return [row.session_date.date() for row in rows]


# ── 单次改期 ────────────────────────────────────────────────────────────────

def test_patch_moves_one_session_and_keeps_everything_else(flask_app, client,
                                                           plan_fixture, auth_headers):
    plan = plan_fixture["plan"]
    session = plan_fixture["sessions"][1]
    before = _session_dates(plan.id)

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={"session_date": "2026-11-20"},
        headers=auth_headers(plan_fixture["user_id"]),
    )
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"]["date"] == "2026-11-20"

    after = _session_dates(plan.id)
    assert len(after) == len(before), "改期不能多出或丢掉会话"
    assert after.count(datetime.strptime("2026-11-20", "%Y-%m-%d").date()) == 1
    # 其余会话原样不动
    assert len(set(before) - set(after)) == 1


def test_patch_keeps_time_of_day_when_only_a_date_is_given(flask_app, client,
                                                           plan_fixture, auth_headers):
    session = plan_fixture["sessions"][0]
    original_time = session.session_date.time()

    client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={"session_date": "2026-12-01"},
        headers=auth_headers(plan_fixture["user_id"]),
    )
    db.session.refresh(session)
    assert session.session_date.date() == datetime.strptime("2026-12-01", "%Y-%m-%d").date()
    assert session.session_date.time() == original_time, "只给日期时不能把时间抹成 00:00"


def test_patch_rejects_a_completed_session(flask_app, client, plan_fixture, auth_headers):
    """已完成的训练是历史记录，改期会与统计/反馈对不上 —— 必须拒绝。"""
    session = plan_fixture["sessions"][0]
    session.completed = True
    flask_app.db.commit()
    original = session.session_date

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={"session_date": "2026-12-24"},
        headers=auth_headers(plan_fixture["user_id"]),
    )
    assert response.status_code == 400, response.get_json()

    db.session.refresh(session)
    assert session.session_date == original


def test_patch_rejects_a_bad_date(flask_app, client, plan_fixture, auth_headers):
    session = plan_fixture["sessions"][0]
    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={"session_date": "2026-13-45"},
        headers=auth_headers(plan_fixture["user_id"]),
    )
    assert response.status_code == 400, response.get_json()


def test_patch_cannot_touch_someone_elses_session(flask_app, client, plan_fixture,
                                                  user_factory, auth_headers):
    other_user = user_factory()
    session = plan_fixture["sessions"][0]
    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={"session_date": "2026-12-24"},
        headers=auth_headers(other_user),
    )
    assert response.status_code == 404, response.get_json()


# ── 整份重排 ────────────────────────────────────────────────────────────────

def test_reschedule_with_start_date_shifts_the_whole_future(flask_app, plan_fixture):
    """只给开始日期 = 整体平移：相对间隔与星期几都不能变。"""
    plan = plan_fixture["plan"]
    before = _session_dates(plan.id)
    old_start = plan.started_at.date()

    result = reschedule_plan_sessions(
        flask_app.db, str(plan.id), str(plan_fixture["user_id"]),
        start_date=str(old_start + timedelta(days=7)),
        today=plan.started_at,
    )

    after = _session_dates(plan.id)
    assert result["moved"] == len(before)
    assert [day - old_day for day, old_day in zip(after, before)] == [timedelta(days=7)] * len(before)
    assert [day.isoweekday() for day in after] == [day.isoweekday() for day in before], "星期几必须保持不变"
    assert plan.started_at.date() == old_start + timedelta(days=7), "起点要跟着挪（周次靠它反推）"
    assert result["current_week"] >= 1


def test_reschedule_relayouts_future_sessions_onto_chosen_weekdays(flask_app, plan_fixture):
    """给了训练日 = 重排：只落在选的星期几上，数量不变，且从锚点起按顺序铺。"""
    plan = plan_fixture["plan"]
    before = _session_dates(plan.id)
    anchor = datetime.utcnow().date() + timedelta(days=1)
    movable_before = [day for day in before if day >= anchor]

    result = reschedule_plan_sessions(
        flask_app.db, str(plan.id), str(plan_fixture["user_id"]),
        start_date=str(anchor),
        weekdays=[1, 3, 5],
        today=datetime.combine(anchor, datetime.min.time()),
    )

    after = _session_dates(plan.id)
    assert result["moved"] == len(movable_before), "只该动锚点当天及以后的会话"
    assert len(after) == len(before)
    assert all(day.isoweekday() in (1, 3, 5) for day in after if day >= anchor)
    assert after == sorted(after)
    assert [day for day in after if day >= anchor][0] >= anchor


def test_reschedule_leaves_completed_and_past_sessions_alone(flask_app, plan_fixture):
    """已完成 + 过去的会话一律不动（frozen 计数要把它们算进去）。"""
    plan = plan_fixture["plan"]
    sessions = plan_fixture["sessions"]

    done = sessions[0]
    done.completed = True
    done.session_date = datetime.utcnow() - timedelta(days=3)
    missed = sessions[1]
    missed.session_date = datetime.utcnow() - timedelta(days=2)
    flask_app.db.commit()

    result = reschedule_plan_sessions(
        flask_app.db, str(plan.id), str(plan_fixture["user_id"]),
        weekdays=[2, 4],
        today=datetime.utcnow(),
    )

    db.session.refresh(done)
    db.session.refresh(missed)
    assert done.session_date.date() == (datetime.utcnow() - timedelta(days=3)).date()
    assert missed.session_date.date() == (datetime.utcnow() - timedelta(days=2)).date()
    assert result["frozen"] >= 2


def test_reschedule_requires_at_least_one_parameter(flask_app, plan_fixture):
    with pytest.raises(ValueError):
        reschedule_plan_sessions(
            flask_app.db, str(plan_fixture["plan"].id), str(plan_fixture["user_id"]),
        )


@pytest.mark.parametrize("weekdays", [[0], [8], ["周一"], [], [1, 1, 8]])
def test_reschedule_rejects_bad_weekdays(flask_app, plan_fixture, weekdays):
    with pytest.raises(ValueError):
        reschedule_plan_sessions(
            flask_app.db, str(plan_fixture["plan"].id), str(plan_fixture["user_id"]),
            weekdays=weekdays,
        )


def test_weekday_dates_follows_the_chosen_pattern():
    from datetime import date

    monday = date(2026, 10, 19)
    assert monday.isoweekday() == 1
    assert _weekday_dates(monday, [1, 3, 5], 4) == [
        date(2026, 10, 19), date(2026, 10, 21), date(2026, 10, 23), date(2026, 10, 26),
    ]


def test_reschedule_endpoint_moves_dates_and_updates_week(flask_app, client, plan_fixture,
                                                          auth_headers):
    plan = plan_fixture["plan"]
    anchor = datetime.utcnow().date() + timedelta(days=3)

    response = client.post(
        f"/api/v1/training/plans/{plan.id}/reschedule",
        json={"start_date": str(anchor), "weekdays": [2, 6]},
        headers=auth_headers(plan_fixture["user_id"]),
    )
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    assert data["moved"] > 0
    assert data["first_date"] is not None

    fresh = db.session.query(TrainingPlan).filter_by(id=plan.id).first()
    assert fresh.started_at.date() == anchor
    days = _session_dates(plan.id)
    assert all(day.isoweekday() in (2, 6) for day in days if day >= anchor)


def test_reschedule_endpoint_rejects_foreign_plan(flask_app, client, plan_fixture,
                                                  user_factory, auth_headers):
    other_user = user_factory()
    response = client.post(
        f"/api/v1/training/plans/{plan_fixture['plan'].id}/reschedule",
        json={"weekdays": [1]},
        headers=auth_headers(other_user),
    )
    assert response.status_code == 404, response.get_json()
