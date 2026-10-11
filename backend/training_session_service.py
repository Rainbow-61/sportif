"""Training session recording and feedback analysis service."""

from datetime import datetime, timedelta
from uuid import uuid4
from sqlalchemy.orm import Session
from statistics import mean

from models import TrainingSession, TrainingFeedback, TrainingPlan, BodyMapData


def record_training_session(
    session: Session,
    user_id: str,
    plan_id: str,
    session_date: datetime,
    exercises_completed: list
) -> TrainingSession:
    """Record a training session."""
    from uuid import UUID

    # Convert string IDs to UUID if needed
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id
    plan_uuid = UUID(plan_id) if isinstance(plan_id, str) else plan_id

    training_session = TrainingSession(
        id=uuid4(),
        user_id=user_uuid,
        training_plan_id=plan_uuid,
        session_date=session_date,
        session_type="recorded",
        exercises=exercises_completed,
        completed=True,
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow()
    )
    session.add(training_session)
    session.commit()

    return training_session


def submit_feedback(
    session: Session,
    training_session_id: str,
    fatigue_level: int = None,
    soreness_level: int = None,
    pain_presence: bool = False,
    pain_location: str = None,
    pain_level: int = None,
    completion_rate: int = None,
    subjective_feedback: str = None,
    duration_minutes: int = None
) -> TrainingFeedback:
    """Submit training feedback."""
    from uuid import UUID

    # Convert training_session_id to UUID if it's a string
    session_uuid = UUID(training_session_id) if isinstance(training_session_id, str) else training_session_id

    # Mark the training session as completed
    training_session = session.query(TrainingSession).filter_by(id=session_uuid).first()
    if training_session:
        training_session.completed = True
        if duration_minutes is not None:
            # 允许"先提交反馈再补时长"；越界值忽略而不是写入脏数据
            try:
                candidate = int(duration_minutes)
                if 0 <= candidate <= 1440:
                    training_session.duration_minutes = candidate
            except (TypeError, ValueError):
                pass
        training_session.updated_at = datetime.utcnow()

    feedback = TrainingFeedback(
        id=uuid4(),
        training_session_id=session_uuid,  # Use UUID instead of string
        fatigue_level=fatigue_level,
        soreness_level=soreness_level,
        pain_presence=pain_presence,
        pain_location=pain_location,
        pain_level=pain_level,
        completion_rate=completion_rate,
        subjective_feedback=subjective_feedback,
        collected_at=datetime.utcnow()
    )
    session.add(feedback)
    session.commit()

    return feedback


def update_training_session(
    session: Session,
    session_id: str,
    user_id: str = None,
    completed: bool = None,
    duration_minutes: int = None,
    exercises: list = None,
    notes: str = None,
) -> TrainingSession:
    """更新一次训练会话（完成状态 / 时长 / 动作完成明细 / 备注）。

    这是"练完写入结果"的唯一入口（`training-active.html` 结束时调用）。
    在它存在之前，前端只有一个 `completeTrainingSession()` 的空调用：既没有对应
    方法也没有对应路由，训练记录永远写不进库，于是计划页的完成数/时长/进度一直是 0。

    Args:
        session: 数据库会话
        session_id: 训练会话 ID（字符串或 UUID）
        user_id: 传入时校验归属（防越权）
        completed: 是否完成
        duration_minutes: 训练时长（分钟），0-1440
        exercises: 动作明细（含每组完成次数），覆盖写入
        notes: 备注

    Raises:
        ValueError: 会话不存在/无权访问，或参数越界（消息面向用户）
    """
    from uuid import UUID

    session_uuid = session_id if isinstance(session_id, UUID) else UUID(str(session_id))

    query = session.query(TrainingSession).filter_by(id=session_uuid)
    if user_id is not None:
        user_uuid = user_id if isinstance(user_id, UUID) else UUID(str(user_id))
        query = query.filter_by(user_id=user_uuid)

    training_session = query.first()
    if not training_session:
        raise ValueError("训练会话不存在或无权访问")

    if duration_minutes is not None:
        try:
            duration_minutes = int(duration_minutes)
        except (TypeError, ValueError):
            raise ValueError("训练时长必须是分钟数（整数）")
        if not 0 <= duration_minutes <= 1440:
            raise ValueError("训练时长必须在 0-1440 分钟之间")

    if completed is not None:
        training_session.completed = bool(completed)
    if duration_minutes is not None:
        training_session.duration_minutes = duration_minutes
    if exercises is not None:
        if not isinstance(exercises, list):
            raise ValueError("exercises 必须是数组")
        training_session.exercises = exercises
    if notes is not None:
        training_session.notes = str(notes)[:2000]

    training_session.updated_at = datetime.utcnow()
    session.commit()

    return training_session


