"""Unit tests for Phase 2 functionality - Training System."""

import pytest
import json
from datetime import datetime, timedelta
from uuid import uuid4

# 必须在导入 app 之前执行：conftest 把 DB_PATH 指向临时文件。
# `python test_phase2.py`（不经 pytest）会跳过 conftest 的自动加载，这个 import
# 保证直接运行脚本时依然是隔离的（本模块会调用 db.drop_all()）。
import conftest  # noqa: F401  # isort: skip

from app import app, db
from models import (
    User, Profile, Membership,
    ExerciseLibrary, MuscleGroup, TrainingPlan, TrainingSession,
    BodyMapData, TrainingAdjustmentLog
)
from auth_service import AuthService
from training_plan_service import TrainingPlanService
from training_session_service import TrainingSessionService
from body_map_service import BodyMapService
from safety_check_service import SafetyCheckService


@pytest.fixture(scope="function")
def client():
    """Create test client."""
    app.config["TESTING"] = True
    app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///:memory:"
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

    with app.app_context():
        db.create_all()
        yield app.test_client()
        db.session.remove()
        db.drop_all()


@pytest.fixture
def test_user(client):
    """Create test user and return user_id."""
    with app.app_context():
        user = User(
            email="trainer@example.com",
            password_hash=AuthService.hash_password("Test@12345"),
            language="zh_CN",
            status="active"
        )
        db.session.add(user)
        db.session.flush()

        membership = Membership(
            user_id=user.id,
            tier="professional",
            status="active"
        )
        db.session.add(membership)

        profile = Profile(
            user_id=user.id,
            age=30,
            gender="male",
            height_cm=180.0,
            weight_kg=75.0,
            fitness_level="intermediate"
        )
        db.session.add(profile)
        db.session.commit()

        # Return user_id instead of user object
        user_id = user.id
        return user_id


@pytest.fixture
def muscle_groups(client):
    """Create muscle groups."""
    with app.app_context():
        muscle_groups_data = [
            ("胸", "Chest", "前胸部"),
            ("背", "Back", "后背部"),
            ("肩", "Shoulders", "肩部"),
            ("肱二头肌", "Biceps", "手臂前侧"),
            ("肱三头肌", "Triceps", "手臂后侧"),
            ("前臂", "Forearms", "前臂"),
            ("腹肌", "Abs", "腹部核心"),
            ("腰背", "Lower Back", "腰部"),
            ("股四头肌", "Quadriceps", "大腿前侧"),
            ("腘绳肌", "Hamstrings", "大腿后侧"),
            ("小腿", "Calves", "小腿"),
            ("臀部", "Glutes", "臀肌"),
        ]

        for name_cn, name_en, position in muscle_groups_data:
            mg = MuscleGroup(
                id=uuid4(),
                name=name_cn,
                name_en=name_en,
                anatomical_position=position,
                created_at=datetime.utcnow()
            )
            db.session.add(mg)

        db.session.commit()
        yield


@pytest.fixture
def exercise_lib(client):
    """Create exercise library."""
    with app.app_context():
        exercises = [
            ExerciseLibrary(
                name="卧推",
                name_en="Bench Press",
                category="strength",
                difficulty_level=3,
                equipment_required=["barbell"],
                form_tips="平躺推起重物"
            ),
            ExerciseLibrary(
                name="深蹲",
                name_en="Squat",
                category="strength",
                difficulty_level=4,
                equipment_required=["barbell"],
                form_tips="下蹲并站起"
            ),
            ExerciseLibrary(
                name="硬拉",
                name_en="Deadlift",
                category="strength",
                difficulty_level=5,
                equipment_required=["barbell"],
                form_tips="从地面拉起重物"
            )
        ]
        for ex in exercises:
            db.session.add(ex)
        db.session.commit()
        return exercises


# ─── Training Plan Service Tests ───

def test_create_training_plan(test_user, exercise_lib):
    """Test creating a training plan."""
    with app.app_context():
        plan_data = {
            "goal": "增肌",
            "duration_weeks": 8,
            "available_days_per_week": 4,
            "fitness_level": "中级"
        }

        plan = TrainingPlanService.create_plan(test_user, plan_data)
        assert plan is not None
        assert plan.user_id == test_user
        assert plan.primary_goal == "增肌"
        assert plan.duration_weeks == 8
        assert plan.status == "active"


def test_generate_training_sessions(test_user, exercise_lib):
    """Test generating training sessions from plan."""
    with app.app_context():
        # generate_plan automatically creates sessions
        plan = TrainingPlanService.create_plan(str(test_user), {
            'goal': '增肌',
            'duration_weeks': 2,
            'available_days_per_week': 3,
            'fitness_level': '中级'
        })

        # Verify sessions were created
        sessions = db.session.query(TrainingSession).filter_by(training_plan_id=plan.id).all()
        assert len(sessions) > 0
        assert all(s.training_plan_id == plan.id for s in sessions)


