"""Sportif database models."""

from datetime import datetime
from uuid import uuid4
from sqlalchemy import Column, String, Integer, Float, Boolean, DateTime, Text, ForeignKey, JSON, TIMESTAMP
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    phone = Column(String(20), unique=True, nullable=True)
    #: Display name picked by the user on 「我的」. NULL means "not chosen yet";
    #: the UI then falls back to the local part of the email *at render time*
    #: instead of writing that guess into the database (see ``my-app.js``).
    nickname = Column(String(40), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)
    last_login = Column(DateTime, nullable=True)
    language = Column(String(10), default="zh_CN")
    status = Column(String(20), default="active")
    #: NULL until the user proves control of the mailbox. Enforcement is opt-in
    #: (REQUIRE_EMAIL_VERIFICATION) so the app stays usable before SMTP exists.
    email_verified_at = Column(DateTime, nullable=True)
    #: Bumped on every password change/reset. ``app.py`` rejects any JWT issued
    #: before this instant - that is what actually revokes old sessions, since
    #: the JWT blocklist has no storage of its own.
    password_changed_at = Column(DateTime, nullable=True)

    profiles = relationship("Profile", back_populates="user", cascade="all, delete-orphan")
    auth_tokens = relationship("AuthToken", back_populates="user", cascade="all, delete-orphan")
    training_plans = relationship("TrainingPlan", back_populates="user", cascade="all, delete-orphan")
    genetic_files = relationship("GeneticFile", back_populates="user", cascade="all, delete-orphan")
    training_sessions = relationship("TrainingSession", back_populates="user", cascade="all, delete-orphan")
    community_posts = relationship("CommunityPost", back_populates="user", cascade="all, delete-orphan")
    memberships = relationship("Membership", back_populates="user", cascade="all, delete-orphan")
    body_map_data = relationship("BodyMapData", cascade="all, delete-orphan")


class AuthToken(Base):
    """Single-use token for password reset and email verification.

    Only the SHA-256 of the token is stored: a leaked database dump must not hand
    out working reset links. One table serves both flows via ``purpose``.
    """

    __tablename__ = "auth_tokens"

    PURPOSE_PASSWORD_RESET = "password_reset"
    PURPOSE_EMAIL_VERIFY = "email_verify"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False, index=True)
    purpose = Column(String(30), nullable=False)
    token_hash = Column(String(64), nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    used_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    requested_ip = Column(String(45), nullable=True)

    user = relationship("User", back_populates="auth_tokens")


class Profile(Base):
    __tablename__ = "profiles"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    age = Column(Integer, nullable=True)
    gender = Column(String(20), nullable=True)
    height_cm = Column(Float, nullable=True)
    weight_kg = Column(Float, nullable=True)
    fitness_level = Column(String(20), nullable=True)
    current_goals = Column(JSON, default=list)
    sports_experience = Column(Text, nullable=True)
    #: 伤病史 / 心血管 / 呼吸 / 自由备注。**不含用药**（产品 2026-10-17 决定）。
    #: 只存原始结构：哪些情况要拦计划由 `profile_service.medical_risk_flags()` 现算，
    #: 判据改了不用回填历史行。
    medical_history = Column(JSON, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="profiles")


class TrainingPlan(Base):
    __tablename__ = "training_plans"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    plan_type = Column(String(50), nullable=False)
    primary_goal = Column(String(50), nullable=False)
    duration_weeks = Column(Integer, nullable=False)
    current_week = Column(Integer, default=1)
    status = Column(String(20), default="active")
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    started_at = Column(DateTime, nullable=True)
    ended_at = Column(DateTime, nullable=True)
    next_adjustment_date = Column(DateTime, nullable=True)
    genetic_adjustment = Column(JSON, nullable=True)
    notes = Column(Text, nullable=True)

    # 新增：基因优化参数
    aerobic_ratio = Column(Float, default=0.4)  # 有氧训练占比
    strength_ratio = Column(Float, default=0.6)  # 力量训练占比
    rest_days_per_week = Column(Integer, default=2)  # 每周休息日
    intensity_modifier = Column(Float, default=1.0)  # 强度系数 (0.7-1.2)
    volume_modifier = Column(Float, default=1.0)  # 训练量系数 (0.7-1.2)

    user = relationship("User", back_populates="training_plans")
    training_sessions = relationship("TrainingSession", back_populates="training_plan", cascade="all, delete-orphan")
    adjustment_logs = relationship("TrainingAdjustmentLog", cascade="all, delete-orphan")


class TrainingSession(Base):
    __tablename__ = "training_sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    training_plan_id = Column(UUID(as_uuid=True), ForeignKey("training_plans.id"), nullable=False)
    session_date = Column(DateTime, nullable=False)
    session_type = Column(String(50), nullable=False)
    target_muscle_groups = Column(JSON, default=list)
    exercises = Column(JSON, default=list)
    duration_minutes = Column(Integer, nullable=True)
    completed = Column(Boolean, default=False)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)

    user = relationship("User", back_populates="training_sessions")
    training_plan = relationship("TrainingPlan", back_populates="training_sessions")
    feedback = relationship("TrainingFeedback", back_populates="training_session", cascade="all, delete-orphan")


