"""Training plan generation and management service."""

import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4, UUID
from typing import Optional, Dict
from sqlalchemy.orm import Session

from models import (
    TrainingPlan, TrainingSession, TrainingAdjustmentLog,
    User, ExerciseLibrary, MuscleGroup,
    DerivedReport, AnalysisJob, GeneticFile
)
from training_recommendation.config import Config, clamp
from training_recommendation.engine import TrainingRecommendationEngine
from training_recommendation.exercise_aliases import resolve_exercise_name
from training_recommendation.explainer import GeneticExplainer
from training_recommendation.interpreter import FeedbackInterpreter


TRAINING_TEMPLATES = {
    "增肌": {
        "sessions_per_week": {
            1: [("上半身A", ["卧推", "高位下拉", "侧平举"]),
                ("下半身", ["深蹲", "腿部屈伸"]),
                ("上半身B", ["俯卧撑", "划船", "推举"])],
            2: [("推日", ["卧推", "推举", "窄握卧推"]),
                ("拉日", ["引体向上", "杠铃硬拉", "弯举"]),
                ("腿日", ["深蹲", "腿部下压", "腿部屈伸"])],
            3: [("胸肩", ["卧推", "哑铃卧推", "侧平举"]),
                ("背臂", ["划船", "弯举", "窄握卧推"]),
                ("腿", ["深蹲", "腿部屈伸", "腿部下压"])]
        }
    },
    "减脂": {
        "sessions_per_week": {
            1: [("全身", ["深蹲", "卧推", "杠铃硬拉"]),
                ("有氧", ["跑步"]),
                ("全身", ["划船", "推举", "腿部下压"])],
            2: [("上身", ["卧推", "高位下拉"]),
                ("下身", ["深蹲"]),
                ("有氧", ["跑步", "骑行"])],
            3: [("力量", ["杠铃硬拉", "卧推", "深蹲"]),
                ("有氧", ["跑步"]),
                ("恢复", ["平板支撑", "跳绳"])]
        }
    },
    "力量": {
        "sessions_per_week": {
            1: [("下身力量", ["深蹲", "腿部下压"]),
                ("上身力量", ["卧推", "杠铃硬拉"]),
                ("辅助", ["划船", "推举"])]
        }
    }
}

INTENSITY_BASELINE = {
    "初级": 0.5,
    "中级": 0.7,
    "高级": 0.85
}


def _get_latest_genetic_report(session: Session, user_id: str) -> Optional[Dict]:
    """获取用户最新的基因报告"""
    try:
        user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id

        report = session.query(DerivedReport)\
            .join(AnalysisJob)\
            .join(GeneticFile)\
            .filter(GeneticFile.user_id == user_uuid)\
            .filter(AnalysisJob.status == 'completed')\
            .order_by(DerivedReport.generated_at.desc())\
            .first()

        if not report:
            return None

        # 解析 JSON 字段
        summary = report.summary
        if isinstance(summary, str):
            summary = json.loads(summary)

        findings = report.findings
        if isinstance(findings, str):
            findings = json.loads(findings)

        return {
            'category_scores': summary,
            'snp_details': findings
        }

    except Exception as e:
        print(f"⚠️  获取基因报告失败: {e}")
        return None


def generate_plan(
    session: Session,
    user_id: str,
    goal: str,
    duration_weeks: int,
    available_days_per_week: int,
    fitness_level: str = "中级"
) -> TrainingPlan:
    """Generate a new training plan."""

    if goal not in TRAINING_TEMPLATES:
        raise ValueError(f"Unknown goal: {goal}")

    if fitness_level not in INTENSITY_BASELINE:
        fitness_level = "中级"

    # 强度基线单独留一份：base_intensity 随后会被 intensity_modifier 乘掉，
    # 而反馈调整重算未来会话时需要"未缩放的基线"（见 rematerialize_future_sessions）。
    intensity_baseline = INTENSITY_BASELINE[fitness_level]
    base_intensity = intensity_baseline
    template = TRAINING_TEMPLATES[goal]

    # 将字符串 user_id 转换为 UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id

    # 1. 获取基因报告
    genetic_report = _get_latest_genetic_report(session, user_id)

    # 2. 运行推荐引擎（如果有基因数据）
    recommendations = None
    if genetic_report:
        try:
            engine = TrainingRecommendationEngine()
            recommendations = engine.generate_recommendations(
                genetic_profile=genetic_report,
                training_goal=goal
            )
        except Exception as e:
            # 引擎失败只影响"个性化"，不能让计划本身生成不了。
            print(f"⚠️  基因推荐引擎失败，使用默认训练参数: {e}")
            recommendations = None

        # 3. 生成解释（LLM/模板）。单独隔离：解释失败不能让已算出的参数作废。
        if recommendations:
            triggered_rule_objs = [
                r for r in engine.rules
                if r['id'] in [tr['id'] for tr in recommendations['triggered_rules']]
            ]
            try:
                explainer = GeneticExplainer()
                recommendations['explanation'] = explainer.generate(
                    triggered_rules=triggered_rule_objs,
                    genetic_profile=genetic_report
                )
            except Exception as e:
                print(f"⚠️  解释生成失败，使用简化说明: {e}")
                recommendations['explanation'] = {
                    'summary': f"根据你的 {len(recommendations['triggered_rules'])} 个基因特征进行了优化",
                    'safety': [],
                    'training_bias': '',
                    'recovery': ''
                }

            print(
                f"✅ 基因优化: 触发 {len(recommendations['triggered_rules'])} 条规则, "
                f"有氧 {recommendations['aerobic_ratio']:.0%}, "
                f"强度系数 {recommendations['intensity_modifier']:.2f}"
            )
    else:
        print("ℹ️  未找到基因报告，使用默认训练参数")

    # 4. 应用基因调整到基础强度
    if recommendations:
        base_intensity *= recommendations['intensity_modifier']

    # 5. 创建训练计划
    plan = TrainingPlan(
        id=uuid4(),
        user_id=user_uuid,
        plan_type=goal,
        primary_goal=goal,
        duration_weeks=duration_weeks,
        current_week=1,
        status="active",
        created_at=datetime.utcnow(),
        started_at=datetime.utcnow(),
        notes=f"Generated for {fitness_level} level with {available_days_per_week} days/week"
    )

    # 6. 应用基因优化参数
    if recommendations:
        plan.aerobic_ratio = recommendations['aerobic_ratio']
        plan.strength_ratio = recommendations['strength_ratio']
        plan.rest_days_per_week = recommendations['rest_days']
        plan.intensity_modifier = recommendations['intensity_modifier']
        plan.volume_modifier = recommendations['volume_modifier']
        plan.genetic_adjustment = _build_adjustment_metadata(
            recommendations,
            generation_inputs={
                'fitness_level': fitness_level,
                'intensity_baseline': intensity_baseline,
                'available_days_per_week': available_days_per_week,
                'duration_weeks': duration_weeks,
            },
        )

    # 训练量系数：作用于生成动作的"组 × 次"总量（无基因数据时为 1.0）。
    # 以前它只写进 plan.volume_modifier 供展示，生成动作时完全没被读过，
    # 于是规则说"训练量 -15%"时组数一次都没变。
    if recommendations and recommendations.get('volume_modifier') is not None:
        volume_modifier = recommendations['volume_modifier']
    else:
        volume_modifier = 1.0

    session.add(plan)
    session.flush()

    # 7. 应用动作替换（规则动作名 -> 动作库名，详见 exercise_aliases）
    exercise_substitutions = {}
    if recommendations and recommendations.get('exercise_substitutions'):
        for sub in recommendations['exercise_substitutions']:
            exercise_substitutions[sub['from']] = resolve_exercise_name(sub['to'])

    # 规则想替换、但动作库里查不到的替换目标：不能静默消失，要回报给上层。
    # 注意只统计"替换目标"，不要把模板本身对不上库的动作也算进来。
    unresolved_substitutions = set()
    for original, target in exercise_substitutions.items():
        if not session.query(ExerciseLibrary).filter_by(name=target).first():
            unresolved_substitutions.add(f"{original} -> {target}")

    # Generate sessions for all weeks
    sessions_template = template["sessions_per_week"].get(available_days_per_week, [])
    if not sessions_template:
        sessions_template = list(template["sessions_per_week"].values())[0]

    for week in range(1, duration_weeks + 1):
        week_intensity = min(base_intensity + (week - 1) * 0.05, 1.0)

        for session_idx, (session_type, exercise_names) in enumerate(sessions_template):
            session_date = datetime.utcnow() + timedelta(days=(week - 1) * 7 + session_idx)

            # 应用动作替换
            adjusted_exercises = [
                exercise_substitutions.get(ex, ex) for ex in exercise_names
            ]

            exercises_data = _build_exercises_data(
                session, adjusted_exercises, week_intensity, volume_modifier
            )

            # 第一周第一次训练添加支持肌群训练
            if recommendations and week == 1 and session_idx == 0:
                support_sets, support_reps = _scale_volume(3, 12, volume_modifier)
                for support_ex in recommendations.get('support_exercises', []):
                    exercises_data.append({
                        'name': support_ex,
                        'modality': MODALITY_STRENGTH,
                        'sets': support_sets,
                        'reps': support_reps,
                        'weight': 0,
                        'note': '基因建议：支持肌群训练'
                    })

            training_session = TrainingSession(
                id=uuid4(),
                user_id=user_uuid,
                training_plan_id=plan.id,
                session_date=session_date,
                session_type=session_type,
                target_muscle_groups=_extract_muscle_groups(exercises_data),
                exercises=exercises_data,
                completed=False,
                created_at=datetime.utcnow()
            )
            session.add(training_session)

    session.commit()

    # 只有真的做过基因调整时才补充替换信息（没有基因数据时 genetic_adjustment 必须保持 None）
    if unresolved_substitutions and plan.genetic_adjustment is not None:
        metadata = dict(plan.genetic_adjustment or {})
        metadata['unresolved_substitutions'] = sorted(unresolved_substitutions)
        plan.genetic_adjustment = metadata
        session.commit()
        print(f"⚠️  动作替换目标不在动作库，相关动作已移除: {sorted(unresolved_substitutions)}")

    return plan