def serialize_training_session(training_session: TrainingSession) -> dict:
    """会话的前端友好格式（与 ``GET /training/sessions`` 的条目保持一致）。"""
    return {
        "id": str(training_session.id),
        "date": training_session.session_date.strftime('%Y-%m-%d')
        if training_session.session_date else None,
        "type": training_session.session_type or "训练",
        "status": "completed" if training_session.completed else "pending",
        "duration": training_session.duration_minutes,
        "target_muscles": training_session.target_muscle_groups or [],
        "exercises": training_session.exercises or [],
    }


def get_user_training_history(
    session: Session,
    user_id: str,
    limit: int = 20
) -> list:
    """Get user's training history."""
    from uuid import UUID

    # Convert user_id to UUID if it's a string
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id

    sessions = session.query(TrainingSession)\
        .filter_by(user_id=user_uuid)\
        .order_by(TrainingSession.session_date.desc())\
        .limit(limit)\
        .all()

    result = []
    for s in sessions:
        feedback = session.query(TrainingFeedback)\
            .filter_by(training_session_id=s.id)\
            .first()

        result.append({
            "id": str(s.id),
            "session_date": s.session_date.isoformat(),
            "session_type": s.session_type,
            "completed": s.completed,
            "duration_minutes": s.duration_minutes,
            "exercises": s.exercises,
            "feedback": {
                "fatigue_level": feedback.fatigue_level if feedback else None,
                "soreness_level": feedback.soreness_level if feedback else None,
                "pain_level": feedback.pain_level if feedback else None,
                "completion_rate": feedback.completion_rate if feedback else None,
            } if feedback else None
        })

    return result


def get_training_session_by_id(
    session: Session,
    session_id,  # 可以是UUID或字符串
    user_id = None  # 可以是UUID或字符串
) -> dict:
    """Get a single training session by ID."""

    # 转换为UUID对象
    from uuid import UUID
    if isinstance(session_id, str):
        session_id = UUID(session_id)
    if isinstance(user_id, str):
        user_id = UUID(user_id)

    query = session.query(TrainingSession).filter_by(id=session_id)
    if user_id:
        query = query.filter_by(user_id=user_id)

    training_session = query.first()

    if not training_session:
        return None

    # 获取反馈数据
    feedback = session.query(TrainingFeedback)\
        .filter_by(training_session_id=training_session.id)\
        .first()

    return {
        "id": str(training_session.id),
        "user_id": str(training_session.user_id),
        "training_plan_id": str(training_session.training_plan_id),
        "session_date": training_session.session_date.isoformat() if training_session.session_date else None,
        "session_type": training_session.session_type,
        "week_number": training_session.week_number if hasattr(training_session, 'week_number') else None,
        "day_of_week": training_session.day_of_week if hasattr(training_session, 'day_of_week') else None,
        "focus_muscle_groups": training_session.target_muscle_groups,
        "exercises": training_session.exercises or [],
        "completed": training_session.completed,
        "duration_minutes": training_session.duration_minutes,
        "feedback": {
            "fatigue_level": feedback.fatigue_level if feedback else None,
            "soreness_level": feedback.soreness_level if feedback else None,
            "pain_presence": feedback.pain_presence if feedback else False,
            "pain_location": feedback.pain_location if feedback else None,
            "pain_level": feedback.pain_level if feedback else None,
            "completion_rate": feedback.completion_rate if feedback else None,
            "subjective_feedback": feedback.subjective_feedback if feedback else None
        } if feedback else None
    }


