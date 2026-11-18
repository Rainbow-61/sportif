"""`GET /api/v1/training/plans/<id>/optimization` 与"数据分离"的回归。

背景（2026-10-10 改造）：
1. 以前 `apply_feedback_adjustment()` 会把 `plan.genetic_adjustment` **覆盖**成反馈解释，
   于是计划页的"基因优化"卡片显示的其实是反馈内容，与旁边的"训练反馈调整"卡片重复。
   现在 `genetic_adjustment` 只在计划生成时写入、之后不可变；
2. 训练计划页与基因页改为共用 `/optimization`：来源、最后微调时间与原因、参数变化、
   安全项、以及每条规则的证据强度与 PMID。

这些用例锁住上述契约（含"反馈规则不得出现在基因基线里"这条关键回归）。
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
    TrainingSession,
)
from training_plan_service import apply_feedback_adjustment, generate_plan  # noqa: E402

GENOTYPES = {'COL1A1': 'GT', 'COL5A1': 'TT', 'ACTN3': 'CC', 'LMNA': 'CC'}


def _seed_report(db, user_id):
    user_uuid = UUID(str(user_id))
    genetic_file = GeneticFile(
        id=uuid4(), user_id=user_uuid, file_type='vcf', original_filename='g.vcf.gz',
        file_size=1024, file_hash=uuid4().hex, sample_count=1, genome_version='GRCh38',
        status='completed', uploaded_at=datetime.utcnow(), storage_path='x',
    )
    db.add(genetic_file)
    db.flush()
    job = AnalysisJob(id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
                      analysis_type='sports_performance', status='completed',
                      started_at=datetime.utcnow(), completed_at=datetime.utcnow())
    db.add(job)
    db.flush()
    findings = [
        {'gene': gene, 'rsid': f'rs-{gene}', 'user_genotype': genotype,
         'status': 'detected', 'effect_applies': True, 'confidence_score': 0.94}
        for gene, genotype in GENOTYPES.items()
    ]
    db.add(DerivedReport(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
        analysis_job_id=job.id, report_type='sports_genetic_profile',
        report_version='2.0', summary=json.dumps({}), findings=json.dumps(findings, ensure_ascii=False),
        generated_at=datetime.utcnow(),
    ))
    db.commit()


@pytest.fixture
def plan_with_report(flask_app, user_factory):
    user_id = user_factory()
    _seed_report(flask_app.db, user_id)
    plan = generate_plan(session=flask_app.db, user_id=str(user_id), goal='增肌',
                         duration_weeks=2, available_days_per_week=3, fitness_level='中级')
    sessions = (flask_app.db.query(TrainingSession)
                .filter_by(training_plan_id=plan.id)
                .order_by(TrainingSession.session_date).all())
    return {'user_id': user_id, 'plan': plan, 'sessions': sessions}


def test_requires_auth(client, plan_with_report):
    response = client.get(f"/api/v1/training/plans/{plan_with_report['plan'].id}/optimization")
    assert response.status_code == 401


def test_unknown_plan_is_404(client, user_factory, auth_headers):
    response = client.get(f"/api/v1/training/plans/{uuid4()}/optimization",
                          headers=auth_headers(user_factory()))
    assert response.status_code == 404


def test_cannot_read_someone_elses_plan(client, plan_with_report, user_factory, auth_headers):
    response = client.get(
        f"/api/v1/training/plans/{plan_with_report['plan'].id}/optimization",
        headers=auth_headers(user_factory()),
    )
    assert response.status_code == 404


def test_genetic_origin_payload(client, plan_with_report, auth_headers):
    """只有基因优化时：来源是 genetic、没有 last_fine_tune、科学依据带位点与 PMID。"""
    response = client.get(
        f"/api/v1/training/plans/{plan_with_report['plan'].id}/optimization",
        headers=auth_headers(plan_with_report['user_id']),
    )
    assert response.status_code == 200, response.get_json()
    data = response.get_json()['data']

    assert data['last_fine_tune'] is None
    assert data['rules_version']
    assert data['generated_at'].endswith('Z'), '时间必须带 Z，否则前端按本地时区算"多久之前"会错'

    origins = {origin['source']: origin for origin in data['origins']}
    assert 'genetic' in origins and 'feedback' not in origins
    assert origins['genetic']['rule_count'] >= 1

    # 参数带展示值
    assert set(data['current_parameters_display']) >= {
        'aerobic_ratio', 'strength_ratio', 'intensity_modifier',
        'volume_modifier', 'rest_days_per_week',
    }
    assert data['current_parameters_display']['aerobic_ratio'].endswith('%')

    assert data['science'], '应给出命中的科学依据'
    for item in data['science']:
        assert item['rule_id'] and item['rule_name'] and item['layer_label']
        assert item['effects'], '每条规则都要说明改了什么'

    # 心脏风险规则（LMNA CC）应带位点、证据强度与 PMID
    cardiac = [item for item in data['science'] if item['gene'] == 'LMNA']
    assert cardiac, 'LMNA 命中规则应出现在科学依据里'
    assert cardiac[0]['your_genotype'] == 'CC'
    assert cardiac[0]['genotype_matched'] is True
    assert cardiac[0]['rsid']
    assert cardiac[0]['evidence_strength']
    assert cardiac[0]['references'], '应带 PMID 便于基因页展示'


def test_feedback_origin_and_changes(client, flask_app, plan_with_report, auth_headers):
    """练后反馈微调后：last_fine_tune 有中文原因、信号与前后变化；安全项优先取反馈。"""
    user_id = plan_with_report['user_id']
    plan = plan_with_report['plan']

    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=7, soreness_level=4,
                        pain_presence=True, pain_level=5, completion_rate=70,
                        subjective_feedback='睡得不好，练完膝盖有点疼')

    result = apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)
    assert result['applied'] is True

    response = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                          headers=auth_headers(user_id))
    data = response.get_json()['data']

    fine_tune = data['last_fine_tune']
    assert fine_tune is not None
    assert fine_tune['reason'] == '第 1 周练后反馈', '原因必须中文化'
    assert fine_tune['reason_code'] == 'week_1_feedback'
    assert fine_tune['at'].endswith('Z')
    assert fine_tune['rule_count'] >= 1
    assert fine_tune['rules'], '应带上本次命中的规则'

    signals = ' '.join(fine_tune['signals'])
    assert '疲劳' in signals and '睡眠' in signals

    assert data['changes'], '应给出参数前后变化'
    for change in data['changes']:
        assert change['label'] and change['from_display'] and change['to_display']

    joined = ' '.join(fine_tune['signals'])
    assert '睡眠差' in joined

    # 两个来源并存
    sources = [origin['source'] for origin in data['origins']]
    assert sources == ['genetic', 'feedback']

    # 安全项来自最近一次反馈
    assert data['safety']['source'] == 'feedback'
    if data['safety']['restrictions']:
        assert data['safety']['restrictions'][0]['label']


def test_genetic_adjustment_stays_genetic_only(client, flask_app, plan_with_report, auth_headers):
    """★ 关键回归：反馈调整不得污染 `plan.genetic_adjustment`（数据分离）。"""
    user_id = plan_with_report['user_id']
    plan = plan_with_report['plan']

    before = dict(plan.genetic_adjustment or {})
    before_rules = [item['id'] for item in before.get('triggered_rules', [])]
    assert before_rules and not any(rule.startswith('fb_') for rule in before_rules)

    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=8, soreness_level=5,
                        pain_presence=True, pain_level=6, completion_rate=60,
                        subjective_feedback='很累，睡不好')
    apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)

    flask_app.db.expire_all()
    refreshed = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                           headers=auth_headers(user_id)).get_json()['data']
    genetic_origin = [o for o in refreshed['origins'] if o['source'] == 'genetic'][0]
    genetic_rules = [item['id'] for item in genetic_origin['rules']]

    assert genetic_rules == before_rules, '基因基线不应被反馈调整改写'
    assert not any(rule.startswith('fb_') for rule in genetic_rules), \
        '反馈规则只能出现在 feedback 来源里'

    # 计划页的基因卡片仍读 genetic_adjustment：确认它没被覆盖成反馈解释
    plan_payload = client.get(f"/api/v1/training/plans/{plan.id}",
                              headers=auth_headers(user_id)).get_json()['data']
    genetic_optimization = (plan_payload.get('plan') or {}).get('genetic_optimization') or {}
    assert genetic_optimization.get('rules_version')
    assert not any(rule['id'].startswith('fb_')
                   for rule in genetic_optimization.get('triggered_rules', []))


def _strip_baseline_snapshot(db, plan):
    """模拟"改造前生成的老计划"：把 ``baseline_parameters`` 从快照里抹掉。

    必须是"取出 dict → 改 → 整体赋回"：JSON 列不会追踪原地修改。
    """
    metadata = dict(plan.genetic_adjustment or {})
    metadata.pop('baseline_parameters', None)
    plan.genetic_adjustment = metadata
    db.commit()


def test_genetic_baseline_snapshot_is_recorded_at_generation(client, plan_with_report, auth_headers):
    """生成时必须把基因基线数值钉进 `genetic_adjustment`。

    否则反馈调整按设计覆盖 `plan.*` 之后，"基因当初把强度设成多少"就永久查不到了。
    """
    plan = plan_with_report['plan']
    baseline = (plan.genetic_adjustment or {}).get('baseline_parameters')

    assert baseline, '生成时应写入 baseline_parameters 数值快照'
    assert set(baseline) == {
        'aerobic_ratio', 'strength_ratio', 'rest_days_per_week',
        'intensity_modifier', 'volume_modifier',
    }
    assert all(value is not None for value in baseline.values())

    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(plan_with_report['user_id'])).get_json()['data']

    # 刚生成、还没反馈 → 基线与当前值必然相等
    assert data['genetic_baseline_parameters'] == baseline
    assert data['genetic_baseline_parameters'] == data['current_parameters']
    assert data['genetic_baseline_parameters_display']['aerobic_ratio'].endswith('%')


def test_baseline_is_frozen_while_current_values_move(client, flask_app, plan_with_report,
                                                      auth_headers):
    """★ 核心契约：反馈调整可以改当前值，但**不得**改基因基线。

    这条同时证明"分离"是真的：两个数值确实被拉开了，而以前只有当前值可查。
    """
    plan = plan_with_report['plan']
    user_id = plan_with_report['user_id']
    baseline_before = dict((plan.genetic_adjustment or {})['baseline_parameters'])

    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=8, soreness_level=5,
                        pain_presence=True, pain_level=6, completion_rate=60,
                        subjective_feedback='很累，睡不好')
    apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)

    flask_app.db.expire_all()
    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(user_id)).get_json()['data']

    assert data['genetic_baseline_parameters'] == baseline_before, '基因基线被反馈改写了'
    assert data['current_parameters']['volume_modifier'] <= baseline_before['volume_modifier'], \
        '反馈应当真的下调当前训练量（否则这条测试证明不了"分离"）'
    assert data['current_parameters'] != data['genetic_baseline_parameters'], \
        '反馈调整后当前值必须已经和基因基线不同'


def test_plans_endpoint_separates_current_from_baseline(client, flask_app, plan_with_report,
                                                       auth_headers):
    """`GET /plans/<id>` 的扁平数值是**当前生效值**，基线在 baseline_parameters 里。"""
    plan = plan_with_report['plan']
    user_id = plan_with_report['user_id']

    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=8, soreness_level=5,
                        pain_presence=True, pain_level=6, completion_rate=60,
                        subjective_feedback='很累，睡不好')
    apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)

    flask_app.db.expire_all()
    payload = client.get(f"/api/v1/training/plans/{plan.id}",
                         headers=auth_headers(user_id)).get_json()['data']
    genetic = payload['plan']['genetic_optimization']
    baseline = genetic['baseline_parameters']
    assert baseline, '基线必须随计划详情一起返回'

    # 扁平字段跟的是当前生效值（反馈之后的），不是基线
    assert genetic['volume_modifier'] == plan.volume_modifier
    assert genetic['volume_modifier'] != baseline['volume_modifier']


def test_legacy_plan_without_snapshot_falls_back_only_when_nothing_changed(
        client, flask_app, plan_with_report, auth_headers):
    """老计划没有快照时的两条路径：没调整过 → 当前值即基线；调整过 → None（不伪造）。"""
    plan = plan_with_report['plan']
    user_id = plan_with_report['user_id']
    _strip_baseline_snapshot(flask_app.db, plan)

    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(user_id)).get_json()['data']
    assert data['genetic_baseline_parameters'] == data['current_parameters'], \
        '没有任何调整日志 ⇒ plan.* 自生成后未被改过 ⇒ 当前值就是基线'

    # 一旦发生过调整，快照缺失时不能猜，必须返回 None
    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=8, soreness_level=5,
                        pain_presence=True, pain_level=6, completion_rate=60,
                        subjective_feedback='很累，睡不好')
    apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)

    flask_app.db.expire_all()
    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(user_id)).get_json()['data']
    assert data['genetic_baseline_parameters'] is None
    assert data['genetic_baseline_parameters_display'] is None


def test_feedback_conditions_are_human_readable(client, flask_app, plan_with_report, auth_headers):
    """反馈类规则要能说明"为什么命中"（如 周均疲劳 ≥ 5）。"""
    user_id = plan_with_report['user_id']
    plan = plan_with_report['plan']

    from training_session_service import submit_feedback
    for session in plan_with_report['sessions'][:2]:
        submit_feedback(flask_app.db, str(session.id), fatigue_level=6, soreness_level=3,
                        pain_presence=False, pain_level=0, completion_rate=80,
                        subjective_feedback=None)
    apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)

    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(user_id)).get_json()['data']
    feedback_science = [item for item in data['science'] if item['layer'] == 'feedback']
    assert feedback_science, '反馈类规则应进入科学依据'
    displays = [
        condition['display']
        for item in feedback_science
        for condition in item['feedback_conditions_display']
    ]
    assert any('疲劳' in text for text in displays), displays


def test_multi_gene_rule_reports_the_gene_that_actually_matched(
        client, flask_app, user_factory, auth_headers):
    """★ 多基因 or_logic 规则（bias_006：FTO 或 PPARG）必须标出真正命中的基因。

    以前 `science[].gene` 恒等于触发列表的第一个基因，于是"靠 PPARG 命中"的计划
    会在科学依据里显示成 FTO —— 张冠李戴。
    """
    user_id = user_factory()
    user_uuid = UUID(str(user_id))
    genetic_file = GeneticFile(
        id=uuid4(), user_id=user_uuid, file_type='vcf', original_filename='g.vcf.gz',
        file_size=1024, file_hash=uuid4().hex, sample_count=1, genome_version='GRCh38',
        status='completed', uploaded_at=datetime.utcnow(), storage_path='x',
    )
    flask_app.db.add(genetic_file)
    flask_app.db.flush()
    job = AnalysisJob(id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
                      analysis_type='sports_performance', status='completed',
                      started_at=datetime.utcnow(), completed_at=datetime.utcnow())
    flask_app.db.add(job)
    flask_app.db.flush()
    # FTO 是低风险 TT（不命中），PPARG 是 GG（命中）→ 规则应归因到 PPARG
    findings = [
        {'gene': 'FTO', 'rsid': 'rs1421085', 'user_genotype': 'TT', 'status': 'detected',
         'effect_applies': True, 'confidence_score': 0.95},
        {'gene': 'PPARG', 'rsid': 'rs1801282', 'user_genotype': 'GG', 'status': 'detected',
         'effect_applies': True, 'confidence_score': 0.95},
    ]
    flask_app.db.add(DerivedReport(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id, analysis_job_id=job.id,
        report_type='sports_genetic_profile', report_version='2.0',
        summary=json.dumps({}), findings=json.dumps(findings, ensure_ascii=False),
        generated_at=datetime.utcnow(),
    ))
    flask_app.db.commit()

    plan = generate_plan(session=flask_app.db, user_id=str(user_id), goal='减脂',
                         duration_weeks=2, available_days_per_week=3, fitness_level='中级')

    data = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                      headers=auth_headers(user_id)).get_json()['data']
    science = {item['rule_id']: item for item in data['science']}
    assert 'bias_006' in science, f"bias_006 未命中：{list(science)}"

    rule = science['bias_006']
    assert rule['matched_gene'] == 'PPARG', '应归因到真正命中的基因'
    assert rule['gene'] == 'PPARG', '展示用主基因应是命中基因'
    assert rule['your_genotype'] == 'GG'
    assert rule['genotype_matched'] is True
    assert set(rule['genes']) == {'FTO', 'PPARG'}, '仍要列出规则涉及的全部基因'
    matches = {item['gene']: item for item in rule['gene_matches']}
    assert matches['FTO']['matched'] is False
    assert matches['FTO']['your_genotype'] == 'TT'
    assert matches['PPARG']['matched'] is True


def test_feedback_adjustment_rewrites_unfinished_sessions(flask_app, plan_with_report):
    """★ 第三层缺口：反馈调整必须把新参数**物化到未完成的会话**上。

    只改 `plan.*` 是不够的 —— 用户在计划页与训练页看到的组数/次数读的是
    `training_sessions.exercises`，不重算就会出现"卡片说训练量 0.70、
    动作列表还是按旧值算的"，那条反馈等于没发生。
    已完成的会话是历史记录，一个字都不许改。
    """
    plan = plan_with_report['plan']
    sessions = plan_with_report['sessions']

    # 先快照（必须在调整之前：之后 ORM 对象会被刷新，比对就变成自己跟自己比）
    before = {str(row.id): [dict(item) for item in row.exercises] for row in sessions}

    done = sessions[0]
    done.completed = True
    flask_app.db.commit()

    # 只对这条已完成会话提交反馈：submit_feedback 会把对应会话标记为完成，
    # 对别的会话提交会顺带改变"谁还没完成"，让断言变得不必要地绕。
    from training_session_service import submit_feedback
    submit_feedback(flask_app.db, str(done.id), fatigue_level=8, soreness_level=5,
                    pain_presence=True, pain_level=6, completion_rate=60,
                    subjective_feedback='很累，睡不好')

    result = apply_feedback_adjustment(flask_app.db, str(plan.id), use_llm_explanation=False)
    flask_app.db.expire_all()

    assert result['rewrite_skipped_reason'] is None, \
        '带 generation_inputs 的计划不该走"跳过重算"分支'
    assert result['sessions_rewritten'] == len(sessions) - 1, \
        '只有未完成的会话该被重算'
    assert result['sessions_rewritten'] > 0

    refreshed = {str(row.id): [dict(item) for item in row.exercises]
                 for row in (flask_app.db.query(TrainingSession)
                             .filter_by(training_plan_id=plan.id).all())}

    assert refreshed[str(done.id)] == before[str(done.id)], '已完成的会话被改写了'
    changed = [
        sid for sid in before
        if sid != str(done.id) and refreshed[sid] != before[sid]
    ]
    assert changed, '未完成会话的内容没有随参数变化（要修的正是这个）'
