"""基因 → 训练链路回归测试。

与 ``test_training_plan_integration.py`` 的区别：这里用的是**真实报告里的 findings 结构**
（``user_genotype`` / ``display_genotype`` / ``status`` / ``gene`` ... 以及 JSON 列双重编码的
存法），而不是手写的 ``{'gene': ..., 'user_genotype': ...}`` 三元组。因此面板字段或规则
基因型一旦漂移（例如面板把某个基因型的写法改掉），这些测试会直接失败。
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from api_response import APIResponse, ErrorCode  # noqa: E402
from gene_panel import load_gene_panel  # noqa: E402
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH  # noqa: E402
from models import (  # noqa: E402
    AnalysisJob,
    Base,
    DerivedReport,
    GeneticFile,
    User,
)
from training_plan_service import generate_plan  # noqa: E402
from training_recommendation.engine import TrainingRecommendationEngine  # noqa: E402

#: 真实报告的基因型（gene -> user_genotype），取自 HG00759 分析报告的 findings。
#: 数据本身来自报告，rsid/染色体/位置由现役面板补全，避免手抄导致漂移。
REAL_GENOTYPES = {
    "ACTN3": "CC", "SOD2": "CC", "IL6": "GG", "ACE": "DD", "ADRB2": "AG",
    "COL1A1": "GT", "CHST3": "AC", "GDF5": "CC", "COL12A1": "AG", "MMP3": "CT",
    "SMOC1": "TT", "AMPD1": "CT", "NAT2": "AA", "VEGFA": "CG", "PAPSS2": "TT",
    "PPARD": "CC", "HIF1A": "CT", "MYBPC3": "AA", "LMNA": "TT", "KCNQ1": "AG",
    "PPARA": "GG", "PPARGC1A": "GG", "IGF1": "CT", "CRP": "CT", "TNF": "AG",
    "FTO": "CC", "ADRB3": "CT", "PPARG": "CG", "COL5A1": "TT",
}

#: 这批基因型触发的规则（顺序无关，按 id 比较）。
EXPECTED_RULE_IDS = {
    "safety_001",   # 膝关节保护（COL1A1 GT）
    "safety_002",   # 肩关节保护（COL5A1 TT）
    "safety_003",   # 增加休息日（IL6 GG）
    "safety_008",   # 心脏风险携带（KCNQ1 AG）——2026-10-10 新增的心脏规则
    "bias_002",     # 超级爆发力型（ACTN3 CC + ACE DD）
    "bias_004",     # 爆发力倾向
    "bias_005",     # 代谢效率高（PPARGC1A AA / PPARA GG 之一）
    "bias_006",     # 肥胖风险管理（FTO CC）
    "recovery_002",  # 炎症反应强（IL6 GG）
}

#: 强度系数：规则连乘 1.0 × (1-0.20 膝关节) × (1-0.15 肩关节) = 0.68，
#: 但 Config.MAX_INTENSITY_REDUCTION = 0.3 把下界夹到 0.70（2026-10-10 起安全边界真正生效）。
EXPECTED_INTENSITY_MODIFIER = 0.70


def _real_findings():
    """按报告结构构造 findings 列表。"""
    panel = load_gene_panel(DEFAULT_GENE_PANEL_PATH)
    by_gene = {}
    for snp in panel.snps:
        by_gene.setdefault(snp["gene"], snp)

    findings = []
    for gene, genotype in REAL_GENOTYPES.items():
        snp = by_gene.get(gene)
        if snp is None:  # 面板里没有这个基因就跳过，而不是伪造一条
            continue
        findings.append({
            "gene": gene,
            "rsid": snp["rsid"],
            "chromosome": snp["chromosome"],
            "position": snp["position_grch38"],
            "status": "detected",
            "user_genotype": genotype,
            "display_genotype": "/".join(genotype),
            "genotype_class": "HOM_REF" if len(set(genotype)) == 1 else "HET",
            "effect_applies": True,
            "genotype_source": "VCF_genotyping",
            "phenotype_conclusion": snp.get("phenotype"),
            "interpretation": snp.get("phenotype"),
            "training_impact": "",
            "recommended_actions": [],
            "population_reference": {},
            "confidence_score": 0.94,
            "data_quality": {"quality_score": 1.0},
            "evidence": {"strength": snp.get("evidence_strength")},
            "category": snp.get("category"),
            "injury_alert": False,
            "notes": [],
        })
    return findings


def _profile(findings=None):
    return {"category_scores": {}, "snp_details": findings or _real_findings()}


@pytest.fixture
def session():
    """内存数据库会话（不触碰开发库）。"""
    engine = create_engine("sqlite:///:memory:", echo=False)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    yield db
    db.close()


def _seed_user_with_report(db, findings, *, store_findings_as_json_string=True):
    """建一个带"已分析完成报告"的用户，findings 按应用的存法写入 JSON 列。"""
    user_id = uuid4()
    db.add(User(
        id=user_id,
        email=f"gene_{user_id.hex[:8]}@example.com",
        password_hash="x",
        created_at=datetime.utcnow(),
    ))
    genetic_file = GeneticFile(
        id=uuid4(),
        user_id=user_id,
        file_type="vcf",
        original_filename="genome.vcf.gz",
        file_size=1024,
        file_hash=uuid4().hex,
        sample_count=1,
        genome_version="GRCh38",
        status="completed",
        uploaded_at=datetime.utcnow(),
    )
    db.add(genetic_file)
    db.flush()

    job = AnalysisJob(
        id=uuid4(),
        user_id=user_id,
        genetic_file_id=genetic_file.id,
        analysis_type="sports_genetic_profile",
        status="completed",
        started_at=datetime.utcnow(),
        completed_at=datetime.utcnow(),
    )
    db.add(job)
    db.flush()

    # 与生产一致：JSON 列里存的是 json.dumps(...) 的字符串（读取端需要再解析一次）。
    findings_value = json.dumps(findings, ensure_ascii=False) if store_findings_as_json_string else findings
    summary_value = json.dumps({"power": {"score": 3.4, "count": 3}}) if store_findings_as_json_string else {"power": {"score": 3.4, "count": 3}}

    db.add(DerivedReport(
        id=uuid4(),
        user_id=user_id,
        genetic_file_id=genetic_file.id,
        analysis_job_id=job.id,
        report_type="sports_genetic_profile",
        report_version="2.0",
        summary=summary_value,
        findings=findings_value,
        generated_at=datetime.utcnow(),
    ))
    db.commit()
    return user_id


# --------------------------------------------------------------------- 规则一致性


def test_every_rule_genotype_is_defined_by_the_live_panel():
    """规则里出现的基因型必须能在现役面板的 genotype_effects 里找到。

    规则引擎按字符串比较基因型（``user_genotype == 'GG'``），所以面板一旦换成
    ``GC``/反向互补等写法，规则会静默地永不触发 —— 这里把它变成显式失败。
    """
    panel = load_gene_panel(DEFAULT_GENE_PANEL_PATH)
    engine = TrainingRecommendationEngine()
    problems = []

    for rule in engine.rules:
        for gene, genotypes in rule["trigger"].get("genotypes", {}).items():
            locus = next((s for s in panel.snps if s["gene"] == gene), None)
            if locus is None:
                problems.append(f"{rule['id']}: 面板里没有基因 {gene}")
                continue
            defined = set((locus.get("genotype_effects") or {}).keys())
            for genotype in genotypes:
                if genotype not in defined:
                    problems.append(
                        f"{rule['id']}: {gene}={genotype} 不在面板基因型 {sorted(defined)} 中"
                    )

    assert problems == [], "规则与面板基因型不一致: " + "; ".join(problems)


def test_engine_on_real_report_triggers_expected_rules():
    """用真实报告的基因型跑引擎，校验触发的规则与算出的参数。"""
    engine = TrainingRecommendationEngine()
    result = engine.generate_recommendations(
        genetic_profile=_profile(),
        training_goal="增肌",
    )

    triggered = {rule["id"] for rule in result["triggered_rules"]}
    assert triggered == EXPECTED_RULE_IDS, f"触发的规则与预期不一致: {sorted(triggered)}"

    # 有氧/力量占比：由"最后应用"（优先级最低）的占比规则决定（bias_006 肥胖风险管理）。
    assert result["aerobic_ratio"] == pytest.approx(0.65)
    assert result["strength_ratio"] == pytest.approx(0.35)
    assert result["aerobic_ratio"] + result["strength_ratio"] == pytest.approx(1.0)

    # 强度系数：规则连乘得 0.68，被 Config.MAX_INTENSITY_REDUCTION（下界 0.70）夹紧；
    # 训练量 1.0 × (1-0.15) = 0.85。
    assert result["intensity_modifier"] == pytest.approx(EXPECTED_INTENSITY_MODIFIER)
    assert result["volume_modifier"] == pytest.approx(0.85)
    assert result["rest_days"] == 3

    # 安全边界生效时必须有记录，否则"夹紧"就是隐形的
    clamped_fields = {item["field"] for item in result["clamps_applied"]}
    assert "intensity_modifier" in clamped_fields

    # 覆盖冲突必须显式记录（占比是赋值动作，最后应用者生效）
    assert result["conflicts"], "占比规则互相覆盖时必须记录 conflicts"
    assert all(item["field"] in ("aerobic_ratio", "strength_ratio")
               for item in result["conflicts"])

    # 数据质量门控信息随结果返回，便于前端/日志解释"哪些位点没参与决策"
    assert result["quality_gate"]["usable_genes"] == len(REAL_GENOTYPES)
    assert result["quality_gate"]["blocked"] == []

    substitutions = {(s["from"], s["to"]) for s in result["exercise_substitutions"]}
    assert ("深蹲", "腿举") in substitutions
    assert ("推举", "哑铃推举") in substitutions


def test_generate_plan_persists_genetic_optimization(session):
    """报告 -> 推荐引擎 -> 训练计划字段 的落库结果。"""
    user_id = _seed_user_with_report(session, _real_findings())

    plan = generate_plan(
        session=session,
        user_id=str(user_id),
        goal="增肌",
        duration_weeks=2,
        available_days_per_week=3,
        fitness_level="中级",
    )

    assert plan.aerobic_ratio == pytest.approx(0.65)
    assert plan.strength_ratio == pytest.approx(0.35)
    assert plan.rest_days_per_week == 3
    assert plan.intensity_modifier == pytest.approx(EXPECTED_INTENSITY_MODIFIER)
    assert plan.volume_modifier == pytest.approx(0.85)

    explanation = plan.genetic_adjustment
    assert isinstance(explanation, dict), (
        "genetic_adjustment 必须是 dict；若是 JSON 字符串，前端 "
        "`genetic.explanation.summary` 会取不到值"
    )
    assert set(explanation) >= {"summary", "safety", "training_bias", "recovery"}
    assert explanation["summary"]

    # 计划里应留下基因动作替换的痕迹（深蹲 -> 腿举）。
    from models import TrainingSession

    sessions = session.query(TrainingSession).filter_by(training_plan_id=plan.id).all()
    assert sessions, "计划没有生成训练会话"
    names = {ex.get("exercise_name") for s in sessions for ex in (s.exercises or [])}
    assert "腿举" in names or "深蹲" not in names


def test_explainer_failure_keeps_genetic_parameters(session, monkeypatch):
    """解释生成失败时，基因算出的参数必须保留（不许整条链路静默失效）。"""
    user_id = _seed_user_with_report(session, _real_findings())

    import training_plan_service
    from training_recommendation.explainer import GeneticExplainer

    def boom(self, triggered_rules, genetic_profile):
        raise RuntimeError("LLM 不可用")

    monkeypatch.setattr(GeneticExplainer, "generate", boom)
    monkeypatch.setattr(training_plan_service, "GeneticExplainer", GeneticExplainer)

    plan = generate_plan(
        session=session,
        user_id=str(user_id),
        goal="增肌",
        duration_weeks=1,
        available_days_per_week=3,
        fitness_level="中级",
    )

    assert plan.aerobic_ratio == pytest.approx(0.65), "解释失败导致了基因参数丢失"
    assert plan.intensity_modifier == pytest.approx(EXPECTED_INTENSITY_MODIFIER)
    assert isinstance(plan.genetic_adjustment, dict)
    assert plan.genetic_adjustment["summary"], "应回退到简化说明而不是空值"


def test_plan_without_report_uses_model_defaults(session):
    """没有基因报告时：不做基因调整，占比用 TrainingPlan 的列默认值（0.4 / 0.6）。"""
    user_id = uuid4()
    session.add(User(
        id=user_id,
        email=f"nogene_{user_id.hex[:8]}@example.com",
        password_hash="x",
        created_at=datetime.utcnow(),
    ))
    session.commit()

    plan = generate_plan(
        session=session,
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


def test_plan_with_report_but_no_triggering_rule_uses_goal_ratios(session):
    """有报告但没有任何规则触发时，占比回落到按目标设定的基准值（力量 → 0.2 / 0.8）。"""
    only_untracked_gene = [{
        "gene": "NAT2", "rsid": "rs1208", "user_genotype": "AA",
        "display_genotype": "A/A", "status": "detected", "effect_applies": True,
    }]
    user_id = _seed_user_with_report(session, only_untracked_gene)

    plan = generate_plan(
        session=session,
        user_id=str(user_id),
        goal="力量",
        duration_weeks=1,
        available_days_per_week=3,
        fitness_level="初级",
    )

    assert plan.aerobic_ratio == pytest.approx(0.2)
    assert plan.strength_ratio == pytest.approx(0.8)
    assert isinstance(plan.genetic_adjustment, dict)
    assert plan.genetic_adjustment["summary"] == "未触发基因优化规则"


# ------------------------------------------------------------------ API 响应封装


def test_error_response_unpacks_errorcode_tuple():
    """``APIResponse.error(ErrorCode.X, ...)`` 不能把整个元组塞进 error.code。

    曾经 23 处调用（routes/genetic_v2.py）把 ``(code, message, status)`` 元组当字符串传，
    结果 ``error.code`` 变成列表、HTTP 状态一律退化成 400（404/403/500 全部丢失）。
    """
    from flask import Flask

    app = Flask(__name__)
    with app.app_context():
        response, status = APIResponse.error(ErrorCode.NOT_FOUND, "报告不存在")
        payload = json.loads(response.get_data(as_text=True))
        assert status == 404
        assert payload["error"]["code"] == "NOT_FOUND"
        assert payload["error"]["message"] == "报告不存在"
        assert payload["success"] is False

        # 不传 message 时使用 ErrorCode 里的默认文案与默认状态码
        response, status = APIResponse.error(ErrorCode.INTERNAL_ERROR)
        assert status == 500
        assert json.loads(response.get_data(as_text=True))["error"]["message"] == "服务器内部错误"

        _, status = APIResponse.error(ErrorCode.MEMBERSHIP_REQUIRED)
        assert status == 403

        # 字符串形式（旧调用）行为不变
        _, status = APIResponse.error("NOT_FOUND", "Plan not found", status_code=404)
        assert status == 404
        _, status = APIResponse.error("INVALID_REQUEST", "x")
        assert status == 400

        # 时间戳必须是合法的 RFC3339（不能同时出现 +00:00 和 Z）
        payload = json.loads(APIResponse.success({"ok": True})[0].get_data(as_text=True))
        assert payload["timestamp"].endswith("Z")
        assert "+00:00" not in payload["timestamp"]