class TrainingFeedback(Base):
    __tablename__ = "training_feedback"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    training_session_id = Column(UUID(as_uuid=True), ForeignKey("training_sessions.id"), nullable=False)
    fatigue_level = Column(Integer, nullable=True)
    soreness_level = Column(Integer, nullable=True)
    pain_presence = Column(Boolean, default=False)
    pain_location = Column(String(100), nullable=True)
    pain_level = Column(Integer, nullable=True)
    completion_rate = Column(Integer, nullable=True)
    subjective_feedback = Column(Text, nullable=True)
    collected_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    training_session = relationship("TrainingSession", back_populates="feedback")


class GeneticFile(Base):
    __tablename__ = "genetic_files"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    file_type = Column(String(20), nullable=False)
    original_filename = Column(String(255), nullable=False)
    file_size = Column(Integer, nullable=False)
    file_hash = Column(String(64), nullable=False, index=True)
    genome_version = Column(String(20), nullable=True)
    sample_count = Column(Integer, nullable=False)
    target_snps_count = Column(Integer, nullable=True)
    quality_score = Column(Float, nullable=True)
    analysis_percentage = Column(Float, nullable=True)
    uploaded_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    status = Column(String(30), default="uploaded")
    storage_path = Column(String(500), nullable=True)
    storage_encrypted = Column(Boolean, default=True)

    user = relationship("User", back_populates="genetic_files")
    consents = relationship("GeneticConsent", back_populates="genetic_file", cascade="all, delete-orphan")
    analysis_jobs = relationship("AnalysisJob", back_populates="genetic_file", cascade="all, delete-orphan")
    derived_reports = relationship("DerivedReport", back_populates="genetic_file", cascade="all, delete-orphan")


class GeneticConsent(Base):
    __tablename__ = "genetic_consents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    genetic_file_id = Column(UUID(as_uuid=True), ForeignKey("genetic_files.id"), nullable=False)
    consent_type = Column(String(50), nullable=False)
    consent_given = Column(Boolean, nullable=False)
    purpose = Column(Text, nullable=True)
    storage_duration = Column(String(50), nullable=True)
    storage_expiry_date = Column(DateTime, nullable=True)
    consent_date = Column(DateTime, nullable=False, default=datetime.utcnow)
    revoked_at = Column(DateTime, nullable=True)
    consent_version = Column(String(20), nullable=True)

    genetic_file = relationship("GeneticFile", back_populates="consents")


class AnalysisJob(Base):
    __tablename__ = "analysis_jobs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    genetic_file_id = Column(UUID(as_uuid=True), ForeignKey("genetic_files.id"), nullable=False)
    analysis_type = Column(String(50), nullable=False)
    panel_version = Column(String(50), nullable=True)
    evidence_db_version = Column(String(50), nullable=True)
    started_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    completed_at = Column(DateTime, nullable=True)
    status = Column(String(30), default="pending")
    progress = Column(Integer, default=0)  # 0-100 进度百分比
    current_step = Column(String(100), nullable=True)  # 当前步骤描述
    error_message = Column(Text, nullable=True)
    job_log = Column(Text, nullable=True)

    genetic_file = relationship("GeneticFile", back_populates="analysis_jobs")
    derived_reports = relationship("DerivedReport", back_populates="analysis_job", cascade="all, delete-orphan")


