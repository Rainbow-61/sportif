"""闭环 API：训练反馈 → 规则 → 计划参数 + 审计日志（含安全闸门）。

验证"基因和锻炼反馈真正影响计划"：
- ``POST /plans/<id>/apply-adjustment`` 必须真的改计划参数并留下可追溯的日志；
- 疼痛/红旗症状必须走安全路径（暂停 + 就医），而不是继续加量；
- 没有反馈时不产生任何变化；
- 知识库与安全边界要对前端可见（``GET /training/rules``）。
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from models import (  # noqa: E402
    AnalysisJob,
    DerivedReport,
    GeneticFile,
    TrainingAdjustmentLog,
    TrainingPlan,
    TrainingSession,
)
from training_plan_service import generate_plan  # noqa: E402
from training_recommendation.config import Config  # noqa: E402

#: 真实报告里的基因型子集（COL1A1 GT 触发膝关节规则；ACTN3/ACE 触发爆发力倾向）
GENOTYPES = {
    'COL1A1': 'GT',
    'COL5A1': 'TT',
    'ACTN3': 'CC',
    'ACE': 'DD',
    'IL6': 'GG',
    'SOD2': 'CC',
    'FTO': 'CC',
    'PPARA': 'GG',
}


def _seed_report(db, user_id):
    """给用户造一份"分析完成"的报告（findings 按应用的 JSON 列存法）。"""
    user_uuid = UUID(str(user_id))
    genetic_file = GeneticFile(
        id=uuid4(), user_id=user_uuid, file_type='vcf', original_filename='g.vcf.gz',
        file_size=1024, file_hash=uuid4().hex, sample_count=1,
        genome_version='GRCh38', status='completed', uploaded_at=datetime.utcnow(),
        storage_path='data/genetic_files/test/g.vcf.gz.enc',
    )
    db.add(genetic_file)
    db.flush()
    job = AnalysisJob(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
        analysis_type='sports_performance', status='completed',
        started_at=datetime.utcnow(), completed_at=datetime.utcnow(),
    )
    db.add(job)
    db.flush()

    findings = [
        {
            'gene': gene, 'rsid': f'rs-{gene}', 'user_genotype': genotype,
            'display_genotype': '/'.join(genotype), 'status': 'detected',
            'effect_applies': True, 'confidence_score': 0.94,
            'phenotype_conclusion': '测试结论',
        }
        for gene, genotype in GENOTYPES.items()
    ]
    db.add(DerivedReport(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
        analysis_job_id=job.id, report_type='sports_genetic_profile',
        report_version='2.0', summary=json.dumps({'power': {'score': 3.0, 'count': 2}}),
        findings=json.dumps(findings, ensure_ascii=False),
        generated_at=datetime.utcnow(),
    ))
    db.commit()


def _make_plan(db, user_id, with_genes=True):
    if with_genes:
        _seed_report(db, user_id)
    return generate_plan(
        session=db, user_id=str(user_id), goal='增肌',
        duration_weeks=4, available_days_per_week=3, fitness_level='中级',
    )


def _submit_week_feedback(db, plan, **overrides):
    """给本周所有会话提交反馈（默认"恢复良好"）。"""
    from training_session_service import submit_feedback

    values = {
        'fatigue_level': 2, 'soreness_level': 2, 'pain_presence': False,
        'pain_level': 0, 'completion_rate': 96,
        'subjective_feedback': '状态不错',
    }
    values.update(overrides)

    sessions = db.query(TrainingSession).filter_by(training_plan_id=plan.id).all()
    week_sessions = sessions[:3]
    assert week_sessions, '计划应生成训练会话'
    for session in week_sessions:
        submit_feedback(db, str(session.id), **values)
    return week_sessions


def test_apply_adjustment_uses_feedback_and_logs_it(client, flask_app, user_factory, auth_headers):
    user_id = user_factory()
    plan = _make_plan(flask_app.db, user_id)
    _submit_week_feedback(flask_app.db, plan)

    before = (plan.intensity_modifier, plan.volume_modifier)
    response = client.post(
        f"/api/v1/training/plans/{plan.id}/apply-adjustment",
        json={'use_llm': False},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200, response.get_json()

    body = response.get_json()['data']
    assert body['applied'] is True
    assert body['week_num'] == 1
    assert body['rules_version']
    assert body['triggered_rules'], '应命中规则'

    flask_app.db.refresh(plan)
    after = (plan.intensity_modifier, plan.volume_modifier)
    assert after != before, '调整必须真的改变计划参数'
    assert after[0] <= Config.MAX_WEEKLY_INTENSITY_INCREASE + before[0] + 1e-6
    assert body['previous_parameters']['intensity_modifier'] == pytest.approx(before[0])
    assert body['new_parameters']['intensity_modifier'] == pytest.approx(plan.intensity_modifier)

    # 解释与元数据必须可追溯
    assert body['explanation']['summary']
    metadata = plan.genetic_adjustment
    assert metadata['rules_version'] == body['rules_version']
    assert metadata['triggered_rules']
    assert metadata['quality_gate']['usable_genes'] == len(GENOTYPES)

    log = (
        flask_app.db.query(TrainingAdjustmentLog)
        .filter_by(training_plan_id=plan.id)
        .one()
    )
    assert log.applied is True
    assert log.previous_parameters['intensity_modifier'] == pytest.approx(before[0])
    assert log.new_parameters['triggered_rules']
    assert log.reason.startswith('week_1')


def test_pain_feedback_halts_and_requires_clearance(client, flask_app, user_factory, auth_headers):
    user_id = user_factory()
    plan = _make_plan(flask_app.db, user_id)
    _submit_week_feedback(
        flask_app.db, plan,
        fatigue_level=8, pain_presence=True, pain_level=9, completion_rate=60,
        subjective_feedback='膝盖很疼，胸口也有点闷',
    )

    response = client.post(
        f"/api/v1/training/plans/{plan.id}/apply-adjustment",
        json={'use_llm': False},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200, response.get_json()
    body = response.get_json()['data']

    assert body['halt_recommended'] is True
    assert body['requires_medical_clearance'] is True
    assert body['new_parameters']['intensity_modifier'] <= Config.CARDIAC_INTENSITY_CAP
    assert body['feedback_profile']['max_pain'] == 9
    # 文本里出现"胸闷"→ 红旗症状必须被识别（关键词回退，不需要 LLM）
    assert 'chest_pain' in body['feedback_profile']['red_flags']
    assert body['training_restrictions']


def test_apply_adjustment_without_feedback_does_nothing(client, flask_app, user_factory, auth_headers):
    user_id = user_factory()
    plan = _make_plan(flask_app.db, user_id)

    before = (plan.intensity_modifier, plan.volume_modifier, plan.aerobic_ratio)
    response = client.post(
        f"/api/v1/training/plans/{plan.id}/apply-adjustment",
        json={'use_llm': False},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200
    body = response.get_json()['data']

    assert body['applied'] is False
    assert '还没有训练反馈' in body['reason']
    flask_app.db.refresh(plan)
    assert (plan.intensity_modifier, plan.volume_modifier, plan.aerobic_ratio) == before
    assert flask_app.db.query(TrainingAdjustmentLog).filter_by(training_plan_id=plan.id).count() == 0


def test_apply_adjustment_rejects_other_users_plan(client, flask_app, user_factory, auth_headers):
    owner = user_factory()
    intruder = user_factory()
    plan = _make_plan(flask_app.db, owner)

    response = client.post(
        f"/api/v1/training/plans/{plan.id}/apply-adjustment",
        json={}, headers=auth_headers(intruder),
    )
    assert response.status_code == 403
    assert response.get_json()['error']['code'] == 'PERMISSION_DENIED'


def test_apply_adjustment_unknown_plan_is_404(client, user_factory, auth_headers):
    user_id = user_factory()
    response = client.post(
        f"/api/v1/training/plans/{uuid4()}/apply-adjustment",
        json={}, headers=auth_headers(user_id),
    )
    assert response.status_code == 404


def test_adjustment_preview_does_not_change_plan(client, flask_app, user_factory, auth_headers):
    user_id = user_factory()
    plan = _make_plan(flask_app.db, user_id)
    _submit_week_feedback(flask_app.db, plan)

    before = plan.intensity_modifier
    response = client.get(
        f"/api/v1/training/plans/{plan.id}/adjustment-preview",
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200
    profile = response.get_json()['data']['feedback_profile']

    assert profile['feedback_count'] == 3
    assert profile['avg_completion_rate'] == pytest.approx(96)
    flask_app.db.refresh(plan)
    assert plan.intensity_modifier == before, '预览不得修改计划'


def test_rules_endpoint_exposes_knowledge_base_and_limits(client, user_factory, auth_headers):
    user_id = user_factory()
    response = client.get("/api/v1/training/rules", headers=auth_headers(user_id))
    assert response.status_code == 200

    data = response.get_json()['data']
    assert data['problems'] == [], f"知识库自检失败: {data['problems']}"
    assert data['rule_count'] >= 20
    assert data['rules_version'] == Config.RULES_VERSION

    layers = {rule['layer'] for rule in data['rules']}
    assert {'safety', 'bias', 'recovery', 'feedback'} <= layers

    limits = data['limits']
    assert limits['max_intensity_reduction'] == Config.MAX_INTENSITY_REDUCTION
    assert limits['cardiac_intensity_cap'] == Config.CARDIAC_INTENSITY_CAP
    assert limits['min_confidence_for_rules'] == Config.MIN_CONFIDENCE_FOR_RULES


def test_plan_payload_exposes_adjustment_metadata(client, flask_app, user_factory, auth_headers):
    user_id = user_factory()
    plan = _make_plan(flask_app.db, user_id)
    _submit_week_feedback(flask_app.db, plan)
    client.post(
        f"/api/v1/training/plans/{plan.id}/apply-adjustment",
        json={'use_llm': False}, headers=auth_headers(user_id),
    )

    response = client.get(
        f"/api/v1/training/plans/{plan.id}", headers=auth_headers(user_id)
    )
    assert response.status_code == 200
    plan_payload = response.get_json()['data']['plan']
    optimization = plan_payload['genetic_optimization']

    assert optimization['enabled'] is True
    assert optimization['rules_version']
    assert optimization['triggered_rules']
    assert 'quality_gate' in optimization
    assert 'conflicts' in optimization
    assert plan_payload['last_adjustment'], '应带上最近一次调整'
    assert plan_payload['last_adjustment']['explanation']['summary']
    assert plan_payload['last_adjustment']['new_parameters']['intensity_modifier'] is not None
