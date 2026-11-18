"""Training and body map API routes for Phase 2."""

import uuid
from flask import Blueprint, request, current_app
from flask_jwt_extended import jwt_required, get_jwt_identity
from datetime import datetime

from api_response import APIResponse, ErrorCode
from models import User, TrainingPlan, TrainingSession, Profile
from profile_service import medical_risk_flags, requires_medical_clearance
from training_plan_service import (
    generate_plan, get_plan_with_sessions, get_next_week_plan, adjust_plan_parameters,
    apply_feedback_adjustment, build_feedback_profile, latest_adjustment,
    build_optimization_report, reschedule_plan_sessions,
)
from training_session_service import (
    record_training_session, submit_feedback, get_user_training_history,
    analyze_week_feedback, get_training_session_by_id,
    update_training_session, serialize_training_session,
    get_user_training_stats,
)
from body_map_service import (
    initialize_body_map, get_body_map, mark_training_focus, record_feedback_regions,
    update_genetic_highlight, get_heatmap_data
)
from safety_check_service import (
    should_halt_training, validate_feedback_data, generate_adjustment_suggestion
)

training_bp = Blueprint("training", __name__, url_prefix="/api/v1/training")
body_map_bp = Blueprint("body_map", __name__, url_prefix="/api/v1/body-map")