class DerivedReport(Base):
    __tablename__ = "derived_reports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    genetic_file_id = Column(UUID(as_uuid=True), ForeignKey("genetic_files.id"), nullable=False)
    analysis_job_id = Column(UUID(as_uuid=True), ForeignKey("analysis_jobs.id"), nullable=False)
    report_type = Column(String(50), nullable=False)
    report_version = Column(String(20), nullable=False)
    generated_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    panel_version = Column(String(50), nullable=True)
    evidence_db_version = Column(String(50), nullable=True)
    model_version = Column(String(50), nullable=True)
    population_reference = Column(String(100), nullable=True)
    findings = Column(JSON, default=list)
    summary = Column(JSON, nullable=True)
    reinterpret_history = Column(JSON, default=list)

    genetic_file = relationship("GeneticFile", back_populates="derived_reports")
    analysis_job = relationship("AnalysisJob", back_populates="derived_reports")


class CommunityPost(Base):
    __tablename__ = "community_posts"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    post_type = Column(String(50), nullable=False)
    content = Column(Text, nullable=False)
    visible_fields = Column(JSON, default=list)
    tags = Column(JSON, default=list)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)
    is_deleted = Column(Boolean, default=False)
    report_count = Column(Integer, default=0)

    user = relationship("User", back_populates="community_posts")


class Membership(Base):
    __tablename__ = "memberships"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    tier = Column(String(50), default="free")
    status = Column(String(20), default="active")
    started_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    expires_at = Column(DateTime, nullable=True)
    purchased_reports = Column(Integer, default=0)
    auto_renew = Column(Boolean, default=False)
    payment_method = Column(String(50), nullable=True)

    user = relationship("User", back_populates="memberships")


class MuscleGroup(Base):
    __tablename__ = "muscle_groups"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    name = Column(String(100), nullable=False, unique=True)
    name_en = Column(String(100), nullable=False)
    anatomical_position = Column(String(200), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)

    body_map_data = relationship("BodyMapData", back_populates="muscle_group", cascade="all, delete-orphan")
    exercise_mappings = relationship("ExerciseMuscleMapping", back_populates="muscle_group", cascade="all, delete-orphan")


class ExerciseLibrary(Base):
    __tablename__ = "exercise_library"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    name = Column(String(255), nullable=False)
    name_en = Column(String(255), nullable=False)
    category = Column(String(50), nullable=False)
    primary_muscle_group_id = Column(UUID(as_uuid=True), ForeignKey("muscle_groups.id"), nullable=True)
    difficulty_level = Column(Integer, default=3)
    form_tips = Column(Text, nullable=True)
    equipment_required = Column(JSON, default=list)
    external_dataset_id = Column(String(255), nullable=True)
    external_dataset_source = Column(String(100), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=True, onupdate=datetime.utcnow)

    muscle_mappings = relationship("ExerciseMuscleMapping", back_populates="exercise", cascade="all, delete-orphan")


class ExerciseMuscleMapping(Base):
    __tablename__ = "exercise_muscle_mappings"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    exercise_id = Column(UUID(as_uuid=True), ForeignKey("exercise_library.id"), nullable=False)
    muscle_group_id = Column(UUID(as_uuid=True), ForeignKey("muscle_groups.id"), nullable=False)
    role = Column(String(20), nullable=False)

    exercise = relationship("ExerciseLibrary", back_populates="muscle_mappings")
    muscle_group = relationship("MuscleGroup", back_populates="exercise_mappings")


class BodyMapData(Base):
    __tablename__ = "body_map_data"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    muscle_group_id = Column(UUID(as_uuid=True), ForeignKey("muscle_groups.id"), nullable=False)
    view_type = Column(String(20), nullable=False)
    genetic_highlight = Column(Boolean, default=False)
    genetic_injury_risk = Column(Float, nullable=True)
    last_training_focus = Column(Boolean, default=False)
    training_focus_date = Column(DateTime, nullable=True)
    feedback_regions = Column(JSON, default=dict)
    last_updated = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    user = relationship("User", overlaps="body_map_data")
    muscle_group = relationship("MuscleGroup", back_populates="body_map_data")


class TrainingAdjustmentLog(Base):
    __tablename__ = "training_adjustment_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid4)
    training_plan_id = Column(UUID(as_uuid=True), ForeignKey("training_plans.id"), nullable=False)
    adjustment_date = Column(DateTime, nullable=False, default=datetime.utcnow)
    reason = Column(String(50), nullable=False)
    previous_parameters = Column(JSON, nullable=True)
    new_parameters = Column(JSON, nullable=True)
    applied = Column(Boolean, default=False)

    training_plan = relationship("TrainingPlan", back_populates="adjustment_logs", overlaps="adjustment_logs")