def _build_adjustment_metadata(recommendations: dict, generation_inputs: Optional[dict] = None) -> dict:
    """把解释文本与规则元数据合并成计划里的 ``genetic_adjustment``。

    解释由 :class:`GeneticExplainer` 生成（LLM 或模板）；其余字段是**可追溯性**：
    规则库版本、被质量门控拦下的位点、占比覆盖冲突、被夹紧的数值、限制与就医提示。
    都放在同一个 JSON 列里，避免为此改表结构（``create_all()`` 不会给旧表加列）。

    ``baseline_parameters`` 是基因基线的**数值快照**（见 :func:`_genetic_baseline_parameters`）：
    没有它，"基因当初把强度设成多少"在反馈调整覆盖 ``plan.*`` 之后就查不回来了。

    ``generation_inputs`` 记录**生成参数**（强度基线 / 可用天数 / 周数）：
    反馈调整要把新参数重新落到未来会话上时必须用它复算某一周的强度
    （见 :func:`rematerialize_future_sessions`），否则只能瞎猜。
    """
    explanation = dict(recommendations.get('explanation') or {})
    explanation.update({
        'rules_version': recommendations.get('rules_version'),
        'triggered_rules': recommendations.get('triggered_rules', []),
        'baseline_parameters': _genetic_baseline_parameters(recommendations),
        'generation_inputs': dict(generation_inputs or {}),
        'quality_gate': recommendations.get('quality_gate', {}),
        'conflicts': recommendations.get('conflicts', []),
        'clamps_applied': recommendations.get('clamps_applied', []),
        'notes': recommendations.get('notes', []),
        'training_restrictions': recommendations.get('training_restrictions', []),
        'recovery_techniques': recommendations.get('recovery_techniques', []),
        'requires_medical_clearance': recommendations.get('requires_medical_clearance', False),
        'medical_notes': recommendations.get('medical_notes', []),
        'halt_recommended': recommendations.get('halt_recommended', False),
        'exercise_substitutions': recommendations.get('exercise_substitutions', []),
    })
    return explanation


def _scale_volume(planned_sets: int, planned_reps: int, volume: float) -> tuple:
    """把训练量系数作用到"组 × 次"的**总量**上，返回整数 ``(组数, 每组次数)``。

    **为什么不是简单地乘组数**：组数只能是整数，取整会把系数整个吃掉或过度放大。
    实测（``planned_sets=3, planned_reps=12``）：

    - ``round(3 × 0.85) == 3`` → 该规则**完全没生效**（这正是本函数要修的缺陷类型）；
    - ``floor(3 × 0.85) == 2`` → -15% 被放大成 -33%。

    所以先按系数定组数，余量交给每组次数吸收，使实际总量贴近 ``volume``；
    ``volume=1.0`` 时输出与旧实现逐位一致（调用方可放心复用）。
    """
    volume = 1.0 if volume is None else float(volume)
    if volume <= 0:
        volume = 1.0

    target_volume = planned_sets * planned_reps * volume
    sets = max(1, int(round(planned_sets * volume)))
    reps = max(1, int(round(target_volume / sets)))
    return sets, reps


def _prescribe(intensity: float, volume: float = 1.0) -> dict:
    """由强度系数与训练量系数得到动作处方（组数 / 每组次数 / RPE / 强度）。

    ⚠️ **生成与"反馈后重算未来会话"必须共用这一个公式**：:func:`_build_exercises_data`
    与 :func:`rematerialize_future_sessions` 都调用它。分成两份实现的话，
    同一条规则在"新计划"和"调整后的老计划"上会算出不同的组数。

    ⚠️ **只适用于力量动作**。有氧（跑步/骑行/跳绳…）走 :func:`_cardio_prescription`：
    给跑步写"3 组 × 10 次"是**错误信息**，用户会照着做（产品 2026-10-17 报的就是这个）。
    """
    planned_sets = int(3 + intensity * 2)
    planned_reps = int(10 + (1 - intensity) * 5)
    sets, reps = _scale_volume(planned_sets, planned_reps, volume)
    return {
        'sets': sets,
        'reps': reps,
        'rpe': round(6 + intensity * 3, 1),
        'intensity': intensity,
    }


#: 处方类型。训练执行页据此决定"这一项怎么记成绩"：
#: 力量 = 组 × 次（可选重量），有氧 = 时长 / 距离 / 心率区，活动度 = 时长（无重量、无心率区）。
MODALITY_STRENGTH = "strength"
MODALITY_CARDIO = "cardio"
MODALITY_MOBILITY = "mobility"

#: ⚠️ `ExerciseLibrary.category` 的取值**是英文**（compound / isolation / cardio / core），
#: 不是动作库页面那套中文（器械/自重/有氧）—— 两个数据源不同，别只匹配中文。
CARDIO_CATEGORIES = frozenset({"cardio", "有氧"})
MOBILITY_CATEGORIES = frozenset({"mobility", "stretch", "flexibility", "拉伸", "活动度"})

#: 兜底：老计划里的动作没有 `modality` 字段，执行页靠这张表（+ 名称关键词）认有氧。
#: 与 `_cardio_prescription` 一样属于"数据是旧的就别装作新的"的兼容层。
CARDIO_EXERCISE_NAMES = frozenset({
    "跑步", "快走", "骑行", "跳绳", "游泳", "椭圆机", "动感单车", "划船机", "爬楼机", "开合跳",
})


def _modality_for(exercise) -> str:
    """动作类别 → 处方类型。认不出的一律按力量记（宁可多给组次，也别把力量动作变成"有氧"）。"""
    category = (getattr(exercise, "category", None) or "").strip().lower()
    if category in CARDIO_CATEGORIES:
        return MODALITY_CARDIO
    if category in MOBILITY_CATEGORIES:
        return MODALITY_MOBILITY
    return MODALITY_STRENGTH


def _cardio_prescription(intensity: float, *, mobility: bool = False) -> dict:
    """有氧 / 活动度处方：**时长** + **目标心率区**（距离由用户按实际填，不预设）。

    强度越高 → 时间略短、心率区更高。有氧的"强度系数"含义与力量不同（这里是强度而非组数），
    所以不能套 `_prescribe`。

    Returns:
        ``{"duration_minutes": int, "target_zone": "Z2" | "Z2-Z3" | "Z3" | None}``
    """
    if mobility:
        # 拉伸/活动度不谈强度也不谈心率区，只给一个时长
        return {"duration_minutes": 10, "target_zone": None}

    clamped = min(max(float(intensity or 0.7), 0.7), 1.0)
    duration = int(round(40 - (clamped - 0.7) * 25))  # 0.7 → 40 分钟；1.0 → 33 分钟
    if clamped < 0.8:
        zone = "Z2"
    elif clamped < 0.9:
        zone = "Z2-Z3"
    else:
        zone = "Z3"
    return {"duration_minutes": max(15, duration), "target_zone": zone}