@training_bp.route("/plans", methods=["GET"])
@jwt_required()
def get_training_plans():
    """Get all training plans for the current user."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    # 查询用户的所有训练计划
    plans = db.query(TrainingPlan)\
        .filter_by(user_id=user_id)\
        .order_by(TrainingPlan.created_at.desc())\
        .all()

    result = []
    for plan in plans:
        result.append({
            "id": str(plan.id),
            "goal": plan.primary_goal,
            "plan_type": plan.plan_type,
            "duration_weeks": plan.duration_weeks,
            "current_week": plan.current_week,
            "status": plan.status,
            "started_at": plan.started_at.isoformat() if plan.started_at else None,
            "created_at": plan.created_at.isoformat()
        })

    return APIResponse.success(result)


@training_bp.route("/plans", methods=["POST"])
@jwt_required()
def create_training_plan():
    """Create a new training plan."""
    user_id_str = get_jwt_identity()
    data = request.get_json() or {}

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    goal = data.get("goal", "").strip()
    duration_weeks = data.get("duration_weeks", 12)
    available_days_per_week = data.get("available_days_per_week", 3)
    fitness_level = data.get("fitness_level", "中级")

    if not goal:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    if goal not in ["增肌", "减脂", "力量"]:
        return APIResponse.error("INVALID_GOAL", "Goal must be one of: 增肌, 减脂, 力量", status_code=400)

    db = current_app.db

    # 病史护栏：确诊心血管疾病 / 医生限制运动 / 12 个月内手术 → 先生成不了计划。
    # 用户可在「我的 → 个人资料」勾选"已获医生许可"放行（可撤销），见 profile_service。
    # 拦在生成之前：生成会写计划 + 会话，事后再拦就要回滚两处。
    profile = db.query(Profile).filter(Profile.user_id == user_id).first()
    if profile is not None:
        history = profile.medical_history or {}
        flags = medical_risk_flags(history)
        if requires_medical_clearance(history, flags=flags):
            return APIResponse.error(
                "MEDICAL_CLEARANCE_REQUIRED",
                "资料里有需要医生确认的情况（心血管或近 12 个月手术），请先获得医生许可，"
                "并在「我的 → 个人资料」勾选已获医生许可后再生成计划",
                {"risk_flags": flags},
                status_code=409,
            )

    try:
        # 将用户的其他 active 计划改为 paused
        print(f"user_id (UUID): {user_id}, type: {type(user_id)}")
        active_plans = db.query(TrainingPlan).filter(
            TrainingPlan.user_id == user_id,
            TrainingPlan.status == 'active'
        ).all()
        print(f"Found {len(active_plans)} active plans for user {user_id}")

        for active_plan in active_plans:
            print(f"Pausing plan {active_plan.id}, old status: {active_plan.status}")
            active_plan.status = 'paused'
            print(f"New status: {active_plan.status}")

        db.commit()  # 提交状态更改
        print(f"Paused {len(active_plans)} active plans")

        # 创建新计划
        plan = generate_plan(
            db, str(user_id), goal, duration_weeks,
            available_days_per_week, fitness_level
        )
        initialize_body_map(db, str(user_id))

        return APIResponse.success(
            {
                "plan_id": str(plan.id),
                "goal": plan.primary_goal,
                "duration_weeks": plan.duration_weeks,
                "current_week": plan.current_week,
                "status": plan.status,
                "created_at": plan.created_at.isoformat()
            },
            status_code=201
        )
    except Exception as e:
        import traceback
        traceback.print_exc()  # 打印详细错误堆栈
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@training_bp.route("/plans/<plan_id>", methods=["GET"])
@jwt_required()
def get_training_plan(plan_id):
    """Get training plan details with genetic optimization data."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_id = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan_data = get_plan_with_sessions(db, str(plan_id))
    if not plan_data:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    plan = db.query(TrainingPlan).filter_by(id=plan_id).first()
    if plan and str(plan.user_id) != user_id_str:
        return APIResponse.error("UNAUTHORIZED", "Access denied", status_code=403)

    # 添加基因优化信息
    if plan:
        plan_data['plan']['genetic_optimization'] = {
            # ⚠️ 下面这五个数值是**当前生效值**（与计划实际使用的一致），**不是**基因基线：
            # 反馈调整会合法改写 plan.<field>。它们在这里的用途是"优化接口不可用时的降级回退"
            # （前端 renderRationaleParameters 优先用 /optimization 的 current_parameters_display）。
            # 基因基线（生成时钉下、反馈不得改写）单独放在 baseline_parameters 里。
            'enabled': plan.genetic_adjustment is not None,
            'aerobic_ratio': plan.aerobic_ratio,
            'strength_ratio': plan.strength_ratio,
            'rest_days_per_week': plan.rest_days_per_week,
            'intensity_modifier': plan.intensity_modifier,
            'volume_modifier': plan.volume_modifier,
            'explanation': plan.genetic_adjustment  # JSON 对象（含规则元数据）
        }
        # 可追溯性字段单独提升一层，方便前端直接读
        metadata = plan.genetic_adjustment if isinstance(plan.genetic_adjustment, dict) else {}
        plan_data['plan']['genetic_optimization'].update({
            'rules_version': metadata.get('rules_version'),
            'triggered_rules': metadata.get('triggered_rules', []),
            # 基因基线数值快照；老计划（改造前生成）为 None
            'baseline_parameters': metadata.get('baseline_parameters'),
            'quality_gate': metadata.get('quality_gate', {}),
            'conflicts': metadata.get('conflicts', []),
            'clamps_applied': metadata.get('clamps_applied', []),
            'notes': metadata.get('notes', []),
            'training_restrictions': metadata.get('training_restrictions', []),
            'requires_medical_clearance': metadata.get('requires_medical_clearance', False),
            'medical_notes': metadata.get('medical_notes', []),
            'halt_recommended': metadata.get('halt_recommended', False),
        })
        plan_data['plan']['last_adjustment'] = latest_adjustment(db, plan_id)

    return APIResponse.success(plan_data)