def analyze_week_feedback(
    session: Session,
    plan_id: str,
    week_num: int
) -> dict:
    """Analyze feedback for a specific week."""

    from uuid import UUID

    # 路由层传进来的是字符串，而 TrainingPlan.id 是 UUID 列：不转换会直接
    # 抛 ``'str' object has no attribute 'hex'``（该端点因此长期 500）。
    plan_uuid = plan_id if isinstance(plan_id, UUID) else UUID(str(plan_id))

    plan = session.query(TrainingPlan).filter_by(id=plan_uuid).first()
    if not plan:
        return None

    week_start = plan.started_at + timedelta(days=(week_num - 1) * 7)
    week_end = week_start + timedelta(days=7)

    sessions = session.query(TrainingSession)\
        .filter_by(training_plan_id=plan_uuid)\
        .filter(TrainingSession.session_date >= week_start)\
        .filter(TrainingSession.session_date < week_end)\
        .all()

    feedbacks = []
    for s in sessions:
        feedback = session.query(TrainingFeedback)\
            .filter_by(training_session_id=s.id)\
            .first()
        if feedback:
            feedbacks.append(feedback)

    if not feedbacks:
        return {
            "week_num": week_num,
            "session_count": len(sessions),
            "avg_fatigue": 0,
            "avg_soreness": 0,
            "avg_completion_rate": 0,
            "pain_sessions": 0,
            "max_pain": 0,
            "feedback_count": 0,
            "subjective_feedback": [],
            "adjustment_suggestion": "maintain"
        }

    fatigue_levels = [f.fatigue_level for f in feedbacks if f.fatigue_level is not None]
    soreness_levels = [f.soreness_level for f in feedbacks if f.soreness_level is not None]
    completion_rates = [f.completion_rate for f in feedbacks if f.completion_rate is not None]
    pain_levels = [
        f.pain_level for f in feedbacks
        if f.pain_presence and f.pain_level is not None
    ]
    pain_sessions = sum(1 for level in pain_levels if level >= 7)

    avg_fatigue = mean(fatigue_levels) if fatigue_levels else 0
    avg_soreness = mean(soreness_levels) if soreness_levels else 0
    avg_completion = mean(completion_rates) if completion_rates else 0

    should_increase = avg_fatigue < 4 and avg_completion > 90 and pain_sessions == 0
    should_decrease = avg_fatigue > 8 or pain_sessions > len(feedbacks) // 2

    if should_increase:
        suggestion = "increase"
        intensity_delta = 0.05
    elif should_decrease:
        suggestion = "decrease"
        intensity_delta = -0.1
    else:
        suggestion = "maintain"
        intensity_delta = 0.0

    return {
        "week_num": week_num,
        "session_count": len(sessions),
        "avg_fatigue": round(avg_fatigue, 2),
        "avg_soreness": round(avg_soreness, 2),
        "avg_completion_rate": round(avg_completion, 1),
        "pain_sessions": pain_sessions,
        # 以下为 2026-10-10 追加：反馈规则层（Layer 4）需要最大值/样本数与原始文本
        "max_pain": max(pain_levels) if pain_levels else 0,
        "feedback_count": len(feedbacks),
        "subjective_feedback": [
            f.subjective_feedback for f in feedbacks if f.subjective_feedback
        ],
        "pain_locations": sorted({
            f.pain_location for f in feedbacks if f.pain_location
        }),
        "adjustment_suggestion": suggestion,
        "intensity_delta": intensity_delta
    }


def get_feedback_history(
    session: Session,
    user_id: str,
    muscle_group_id: str = None,
    weeks: int = 4
) -> list:
    """Get feedback history for a specific muscle group or user."""

    cutoff_date = datetime.utcnow() - timedelta(days=weeks * 7)

    sessions = session.query(TrainingSession)\
        .filter_by(user_id=user_id)\
        .filter(TrainingSession.session_date >= cutoff_date)\
        .all()

    feedback_history = []
    for s in sessions:
        feedback = session.query(TrainingFeedback)\
            .filter_by(training_session_id=s.id)\
            .first()

        if feedback:
            feedback_history.append({
                "date": s.session_date.isoformat(),
                "fatigue_level": feedback.fatigue_level,
                "soreness_level": feedback.soreness_level,
                "pain_level": feedback.pain_level,
                "pain_presence": feedback.pain_presence,
                "completion_rate": feedback.completion_rate
            })

    return sorted(feedback_history, key=lambda x: x["date"])


class TrainingSessionService:
    """Class wrapper for training session service functions (for backward compatibility)."""

    @staticmethod
    def record_session(user_id: str, plan_id: str, session_data: dict) -> TrainingSession:
        """Record a training session."""
        from app import db
        return record_training_session(
            session=db.session,
            user_id=user_id,
            plan_id=plan_id,
            session_date=session_data.get('session_date', datetime.utcnow()),
            exercises_completed=session_data.get('exercises', [])
        )

    @staticmethod
    def submit_feedback(session_id: str, feedback_data: dict) -> TrainingFeedback:
        """Submit training feedback."""
        from app import db
        return submit_feedback(
            session=db.session,
            training_session_id=session_id,
            fatigue_level=feedback_data.get('fatigue_level'),
            soreness_level=feedback_data.get('soreness_level'),
            pain_presence=feedback_data.get('pain_presence', False),
            pain_location=feedback_data.get('pain_location'),
            pain_level=feedback_data.get('pain_level'),
            completion_rate=feedback_data.get('completion_rate'),
            subjective_feedback=feedback_data.get('subjective_feedback')
        )

    @staticmethod
    def get_history(user_id: str, limit: int = 20) -> list:
        """Get user training history."""
        from app import db
        return get_user_training_history(db.session, user_id, limit)

    @staticmethod
    def get_session(session_id: str) -> dict:
        """Get training session by ID."""
        from app import db
        return get_training_session_by_id(db.session, session_id)

    @staticmethod
    def analyze_week(plan_id: str, week_num: int) -> dict:
        """Analyze week feedback."""
        from app import db
        return analyze_week_feedback(db.session, plan_id, week_num)

    @staticmethod
    def get_feedback_history(user_id: str, days: int = 30) -> list:
        """Get feedback history."""
        from app import db
        return get_feedback_history(db.session, user_id, days)