def _build_exercises_data(
    session: Session,
    exercise_names: list,
    intensity: float,
    volume: float = 1.0,
    unresolved: set = None,
) -> list:
    """Build exercise data with intensity parameters.

    Args:
        intensity: 强度系数（决定组数基数与每组次数方向），来自计划强度调整。
        volume: 训练量系数（``plan.volume_modifier``）。作用在"组 × 次"的总量上，
            见 :func:`_scale_volume`；``1.0`` 表示不调整。**此前该系数只写库与展示、
            从未影响生成的动作**，规则说"训练量 -15%"时组数一次都没变过。
        unresolved: 传入集合时，把"动作库里查不到的名字"记录进去。查不到的动作会被**移除**
            （而不是塞一条没有 id 的空动作）；把它记下来是为了让上层能说明原因，
            而不是让动作静默消失。
    """
    exercises_data = []

    for raw_name in exercise_names:
        exercise_name = resolve_exercise_name(raw_name)
        exercise = session.query(ExerciseLibrary).filter_by(name=exercise_name).first()
        if not exercise:
            if unresolved is not None:
                unresolved.add(raw_name)
            continue

        # 处方（组数/次数/RPE/强度）统一由 _prescribe 给出：生成与反馈重算共用同一公式。
        # 有氧动作换 `_cardio_prescription`（时长/心率区），不再给"组 × 次"。
        modality = _modality_for(exercise)

        if modality in (MODALITY_CARDIO, MODALITY_MOBILITY):
            cardio = _cardio_prescription(intensity, mobility=(modality == MODALITY_MOBILITY))
            exercises_data.append({
                "exercise_id": str(exercise.id),
                "exercise_name": exercise.name,
                "name": exercise.name,  # 前端需要的字段
                "modality": modality,
                "duration_minutes": cardio["duration_minutes"],
                "target_zone": cardio["target_zone"],
                # 组数/次数/重量对这类动作没有意义 → 显式 None，前端据此不渲染那些输入框
                "sets": None,
                "reps": None,
                "weight": None,
                "rpe": None,
                "intensity": intensity,
                "difficulty": exercise.difficulty_level,
            })
            continue

        prescription = _prescribe(intensity, volume)

        exercises_data.append({
            "exercise_id": str(exercise.id),
            "exercise_name": exercise.name,
            "name": exercise.name,  # 前端需要的字段
            "modality": MODALITY_STRENGTH,
            "sets": prescription['sets'],
            "reps": prescription['reps'],
            "rpe": prescription['rpe'],
            "intensity": prescription['intensity'],
            "difficulty": exercise.difficulty_level
            # ⚠️ 刻意不给 `weight`：建议重量需要 1RM / 体重 / 器械，系统没有这些数据。
            # 以前这里若给个常数（60kg）用户会照着练 —— 重量只能由用户自己填。
        })

    return exercises_data


def _extract_muscle_groups(exercises_data: list) -> list:
    """Extract muscle groups from exercises.

    支持肌群动作只带 ``name``（没有 ``exercise_id``），所以这里要回退到 ``name``，
    否则它们不会计入 ``target_muscle_groups``。
    """
    muscle_groups = set()
    for exercise in exercises_data:
        label = exercise.get("exercise_name") or exercise.get("name")
        if label:
            muscle_groups.add(label)
    return list(muscle_groups)


def get_plan_with_sessions(session: Session, plan_id: str) -> dict:
    """Get plan details with all sessions."""
    from uuid import UUID

    # Convert string to UUID if needed
    if isinstance(plan_id, str):
        try:
            plan_id = UUID(plan_id)
        except (ValueError, TypeError):
            return None

    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        return None

    sessions = session.query(TrainingSession).filter_by(training_plan_id=_as_uuid(plan_id)).all()

    return {
        "plan": {
            "id": str(plan.id),
            "plan_type": plan.plan_type,
            "primary_goal": plan.primary_goal,
            "duration_weeks": plan.duration_weeks,
            "current_week": plan.current_week,
            "status": plan.status,
            "created_at": plan.created_at.isoformat(),
            "started_at": plan.started_at.isoformat() if plan.started_at else None,
        },
        "sessions": [
            {
                "id": str(s.id),
                "session_date": s.session_date.isoformat(),
                "session_type": s.session_type,
                "exercises": s.exercises,
                "completed": s.completed,
                "duration_minutes": s.duration_minutes
            }
            for s in sorted(sessions, key=lambda x: x.session_date)
        ]
    }


def _as_uuid(value) -> UUID:
    """把字符串/UUID 统一成 UUID。

    ``TrainingPlan.id`` 等列是 ``UUID(as_uuid=True)``：传字符串查询会抛
    ``AttributeError: 'str' object has no attribute 'hex'``（500），
    而路由层拿到的 id 一律是字符串，所以每个入口都要先转换。
    """
    return value if isinstance(value, UUID) else UUID(str(value))


def adjust_plan_parameters(
    session: Session,
    plan_id: str,
    adjustment_reason: str,
    intensity_delta: float = 0.0
) -> TrainingPlan:
    """按给定的强度增量调整计划参数（**真的改参数**，并写审计日志）。

    旧实现只写 ``TrainingAdjustmentLog``、不修改计划，因此"调整建议"永远不生效。
    这里同时受 :func:`config.clamp_recommendations` 夹紧。
    """
    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        raise ValueError(f"Plan not found: {plan_id}")

    previous = _plan_parameters(plan)
    new_intensity = clamp(plan.intensity_modifier + intensity_delta,
                          1 - Config.MAX_INTENSITY_REDUCTION, 1.0)
    plan.intensity_modifier = round(new_intensity, 4)

    adjustment_log = TrainingAdjustmentLog(
        id=uuid4(),
        training_plan_id=plan.id,
        adjustment_date=datetime.utcnow(),
        reason=adjustment_reason[:50],
        previous_parameters=previous,
        new_parameters=_plan_parameters(plan),
        applied=True
    )
    session.add(adjustment_log)
    session.commit()

    return plan


#: 计划里参与调整的数值字段（previous/new 参数快照与引擎 baseline 共用）
_PLAN_PARAMETER_FIELDS = (
    'aerobic_ratio',
    'strength_ratio',
    'rest_days_per_week',
    'intensity_modifier',
    'volume_modifier',
)


def _plan_parameters(plan: TrainingPlan) -> dict:
    """计划当前数值快照。"""
    return {field: getattr(plan, field) for field in _PLAN_PARAMETER_FIELDS}


def _genetic_baseline_parameters(recommendations: dict) -> dict:
    """基因基线的**数值快照**（键与 :data:`_PLAN_PARAMETER_FIELDS` 一致）。

    背景：``genetic_adjustment`` 原本只记溯源（命中规则 / 质量门控 / 冲突 / 解释），
    **一个数值都没有**；而反馈调整会按设计覆盖 ``plan.aerobic_ratio`` 等五列。
    于是"基因当初把强度设成多少"在反馈调整之后就查不到了 —— 重跑引擎可以反推，
    但那依赖规则代码不变（改规则会递增 ``RULES_VERSION``，旧版实现不保留），因此不可复现。
    这里在生成时把基线数值钉进同一个 JSON，让"溯源不可变"同时覆盖"数值不可变"。

    注意：``recommendations`` 里的休息日字段叫 ``rest_days``，落库字段叫 ``rest_days_per_week``。
    """
    from_recommendations = {
        'aerobic_ratio': recommendations.get('aerobic_ratio'),
        'strength_ratio': recommendations.get('strength_ratio'),
        'rest_days_per_week': recommendations.get('rest_days'),
        'intensity_modifier': recommendations.get('intensity_modifier'),
        'volume_modifier': recommendations.get('volume_modifier'),
    }
    return {field: from_recommendations.get(field) for field in _PLAN_PARAMETER_FIELDS}