@training_bp.route("/plans/<plan_id>/apply-adjustment", methods=["POST"])
@jwt_required()
def apply_plan_adjustment(plan_id):
    """应用本周训练反馈带来的计划调整（Layer 4 闭环）。

    Body（均可选）::

        {"week_num": 2, "feedback_text": "这周膝盖有点疼", "use_llm": true}

    数值由规则引擎计算并夹紧（LLM 只做解释与文本信号抽取），返回前后参数对比。
    """
    user_id_str = get_jwt_identity()
    db = current_app.db
    data = request.get_json() or {}

    try:
        plan_uuid = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()
    if not plan:
        return APIResponse.error(ErrorCode.NOT_FOUND, "计划不存在")
    if str(plan.user_id) != user_id_str:
        return APIResponse.error(ErrorCode.PERMISSION_DENIED, "无权访问该计划")

    try:
        result = apply_feedback_adjustment(
            db,
            str(plan_uuid),
            week_num=data.get("week_num"),
            feedback_text=data.get("feedback_text"),
            use_llm_interpreter=data.get("use_llm"),
            use_llm_explanation=data.get("use_llm"),
        )
    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))
    except Exception as e:  # pragma: no cover - 防御
        import traceback
        traceback.print_exc()
        return APIResponse.error(ErrorCode.INTERNAL_ERROR, f"调整失败: {e}")

    return APIResponse.success(result)


@training_bp.route("/plans/<plan_id>/optimization", methods=["GET"])
@jwt_required()
def get_plan_optimization(plan_id):
    """获取"当前计划为什么长这样"：来源（基因/练后反馈）、时间、数值变化、安全项与科学依据。

    训练计划页与基因页共用这一份数据：计划页取 ``last_fine_tune`` / ``current_parameters`` /
    ``safety``，基因页取 ``origins`` / ``science``（含证据强度与 PMID）。
    """
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_uuid = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()
    if not plan or str(plan.user_id) != user_id_str:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    try:
        report = build_optimization_report(db, str(plan_uuid))
    except ValueError as e:
        return APIResponse.error(ErrorCode.NOT_FOUND, str(e))

    return APIResponse.success(report)


@training_bp.route("/plans/<plan_id>/adjustment-preview", methods=["GET"])
@jwt_required()
def preview_plan_adjustment(plan_id):
    """只预览"如果现在应用反馈调整会变成什么"，不落库。"""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_uuid = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()
    if not plan:
        return APIResponse.error(ErrorCode.NOT_FOUND, "计划不存在")
    if str(plan.user_id) != user_id_str:
        return APIResponse.error(ErrorCode.PERMISSION_DENIED, "无权访问该计划")

    week_num = request.args.get("week_num", type=int)
    try:
        profile = build_feedback_profile(db, str(plan_uuid), week_num=week_num)
    except ValueError as e:
        return APIResponse.error(ErrorCode.INVALID_REQUEST, str(e))

    return APIResponse.success({'feedback_profile': profile})


@training_bp.route("/rules", methods=["GET"])
@jwt_required()
def list_rules():
    """暴露知识库（规则清单 + 版本 + 自检结果），让"为什么这么调"可追溯。"""
    from training_recommendation import TrainingRecommendationEngine
    from training_recommendation.config import Config, clamp

    engine = TrainingRecommendationEngine()
    return APIResponse.success({
        'rules_version': engine.rules_version,
        'rule_count': len(engine.rules),
        'problems': engine.problems(),
        'limits': {
            'max_intensity_reduction': Config.MAX_INTENSITY_REDUCTION,
            'max_volume_reduction': Config.MAX_VOLUME_REDUCTION,
            'max_weekly_intensity_increase': Config.MAX_WEEKLY_INTENSITY_INCREASE,
            'max_weekly_volume_increase': Config.MAX_WEEKLY_VOLUME_INCREASE,
            'max_aerobic_ratio': Config.MAX_AEROBIC_RATIO,
            'min_aerobic_ratio': Config.MIN_AEROBIC_RATIO,
            'max_rest_days': Config.MAX_REST_DAYS,
            'min_confidence_for_rules': Config.MIN_CONFIDENCE_FOR_RULES,
            'blocked_statuses': list(Config.BLOCKED_STATUSES),
            'pain_halt_threshold': Config.PAIN_HALT_THRESHOLD,
            'cardiac_intensity_cap': Config.CARDIAC_INTENSITY_CAP,
        },
        'rules': engine.describe_rules(),
    })