def test_record_training_session(test_user):
    """Test recording a training session."""
    with app.app_context():
        # Create a plan first
        plan = TrainingPlanService.create_plan(str(test_user), {
            'goal': '增肌',
            'duration_weeks': 2,
            'available_days_per_week': 3,
            'fitness_level': '中级'
        })

        session_data = {
            "session_date": datetime.utcnow(),
            "exercises": [
                {"exercise_id": "test-id", "name": "卧推", "sets": 3, "reps": 10}
            ]
        }

        session = TrainingSessionService.record_session(str(test_user), str(plan.id), session_data)
        assert session is not None
        assert session.user_id == test_user
        assert session.completed == True


def test_submit_training_feedback(test_user):
    """Test submitting training feedback."""
    with app.app_context():
        # 首先创建训练计划
        plan = TrainingPlan(
            user_id=test_user,
            plan_type="strength",
            primary_goal="增肌",
            duration_weeks=4,
            status="active"
        )
        db.session.add(plan)
        db.session.flush()

        # 创建训练会话
        session = TrainingSession(
            user_id=test_user,
            training_plan_id=plan.id,
            session_date=datetime.utcnow(),
            session_type="upper_body",
            target_muscle_groups=["chest", "back"],
            completed=False
        )
        db.session.add(session)
        db.session.commit()

        feedback_data = {
            "fatigue_level": 4,
            "soreness_level": 2,
            "pain_presence": False,
            "pain_level": 0,
            "completion_rate": 0.95,
            "subjective_feedback": "良好",
            "feedback_regions": ["chest", "quads"]
        }

        feedback = TrainingSessionService.submit_feedback(session.id, feedback_data)
        assert feedback is not None
        assert feedback.fatigue_level == 4
        assert session.completed == True


# ─── Body Map Service Tests ───

def test_initialize_body_map(test_user, muscle_groups):
    """Test initializing body map for user."""
    with app.app_context():
        BodyMapService.initialize(str(test_user))

        body_map_data = db.session.query(BodyMapData).filter_by(
            user_id=test_user
        ).all()
        assert len(body_map_data) == 12 * 3  # 12 muscle groups * 3 view types


def test_set_training_focus(test_user, muscle_groups):
    """Test setting training focus on body map."""
    with app.app_context():
        BodyMapService.initialize(str(test_user))

        # Get a body map data entry
        body_map_entry = db.session.query(BodyMapData).filter_by(
            user_id=test_user,
            view_type="muscle"
        ).first()

        # Pass the muscle_group_id, not the BodyMapData id
        BodyMapService.mark_focus(str(test_user), str(body_map_entry.muscle_group_id), True)

        # Refresh the data
        db.session.refresh(body_map_entry)
        assert body_map_entry.last_training_focus == True


def test_record_feedback_regions(test_user, muscle_groups):
    """Test recording feedback regions."""
    with app.app_context():
        BodyMapService.initialize(str(test_user))

        # Create a training session first
        plan = TrainingPlanService.create_plan(str(test_user), {
            'goal': '增肌',
            'duration_weeks': 2,
            'available_days_per_week': 3,
            'fitness_level': '中级'
        })

        session_data = {
            "session_date": datetime.utcnow(),
            "exercises": [
                {"exercise_id": "test-id", "name": "卧推", "sets": 3, "reps": 10}
            ]
        }

        session = TrainingSessionService.record_session(str(test_user), str(plan.id), session_data)

        # Submit feedback first
        feedback_data = {
            "fatigue_level": 3,
            "soreness_level": 2,
            "pain_presence": False,
            "completion_rate": 1.0
        }
        TrainingSessionService.submit_feedback(session.id, feedback_data)

        # Get a muscle group ID
        body_map_entry = db.session.query(BodyMapData).filter_by(
            user_id=test_user,
            view_type="muscle"
        ).first()

        regions = [
            {
                "muscle_group_id": str(body_map_entry.muscle_group_id),
                "sensation": "soreness",
                "level": 3
            }
        ]
        BodyMapService.record_feedback(str(test_user), str(session.id), regions)

        # Verify feedback was recorded
        db.session.refresh(body_map_entry)
        assert body_map_entry.feedback_regions is not None



def test_get_heatmap(test_user, muscle_groups):
    """Test getting heatmap data."""
    with app.app_context():
        BodyMapService.initialize(str(test_user))

        heatmap = BodyMapService.get_heatmap(str(test_user), weeks=4)
        assert isinstance(heatmap, dict)
        assert "regions" in heatmap


# ─── Safety Check Service Tests ───

def test_check_pain(test_user):
    """Test pain check."""
    with app.app_context():
        feedback_data = {
            "pain_level": 5,
            "pain_presence": True,
            "pain_description": "mild soreness"
        }

        warning, message = SafetyCheckService.check_pain(feedback_data)
        assert isinstance(warning, bool)


