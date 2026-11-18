"""用户资料（身体基本信息 + 伤病史）的校验、序列化与"能不能开计划"的判据。

**为什么需要这个模块**：`profiles` 表早在 Phase 1 就建好了（age / gender / height_cm /
weight_kg / fitness_level / current_goals / sports_experience），`GET/POST /api/v1/profiles/`
也一直在，但**前端一次都没调用过** —— 于是"训练水平"只能每次生成计划时在弹窗里重填，
身高体重根本无处登记。同时 `routes/profiles.py` 里没有任何校验：`age: "abc"`、
`height_cm: -1`、`current_goals: "增肌"`（字符串）都会原样落库，之后 BMI 和计划参数全乱。

这里把三件事收在一处：

1. **校验**（`normalize_profile_input`）：范围、枚举、数组长度、类型，错误带 `field`；
2. **BMI**（`compute_bmi`）：只做计算，**不替用户猜** —— 缺一个就不给值；
3. **病史风险**（`normalize_medical_history` / `medical_risk_flags` /
   `requires_medical_clearance`）：心血管确诊、医生限制运动、12 个月内手术 → 需要就医确认；
   判据是函数现算的，改阈值不需要回填历史数据。
"""

from __future__ import annotations

import re
from datetime import date, datetime
from typing import Any, Dict, Iterable, List, Optional, Tuple

#: 允许的取值（前后端共用一套，前端下拉框也从这里对齐）
VALID_GENDERS = ("male", "female", "other")
VALID_FITNESS_LEVELS = ("beginner", "intermediate", "advanced")

#: 身体数据范围。宽到覆盖真实人群，窄到能挡住"手滑多打一位"（1780cm / 7kg）。
HEIGHT_RANGE = (100.0, 250.0)
WEIGHT_RANGE = (30.0, 300.0)
AGE_RANGE = (10, 100)

#: 病史里"需要就医确认"的旗标（前端据此显示横幅、`POST /plans` 据此拦住生成）
CLEARANCE_FLAGS = ("cardiovascular", "recent_surgery")

#: 手术算"近期"的窗口（月）。12 个月是常见术后恢复评估口径。
RECENT_SURGERY_MONTHS = 12

#: 一条伤病史最多几个字段/多少条（前端只让加 10 条）
MAX_INJURIES = 10
_GOAL_MAX = 6
_GOAL_LEN = 40
_EXPERIENCE_LEN = 2000
_NOTE_LEN = 1000
_INJURY_AREA_LEN = 60
_INJURY_NOTE_LEN = 200

#: `YYYY` 或 `YYYY-MM`（月可选：用户只记得大概年份也很正常）
_DATE_RE = re.compile(r"^\d{4}(-(0[1-9]|1[0-2]))?$")


class ProfileValidationError(ValueError):
    """资料校验失败。`field` 供前端把错误标在对应输入框上。"""

    def __init__(self, message: str, field: Optional[str] = None):
        super().__init__(message)
        self.field = field


# ── 基础工具 ────────────────────────────────────────────────────────────────

def _as_number(value: Any, field: str, label: str) -> Optional[float]:
    """把输入变成数字；None/空串 → None（= 用户清空了这一项）。"""
    if value is None or value == "":
        return None
    if isinstance(value, bool):  # bool 是 int 的子类，"true" 不该被当成 1
        raise ProfileValidationError(f"{label}必须是数字", field)
    try:
        return float(value)
    except (TypeError, ValueError):
        raise ProfileValidationError(f"{label}必须是数字", field)


def _in_range(value: Optional[float], bounds: Tuple[float, float], field: str, label: str) -> Optional[float]:
    if value is None:
        return None
    low, high = bounds
    if not low <= value <= high:
        raise ProfileValidationError(f"{label}应在 {low:g}–{high:g} 之间", field)
    return value


def _as_bool(value: Any) -> bool:
    return value is True


def _text(value: Any, field: str, label: str, limit: int) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ProfileValidationError(f"{label}必须是文本", field)
    text = value.strip()
    if not text:
        return None
    if len(text) > limit:
        raise ProfileValidationError(f"{label}最多 {limit} 个字符", field)
    return text


# ── 病史结构 ────────────────────────────────────────────────────────────────