@training_bp.route("/plans/<plan_id>", methods=["DELETE"])
@jwt_required()
def delete_training_plan(plan_id):
    """Delete a training plan."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_uuid = uuid.UUID(plan_id)
        user_uuid = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    # 查找计划
    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()

    if not plan:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    # 验证所有权
    if plan.user_id != user_uuid:
        return APIResponse.error("UNAUTHORIZED", "Access denied", status_code=403)

    # 不允许删除正在进行的计划
    if plan.status == 'active':
        return APIResponse.error(
            "INVALID_OPERATION",
            "Cannot delete active plan. Please complete or cancel it first.",
            status_code=400
        )

    try:
        # 删除计划（级联删除会自动删除关联的训练会话）
        db.delete(plan)
        db.commit()

        return APIResponse.success({"message": "Plan deleted successfully"})
    except Exception as e:
        db.rollback()
        import traceback
        traceback.print_exc()
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@training_bp.route("/plans/<plan_id>/status", methods=["PATCH"])
@jwt_required()
def update_plan_status(plan_id):
    """Update training plan status."""
    user_id_str = get_jwt_identity()
    db = current_app.db
    data = request.get_json() or {}

    try:
        plan_uuid = uuid.UUID(plan_id)
        user_uuid = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    new_status = data.get('status', '').strip()
    if new_status not in ['active', 'completed', 'paused', 'cancelled']:
        return APIResponse.error(
            "INVALID_STATUS",
            "Status must be one of: active, completed, paused, cancelled",
            status_code=400
        )

    # 查找计划
    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()

    if not plan:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    # 验证所有权
    if plan.user_id != user_uuid:
        return APIResponse.error("UNAUTHORIZED", "Access denied", status_code=403)

    try:
        from datetime import datetime
        plan.status = new_status
        if new_status == 'completed':
            plan.ended_at = datetime.utcnow()
        db.commit()

        return APIResponse.success({
            "id": str(plan.id),
            "status": plan.status,
            "message": "Status updated successfully"
        })
    except Exception as e:
        db.rollback()
        import traceback
        traceback.print_exc()
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@training_bp.route("/plans/<plan_id>/activate", methods=["PATCH"])
@jwt_required()
def activate_plan(plan_id):
    """Activate a training plan (set it to active and pause other active plans)."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_uuid = uuid.UUID(plan_id)
        user_uuid = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    # 查找要激活的计划
    plan = db.query(TrainingPlan).filter_by(id=plan_uuid).first()

    if not plan:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    # 验证所有权
    if plan.user_id != user_uuid:
        return APIResponse.error("UNAUTHORIZED", "Access denied", status_code=403)

    # 不能激活已完成的计划
    if plan.status == 'completed':
        return APIResponse.error(
            "INVALID_OPERATION",
            "Cannot activate a completed plan",
            status_code=400
        )

    try:
        from datetime import datetime

        # 将用户的其他 active 计划改为 paused
        other_active_plans = db.query(TrainingPlan).filter(
            TrainingPlan.user_id == user_uuid,
            TrainingPlan.id != plan_uuid,
            TrainingPlan.status == 'active'
        ).all()

        for other_plan in other_active_plans:
            other_plan.status = 'paused'

        # 激活目标计划
        plan.status = 'active'
        if not plan.started_at:
            plan.started_at = datetime.utcnow()

        db.commit()

        return APIResponse.success({
            "id": str(plan.id),
            "status": plan.status,
            "message": f"Plan activated successfully. Paused {len(other_active_plans)} other plan(s)."
        })
    except Exception as e:
        db.rollback()
        import traceback
        traceback.print_exc()
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@training_bp.route("/plans/<plan_id>/next-week", methods=["GET"])
@jwt_required()
def get_next_week(plan_id):
    """Get next week's training plan."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_id = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan = db.query(TrainingPlan).filter_by(id=plan_id).first()
    if not plan or str(plan.user_id) != user_id_str:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    next_week_sessions = get_next_week_plan(db, str(plan_id))
    return APIResponse.success({
        "plan_id": str(plan_id),
        "current_week": plan.current_week,
        "next_week": plan.current_week + 1,
        "sessions": next_week_sessions
    })


@training_bp.route("/plans/<plan_id>/reschedule", methods=["POST"])
@jwt_required()
def reschedule_plan(plan_id):
    """给计划改期：整份平移（`start_date`）或按每周训练日重排（`weekdays`）。

    只动"未完成 + 今天及以后"的会话；已完成的记录与过去的漏练一律不碰（见
    `reschedule_plan_sessions` 的说明）。
    """
    user_id_str = get_jwt_identity()
    db = current_app.db
    data = request.get_json(silent=True) or {}

    try:
        result = reschedule_plan_sessions(
            db,
            plan_id,
            user_id_str,
            start_date=data.get("start_date"),
            weekdays=data.get("weekdays"),
        )
    except ValueError as error:
        message = str(error)
        if "不存在或无权访问" in message:
            return APIResponse.error(ErrorCode.NOT_FOUND, message)
        return APIResponse.error(ErrorCode.INVALID_REQUEST, message)

    return APIResponse.success(result)


@training_bp.route("/sessions", methods=["GET"])
@jwt_required()
def get_sessions():
    """Get training sessions, optionally filtered by plan_id."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    # Convert user_id to UUID
    try:
        user_uuid = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan_id_param = request.args.get('plan_id')

    # 构建查询
    query = db.query(TrainingSession).filter_by(user_id=user_uuid)

    if plan_id_param:
        try:
            plan_uuid = uuid.UUID(plan_id_param)
            query = query.filter_by(training_plan_id=plan_uuid)
        except (ValueError, TypeError):
            code, msg, status = ErrorCode.INVALID_REQUEST
            return APIResponse.error(code, msg, status_code=status)

    # 按日期排序
    sessions = query.order_by(TrainingSession.session_date.asc()).all()

    # 格式化返回数据
    result = []
    for s in sessions:
        result.append({
            "id": str(s.id),
            "date": s.session_date.strftime('%Y-%m-%d') if s.session_date else None,
            "type": s.session_type or "训练",
            "status": "completed" if s.completed else "pending",
            "duration": s.duration_minutes,
            "target_muscles": s.target_muscle_groups or [],
            "exercises": s.exercises or []
        })

    return APIResponse.success(result)