def test_check_recovery(test_user):
    """Test recovery check."""
    with app.app_context():
        feedback_data = {
            "fatigue_level": 3,
            "soreness_level": 2
        }

        recent_history = [
            {"fatigue_level": 4, "soreness_level": 3},
            {"fatigue_level": 5, "soreness_level": 4}
        ]

        ok, message = SafetyCheckService.check_recovery(feedback_data, recent_history)
        assert isinstance(ok, bool)


def test_should_halt(test_user):
    """Test should halt training check."""
    with app.app_context():
        feedback_data = {
            "pain_level": 9,
            "pain_presence": True,
            "pain_description": "sharp pain",
            "fatigue_level": 3,
            "soreness_level": 2,
            "completion_rate": 0.8
        }

        should_halt, message = SafetyCheckService.should_halt(feedback_data)
        assert isinstance(should_halt, bool)
        if should_halt:
            assert len(message) > 0


# ─── API Route Tests ───

def test_create_plan_api(client, test_user):
    """Test POST /api/v1/training/plans endpoint."""
    with app.app_context():
        token = AuthService.generate_tokens(User.query.get(test_user))['access_token']

        response = client.post(
            "/api/v1/training/plans",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "goal": "增肌",
                "duration_weeks": 4,
                "available_days_per_week": 3,
                "fitness_level": "中级"
            }
        )

        assert response.status_code == 201
        data = json.loads(response.data)
        assert data["success"] == True


def test_submit_feedback_api(client, test_user):
    """Test POST /api/v1/training/sessions/:id/feedback endpoint."""
    with app.app_context():
        token = AuthService.generate_tokens(User.query.get(test_user))['access_token']

        # Create a training plan first
        plan = TrainingPlan(
            id=uuid4(),
            user_id=test_user,
            plan_type="strength",
            primary_goal="增肌",
            duration_weeks=4,
            status="active",
            created_at=datetime.utcnow(),
            started_at=datetime.utcnow()
        )
        db.session.add(plan)
        db.session.commit()

        # Create a training session
        session = TrainingSession(
            id=uuid4(),
            user_id=test_user,
            training_plan_id=plan.id,
            session_date=datetime.utcnow(),
            session_type="strength",
            exercises=[],
            completed=False,
            created_at=datetime.utcnow()
        )
        db.session.add(session)
        db.session.commit()
        session_id = session.id

        response = client.post(
            f"/api/v1/training/sessions/{session_id}/feedback",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "fatigue_level": 3,
                "soreness_level": 2,
                "pain_presence": False,
                "pain_level": 0,
                "completion_rate": 0.9,
                "subjective_feedback": "Good",
                "feedback_regions": ["chest"]
            }
        )

        if response.status_code not in [200, 201]:
            print(f"Response: {response.get_json()}")
        assert response.status_code in [200, 201]
        data = json.loads(response.data)
        assert data["success"] == True


def test_get_body_map_api(client, test_user, muscle_groups):
    """Test GET /api/v1/body-map/:type endpoint."""
    with app.app_context():
        token = AuthService.generate_tokens(User.query.get(test_user))['access_token']
        BodyMapService.initialize(test_user)

        response = client.get(
            "/api/v1/body-map/muscle",
            headers={"Authorization": f"Bearer {token}"}
        )

        assert response.status_code == 200
        data = json.loads(response.data)
        assert data["success"] == True


# ─── Integration Tests ───

def test_full_training_workflow(client, test_user, exercise_lib, muscle_groups):
    """Test complete training workflow: plan → session → feedback → adjustment."""
    with app.app_context():
        token = AuthService.generate_tokens(User.query.get(test_user))['access_token']

        # 1. Create training plan
        plan_response = client.post(
            "/api/v1/training/plans",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "goal": "增肌",
                "duration_weeks": 2,
                "available_days_per_week": 2,
                "fitness_level": "中级"
            }
        )
        if plan_response.status_code != 201:
            print(f"Plan creation failed: {plan_response.get_json()}")
        assert plan_response.status_code == 201
        plan_data = json.loads(plan_response.data)
        plan_id = plan_data["data"]["plan_id"]

        # 2. Get plan with sessions
        plan_detail_response = client.get(
            f"/api/v1/training/plans/{plan_id}",
            headers={"Authorization": f"Bearer {token}"}
        )
        assert plan_detail_response.status_code == 200
        plan_detail = json.loads(plan_detail_response.data)["data"]
        assert "sessions" in plan_detail
        assert len(plan_detail["sessions"]) > 0
        session_id = plan_detail["sessions"][0]["id"]

        # 3. Submit feedback
        feedback_response = client.post(
            f"/api/v1/training/sessions/{session_id}/feedback",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "fatigue_level": 3,
                "soreness_level": 2,
                "pain_presence": False,
                "pain_level": 0,
                "completion_rate": 0.95,
                "subjective_feedback": "很好的训练",
                "feedback_regions": ["chest"]
            }
        )
        print(f"[DEBUG] Feedback response status: {feedback_response.status_code}")
        if feedback_response.status_code != 200:
            print(f"[DEBUG] Feedback response data: {feedback_response.data}")
        assert feedback_response.status_code == 201


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