def build_feedback_profile(
    session: Session,
    plan_id: str,
    week_num: int = None,
    feedback_text: str = None,
    use_llm_interpreter: bool = None,
) -> dict:
    """构造反馈层规则的输入（周度聚合 + 文本信号）。

    Args:
        session: 数据库会话
        plan_id: 训练计划
        week_num: 周序号；缺省用计划当前周
        feedback_text: 额外的自由文本（例如用户刚提交的一条反馈）
        use_llm_interpreter: 是否允许用 LLM 抽取信号；缺省读 ``Config``

    Returns:
        反馈 profile（含 ``avg_*`` / ``max_pain`` / ``feedback_count`` /
        ``red_flags`` / ``sleep_quality`` / ``interpreter_source`` / ``week_num``）。
    """
    from training_session_service import analyze_week_feedback

    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        raise ValueError(f"Plan not found: {plan_id}")

    week = week_num or plan.current_week or 1
    analysis = analyze_week_feedback(session, str(plan.id), week) or {}
    if not analysis:
        raise ValueError(f"Plan not found: {plan_id}")

    texts = list(analysis.get('subjective_feedback') or [])
    if feedback_text:
        texts.append(feedback_text)

    interpreter = FeedbackInterpreter(use_llm=use_llm_interpreter)
    signals = interpreter.interpret_many(texts)

    profile = {
        'week_num': week,
        'avg_fatigue': analysis.get('avg_fatigue', 0),
        'avg_soreness': analysis.get('avg_soreness', 0),
        'avg_completion_rate': analysis.get('avg_completion_rate', 0),
        'pain_sessions': analysis.get('pain_sessions', 0),
        'max_pain': analysis.get('max_pain', 0),
        'feedback_count': analysis.get('feedback_count', 0),
        'session_count': analysis.get('session_count', 0),
        'pain_locations': analysis.get('pain_locations', []),
        'sleep_quality': signals.get('sleep_quality'),
        'stress_level': signals.get('stress_level'),
        'red_flags': signals.get('red_flags', []),
        'pain_mentions': signals.get('pain_mentions', []),
        'interpreter_source': signals.get('source'),
        'interpreter_notes': signals.get('notes'),
    }
    return profile


