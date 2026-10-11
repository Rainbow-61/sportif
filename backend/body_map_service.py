"""Body map data management and visualization service."""

from datetime import datetime, timedelta
from uuid import uuid4
from sqlalchemy.orm import Session

from models import BodyMapData, MuscleGroup, User, TrainingFeedback, TrainingSession


def initialize_body_map(session: Session, user_id: str) -> None:
    """Initialize body map for a new user."""

    # 将字符串 user_id 转换为 UUID
    from uuid import UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id

    # Check if already initialized
    existing = session.query(BodyMapData).filter_by(user_id=user_uuid).count()
    if existing > 0:
        return

    muscle_groups = session.query(MuscleGroup).all()

    for mg in muscle_groups:
        for view_type in ["muscle", "joint", "ability"]:
            body_map = BodyMapData(
                id=uuid4(),
                user_id=user_uuid,
                muscle_group_id=mg.id,
                view_type=view_type,
                genetic_highlight=False,
                genetic_injury_risk=None,
                last_training_focus=False,
                training_focus_date=None,
                feedback_regions={},
                last_updated=datetime.utcnow()
            )
            session.add(body_map)

    session.commit()


def get_body_map(session: Session, user_id: str, view_type: str = "muscle") -> dict:
    """Get body map data for a specific view type."""

    # 将字符串 user_id 转换为 UUID
    from uuid import UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id

    body_map_data = session.query(BodyMapData)\
        .filter_by(user_id=user_uuid, view_type=view_type)\
        .all()

    data = []
    for bmd in body_map_data:
        muscle_group = session.query(MuscleGroup).filter_by(id=bmd.muscle_group_id).first()

        data.append({
            "muscle_group_id": str(bmd.muscle_group_id),
            "muscle_group_name": muscle_group.name if muscle_group else "Unknown",
            "muscle_group_name_en": muscle_group.name_en if muscle_group else "Unknown",
            "genetic_highlight": bmd.genetic_highlight,
            "genetic_injury_risk": bmd.genetic_injury_risk,
            "last_training_focus": bmd.last_training_focus,
            "training_focus_date": bmd.training_focus_date.isoformat() if bmd.training_focus_date else None,
            "feedback_regions": bmd.feedback_regions,
            "last_updated": bmd.last_updated.isoformat()
        })

    return {
        "view_type": view_type,
        "user_id": user_id,
        "data": data
    }


def mark_training_focus(
    session: Session,
    user_id: str,
    muscle_group_id: str,
    focus: bool = True
) -> BodyMapData:
    """Mark a muscle group as training focus for today."""

    # 将字符串 user_id 转换为 UUID
    from uuid import UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id
    muscle_group_uuid = UUID(muscle_group_id) if isinstance(muscle_group_id, str) else muscle_group_id

    body_map = session.query(BodyMapData)\
        .filter_by(user_id=user_uuid, muscle_group_id=muscle_group_uuid, view_type="muscle")\
        .first()

    if not body_map:
        raise ValueError(f"Body map data not found for muscle group {muscle_group_id}")

    body_map.last_training_focus = focus
    if focus:
        body_map.training_focus_date = datetime.utcnow()
    body_map.last_updated = datetime.utcnow()

    session.commit()

    return body_map


def record_feedback_regions(
    session: Session,
    training_session_id: str,
    regions_data: list
) -> dict:
    """Record body regions with discomfort/pain from feedback."""

    from uuid import UUID

    # Convert training_session_id to UUID if it's a string
    session_uuid = UUID(training_session_id) if isinstance(training_session_id, str) else training_session_id

    training_session = session.query(TrainingSession).filter_by(id=session_uuid).first()
    if not training_session:
        raise ValueError(f"Training session not found: {training_session_id}")

    feedback = session.query(TrainingFeedback).filter_by(training_session_id=session_uuid).first()
    if not feedback:
        raise ValueError(f"Feedback not found for session {training_session_id}")

    today = datetime.utcnow().date()

    for region in regions_data:
        muscle_group_id_str = region.get("muscle_group_id")
        muscle_group_id = UUID(muscle_group_id_str) if isinstance(muscle_group_id_str, str) else muscle_group_id_str
        sensation = region.get("sensation")
        level = region.get("level")

        body_map = session.query(BodyMapData)\
            .filter_by(user_id=training_session.user_id, muscle_group_id=muscle_group_id, view_type="muscle")\
            .first()

        if not body_map:
            continue

        if not body_map.feedback_regions:
            body_map.feedback_regions = {}

        regions = body_map.feedback_regions.get("regions", [])
        regions.append({
            "sensation": sensation,
            "level": level,
            "date": today.isoformat()
        })

        body_map.feedback_regions = {
            "regions": regions[-20:]
        }
        body_map.last_updated = datetime.utcnow()
        session.add(body_map)

    session.commit()

    return {
        "training_session_id": training_session_id,
        "regions_recorded": len(regions_data),
        "feedback_date": today.isoformat()
    }