@training_bp.route("/sessions/<session_id>", methods=["PATCH", "PUT"])
@jwt_required()
def update_session(session_id):
    """更新会话的完成状态 / 时长 / 动作明细（"练完写入结果"）。

    ``training-active.html`` 结束训练时调用。PATCH 与 PUT 都接受：前端旧代码用的是
    PUT（``apiClient.updateTrainingSession``），新代码用 PATCH（``completeTrainingSession``）。
    """
    user_id_str = get_jwt_identity()
    db = current_app.db
    data = request.get_json() or {}

    try:
        session_uuid = uuid.UUID(session_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    try:
        training_session = update_training_session(
            db,
            session_uuid,
            user_id=user_id_str,
            completed=data.get("completed"),
            duration_minutes=data.get("duration_minutes", data.get("duration")),
            exercises=data.get("exercises"),
            notes=data.get("notes"),
            # 改期：只传日期也行（会保留原时段），已完成的训练会被服务层拒掉
            session_date=data.get("session_date", data.get("date")),
        )
    except ValueError as e:
        message = str(e)
        if "不存在" in message or "无权" in message:
            return APIResponse.error(ErrorCode.NOT_FOUND, message)
        return APIResponse.error(ErrorCode.INVALID_REQUEST, message)

    return APIResponse.success(serialize_training_session(training_session))


@training_bp.route("/sessions/<session_id>", methods=["GET"])
@jwt_required()
def get_session(session_id):
    """Get a single training session by ID."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        session_uuid = uuid.UUID(session_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    session_data = get_training_session_by_id(db, session_uuid, user_id_str)

    if not session_data:
        return APIResponse.error("NOT_FOUND", "Training session not found", status_code=404)

    return APIResponse.success(session_data)


@training_bp.route("/sessions/<session_id>/feedback", methods=["POST"])
@jwt_required()
def submit_session_feedback(session_id):
    """Submit training session feedback."""
    user_id_str = get_jwt_identity()
    data = request.get_json() or {}
    db = current_app.db

    try:
        session_id = uuid.UUID(session_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    training_session = db.query(TrainingSession).filter_by(id=session_id).first()
    if not training_session or str(training_session.user_id) != user_id_str:
        return APIResponse.error("NOT_FOUND", "Session not found", status_code=404)

    fatigue_level = data.get("fatigue_level")
    soreness_level = data.get("soreness_level")
    pain_presence = data.get("pain_presence", False)
    pain_level = data.get("pain_level")
    completion_rate = data.get("completion_rate")
    subjective_feedback = data.get("subjective_feedback")

    valid, msg = validate_feedback_data({
        "fatigue_level": fatigue_level,
        "soreness_level": soreness_level,
        "pain_presence": pain_presence,
        "pain_level": pain_level,
        "completion_rate": completion_rate
    })

    if not valid:
        return APIResponse.error("INVALID_DATA", msg, status_code=400)

    halt_training, halt_msg = should_halt_training(data)

    try:
        feedback = submit_feedback(
            db,
            str(session_id),
            fatigue_level,
            soreness_level,
            pain_presence,
            data.get("pain_location"),
            pain_level,
            completion_rate,
            subjective_feedback,
            data.get("duration_minutes", data.get("duration")),
        )

        if data.get("feedback_regions"):
            # Convert simple string list to dict format expected by service
            feedback_regions = data.get("feedback_regions")

            # If it's already in dict format (with muscle_group_id), use as-is
            if feedback_regions and isinstance(feedback_regions[0], dict):
                regions_data = feedback_regions
            else:
                # Convert simple string names to dict format
                # Get muscle group mapping from body map
                from models import BodyMapData
                muscle_map = {}
                body_maps = db.query(BodyMapData).filter_by(
                    user_id=training_session.user_id,
                    view_type="muscle"
                ).all()

                for bm in body_maps:
                    if bm.muscle_group and bm.muscle_group.name_en:
                        muscle_map[bm.muscle_group.name_en.lower()] = str(bm.muscle_group_id)

                # Build regions_data with default sensation and level
                regions_data = []
                for region_name in feedback_regions:
                    muscle_group_id = muscle_map.get(region_name.lower())
                    if muscle_group_id:
                        regions_data.append({
                            "muscle_group_id": muscle_group_id,
                            "sensation": "soreness",  # default
                            "level": 2  # default moderate level
                        })

            if regions_data:
                record_feedback_regions(db, str(session_id), regions_data)

        return APIResponse.success(
            {
                "feedback_id": str(feedback.id),
                "session_id": str(session_id),
                "collected_at": feedback.collected_at.isoformat(),
                "warnings": halt_msg if halt_training else None
            },
            status_code=201
        )
    except Exception as e:
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@training_bp.route("/stats", methods=["GET"])
@jwt_required()
def get_training_stats():
    """「我的」页四个数据卡的真实数据源（训练天数 / 完成训练 / 累计时长 / 连续天数）。

    以前这四个数字是前端写死的 mock（45 天 / 68 次 / 82 小时 / 7 天）。现在由
    ``get_user_training_stats()`` 从已完成会话聚合，前端不再有任何 fallback 数字。
    """
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    return APIResponse.success(get_user_training_stats(db, str(user_id)))


@training_bp.route("/history", methods=["GET"])
@jwt_required()
def get_training_history():
    """Get user's training history."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        user_id = uuid.UUID(user_id_str)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    limit = request.args.get("limit", 20, type=int)
    history = get_user_training_history(db, user_id_str, limit)

    return APIResponse.success({
        "user_id": user_id_str,
        "total_sessions": len(history),
        "sessions": history
    })


@training_bp.route("/plans/<plan_id>/analysis/week-<int:week_num>", methods=["GET"])
@jwt_required()
def get_week_analysis(plan_id, week_num):
    """Get feedback analysis for a specific week."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        plan_id = uuid.UUID(plan_id)
    except (ValueError, TypeError):
        code, msg, status = ErrorCode.INVALID_REQUEST
        return APIResponse.error(code, msg, status_code=status)

    plan = db.query(TrainingPlan).filter_by(id=plan_id).first()
    if not plan or str(plan.user_id) != user_id_str:
        return APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)

    analysis = analyze_week_feedback(db, str(plan_id), week_num)
    if not analysis:
        return APIResponse.error("NOT_FOUND", "Week analysis not found", status_code=404)

    suggestion = generate_adjustment_suggestion(analysis)

    return APIResponse.success({
        "plan_id": str(plan_id),
        "week_num": week_num,
        "analysis": analysis,
        "suggestion": suggestion
    })


@body_map_bp.route("/initialize", methods=["POST"])
@jwt_required()
def initialize_user_body_map():
    """Initialize body map for user."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    try:
        initialize_body_map(db, user_id_str)
        return APIResponse.success({
            "user_id": user_id_str,
            "message": "Body map initialized successfully"
        }, status_code=201)
    except Exception as e:
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@body_map_bp.route("/<view_type>", methods=["GET"])
@jwt_required()
def get_user_body_map(view_type):
    """Get body map data."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    if view_type not in ["muscle", "joint", "ability"]:
        return APIResponse.error("INVALID_VIEW", "View type must be muscle, joint, or ability", status_code=400)

    try:
        body_map_data = get_body_map(db, user_id_str, view_type)
        return APIResponse.success(body_map_data)
    except Exception as e:
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)


@body_map_bp.route("/training-focus", methods=["POST"])
@jwt_required()
def set_training_focus():
    """Mark muscle group as training focus."""
    user_id_str = get_jwt_identity()
    data = request.get_json() or {}
    db = current_app.db

    muscle_group_id = data.get("muscle_group_id")
    focus = data.get("focus", True)

    if not muscle_group_id:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    try:
        muscle_group_id = uuid.UUID(muscle_group_id)
        result = mark_training_focus(db, user_id_str, str(muscle_group_id), focus)

        return APIResponse.success({
            "muscle_group_id": str(result.muscle_group_id),
            "last_training_focus": result.last_training_focus,
            "training_focus_date": result.training_focus_date.isoformat() if result.training_focus_date else None
        })
    except Exception as e:
        return APIResponse.error("INVALID_DATA", str(e), status_code=400)


@body_map_bp.route("/feedback-regions", methods=["POST"])
@jwt_required()
def record_user_feedback_regions():
    """Record body regions with discomfort."""
    user_id_str = get_jwt_identity()
    data = request.get_json() or {}
    db = current_app.db

    training_session_id = data.get("training_session_id")
    regions = data.get("regions", [])

    if not training_session_id:
        code, msg, status = ErrorCode.MISSING_FIELD
        return APIResponse.error(code, msg, status_code=status)

    try:
        training_session_id = uuid.UUID(training_session_id)
        result = record_feedback_regions(db, str(training_session_id), regions)

        return APIResponse.success(result)
    except Exception as e:
        return APIResponse.error("INVALID_DATA", str(e), status_code=400)


@body_map_bp.route("/heatmap", methods=["GET"])
@jwt_required()
def get_user_heatmap():
    """Get body heatmap data."""
    user_id_str = get_jwt_identity()
    db = current_app.db

    weeks = request.args.get("weeks", 4, type=int)

    try:
        heatmap_data = get_heatmap_data(db, user_id_str, weeks)
        return APIResponse.success(heatmap_data)
    except Exception as e:
        code, msg, status = ErrorCode.INTERNAL_ERROR
        return APIResponse.error(code, f"{msg}: {str(e)}", status_code=status)
