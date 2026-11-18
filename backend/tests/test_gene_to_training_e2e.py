"""基因 → 训练 的端到端回归（真正的全链路，不是合成三元组）。

链路：上传（流式+加密）→ 授权 → 分析（后台线程 API，确定性等待）→ 报告 →
      规则引擎 → 训练计划落库 → 前端真正消费的 API JSON。

和已有测试的分工：
- ``test_api_integration.py``：上传/分析/报告这一半（HTTP 层）。
- ``test_gene_training_wiring.py``：报告 findings → 规则引擎 → 计划字段（服务层）。
- 本文件：把两半接起来跑一遍真实数据，确认"基因数据真的改变了训练计划"。

说明：LLM 解释在这里被替换为桩件，保证测试离线、确定、不产生 API 费用；
解释生成器自身的模板模式另有断言（``test_explainer_template_mode_is_offline_safe``）。
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

from app import app, db  # noqa: E402
from flask_jwt_extended import create_access_token  # noqa: E402
from database import get_engine  # noqa: E402
from gene_panel import load_gene_panel  # noqa: E402
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH  # noqa: E402
from genetic_analysis_service_v2 import GeneticAnalysisServiceV2  # noqa: E402
from migrations import run_migrations_flask  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    DerivedReport,
    GeneticConsent,
    GeneticFile,
    Membership,
    TrainingPlan,
    TrainingSession,
    User,
)
from training_plan_service import generate_plan  # noqa: E402
from training_recommendation.config import Config  # noqa: E402
from training_recommendation.engine import TrainingRecommendationEngine  # noqa: E402
from training_recommendation.explainer import GeneticExplainer  # noqa: E402

#: 仓库自带的测试 VCF（`python generate_test_panel_vcf.py` 生成，位点数随面板变化）。
TEST_VCF = PROJECT_DIR / "test_panel_hg38.vcf"

FIXED_EXPLANATION = {
    "summary": "测试用固定解释",
    "safety": ["安全建议"],
    "training_bias": "有氧/力量调整说明",
    "recovery": "恢复建议",
}


class StubExplainer:
    """离线替身：避免端到端测试真的去调用 DeepSeek。"""

    def __init__(self, *args, **kwargs):
        pass

    def generate(self, triggered_rules, genetic_profile):
        assert triggered_rules, "有基因数据时不应出现空规则列表"
        return dict(FIXED_EXPLANATION)


@pytest.fixture
def context(tmp_path):
    """临时库 + 隔离的加密存储目录 + 一个 premium 用户。"""
    import genetic_file_service  # noqa: F401  仅确保依赖已导入

    # 测试 VCF 是**可再生成的派生产物**（不是仓库里手写的 fixture）：缺了就现场生成，
    # 别让整个端到端用例因为"忘了先跑那一步"而失败 —— 它此前正是这样挂在新克隆上。
    if not TEST_VCF.exists():
        import generate_test_panel_vcf as generator

        panel = generator.load_panel(DEFAULT_GENE_PANEL_PATH)
        # 与 CLI 默认一致（1000 条诱饵）：面板位点必须落在第 1000 行之后，
        # 才能覆盖"旧实现从头读、命中 0 个位点"的那条历史 bug。
        content, _entries = generator.generate(panel, decoys=generator.DEFAULT_DECOYS)
        TEST_VCF.write_text(content, encoding="utf-8")
        generator.self_check(TEST_VCF, len(panel.snps))

    app.config["TESTING"] = True
    with app.app_context():
        Base.metadata.create_all(get_engine())
        run_migrations_flask(db)

        user_id = uuid4()
        db.session.add(User(
            id=user_id,
            email=f"e2e_{user_id.hex[:8]}@example.com",
            password_hash="x",
            created_at=datetime.utcnow(),
        ))
        db.session.flush()
        db.session.add(Membership(
            id=uuid4(), user_id=user_id, tier="premium", status="active",
            started_at=datetime.utcnow(),
        ))
        db.session.commit()

        yield {"user_id": user_id, "store": tmp_path / "store"}

        # 只清理本测试创建的数据，不动共享的表结构
        db.session.query(TrainingSession).filter_by(user_id=user_id).delete()
        db.session.query(TrainingPlan).filter_by(user_id=user_id).delete()
        db.session.query(DerivedReport).filter_by(user_id=user_id).delete()
        db.session.query(AnalysisJob).filter_by(user_id=user_id).delete()
        db.session.query(GeneticConsent).filter_by(user_id=user_id).delete()
        db.session.query(GeneticFile).filter_by(user_id=user_id).delete()
        db.session.query(Membership).filter_by(user_id=user_id).delete()
        db.session.query(User).filter_by(id=user_id).delete()
        db.session.commit()


def _analyse(context):
    """跑一遍 上传 → 授权 → 分析，返回 (service, genetic_file, job, report, findings)。"""
    user_id = context["user_id"]
    service = GeneticAnalysisServiceV2(db.session, storage_base_path=str(context["store"]))

    genetic_file, quality = service.upload_vcf_file(
        user_id=user_id,
        file_content=str(TEST_VCF),
        original_filename=TEST_VCF.name,
    )
    service.submit_consent(user_id, genetic_file.id, "save", True, storage_duration="permanent")
    service.submit_consent(user_id, genetic_file.id, "analyze", True)

    job = service.start_analysis(user_id, genetic_file.id, background=False)
    report = (
        db.session.query(DerivedReport)
        .filter(DerivedReport.analysis_job_id == job.id)
        .one()
    )
    findings = json.loads(report.findings) if isinstance(report.findings, str) else report.findings
    return service, genetic_file, quality, job, report, findings


def test_upload_analysis_and_plan_are_genetically_adjusted(context, monkeypatch):
    """全链路：基因数据必须真的体现在训练计划与前端 JSON 上。"""
    import training_plan_service

    monkeypatch.setattr(training_plan_service, "GeneticExplainer", StubExplainer)

    service, genetic_file, quality, job, report, findings = _analyse(context)

    # --- 1. 上传：加密存储，落盘不是明文
    assert genetic_file.storage_encrypted is True
    assert genetic_file.genome_version == "GRCh38"
    stored = Path(genetic_file.storage_path)
    assert stored.exists()
    assert not stored.read_bytes().startswith(b"##fileformat")
    assert quality, "质量检查应返回结果"

    # --- 2. 分析：确定性完成，报告覆盖整个面板
    assert job.status == "completed"
    assert job.progress == 100
    panel = load_gene_panel(DEFAULT_GENE_PANEL_PATH)
    assert len(findings) == len(panel.snps)
    assert all(item["status"] == "detected" for item in findings), (
        "该测试文件应当每个面板位点都能直接检出"
    )
    assert report.panel_version == panel.version

    # --- 3. 规则引擎：与计划参数必须一致（把两层绑定在一起）
    engine = TrainingRecommendationEngine()
    direct = engine.generate_recommendations(
        genetic_profile={"category_scores": report.summary, "snp_details": findings},
        training_goal="增肌",
    )
    assert {rule["id"] for rule in direct["triggered_rules"]} == {
        "safety_001", "safety_002", "safety_003", "safety_008",
        "bias_004", "bias_005", "bias_006", "recovery_002",
    }

    # --- 4. 计划：参数来自基因，解释已落库
    plan = generate_plan(
        session=db.session,
        user_id=str(context["user_id"]),
        goal="增肌",
        duration_weeks=2,
        available_days_per_week=3,
        fitness_level="中级",
    )
    assert plan.aerobic_ratio == pytest.approx(direct["aerobic_ratio"]) == pytest.approx(0.65)
    assert plan.strength_ratio == pytest.approx(direct["strength_ratio"]) == pytest.approx(0.35)
    assert plan.intensity_modifier == pytest.approx(direct["intensity_modifier"]) == pytest.approx(0.70)
    assert plan.volume_modifier == pytest.approx(direct["volume_modifier"]) == pytest.approx(0.85)
    assert plan.rest_days_per_week == direct["rest_days"] == 3
    # 解释（桩件）必须落库，并带上可追溯的规则元数据
    metadata = plan.genetic_adjustment
    assert isinstance(metadata, dict)
    for key, value in FIXED_EXPLANATION.items():
        assert metadata[key] == value, f"{key} 未落库"
    assert metadata["rules_version"] == Config.RULES_VERSION
    assert metadata["triggered_rules"]

    # 质量门控账目守恒：可用位点 + 被拦截位点 == 报告里的全部位点
    quality = metadata["quality_gate"]
    assert quality["usable_genes"] + len(quality["blocked"]) == len(findings)
    assert quality["usable_genes"] >= 20
    assert all(item["reason"] for item in quality["blocked"])

    # 会话确实生成了（动作名解析是另一个已知缺口，见 CLAUDE.md 待办，这里不做断言）
    sessions = db.session.query(TrainingSession).filter_by(training_plan_id=plan.id).all()
    assert sessions

    # --- 4b. 训练量系数必须真的落到动作内容上（守 wiring：generate_plan 要把它传下去）
    # 中级基线 0.7 × 基因强度系数 0.70 = 0.49 → 不看训练量系数时是 3 组 × 12 次（总量 36）；
    # 乘上 plan.volume_modifier = 0.85 后必须是 3 组 × 10 次（总量 30）。
    # 若这里退回 3 组 × 12 次，说明 volume_modifier 又变回了"只写库、不影响生成"。
    first_week = min(sessions, key=lambda item: item.session_date)
    assert first_week.exercises, "第一周的会话必须有动作"
    for item in first_week.exercises:
        assert (item["sets"], item["reps"]) == (3, 10), (
            f"训练量系数 {plan.volume_modifier} 未生效："
            f"{item['name']} {item['sets']} 组 × {item['reps']} 次"
        )

    # --- 5. 前端看到的东西：字段必须齐全且类型正确
    client = app.test_client()
    token = create_access_token(identity=str(context["user_id"]))
    response = client.get(
        f"/api/v1/training/plans/{plan.id}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200

    genetic = response.get_json()["data"]["plan"]["genetic_optimization"]
    assert genetic["enabled"] is True
    assert genetic["aerobic_ratio"] == pytest.approx(0.65)
    assert genetic["strength_ratio"] == pytest.approx(0.35)
    assert genetic["intensity_modifier"] == pytest.approx(0.70)
    assert genetic["rest_days_per_week"] == 3
    assert isinstance(genetic["explanation"], dict), (
        "explanation 必须是 dict：前端读 genetic.explanation.summary"
    )
    assert set(genetic["explanation"]) >= {"summary", "safety", "training_bias", "recovery"}


def test_plan_without_genetic_report_is_not_adjusted(context):
    """对照组：没有报告的用户拿到默认参数，前端据此隐藏基因卡片。"""
    user_id = uuid4()
    db.session.add(User(
        id=user_id,
        email=f"plain_{user_id.hex[:8]}@example.com",
        password_hash="x",
        created_at=datetime.utcnow(),
    ))
    db.session.commit()

    try:
        plan = generate_plan(
            session=db.session,
            user_id=str(user_id),
            goal="力量",
            duration_weeks=1,
            available_days_per_week=3,
            fitness_level="初级",
        )
        assert plan.genetic_adjustment is None
        assert plan.aerobic_ratio == pytest.approx(0.4)
        assert plan.strength_ratio == pytest.approx(0.6)
        assert plan.intensity_modifier == pytest.approx(1.0)

        client = app.test_client()
        token = create_access_token(identity=str(user_id))
        response = client.get(
            f"/api/v1/training/plans/{plan.id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        genetic = response.get_json()["data"]["plan"]["genetic_optimization"]
        assert genetic["enabled"] is False
        assert genetic["explanation"] is None
    finally:
        db.session.query(TrainingSession).filter_by(user_id=user_id).delete()
        db.session.query(TrainingPlan).filter_by(user_id=user_id).delete()
        db.session.query(User).filter_by(id=user_id).delete()
        db.session.commit()


def test_explainer_template_mode_is_offline_safe():
    """不使用 LLM 时，解释仍要给出四个字段（模板模式，不需要网络）。"""
    explainer = GeneticExplainer()
    explainer.use_llm = False
    explainer.client = None

    explanation = explainer.generate(
        triggered_rules=[{
            "id": "safety_001",
            "name": "膝关节保护",
            "priority": 100,
            "actions": [
                {"type": "intensity_reduction", "adjustment": -0.2, "reason": "韧带强度较低"},
                {"type": "cardio_ratio", "value": 0.6, "reason": "增加有氧"},
            ],
        }],
        genetic_profile={"snp_details": [{"gene": "COL1A1", "user_genotype": "GT"}]},
    )

    assert set(explanation) == {"summary", "safety", "training_bias", "recovery"}
    assert explanation["summary"]
    assert isinstance(explanation["safety"], list)
