"""「我的 → 个人资料」：资料 CRUD、BMI、病史风险旗标、以及"病史拦住计划"。

产品问题（2026-10-17）：「没有登记个人基本信息的地方，比如身高体重 BMI 病史等」。

之前的状态不是"缺一个页面"，而是**三层都没有**：
* `profiles` 表早就有 age/gender/height_cm/weight_kg/fitness_level/goals/experience，
  但前端一次都没调用过（`profile.html` 已被删除，见 CLAUDE.md 的"不要复活"清单）；
* `POST /profiles/` 没有任何校验 —— `age: "abc"`、`height_cm: -1`、`current_goals: "增肌"`
  （字符串）都会原样落库；
* 没有病史字段，于是"心血管疾病 / 近期手术"这类**必须影响训练安全**的信息无处登记。

守门重点：
1. 校验真的挡住（错误带 `field`，前端能把光标送过去）；
2. BMI 缺一个就不算（**不拿默认身高凑一个假数字**）；
3. 近期手术 / 心血管 → `requires_medical_clearance`；勾了医生许可才放行；
4. `POST /plans` 在需要许可时返回 409，**且不留下半份计划**。
"""

import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from models import Profile, TrainingPlan  # noqa: E402
from profile_service import (  # noqa: E402
    ProfileValidationError,
    compute_bmi,
    medical_risk_flags,
    normalize_medical_history,
    normalize_profile_input,
    requires_medical_clearance,
)


def _months_ago(months: int) -> str:
    """`YYYY-MM`，用来造"3 个月前手术"这类数据。"""
    today = datetime.utcnow()
    month_index = today.year * 12 + (today.month - 1) - months
    return f"{month_index // 12:04d}-{month_index % 12 + 1:02d}"


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


# ── 校验与 BMI（纯函数）────────────────────────────────────────────────────

def test_bmi_needs_both_values():
    assert compute_bmi(178, 72) == 22.7
    assert compute_bmi(178, None) is None
    assert compute_bmi(None, 72) is None
    assert compute_bmi(0, 72) is None


@pytest.mark.parametrize("payload, field", [
    ({"height_cm": 1000}, "height_cm"),
    ({"height_cm": 20}, "height_cm"),
    ({"weight_kg": 5}, "weight_kg"),
    ({"age": 5}, "age"),
    ({"age": "abc"}, "age"),
    ({"gender": "male-ish"}, "gender"),
    ({"fitness_level": "expert"}, "fitness_level"),
    ({"current_goals": "增肌"}, "current_goals"),
    ({"sports_experience": "x" * 2001}, "sports_experience"),
])
def test_validation_rejects_out_of_range(payload, field):
    with pytest.raises(ProfileValidationError) as excinfo:
        normalize_profile_input(payload)
    assert excinfo.value.field == field


def test_medical_history_requires_area_for_each_injury():
    with pytest.raises(ProfileValidationError):
        normalize_medical_history({"injuries": [{"date": "2025-01"}]})


def test_medical_history_rejects_bad_date_format():
    with pytest.raises(ProfileValidationError):
        normalize_medical_history({"injuries": [{"area": "膝", "date": "2025/01"}]})


def test_recent_surgery_and_cardiovascular_need_clearance():
    recent = normalize_medical_history({
        "injuries": [{"area": "右膝", "date": _months_ago(3), "surgery": True}],
    })
    assert "recent_surgery" in medical_risk_flags(recent)
    assert requires_medical_clearance(recent) is True

    old = normalize_medical_history({
        "injuries": [{"area": "右膝", "date": _months_ago(30), "surgery": True}],
    })
    assert "recent_surgery" not in medical_risk_flags(old)
    assert "surgery_history" in medical_risk_flags(old)
    assert requires_medical_clearance(old) is False

    cardio = normalize_medical_history({"cardiovascular": {"diagnosed": True}})
    assert requires_medical_clearance(cardio) is True

    # 医生限制运动同样算"要确认"，即使没写确诊
    restricted = normalize_medical_history({"cardiovascular": {"doctor_restricted": True}})
    assert requires_medical_clearance(restricted) is True

    # 家族史只提示，不拦
    family = normalize_medical_history({"cardiovascular": {"family_history": True}})
    assert requires_medical_clearance(family) is False
    assert "cardiovascular_family_history" in medical_risk_flags(family)


def test_clearance_confirmation_wins_but_flags_remain():
    history = normalize_medical_history({
        "cardiovascular": {"diagnosed": True},
        "clearance_confirmed": True,
    })
    assert requires_medical_clearance(history) is False
    assert "cardiovascular" in medical_risk_flags(history), "旗标不能因为确认许可就消失"


def test_surgery_without_a_date_is_treated_as_recent():
    """只记得年份、或干脆没填：按"不能排除近期"处理，宁可让用户去确认一次。"""
    history = normalize_medical_history({"injuries": [{"area": "肩", "surgery": True}]})
    assert "recent_surgery" in medical_risk_flags(history)


# ── 接口 ────────────────────────────────────────────────────────────────────

def test_get_profile_without_a_row_is_empty_not_404(flask_app, client, headers):
    """没填过资料是**正常状态**：404 会被前端当成"接口坏了"。"""
    response = client.get("/api/v1/profiles/", headers=headers)
    assert response.status_code == 200, response.get_json()
    data = response.get_json()["data"]
    assert data["exists"] is False
    assert data["bmi"] is None
    assert data["medical_history"]["injuries"] == []
    assert data["risk_flags"] == []
    assert data["requires_medical_clearance"] is False


