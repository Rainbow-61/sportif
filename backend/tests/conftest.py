"""``tests/`` 共用 fixture。

注意：``backend/conftest.py``（上一级）已经把 ``DB_PATH`` 指向临时文件并设置
``GENETIC_FILE_KEY``；这里只负责建表、播种初始数据与造用户。
"""

import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from database import get_engine  # noqa: E402
from migrations import run_migrations_flask  # noqa: E402
from models import Base, Membership, User  # noqa: E402


@pytest.fixture
def flask_app():
    """已建表并播种（肌群/动作库）的 Flask app context。"""
    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        run_migrations_flask(db)
        yield app
        db.session.remove()


@pytest.fixture
def client(flask_app):
    return flask_app.test_client()


@pytest.fixture
def user_factory(flask_app):
    """造用户（默认 premium，含会员记录）；teardown 只删本测试造的数据。"""
    created = []

    def make(tier: str = "premium") -> str:
        user_id = uuid4()
        db.session.add(User(
            id=user_id,
            email=f"t_{user_id.hex[:8]}@example.com",
            password_hash="x",
            created_at=datetime.utcnow(),
        ))
        db.session.flush()
        db.session.add(Membership(
            id=uuid4(), user_id=user_id, tier=tier, status="active",
            started_at=datetime.utcnow(),
        ))
        db.session.commit()
        created.append(UUID(str(user_id)))
        return str(user_id)

    yield make

    from models import (
        AnalysisJob,
        DerivedReport,
        GeneticConsent,
        GeneticFile,
        Profile,
        TrainingAdjustmentLog,
        TrainingFeedback,
        TrainingPlan,
        TrainingSession,
    )

    for user_id in created:
        plan_ids = [
            row[0] for row in db.session.query(TrainingPlan.id)
            .filter_by(user_id=user_id).all()
        ]
        session_ids = [
            row[0] for row in db.session.query(TrainingSession.id)
            .filter_by(user_id=user_id).all()
        ]
        if session_ids:
            db.session.query(TrainingFeedback).filter(
                TrainingFeedback.training_session_id.in_(session_ids)
            ).delete(synchronize_session=False)
        if plan_ids:
            db.session.query(TrainingAdjustmentLog).filter(
                TrainingAdjustmentLog.training_plan_id.in_(plan_ids)
            ).delete(synchronize_session=False)
        db.session.query(TrainingSession).filter_by(user_id=user_id).delete()
        db.session.query(TrainingPlan).filter_by(user_id=user_id).delete()
        # ⚠️ profiles 必须一起删：漏了它，上一个用例留下的资料行会活到下一个用例，
        # 于是 `db.session.query(Profile).first()` 拿到的是**别人**的资料。
        db.session.query(Profile).filter_by(user_id=user_id).delete()
        db.session.query(DerivedReport).filter_by(user_id=user_id).delete()
        db.session.query(AnalysisJob).filter_by(user_id=user_id).delete()
        db.session.query(GeneticConsent).filter_by(user_id=user_id).delete()
        db.session.query(GeneticFile).filter_by(user_id=user_id).delete()
        db.session.query(Membership).filter_by(user_id=user_id).delete()
        db.session.query(User).filter_by(id=user_id).delete()
    db.session.commit()


@pytest.fixture
def auth_headers():
    """按 user_id 生成 JWT 头。"""
    from flask_jwt_extended import create_access_token

    def build(user_id: str) -> dict:
        return {"Authorization": f"Bearer {create_access_token(identity=str(user_id))}"}

    return build