def _session_week(session_date: datetime, plan: TrainingPlan) -> int:
    """会话属于计划的第几周。

    与 `generate_plan` 的 ``session_date = 起点 + (week-1)*7 + session_idx`` 对应，
    所以用日期差反推即可，不依赖会话的迭代顺序。
    """
    start = plan.started_at or plan.created_at
    if not start or not session_date:
        return 1
    return max(1, (session_date.date() - start.date()).days // 7 + 1)


def recompute_plan_current_week(
    session: Session,
    plan: TrainingPlan,
    *,
    today: Optional[datetime] = None,
) -> int:
    """按"今天"重算 `plan.current_week`（改期之后必须调）。

    以前 `current_week` 只在生成时写一次、之后除了按周推进就再也不动 —— 于是把计划
    整体挪一周之后，页面还显示"第 1 周"。这里用同一个 `_session_week` 反推，
    与生成时的口径一致（`(今天 - 起点) // 7 + 1`），并夹在 `[1, duration_weeks]` 内。
    """
    today = today or datetime.utcnow()
    week = _session_week(today, plan)
    return max(1, min(int(plan.duration_weeks or week), week))


def _normalize_weekdays(weekdays) -> list:
    """校验并归一化"每周训练日"（ISO 星期：周一=1 … 周日=7）。"""
    if weekdays is None:
        return []
    if not isinstance(weekdays, (list, tuple)):
        raise ValueError("weekdays 必须是数组（1=周一 … 7=周日）")
    if not weekdays:
        raise ValueError("请至少选择一个训练日")

    normalized = []
    for value in weekdays:
        try:
            day = int(value)
        except (TypeError, ValueError):
            raise ValueError("weekdays 里只能是 1-7 的整数")
        if not 1 <= day <= 7:
            raise ValueError("weekdays 里只能是 1-7 的整数")
        if day not in normalized:
            normalized.append(day)

    if len(normalized) > 7:
        raise ValueError("一周只有 7 天")
    return sorted(normalized)


def _parse_plan_date(value) -> "datetime.date":
    """解析 `YYYY-MM-DD`（拒绝其他格式，避免把 2026-13-01 这类当成有效日期）。"""
    from datetime import date

    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()
    if not text:
        raise ValueError("开始日期不能为空")
    try:
        return datetime.strptime(text[:10], "%Y-%m-%d").date()
    except ValueError:
        raise ValueError("开始日期格式不对（应为 YYYY-MM-DD）")


def _weekday_dates(start: "datetime.date", weekdays: list, count: int) -> list:
    """从 `start` 起按星期几铺 `count` 个日期（含 start 当天）。"""
    from datetime import date, timedelta as _timedelta

    dates = []
    cursor = start
    guard = 0
    while len(dates) < count:
        if cursor.isoweekday() in weekdays:
            dates.append(cursor)
        cursor = cursor + _timedelta(days=1)
        guard += 1
        if guard > 366 * 3:  # 三年都排不下：训练日选得太少/数据异常
            raise ValueError("按现在的训练日排不下这些训练，请多选几天")
    return dates


def reschedule_plan_sessions(
    session: Session,
    plan_id: str,
    user_id: str,
    *,
    start_date=None,
    weekdays=None,
    today: Optional[datetime] = None,
) -> dict:
    """给一份计划**改期**：只动"未完成 + 今天及以后"的会话，处方一个字不动。

    两种模式（产品 2026-10-17 定稿）：

    * **只给 `start_date`** → 整体**平移**（保持相对间隔与星期几），`plan.started_at` 一起挪；
    * **给了 `weekdays`**（可带 `start_date`）→ 把未来的会话**重排**到这些星期几上，
      从锚点日往后铺；锚点 = `start_date`，否则取"计划起点与今天中较晚的那个"。

    为什么只动未完成 + 未来：已完成的会话是历史记录，改期会与训练统计、反馈、周进度
    全部对不上；过去的未完成会话（漏练的）也不该被挪到未来 —— 那是"补练"，不是"改期"。
    """
    from datetime import date, datetime as _dt, timedelta as _timedelta

    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan or (user_id is not None and str(plan.user_id) != str(user_id)):
        raise ValueError("训练计划不存在或无权访问")

    normalized_weekdays = _normalize_weekdays(weekdays)
    anchor = _parse_plan_date(start_date) if start_date else None
    if anchor is None and not normalized_weekdays:
        raise ValueError("请提供新的开始日期或每周训练日")

    today = today or datetime.utcnow()
    today_date = today.date()

    sessions = sorted(plan.training_sessions, key=lambda row: row.session_date)
    movable = [row for row in sessions
               if not row.completed and row.session_date and row.session_date.date() >= today_date]
    frozen = len(sessions) - len(movable)

    if not movable:
        return {
            "moved": 0,
            "frozen": frozen,
            "current_week": plan.current_week,
            "first_date": None,
            "last_date": None,
        }

    if normalized_weekdays:
        base = plan.started_at.date() if plan.started_at else today_date
        start = anchor or max(base, today_date)
        for row, new_day in zip(movable, _weekday_dates(start, normalized_weekdays, len(movable))):
            row.session_date = datetime.combine(new_day, row.session_date.time())
    else:
        base = (plan.started_at.date() if plan.started_at
                else (sessions[0].session_date.date() if sessions else today_date))
        delta = (anchor - base).days
        for row in movable:
            row.session_date = row.session_date + _timedelta(days=delta)

    if anchor is not None:
        # 起点跟着走：`_session_week` 用 started_at 反推周次，不挪它就会整体错一周
        plan.started_at = _dt.combine(anchor, _dt.min.time())

    plan.current_week = recompute_plan_current_week(session, plan, today=today)
    session.commit()

    updated = sorted(movable, key=lambda row: row.session_date)
    return {
        "moved": len(updated),
        "frozen": frozen,
        "current_week": plan.current_week,
        "first_date": updated[0].session_date.strftime('%Y-%m-%d') if updated else None,
        "last_date": updated[-1].session_date.strftime('%Y-%m-%d') if updated else None,
    }


def rematerialize_future_sessions(
    session: Session,
    plan: TrainingPlan,
    recommendations: dict,
    *,
    cutoff: Optional[datetime] = None,
) -> dict:
    """把调整后的参数**落到"未完成 + 今天及以后"的会话**上；已完成的历史一律不动。

    **为什么必须做**：``plan.*`` 只是"当前生效值"，而用户在计划页
    （``{sets} 组 × {reps} 次``）与训练页（"目标: {sets}组 × {reps}次"）看到的数字
    读的是 ``training_sessions.exercises``。只改 ``plan.*`` 就会出现
    "卡片说训练量 0.70、动作列表还是按 0.80 算的" —— 反馈调整等于没发生。

    只重算**处方**（组数/次数/RPE/强度），**保留**动作名、已应用的动作替换、
    ``weight`` / ``note`` 等附加字段（替换目标缺失时那些字段是唯一线索）。

    Returns:
        ``{'rewritten': int, 'session_ids': [...], 'skipped_reason': str|None}``。
        缺少生成期输入时**显式跳过并给出原因**（老计划 / 无基因数据的计划），不猜。
        **调用方负责 ``session.commit()``**。
    """
    metadata = plan.genetic_adjustment if isinstance(plan.genetic_adjustment, dict) else {}
    inputs = metadata.get('generation_inputs') or {}
    intensity_baseline = inputs.get('intensity_baseline')
    if intensity_baseline is None:
        # 没有基线就算不出某一周的强度：generate_plan 的强度是
        # min(基线 × 强度系数 + (周-1)×0.05, 1.0)，那个加法项不随系数缩放，
        # 所以不能拿会话里存着的旧强度按比例缩放（会算错）。
        return {'rewritten': 0, 'session_ids': [], 'skipped_reason': 'missing_generation_inputs'}

    intensity_modifier = recommendations.get('intensity_modifier')
    volume = recommendations.get('volume_modifier')
    if intensity_modifier is None or volume is None:
        return {'rewritten': 0, 'session_ids': [], 'skipped_reason': 'missing_parameters'}

    # 按**日期**比较而不是时间戳：计划生成时第一次训练就落在"现在"，
    # 用 datetime 比较会因为它比调用时刻早几秒而被误判成"过去"。
    cutoff_date = (cutoff or datetime.utcnow()).date()
    targets = [
        row for row in (
            session.query(TrainingSession)
            .filter_by(training_plan_id=plan.id, completed=False)
            .all()
        )
        if row.session_date and row.session_date.date() >= cutoff_date
    ]
    targets.sort(key=lambda row: row.session_date)

    rewritten = []
    for row in targets:
        week = _session_week(row.session_date, plan)
        week_intensity = min(intensity_baseline * intensity_modifier + (week - 1) * 0.05, 1.0)
        prescription = _prescribe(week_intensity, volume)

        updated = []
        for item in (row.exercises or []):
            entry = dict(item) if isinstance(item, dict) else item
            if isinstance(entry, dict):
                entry.update(prescription)
            updated.append(entry)
        row.exercises = updated
        rewritten.append(str(row.id))

    # 刻意**不提交**：调用方要把计划参数与审计日志一起提交，
    # 这里先提交会出现"参数已落库、日志没写"的空档。
    return {'rewritten': len(rewritten), 'session_ids': rewritten, 'skipped_reason': None}


def apply_feedback_adjustment(
    session: Session,
    plan_id: str,
    week_num: int = None,
    feedback_text: str = None,
    use_llm_interpreter: bool = None,
    use_llm_explanation: bool = None,
) -> dict:
    """闭环：周度训练反馈 → 规则引擎（基因 + 反馈）→ 更新计划参数 + 审计日志。

    数值一律由规则计算并夹紧（含每周递增上限）；LLM 只参与解释与文本信号抽取。

    Returns:
        dict：``applied`` / ``previous_parameters`` / ``new_parameters`` /
        ``explanation`` / ``triggered_rules`` / ``halt_recommended`` /
        ``requires_medical_clearance`` / ``quality_gate`` / ``conflicts`` 等。
    """
    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        raise ValueError(f"Plan not found: {plan_id}")

    profile = build_feedback_profile(
        session, plan_id, week_num=week_num,
        feedback_text=feedback_text, use_llm_interpreter=use_llm_interpreter,
    )

    if not profile.get('feedback_count'):
        return {
            'applied': False,
            'reason': f"第 {profile.get('week_num')} 周还没有训练反馈，无法调整",
            'feedback_profile': profile,
        }

    previous = _plan_parameters(plan)

    genetic_report = _get_latest_genetic_report(session, plan.user_id) or {}
    engine = TrainingRecommendationEngine()
    recommendations = engine.generate_recommendations(
        genetic_profile=genetic_report,
        training_goal=plan.primary_goal,
        feedback_profile=profile,
        baseline=previous,   # 启用每周递增上限
    )

    triggered_rule_objs = [
        rule for rule in engine.rules
        if rule['id'] in [item['id'] for item in recommendations['triggered_rules']]
    ]

    try:
        explainer = GeneticExplainer()
        if use_llm_explanation is not None:
            explainer.use_llm = use_llm_explanation
            if not use_llm_explanation:
                explainer.client = None
        explanation = explainer.generate(
            triggered_rules=triggered_rule_objs,
            genetic_profile=genetic_report,
            feedback_profile=profile,
            adjustment=recommendations,
        )
    except Exception as exc:
        print(f"⚠️  反馈调整解释生成失败，使用简化说明: {exc}")
        explanation = {
            'summary': f"根据本周反馈调整了 {len(recommendations['triggered_rules'])} 项参数",
            'safety': [], 'training_bias': '', 'recovery': '',
        }

    recommendations['explanation'] = explanation

    # 落库：计划参数 + 审计日志
    #
    # 注意：**不再覆盖 `plan.genetic_adjustment`**。
    # 它记录的是"计划生成时的基因优化"（不可变基线），而反馈调整属于"之后发生的微调"，
    # 两者的受众与文案都不同。以前这里会覆盖它，导致计划页的"基因优化"卡片显示的其实是
    # 上一次反馈的解释，和旁边的"训练反馈调整"卡片内容重复、语义错位。
    # 反馈调整的完整记录在 TrainingAdjustmentLog；给页面用的合并视图见
    # `build_optimization_report()`（GET /plans/<id>/optimization）。
    plan.aerobic_ratio = recommendations['aerobic_ratio']
    plan.strength_ratio = recommendations['strength_ratio']
    plan.rest_days_per_week = recommendations['rest_days']
    plan.intensity_modifier = recommendations['intensity_modifier']
    plan.volume_modifier = recommendations['volume_modifier']

    # 把新参数**物化到"未完成 + 未来"的会话**上。
    # 只改 plan.* 是不够的：用户看到的组数/次数读的是 training_sessions.exercises，
    # 不重算就会出现"卡片说训练量 0.70、动作列表还是按旧值算的"（反馈等于没发生）。
    # 已完成的会话是历史记录，一律不动。
    rematerialized = rematerialize_future_sessions(session, plan, recommendations)
    if rematerialized['skipped_reason']:
        print(
            f"ℹ️  未能重算未来会话（{rematerialized['skipped_reason']}）："
            "参数已更新，但会话内容保持不变"
        )
    elif rematerialized['rewritten']:
        print(f"✅ 已按新参数重算 {rematerialized['rewritten']} 个未来会话")

    new_parameters = _plan_parameters(plan)
    log = TrainingAdjustmentLog(
        id=uuid4(),
        training_plan_id=plan.id,
        adjustment_date=datetime.utcnow(),
        reason=(f"week_{profile['week_num']}_feedback"[:50]),
        previous_parameters=previous,
        new_parameters={
            **new_parameters,
            'week_num': profile['week_num'],
            'feedback_profile': profile,
            'triggered_rules': recommendations['triggered_rules'],
            'rules_version': recommendations['rules_version'],
            'halt_recommended': recommendations['halt_recommended'],
            'requires_medical_clearance': recommendations['requires_medical_clearance'],
            'training_restrictions': recommendations['training_restrictions'],
            'notes': recommendations['notes'],
            'clamps_applied': recommendations['clamps_applied'],
            'conflicts': recommendations['conflicts'],
            'explanation': explanation,
            # 这次调整把新参数落到了多少个未完成会话上；为 0 时看 skipped_reason
            'sessions_rewritten': rematerialized['rewritten'],
            'rewrite_skipped_reason': rematerialized['skipped_reason'],
        },
        applied=True,
    )
    session.add(log)
    session.commit()

    print(
        f"✅ 反馈调整已应用: 强度 {previous['intensity_modifier']} → "
        f"{new_parameters['intensity_modifier']}, 训练量 "
        f"{previous['volume_modifier']} → {new_parameters['volume_modifier']}, "
        f"触发 {len(recommendations['triggered_rules'])} 条规则"
    )

    return {
        'applied': True,
        'week_num': profile['week_num'],
        'previous_parameters': previous,
        'new_parameters': new_parameters,
        'explanation': explanation,
        'triggered_rules': recommendations['triggered_rules'],
        'feedback_profile': profile,
        'quality_gate': recommendations['quality_gate'],
        'conflicts': recommendations['conflicts'],
        'clamps_applied': recommendations['clamps_applied'],
        'notes': recommendations['notes'],
        'training_restrictions': recommendations['training_restrictions'],
        'recovery_techniques': recommendations['recovery_techniques'],
        'requires_medical_clearance': recommendations['requires_medical_clearance'],
        'medical_notes': recommendations['medical_notes'],
        'halt_recommended': recommendations['halt_recommended'],
        'rules_version': recommendations['rules_version'],
        'adjustment_log_id': str(log.id),
        # 新参数是否真的落到了未来会话上（前端可据此提示"已按新参数更新未来 N 次训练"）
        'sessions_rewritten': rematerialized['rewritten'],
        'rewrite_skipped_reason': rematerialized['skipped_reason'],
    }


def latest_adjustment(session: Session, plan_id: str) -> Optional[dict]:
    """最近一次调整（用于计划详情页展示"上次为什么这么改"）。"""
    log = (
        session.query(TrainingAdjustmentLog)
        .filter_by(training_plan_id=_as_uuid(plan_id))
        .order_by(TrainingAdjustmentLog.adjustment_date.desc())
        .first()
    )
    if not log:
        return None

    params = log.new_parameters or {}
    return {
        'id': str(log.id),
        # 必须带 Z：前端用 new Date() 解析，naive 字符串会被当成本地时间 → "多久之前"错 8 小时
        'date': _iso_utc(log.adjustment_date),
        'reason': log.reason,
        'applied': log.applied,
        'previous_parameters': log.previous_parameters,
        'new_parameters': {
            key: value for key, value in params.items()
            if key in _PLAN_PARAMETER_FIELDS
        },
        'week_num': params.get('week_num'),
        'triggered_rules': params.get('triggered_rules', []),
        'explanation': params.get('explanation'),
        'notes': params.get('notes', []),
        'training_restrictions': params.get('training_restrictions', []),
        'halt_recommended': params.get('halt_recommended', False),
        'requires_medical_clearance': params.get('requires_medical_clearance', False),
        'clamps_applied': params.get('clamps_applied', []),
        'feedback_profile': params.get('feedback_profile'),
    }


# ---------------------------------------------------------------------------
# 「当前计划为什么长这样」——统一优化说明（GET /plans/<id>/optimization）
#
# 训练计划页与基因页共用这一份数据，避免两个页面各自拼文案、口径漂移：
#   · training-plan.html 取 last_fine_tune / current_parameters / safety（一屏看懂）；
#   · genes.html 取 origins / science（规则、证据强度、PMID，解释"凭什么"）。
# ---------------------------------------------------------------------------

#: 计划参数的展示名与格式化方式
PARAMETER_LABELS = {
    'aerobic_ratio': ('有氧占比', 'ratio'),
    'strength_ratio': ('力量占比', 'ratio'),
    'rest_days_per_week': ('每周休息日', 'days'),
    'intensity_modifier': ('强度系数', 'factor'),
    'volume_modifier': ('训练量系数', 'factor'),
}

#: 规则层级展示名
LAYER_LABELS = {
    'safety': '安全',
    'bias': '训练倾向',
    'recovery': '恢复',
    'feedback': '训练反馈',
}

#: 训练限制展示名
RESTRICTION_LABELS = {
    'avoid_high_intensity': '避免高强度训练',
    'avoid_competitive': '避免竞技/比赛',
    'avoid_solo_swimming': '避免独自游泳',
    'no_vigorous_until_cleared': '未获医学许可前避免剧烈运动',
    'stop_if_symptoms': '出现胸闷/心悸/晕厥等症状立即停止',
    'stop_if_pain': '出现疼痛立即停止',
    'avoid_loading_painful_area': '避免加载疼痛部位',
}

#: 恢复手段展示名
RECOVERY_LABELS = {
    'sleep_hygiene': '睡眠管理',
    'deload_week': '安排减载周',
    'ice_bath': '冰浴/冷疗',
    'anti_inflammatory_diet': '抗炎饮食',
    'mobility_work': '灵活性训练',
    'massage': '按摩放松',
    'active_recovery': '主动恢复',
}

#: 热身焦点展示名
WARMUP_LABELS = {
    'knee_mobility': '膝关节灵活性',
    'shoulder_mobility': '肩关节灵活性',
    'general': '全身动态热身',
}

#: 反馈条件里的字段名与比较符（让"为什么这条规则命中"能直接显示成人话）
FEEDBACK_FIELD_LABELS = {
    'avg_fatigue': '周均疲劳',
    'avg_soreness': '周均酸痛',
    'max_pain': '最大疼痛',
    'avg_completion_rate': '平均完成率',
    'red_flags': '红旗症状',
    'sleep_quality': '睡眠质量',
    'stress_level': '压力水平',
    'feedback_count': '反馈条数',
    'pain_sessions': '疼痛训练次数',
}

FEEDBACK_OP_LABELS = {
    'gte': '≥', 'lte': '≤', 'gt': '>', 'lt': '<',
    'eq': '=', 'ne': '≠', 'in': '属于', 'non_empty': '非空', 'empty': '为空',
}

FEEDBACK_VALUE_LABELS = {
    'poor': '差', 'good': '良好', 'fair': '一般',
    'high': '偏高', 'low': '偏低', 'medium': '中等',
}


def _describe_feedback_conditions(conditions: list) -> list:
    """`{field: avg_fatigue, op: gte, value: 5}` → `周均疲劳 ≥ 5`。"""
    described = []
    for condition in conditions or []:
        field = condition.get('field')
        op = condition.get('op')
        value = condition.get('value')
        label = FEEDBACK_FIELD_LABELS.get(field, field)
        operator = FEEDBACK_OP_LABELS.get(op, op)
        if value is None or op in ('non_empty', 'empty'):
            text = f"{label} {operator}"
        else:
            shown = FEEDBACK_VALUE_LABELS.get(value, value)
            text = f"{label} {operator} {shown}"
        described.append({'field': field, 'op': op, 'value': value, 'display': text})
    return described


def _iso_utc(value) -> Optional[str]:
    """把 naive UTC datetime 序列化成带 ``Z`` 的 RFC3339（与 API 其他时间字段一致）。"""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return value.replace(microsecond=0).isoformat() + 'Z'


def _format_parameter(field: str, value) -> str:
    """把参数值格式化成给人看的字符串。"""
    if value is None:
        return '—'
    label, kind = PARAMETER_LABELS.get(field, (field, 'raw'))
    if kind == 'ratio':
        return f"{round(float(value) * 100)}%"
    if kind == 'days':
        return f"{value} 天"
    if kind == 'factor':
        return f"{float(value):.2f}"
    return str(value)


def _humanize_reason(reason: str) -> str:
    """`week_1_feedback` → `第 1 周练后反馈`（无法识别时原样返回）。"""
    if not reason:
        return '未知原因'
    match = re.match(r'^week_(\d+)_feedback$', str(reason))
    if match:
        return f"第 {match.group(1)} 周练后反馈"
    return str(reason)


def _humanize_restrictions(codes) -> list:
    return [
        {'code': code, 'label': RESTRICTION_LABELS.get(code, code)}
        for code in (codes or [])
    ]


def _humanize_recovery(codes) -> list:
    return [
        {'code': code, 'label': RECOVERY_LABELS.get(code, code)}
        for code in (codes or [])
    ]


def _describe_actions(actions: list) -> list:
    """把规则动作翻译成一句可读的"这条规则改了什么"。"""
    described = []
    for action in actions or []:
        kind = action.get('type')
        reason = action.get('reason')
        if kind == 'intensity_reduction':
            text = f"强度 {float(action.get('adjustment', 0)) * 100:+.0f}%"
        elif kind == 'volume_reduction':
            delta = action.get('value', action.get('adjustment', 0))
            text = f"训练量 {float(delta) * 100:+.0f}%"
        elif kind == 'intensity_cap':
            text = f"强度上限 {float(action.get('value', 0)):.2f}"
        elif kind == 'cardio_ratio':
            text = f"有氧占比 {round(float(action.get('value', 0)) * 100)}%"
        elif kind == 'strength_ratio':
            text = f"力量占比 {round(float(action.get('value', 0)) * 100)}%"
        elif kind == 'rest_days':
            text = f"每周休息 {action.get('per_week', action.get('value'))} 天"
        elif kind == 'exercise_substitute':
            text = f"{action.get('from')} → {action.get('to')}"
        elif kind == 'add_support_exercises':
            text = f"补充支持肌群动作：{'、'.join(action.get('exercises') or [])}"
        elif kind == 'add_warmup':
            focus = WARMUP_LABELS.get(action.get('focus'), action.get('focus') or '专项')
            text = f"热身 {action.get('duration', 10)} 分钟（{focus}）"
        elif kind == 'recovery_techniques':
            labels = [RECOVERY_LABELS.get(code, code) for code in action.get('add') or []]
            text = f"恢复手段：{'、'.join(labels)}"
        elif kind == 'training_restriction':
            labels = [RESTRICTION_LABELS.get(code, code) for code in action.get('add') or []]
            text = f"训练限制：{'、'.join(labels)}"
        elif kind == 'medical_clearance':
            text = '要求先完成医学评估' if action.get('required') else '建议做一次医学评估'
        elif kind == 'halt':
            text = '建议暂停训练'
        elif kind == 'add_note':
            text = action.get('text') or action.get('note') or '补充说明'
        else:
            text = str(kind)
        described.append({'type': kind, 'effect': text, 'reason': reason})
    return described


def _feedback_signal_phrases(profile: dict) -> list:
    """把周度反馈聚合成人话（"疲劳 6.0/10"、"睡眠差"…）。"""
    if not profile:
        return []
    phrases = []
    if profile.get('feedback_count'):
        phrases.append(f"本周 {profile['feedback_count']} 条反馈")
    if profile.get('avg_fatigue') is not None:
        phrases.append(f"疲劳 {float(profile['avg_fatigue']):.1f}/10")
    if profile.get('avg_soreness') is not None:
        phrases.append(f"酸痛 {float(profile['avg_soreness']):.1f}/10")
    if profile.get('max_pain') is not None:
        phrases.append(f"疼痛 {profile['max_pain']}/10")
    if profile.get('avg_completion_rate') is not None:
        phrases.append(f"完成率 {round(float(profile['avg_completion_rate']))}%")

    sleep = profile.get('sleep_quality')
    if sleep == 'poor':
        phrases.append('睡眠差')
    elif sleep == 'good':
        phrases.append('睡眠良好')

    stress = profile.get('stress_level')
    if stress == 'high':
        phrases.append('压力偏高')

    red_flags = profile.get('red_flags') or []
    if red_flags:
        phrases.append(f"红旗症状（{'、'.join(red_flags)}）")

    sites = profile.get('pain_sites') or profile.get('pain_locations') or []
    if sites:
        phrases.append(f"不适部位：{'、'.join(sites)}")
    return phrases


_PANEL_LOCI_CACHE: Optional[Dict] = None


def _panel_loci_by_gene() -> Dict:
    """面板位点按基因索引（含证据强度、引用与来源），用于"科学依据"。

    面板已经规范化（``references`` 是引用列表、``evidence_note`` 是说明、
    ``source_label`` 是来源体系），这里只做兼容：万一拿到未规范化的旧面板
    （``references`` 是字符串或缺失），用 ``split_references`` 兜住，
    保证消费方拿到的永远是同一种形状。
    """
    global _PANEL_LOCI_CACHE
    if _PANEL_LOCI_CACHE is None:
        from gene_panel import load_gene_panel, split_references

        panel_path = Path(__file__).with_name('gene_panel_v3.json')
        panel = load_gene_panel(str(panel_path))
        by_gene: Dict[str, list] = {}
        for snp in panel.snps:
            normalized = dict(snp)
            raw = snp.get('references')
            if isinstance(raw, list) and all(isinstance(item, str) for item in raw):
                normalized.setdefault('references', raw)
                normalized.setdefault('evidence_note', snp.get('evidence_note') or '')
            else:
                citations, note = split_references(raw)
                normalized['references'] = citations
                normalized['evidence_note'] = snp.get('evidence_note') or note
            by_gene.setdefault(snp.get('gene'), []).append(normalized)
        _PANEL_LOCI_CACHE = by_gene
    return _PANEL_LOCI_CACHE


def _build_science(rule_ids: list, genetic_report: Optional[dict]) -> list:
    """命中规则 → 位点证据（基因、rsid、证据强度、PMID、你的基因型）。"""
    engine = TrainingRecommendationEngine()
    rules_by_id = {rule['id']: rule for rule in engine.rules}
    loci_by_gene = _panel_loci_by_gene()

    findings = (genetic_report or {}).get('snp_details') or []
    genotypes = {}
    for finding in findings:
        if finding.get('gene'):
            genotypes[finding['gene']] = finding.get('user_genotype')

    science = []
    for rule_id in rule_ids:
        rule = rules_by_id.get(rule_id)
        if not rule:
            continue
        trigger = rule.get('trigger') or {}
        genes = trigger.get('genes') or []
        trigger_genotypes = trigger.get('genotypes') or {}
        effects = _describe_actions(rule.get('actions'))

        # 多基因规则（如 bias_006 是 FTO 或 PPARG 的 or_logic）必须标出**究竟哪个基因命中**，
        # 否则"科学依据"会把规则挂到触发列表里的第一个基因上，张冠李戴。
        gene_matches = []
        for gene in genes:
            user_genotype = genotypes.get(gene)
            expected = trigger_genotypes.get(gene) or []
            gene_matches.append({
                'gene': gene,
                'your_genotype': user_genotype,
                'expected_genotypes': expected,
                'matched': bool(user_genotype and user_genotype in expected),
            })
        matched_gene = next((item for item in gene_matches if item['matched']), None)
        primary = matched_gene or (gene_matches[0] if gene_matches else None)
        your_genotype = primary['your_genotype'] if primary else None
        matched = bool(matched_gene)

        base = {
            'rule_id': rule_id,
            'rule_name': rule.get('name'),
            'layer': rule.get('layer'),
            'layer_label': LAYER_LABELS.get(rule.get('layer'), rule.get('layer')),
            'priority': rule.get('priority'),
            'version': rule.get('version'),
            'source': rule.get('source'),
            'effects': effects,
            #: 展示用的主基因：优先"实际命中"的那个（没有命中时退回第一个，并靠 genotype_matched=false 说明）
            'gene': primary['gene'] if primary else None,
            'genes': genes,
            'gene_matches': gene_matches,
            'matched_gene': matched_gene['gene'] if matched_gene else None,
            'trigger_genotypes': trigger_genotypes,
            'your_genotype': your_genotype,
            'genotype_matched': matched,
            'feedback_conditions': trigger.get('feedback') or [],
            'feedback_conditions_display': _describe_feedback_conditions(
                trigger.get('feedback')
            ),
        }
        locus = (loci_by_gene.get(base['gene']) or [None])[0] if base['gene'] else None
        if locus:
            base.update({
                'rsid': locus.get('rsid'),
                'phenotype': locus.get('phenotype'),
                'category': locus.get('category'),
                'evidence_strength': locus.get('evidence_strength'),
                # 归一化后的引用列表（归一化前面板里 23/29 个位点原本是字符串）
                'references': locus.get('references') or [],
                # 不属于引用的证据说明（如"候选基因研究，结果不一致"）
                'evidence_note': locus.get('evidence_note') or '',
                # 证据/频率来源体系（万因 / gnomAD / BGE）
                'source_label': locus.get('source_label'),
                'description': locus.get('description'),
            })
        else:
            base.update({
                'rsid': None, 'phenotype': None, 'category': None,
                'evidence_strength': None, 'references': [], 'evidence_note': '',
                'source_label': None,
                'description': None,
            })
        science.append(base)
    return science


def build_optimization_report(session: Session, plan_id: str) -> dict:
    """组装"当前计划为什么长这样"：来源、时间、数值变化、安全项与科学依据。

    两个来源分开表达，互不覆盖：

    * ``genetic``：计划生成时的基因优化（``plan.genetic_adjustment``，不可变基线）；
    * ``feedback``：之后每一次练后反馈带来的微调（``TrainingAdjustmentLog``，取最近一次）。

    ⚠️ 数值返回**两套**，不要混用：``genetic_baseline_parameters`` 是基因基线
    （生成时钉下、反馈不得改写），``current_parameters`` 是当前生效值（反馈会合法改写它）。

    Args:
        session: 数据库会话
        plan_id: 训练计划 ID

    Raises:
        ValueError: 计划不存在
    """
    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        raise ValueError(f"Plan not found: {plan_id}")

    genetic_meta = plan.genetic_adjustment or {}
    latest = latest_adjustment(session, plan_id)

    genetic_rules = [
        item['id'] for item in (genetic_meta.get('triggered_rules') or [])
    ]
    feedback_rules = [
        item['id'] for item in ((latest or {}).get('triggered_rules') or [])
    ]

    origins = []
    if genetic_meta:
        origins.append({
            'source': 'genetic',
            'label': '基因优化',
            'at': _iso_utc(plan.created_at),
            'rules_version': genetic_meta.get('rules_version'),
            'rule_count': len(genetic_rules),
            'rules': genetic_meta.get('triggered_rules') or [],
            'summary': (genetic_meta.get('explanation') or {}).get('summary'),
            'explanation': genetic_meta.get('explanation'),
            'exercise_substitutions': genetic_meta.get('exercise_substitutions') or [],
            'unresolved_substitutions': genetic_meta.get('unresolved_substitutions') or [],
            'quality_gate': genetic_meta.get('quality_gate') or {},
            'conflicts': genetic_meta.get('conflicts') or [],
            'clamps_applied': genetic_meta.get('clamps_applied') or [],
        })

    if latest:
        origins.append({
            'source': 'feedback',
            'label': '练后反馈',
            'at': latest.get('date'),
            'week_num': latest.get('week_num'),
            'reason': _humanize_reason(latest.get('reason')),
            'reason_code': latest.get('reason'),
            'rule_count': len(feedback_rules),
            'rules': latest.get('triggered_rules') or [],
            'summary': (latest.get('explanation') or {}).get('summary'),
            'explanation': latest.get('explanation'),
            'signals': _feedback_signal_phrases(latest.get('feedback_profile') or {}),
            'previous_parameters': latest.get('previous_parameters') or {},
            'new_parameters': latest.get('new_parameters') or {},
            'clamps_applied': latest.get('clamps_applied') or [],
            'conflicts': latest.get('conflicts') or [],
        })

    # 参数前后变化（以最近一次反馈调整为准；染色成"字段/展示名/前后值/展示值"）
    changes = []
    before = (latest or {}).get('previous_parameters') or {}
    after = (latest or {}).get('new_parameters') or {}
    for field in PARAMETER_LABELS:
        if field in before or field in after:
            old_value = before.get(field)
            new_value = after.get(field)
            if old_value != new_value:
                label, _ = PARAMETER_LABELS[field]
                changes.append({
                    'field': field,
                    'label': label,
                    'from': old_value,
                    'to': new_value,
                    'from_display': _format_parameter(field, old_value),
                    'to_display': _format_parameter(field, new_value),
                })

    # 安全项：最近一次反馈调整优先，其次基因基线
    safety_meta = latest or genetic_meta
    safety = {
        'source': 'feedback' if latest else ('genetic' if genetic_meta else None),
        'halt_recommended': bool(safety_meta.get('halt_recommended')),
        'requires_medical_clearance': bool(safety_meta.get('requires_medical_clearance')),
        'restrictions': _humanize_restrictions(safety_meta.get('training_restrictions')),
        'medical_notes': safety_meta.get('medical_notes') or [],
        'recovery_techniques': _humanize_recovery(safety_meta.get('recovery_techniques')),
        'notes': safety_meta.get('notes') or [],
    }

    current = _plan_parameters(plan)

    # 基因基线数值：优先用生成时钉下的快照（`genetic_adjustment.baseline_parameters`）。
    # 老计划没有这个字段，此时只有在"从未发生过任何调整"的前提下当前值才**必然**等于基线 ——
    # 这是可证明的推断而不是猜测：会改写 plan.* 的只有三处，generate_plan（即基线本身，不写日志）
    # 与 adjust_plan_parameters / apply_feedback_adjustment（两处都必定写 TrainingAdjustmentLog）。
    # 所以"没有任何日志"⇒"plan.* 自生成后没被改过"。有日志又没有快照 → 返回 None，不伪造。
    baseline_source = genetic_meta.get('baseline_parameters')
    if baseline_source is None and genetic_meta and latest is None:
        baseline_source = current
    baseline = (
        {field: baseline_source.get(field) for field in _PLAN_PARAMETER_FIELDS}
        if baseline_source else None
    )

    return {
        'plan_id': str(plan.id),
        'goal': plan.primary_goal,
        'status': plan.status,
        'rules_version': genetic_meta.get('rules_version'),
        'generated_at': _iso_utc(plan.created_at),
        'last_fine_tune': ({
            'at': latest.get('date'),
            'source': 'feedback',
            'reason': _humanize_reason(latest.get('reason')),
            'reason_code': latest.get('reason'),
            'week_num': latest.get('week_num'),
            'signals': _feedback_signal_phrases(latest.get('feedback_profile') or {}),
            'rule_count': len(feedback_rules),
            'rules': latest.get('triggered_rules') or [],
            'changes': changes,
            'explanation': latest.get('explanation'),
        } if latest else None),
        'origins': origins,
        'current_parameters': current,
        'current_parameters_display': {
            field: _format_parameter(field, value) for field, value in current.items()
        },
        # 基因基线（生成时钉下、之后不可变）与当前生效值分开返回：
        # 这样页面既能说清"基因给了什么"，又能说清"现在实际是多少"。
        'genetic_baseline_parameters': baseline,
        'genetic_baseline_parameters_display': (
            {field: _format_parameter(field, value) for field, value in baseline.items()}
            if baseline else None
        ),
        'changes': changes,
        'safety': safety,
        'quality_gate': genetic_meta.get('quality_gate') or {},
        'conflicts': (latest or {}).get('conflicts') or genetic_meta.get('conflicts') or [],
        'clamps_applied': ((latest or {}).get('clamps_applied')
                           or genetic_meta.get('clamps_applied') or []),
        'science': _build_science(
            sorted(set(genetic_rules) | set(feedback_rules)),
            _get_latest_genetic_report(session, plan.user_id),
        ),
    }


def get_next_week_plan(session: Session, plan_id: str) -> list:
    """Get next week's training plan."""
    plan = session.query(TrainingPlan).filter_by(id=_as_uuid(plan_id)).first()
    if not plan:
        return []

    next_week = plan.current_week + 1
    if next_week > plan.duration_weeks:
        return []

    sessions = session.query(TrainingSession).filter_by(training_plan_id=_as_uuid(plan_id)).all()

    week_start = datetime.utcnow() + timedelta(days=(next_week - 1) * 7)
    week_end = week_start + timedelta(days=7)

    week_sessions = [
        s for s in sessions
        if week_start <= s.session_date < week_end
    ]

    return [
        {
            "id": str(s.id),
            "session_date": s.session_date.isoformat(),
            "session_type": s.session_type,
            "exercises": s.exercises,
            "completed": s.completed
        }
        for s in sorted(week_sessions, key=lambda x: x.session_date)
    ]


class TrainingPlanService:
    """Class wrapper for training plan service functions (for backward compatibility)."""

    @staticmethod
    def create_plan(user_id: str, plan_data: dict) -> TrainingPlan:
        """Create a new training plan."""
        from app import db
        return generate_plan(
            session=db.session,
            user_id=user_id,
            goal=plan_data.get('goal', plan_data.get('plan_type', '增肌')),
            duration_weeks=plan_data.get('duration_weeks', 12),
            available_days_per_week=plan_data.get('available_days_per_week', 3),
            fitness_level=plan_data.get('fitness_level', '中级')
        )

    @staticmethod
    def get_plan_with_sessions(plan_id: str) -> dict:
        """Get plan with all sessions."""
        from app import db
        return get_plan_with_sessions(db.session, plan_id)

    @staticmethod
    def adjust_plan(plan_id: str, adjustment_reason: str, intensity_delta: float = 0.0) -> TrainingPlan:
        """Adjust plan parameters."""
        from app import db
        return adjust_plan_parameters(db.session, plan_id, adjustment_reason, intensity_delta)

    @staticmethod
    def get_next_week(plan_id: str) -> list:
        """Get next week's plan."""
        from database import db
        return get_next_week_plan(db.session, plan_id)