def normalize_medical_history(value: Any) -> Dict[str, Any]:
    """校验并归一化病史。空输入 → 空结构（不是 `None`），前端不用做分支。"""
    if value is None or value == "":
        return empty_medical_history()
    if not isinstance(value, dict):
        raise ProfileValidationError("病史必须是对象", "medical_history")

    injuries_raw = value.get("injuries") or []
    if not isinstance(injuries_raw, list):
        raise ProfileValidationError("伤病史必须是数组", "medical_history.injuries")
    if len(injuries_raw) > MAX_INJURIES:
        raise ProfileValidationError(f"伤病史最多 {MAX_INJURIES} 条", "medical_history.injuries")

    injuries = []
    for index, item in enumerate(injuries_raw):
        if not isinstance(item, dict):
            raise ProfileValidationError("每条伤病史必须是对象", "medical_history.injuries")
        area = _text(item.get("area"), "medical_history.injuries", "受伤部位", _INJURY_AREA_LEN)
        when = _text(item.get("date"), "medical_history.injuries", "受伤时间", 7)
        if when and not _DATE_RE.match(when):
            raise ProfileValidationError("受伤时间写成 YYYY 或 YYYY-MM", "medical_history.injuries")
        if not area:
            raise ProfileValidationError("请填写受伤部位", "medical_history.injuries")
        injuries.append({
            "area": area,
            "date": when,
            "surgery": _as_bool(item.get("surgery")),
            "recovered": _as_bool(item.get("recovered")),
            "note": _text(item.get("note"), "medical_history.injuries", "说明", _INJURY_NOTE_LEN),
        })

    def _bools(source: Any, keys: Iterable[str], field: str) -> Dict[str, bool]:
        source = source if isinstance(source, dict) else {}
        return {key: _as_bool(source.get(key)) for key in keys}

    return {
        "injuries": injuries,
        "cardiovascular": _bools(value.get("cardiovascular"),
                                 ("diagnosed", "family_history", "doctor_restricted"),
                                 "medical_history.cardiovascular"),
        "respiratory": _bools(value.get("respiratory"), ("asthma", "exercise_induced"),
                              "medical_history.respiratory"),
        "clearance_confirmed": _as_bool(value.get("clearance_confirmed")),
        "note": _text(value.get("note"), "medical_history.note", "健康备注", _NOTE_LEN),
    }


def empty_medical_history() -> Dict[str, Any]:
    return {
        "injuries": [],
        "cardiovascular": {"diagnosed": False, "family_history": False, "doctor_restricted": False},
        "respiratory": {"asthma": False, "exercise_induced": False},
        "clearance_confirmed": False,
        "note": None,
    }


def _months_since(when: str, today: date) -> Optional[int]:
    """`YYYY` / `YYYY-MM` 距今几个月；解析不了返回 None（**不猜**）。"""
    if not when:
        return None
    parts = when.split("-")
    try:
        year = int(parts[0])
        month = int(parts[1]) if len(parts) > 1 else 1
    except (ValueError, IndexError):
        return None
    return (today.year - year) * 12 + (today.month - month)


def medical_risk_flags(medical_history: Optional[Dict[str, Any]], *, today: Optional[date] = None) -> List[str]:
    """从病史算出风险旗标（顺序稳定，方便前端/测试直接比对）。"""
    history = medical_history or empty_medical_history()
    today = today or datetime.utcnow().date()
    cardio = history.get("cardiovascular") or {}
    respiratory = history.get("respiratory") or {}

    flags = []
    if cardio.get("diagnosed") or cardio.get("doctor_restricted"):
        flags.append("cardiovascular")
    if cardio.get("family_history"):
        flags.append("cardiovascular_family_history")

    has_surgery = any(item.get("surgery") for item in history.get("injuries") or [])
    if has_surgery:
        recent = False
        for item in history.get("injuries") or []:
            if not item.get("surgery"):
                continue
            months = _months_since(item.get("date") or "", today)
            if months is None:
                # 只有年份、或干脆没填：按"不能排除近期"处理，宁可让用户去确认一次
                recent = True
            elif 0 <= months < RECENT_SURGERY_MONTHS:
                recent = True
        flags.append("recent_surgery" if recent else "surgery_history")

    if respiratory.get("asthma") or respiratory.get("exercise_induced"):
        flags.append("respiratory")
    if history.get("injuries"):
        flags.append("injury_history")
    return flags


def requires_medical_clearance(medical_history: Optional[Dict[str, Any]], *,
                               flags: Optional[Iterable[str]] = None) -> bool:
    """是否需要"先获得医生许可"。用户勾了"已获医生许可"即放行（可撤销）。"""
    if (medical_history or {}).get("clearance_confirmed"):
        return False
    current = list(flags) if flags is not None else medical_risk_flags(medical_history)
    return any(flag in CLEARANCE_FLAGS for flag in current)


# ── 资料本体 ────────────────────────────────────────────────────────────────