def update_genetic_highlight(
    session: Session,
    user_id: str,
    muscle_group_id: str,
    genetic_injury_risk: float
) -> BodyMapData:
    """Update genetic highlight data for a muscle group."""

    # 将字符串转换为 UUID
    from uuid import UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id
    muscle_group_uuid = UUID(muscle_group_id) if isinstance(muscle_group_id, str) else muscle_group_id

    body_map = session.query(BodyMapData)\
        .filter_by(user_id=user_uuid, muscle_group_id=muscle_group_uuid, view_type="muscle")\
        .first()

    if not body_map:
        raise ValueError(f"Body map data not found for muscle group {muscle_group_id}")

    body_map.genetic_highlight = True
    body_map.genetic_injury_risk = max(0, min(1, genetic_injury_risk))
    body_map.last_updated = datetime.utcnow()

    session.commit()

    return body_map


def get_feedback_history(
    session: Session,
    user_id: str,
    muscle_group_id: str,
    weeks: int = 4
) -> list:
    """Get feedback history for a specific muscle group."""

    # 将字符串转换为 UUID
    from uuid import UUID
    user_uuid = UUID(user_id) if isinstance(user_id, str) else user_id
    muscle_group_uuid = UUID(muscle_group_id) if isinstance(muscle_group_id, str) else muscle_group_id

    body_map = session.query(BodyMapData)\
        .filter_by(user_id=user_uuid, muscle_group_id=muscle_group_uuid, view_type="muscle")\
        .first()

    if not body_map:
        return []

    regions_data = body_map.feedback_regions.get("regions", [])

    cutoff_date = datetime.utcnow().date() - timedelta(days=weeks * 7)

    filtered_regions = []
    for region in regions_data:
        region_date = datetime.fromisoformat(region.get("date", "")).date()
        if region_date >= cutoff_date:
            filtered_regions.append(region)

    return filtered_regions


def get_heatmap_data(
    session: Session,
    user_id: str,
    weeks: int = 4
) -> dict:
    """Get heatmap data for body regions (aggregated feedback over time)."""

    muscle_groups = session.query(MuscleGroup).all()

    heatmap = {}
    for mg in muscle_groups:
        history = get_feedback_history(session, user_id, str(mg.id), weeks)

        if history:
            avg_level = sum(r.get("level", 0) for r in history) / len(history)
            heatmap[str(mg.id)] = {
                "name": mg.name,
                "avg_discomfort": round(avg_level, 1),
                "count": len(history),
                "recent_sensations": list(set(r.get("sensation", "unknown") for r in history[-5:]))
            }

    return {
        "user_id": user_id,
        "time_range_weeks": weeks,
        "regions": heatmap  # Changed from "heatmap" to "regions" to match test expectations
    }


class BodyMapService:
    """Class wrapper for body map service functions (for backward compatibility)."""

    @staticmethod
    def initialize(user_id: str) -> None:
        """Initialize body map for user."""
        from app import db
        return initialize_body_map(db.session, user_id)

    @staticmethod
    def get_map(user_id: str, view_type: str = "muscle") -> dict:
        """Get body map data."""
        from app import db
        return get_body_map(db.session, user_id, view_type)

    @staticmethod
    def mark_focus(user_id: str, muscle_group_id: str, focus: bool = True) -> None:
        """Mark training focus."""
        from app import db
        return mark_training_focus(db.session, user_id, muscle_group_id, focus)

    @staticmethod
    def record_feedback(user_id: str, session_id: str, regions: list) -> None:
        """Record feedback regions."""
        from app import db
        return record_feedback_regions(db.session, session_id, regions)

    @staticmethod
    def update_genetic(user_id: str, muscle_group_id: str, injury_prone: bool, details: dict = None) -> None:
        """Update genetic highlight."""
        from app import db
        return update_genetic_highlight(db.session, user_id, muscle_group_id, injury_prone, details)

    @staticmethod
    def get_feedback_history(user_id: str, muscle_group_id: str = None, days: int = 30) -> list:
        """Get feedback history."""
        from app import db
        return get_feedback_history(db.session, user_id, muscle_group_id, days)

    @staticmethod
    def get_heatmap(user_id: str, weeks: int = 4) -> dict:
        """Get heatmap data."""
        from app import db
        return get_heatmap_data(db.session, user_id, weeks)
