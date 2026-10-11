"""训练会话完成 / 时长 / 反馈 的写入链路回归。

背景（2026-10-10 修的真实 bug）：`training-active.html` 结束时调用
`apiClient.completeTrainingSession()`，但这个方法**从未定义**、后端也**没有会话更新路由**，
异常又被 try/catch 吞掉 → `training_sessions.completed` 永远是 0、`duration_minutes` 永远 NULL，
于是计划页的"已完成 / 时长 / 进度"永远不动，而且反馈层拿不到任何数据。

这些用例锁住修复后的契约：
- `PATCH|PUT /training/sessions/<id>` 能写 completed / duration_minutes / exercises；
- 归属校验（别人的会话 403/404）、参数校验（时长越界 400）；
- `POST /sessions/<id>/feedback` 也能带上 duration_minutes（先反馈后补时长的路径）；
- 计划详情/会话列表随之反映 `status=completed`、`duration`。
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
from training_plan_service import generate_plan  # noqa: E402

#: 触发膝关节/肩关节/爆发力等规则的真实基因型组合（用于让计划带基因参数）
GENOTYPES = {
    'COL1A1': 'GT',
    'COL5A1': 'TT',
    'ACTN3': 'CC',
    'ACE': 'DD',
    'IL6': 'GG',
}


def _seed_report(db, user_id):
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
        {'gene': gene, 'rsid': f'rs-{gene}', 'user_genotype': genotype,
         'status': 'detected', 'effect_applies': True, 'confidence_score': 0.94}
        for gene, genotype in GENOTYPES.items()
    ]
    db.add(DerivedReport(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id,
        analysis_job_id=job.id, report_type='sports_genetic_profile',
        report_version='2.0', summary=json.dumps({}),
        findings=json.dumps(findings, ensure_ascii=False),
        generated_at=datetime.utcnow(),
    ))
    db.commit()


@pytest.fixture
def plan_with_sessions(flask_app, user_factory):
    """一个带基因参数、含 12 个会话的计划。"""
    user_id = user_factory()
    _seed_report(flask_app.db, user_id)
    plan = generate_plan(
        session=flask_app.db, user_id=str(user_id), goal='增肌',
        duration_weeks=4, available_days_per_week=3, fitness_level='中级',
    )
    sessions = (
        flask_app.db.query(TrainingSession)
        .filter_by(training_plan_id=plan.id)
        .order_by(TrainingSession.session_date)
        .all()
    )
    return {'user_id': user_id, 'plan': plan, 'sessions': sessions}


def _session_row(flask_app, session_id):
    flask_app.db.expire_all()
    return (
        flask_app.db.query(TrainingSession)
        .filter_by(id=UUID(str(session_id)))
        .one()
    )


def test_patch_marks_session_completed_with_duration(client, flask_app, plan_with_sessions, auth_headers):
    """核心修复：完成状态与时长必须真的写进库。"""
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][0]

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={'completed': True, 'duration_minutes': 47, 'exercises': session.exercises},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200, response.get_json()

    payload = response.get_json()['data']
    assert payload['status'] == 'completed'
    assert payload['duration'] == 47

    row = _session_row(flask_app, session.id)
    assert row.completed is True
    assert row.duration_minutes == 47
    assert row.updated_at is not None


def test_put_is_accepted_for_backwards_compatibility(client, flask_app, plan_with_sessions, auth_headers):
    """旧前端用的是 PUT（apiClient.updateTrainingSession），后端必须也接受。"""
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][1]

    response = client.put(
        f"/api/v1/training/sessions/{session.id}",
        json={'completed': True, 'duration_minutes': 30},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200
    assert _session_row(flask_app, session.id).duration_minutes == 30


def test_duration_alias_is_accepted(client, flask_app, plan_with_sessions, auth_headers):
    """前端历史上发送的是 `duration`；两种字段名都要能用。"""
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][2]

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={'completed': True, 'duration': 25},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 200
    assert _session_row(flask_app, session.id).duration_minutes == 25


@pytest.mark.parametrize("duration", [-5, 2000, "abc"])
def test_invalid_duration_is_rejected(client, flask_app, plan_with_sessions, auth_headers, duration):
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][0]

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={'completed': True, 'duration_minutes': duration},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 400
    assert _session_row(flask_app, session.id).duration_minutes is None


def test_cannot_update_someone_elses_session(client, flask_app, plan_with_sessions, user_factory, auth_headers):
    intruder = user_factory()
    session = plan_with_sessions['sessions'][0]

    response = client.patch(
        f"/api/v1/training/sessions/{session.id}",
        json={'completed': True, 'duration_minutes': 60},
        headers=auth_headers(intruder),
    )
    assert response.status_code == 404
    assert _session_row(flask_app, session.id).completed is False


def test_unknown_session_is_404(client, user_factory, auth_headers):
    response = client.patch(
        f"/api/v1/training/sessions/{uuid4()}",
        json={'completed': True}, headers=auth_headers(user_factory()),
    )
    assert response.status_code == 404


def test_sessions_list_and_plan_payload_reflect_completion(client, flask_app, plan_with_sessions, auth_headers):
    """计划页读的就是这两个接口：完成数/时长/进度必须随之变化。"""
    user_id = plan_with_sessions['user_id']
    plan = plan_with_sessions['plan']
    first, second = plan_with_sessions['sessions'][0], plan_with_sessions['sessions'][1]

    client.patch(f"/api/v1/training/sessions/{first.id}",
                 json={'completed': True, 'duration_minutes': 40}, headers=auth_headers(user_id))
    client.patch(f"/api/v1/training/sessions/{second.id}",
                 json={'completed': True, 'duration_minutes': 35}, headers=auth_headers(user_id))

    response = client.get(f"/api/v1/training/sessions?plan_id={plan.id}", headers=auth_headers(user_id))
    assert response.status_code == 200
    sessions = response.get_json()['data']

    completed = [s for s in sessions if s['status'] == 'completed']
    assert len(completed) == 2
    assert sum(s['duration'] for s in completed) == 75
    assert len(sessions) == 12, "进度分母仍是整个计划（产品决定）"

    detail = client.get(f"/api/v1/training/plans/{plan.id}", headers=auth_headers(user_id))
    assert detail.status_code == 200


def test_feedback_can_carry_duration(client, flask_app, plan_with_sessions, auth_headers):
    """先提交反馈、再补时长（或反馈里直接带时长）也要落库。"""
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][3]

    response = client.post(
        f"/api/v1/training/sessions/{session.id}/feedback",
        json={
            'fatigue_level': 6, 'soreness_level': 4, 'completion_rate': 75,
            'pain_presence': True, 'pain_level': 5,
            'subjective_feedback': '睡得不好，膝盖有点疼',
            'duration_minutes': 52,
        },
        headers=auth_headers(user_id),
    )
    assert response.status_code == 201, response.get_json()

    row = _session_row(flask_app, session.id)
    assert row.completed is True, "提交反馈也要算完成"
    assert row.duration_minutes == 52
    assert response.get_json()['data']['feedback_id']


def test_feedback_requires_completion_rate(client, flask_app, plan_with_sessions, auth_headers):
    """页面必须采集完成率——没有它后端会 400（旧页面正是漏了这一点）。"""
    user_id = plan_with_sessions['user_id']
    session = plan_with_sessions['sessions'][0]

    response = client.post(
        f"/api/v1/training/sessions/{session.id}/feedback",
        json={'fatigue_level': 6, 'soreness_level': 4},
        headers=auth_headers(user_id),
    )
    assert response.status_code == 400
    assert 'completion_rate' in response.get_json()['error']['message']