def normalize_profile_input(data: Dict[str, Any]) -> Dict[str, Any]:
    """校验请求体，**只返回请求里真的出现的字段**（PATCH 语义）。"""
    if not isinstance(data, dict):
        raise ProfileValidationError("请求体必须是对象")

    result: Dict[str, Any] = {}

    if "age" in data:
        age = _as_number(data.get("age"), "age", "年龄")
        result["age"] = int(age) if age is not None else None
        _in_range(result["age"], (AGE_RANGE[0], AGE_RANGE[1]), "age", "年龄")
    if "gender" in data:
        gender = _text(data.get("gender"), "gender", "性别", 20)
        gender = gender.lower() if gender else None
        if gender is not None and gender not in VALID_GENDERS:
            raise ProfileValidationError("性别取值无效", "gender")
        result["gender"] = gender
    if "height_cm" in data:
        result["height_cm"] = _in_range(
            _as_number(data.get("height_cm"), "height_cm", "身高"), HEIGHT_RANGE, "height_cm", "身高")
    if "weight_kg" in data:
        result["weight_kg"] = _in_range(
            _as_number(data.get("weight_kg"), "weight_kg", "体重"), WEIGHT_RANGE, "weight_kg", "体重")
    if "fitness_level" in data:
        level = _text(data.get("fitness_level"), "fitness_level", "训练水平", 20)
        level = level.lower() if level else None
        if level is not None and level not in VALID_FITNESS_LEVELS:
            raise ProfileValidationError("训练水平取值无效", "fitness_level")
        result["fitness_level"] = level
    if "current_goals" in data:
        goals = data.get("current_goals") or []
        if not isinstance(goals, list):
            raise ProfileValidationError("训练目标必须是数组", "current_goals")
        cleaned = []
        for goal in goals:
            text = _text(goal, "current_goals", "训练目标", _GOAL_LEN)
            if text and text not in cleaned:
                cleaned.append(text)
        if len(cleaned) > _GOAL_MAX:
            raise ProfileValidationError(f"训练目标最多 {_GOAL_MAX} 个", "current_goals")
        result["current_goals"] = cleaned
    if "sports_experience" in data:
        result["sports_experience"] = _text(
            data.get("sports_experience"), "sports_experience", "运动经历", _EXPERIENCE_LEN)
    if "medical_history" in data:
        result["medical_history"] = normalize_medical_history(data.get("medical_history"))

    return result


def compute_bmi(height_cm: Optional[float], weight_kg: Optional[float]) -> Optional[float]:
    """BMI = 体重 / 身高²；**缺一个就返回 None**（不拿默认身高凑一个假数字）。"""
    if not height_cm or not weight_kg:
        return None
    meters = float(height_cm) / 100.0
    if meters <= 0:
        return None
    return round(float(weight_kg) / (meters * meters), 1)


def bmi_category(bmi: Optional[float]) -> Optional[str]:
    """WHO 成人 BMI 分档（前端只做展示，**不做健康建议**）。"""
    if bmi is None:
        return None
    if bmi < 18.5:
        return "underweight"
    if bmi < 24:  # 亚洲人群常用 24 作为超重起点
        return "normal"
    if bmi < 28:
        return "overweight"
    return "obese"


def serialize_profile(profile) -> Dict[str, Any]:
    """把 `Profile` 行变成前端契约。`exists=false` 时前端渲染空表单而不是报错。"""
    if profile is None:
        return {
            "exists": False,
            "profile_id": None,
            "age": None,
            "gender": None,
            "height_cm": None,
            "weight_kg": None,
            "bmi": None,
            "bmi_category": None,
            "fitness_level": None,
            "current_goals": [],
            "sports_experience": None,
            "medical_history": empty_medical_history(),
            "risk_flags": [],
            "requires_medical_clearance": False,
            "created_at": None,
            "updated_at": None,
        }

    history = profile.medical_history or empty_medical_history()
    flags = medical_risk_flags(history)
    bmi = compute_bmi(profile.height_cm, profile.weight_kg)
    return {
        "exists": True,
        "profile_id": str(profile.id),
        "age": profile.age,
        "gender": profile.gender,
        "height_cm": profile.height_cm,
        "weight_kg": profile.weight_kg,
        "bmi": bmi,
        "bmi_category": bmi_category(bmi),
        "fitness_level": profile.fitness_level,
        "current_goals": profile.current_goals or [],
        "sports_experience": profile.sports_experience,
        "medical_history": history,
        "risk_flags": flags,
        "requires_medical_clearance": requires_medical_clearance(history, flags=flags),
        "created_at": profile.created_at.isoformat() if profile.created_at else None,
        "updated_at": profile.updated_at.isoformat() if profile.updated_at else None,
    }


def get_or_create_profile(session, user_id) -> "Profile":
    """拿用户的资料行，没有就建一条空行（不写默认身高体重）。"""
    from models import Profile

    profile = session.query(Profile).filter(Profile.user_id == user_id).first()
    if profile is None:
        profile = Profile(user_id=user_id, current_goals=[])
        session.add(profile)
        session.flush()
    return profile
