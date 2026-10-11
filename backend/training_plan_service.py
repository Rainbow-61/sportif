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

    base_intensity = INTENSITY_BASELINE[fitness_level]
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
        plan.genetic_adjustment = _build_adjustment_metadata(recommendations)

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
                session, adjusted_exercises, week_intensity
            )

            # 第一周第一次训练添加支持肌群训练
            if recommendations and week == 1 and session_idx == 0:
                for support_ex in recommendations.get('support_exercises', []):
                    exercises_data.append({
                        'name': support_ex,
                        'sets': 3,
                        'reps': 12,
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


def _build_adjustment_metadata(recommendations: dict) -> dict:
    """把解释文本与规则元数据合并成计划里的 ``genetic_adjustment``。

    解释由 :class:`GeneticExplainer` 生成（LLM 或模板）；其余字段是**可追溯性**：
    规则库版本、被质量门控拦下的位点、占比覆盖冲突、被夹紧的数值、限制与就医提示。
    都放在同一个 JSON 列里，避免为此改表结构（``create_all()`` 不会给旧表加列）。
    """
    explanation = dict(recommendations.get('explanation') or {})
    explanation.update({
        'rules_version': recommendations.get('rules_version'),
        'triggered_rules': recommendations.get('triggered_rules', []),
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


def _build_exercises_data(
    session: Session,
    exercise_names: list,
    intensity: float,
    unresolved: set = None,
) -> list:
    """Build exercise data with intensity parameters.

    Args:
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

        base_sets = 3
        base_reps = 10

        rpe = 6 + intensity * 3

        exercises_data.append({
            "exercise_id": str(exercise.id),
            "exercise_name": exercise.name,
            "name": exercise.name,  # 前端需要的字段
            "sets": int(base_sets + intensity * 2),
            "reps": int(base_reps + (1 - intensity) * 5),
            "rpe": round(rpe, 1),
            "intensity": intensity,
            "difficulty": exercise.difficulty_level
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
                # 归一化后的引用列表（面板里 23/29 个位点原本是字符串）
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