def test_create_profile_computes_bmi(flask_app, client, headers):
    response = client.post("/api/v1/profiles/", headers=headers, json={
        "height_cm": 178, "weight_kg": 72, "age": 28, "gender": "male",
        "fitness_level": "intermediate", "current_goals": ["增肌", "力量"],
        "sports_experience": "练了三年力量",
    })
    assert response.status_code == 201, response.get_json()
    data = response.get_json()["data"]
    assert data["exists"] is True
    assert data["bmi"] == 22.7
    assert data["bmi_category"] == "normal"
    assert data["current_goals"] == ["增肌", "力量"]

    fetched = client.get("/api/v1/profiles/", headers=headers).get_json()["data"]
    assert fetched["height_cm"] == 178
    assert fetched["fitness_level"] == "intermediate"


def test_post_is_a_partial_update(flask_app, client, headers):
    client.post("/api/v1/profiles/", headers=headers,
                json={"height_cm": 178, "weight_kg": 72})
    response = client.post("/api/v1/profiles/", headers=headers, json={"weight_kg": 75})
    data = response.get_json()["data"]
    assert data["height_cm"] == 178, "只改体重不能把身高清空"
    assert data["weight_kg"] == 75
    assert data["bmi"] == 23.7


def test_post_rejects_out_of_range_with_field(flask_app, client, headers):
    response = client.post("/api/v1/profiles/", headers=headers, json={"height_cm": 1000})
    assert response.status_code == 400, response.get_json()
    assert response.get_json()["error"]["details"]["field"] == "height_cm"


def test_post_with_no_known_field_is_rejected(flask_app, client, headers):
    response = client.post("/api/v1/profiles/", headers=headers, json={"foo": 1})
    assert response.status_code == 400, response.get_json()


def test_medical_history_round_trips_and_flags_clearance(flask_app, client, headers):
    response = client.post("/api/v1/profiles/", headers=headers, json={
        "medical_history": {
            "injuries": [{"area": "右膝", "date": _months_ago(4), "surgery": True, "recovered": False}],
            "cardiovascular": {"diagnosed": False, "family_history": True},
            "respiratory": {"asthma": True},
            "note": "换季容易咳",
        },
    })
    data = response.get_json()["data"]
    assert data["requires_medical_clearance"] is True
    assert set(data["risk_flags"]) == {
        "recent_surgery", "cardiovascular_family_history", "respiratory", "injury_history",
    }
    assert data["medical_history"]["injuries"][0]["area"] == "右膝"
    assert data["medical_history"]["note"] == "换季容易咳"

    # 勾上"已获医生许可"后放行，旗标仍然留着
    cleared = client.post("/api/v1/profiles/", headers=headers, json={
        "medical_history": dict(data["medical_history"], clearance_confirmed=True),
    }).get_json()["data"]
    assert cleared["requires_medical_clearance"] is False
    assert "recent_surgery" in cleared["risk_flags"]


def test_plan_creation_is_blocked_until_cleared(flask_app, client, user_factory, auth_headers):
    """病史不是"提示一下"：需要在生成之前拦住，且不留半份计划。"""
    user_id = user_factory()
    headers = auth_headers(user_id)

    client.post("/api/v1/profiles/", headers=headers, json={
        "medical_history": {"cardiovascular": {"diagnosed": True}},
    })

    blocked = client.post("/api/v1/training/plans", headers=headers,
                          json={"goal": "增肌", "duration_weeks": 4, "available_days_per_week": 3})
    assert blocked.status_code == 409, blocked.get_json()
    assert blocked.get_json()["error"]["code"] == "MEDICAL_CLEARANCE_REQUIRED"

    profile = db.session.query(Profile).filter(Profile.user_id == UUID(user_id)).first()
    assert profile is not None
    plans = db.session.query(TrainingPlan).filter(TrainingPlan.user_id == UUID(user_id)).count()
    assert plans == 0, "被拦下时不能留下计划"

    history = dict(profile.medical_history, clearance_confirmed=True)
    client.post("/api/v1/profiles/", headers=headers, json={"medical_history": history})

    allowed = client.post("/api/v1/training/plans", headers=headers,
                          json={"goal": "增肌", "duration_weeks": 4, "available_days_per_week": 3})
    assert allowed.status_code in (200, 201), allowed.get_json()


def test_plan_creation_is_unaffected_without_a_profile(flask_app, client, headers):
    """没填过资料的用户不该被这条护栏误伤。"""
    response = client.post("/api/v1/training/plans", headers=headers,
                           json={"goal": "增肌", "duration_weeks": 4, "available_days_per_week": 3})
    assert response.status_code in (200, 201), response.get_json()


def test_profile_is_scoped_to_the_current_user(flask_app, client, user_factory, auth_headers):
    other = auth_headers(user_factory())
    mine = auth_headers(user_factory())

    client.post("/api/v1/profiles/", headers=other, json={"height_cm": 190, "weight_kg": 90})
    data = client.get("/api/v1/profiles/", headers=mine).get_json()["data"]
    assert data["exists"] is False, "不能读到别人的资料"
