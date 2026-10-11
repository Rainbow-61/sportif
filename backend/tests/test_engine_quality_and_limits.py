"""引擎的质量门控、安全边界与冲突记录。

这些用例锁住 2026-10-10 的四个修复：
1. 规则不得使用"报告已拒绝解读/低置信度/影响不适用"的位点；
2. ``Config.MAX_*`` 必须真正夹紧（曾经只有定义没有调用点）；
3. 占比规则互相覆盖时必须记录冲突（曾经静默覆盖，训练目标被架空）；
4. 新增心脏风险规则（LMNA/KCNQ1）必须限强度并要求医学评估。
"""

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from training_recommendation.config import Config  # noqa: E402
from training_recommendation.engine import TrainingRecommendationEngine  # noqa: E402


@pytest.fixture(scope="module")
def engine():
    return TrainingRecommendationEngine()


def finding(gene, genotype, **overrides):
    """报告里的 findings 形态（默认是"直接检出且可信"）。"""
    data = {
        'gene': gene,
        'rsid': f'rs-{gene}',
        'user_genotype': genotype,
        'status': 'detected',
        'effect_applies': True,
        'confidence_score': 0.9,
    }
    data.update(overrides)
    return data


def run(engine, findings, goal='增肌', **kwargs):
    return engine.generate_recommendations(
        genetic_profile={'category_scores': {}, 'snp_details': findings},
        training_goal=goal,
        **kwargs,
    )


# ------------------------------------------------------------------ 质量门控

@pytest.mark.parametrize("override,label", [
    ({'status': 'panel_mismatch'}, '面板不一致（已拒绝解读）'),
    ({'status': 'error'}, '分析出错'),
    ({'status': 'not_called'}, '未检出'),
    ({'effect_applies': False}, '影响不适用于该基因型'),
    ({'confidence_score': Config.MIN_CONFIDENCE_FOR_RULES - 0.01}, '置信度低于阈值'),
])
def test_low_quality_loci_never_influence_the_plan(engine, override, label):
    result = run(engine, [finding('COL1A1', 'GT', **override)])

    assert result['triggered_rules'] == [], f"{label} 的位点不应触发任何规则"
    assert result['intensity_modifier'] == pytest.approx(1.0)
    assert result['quality_gate']['blocked'], "被拦截的位点必须在 quality_gate 里可见"
    assert result['quality_gate']['blocked'][0]['gene'] == 'COL1A1'


def test_usable_locus_still_triggers(engine):
    result = run(engine, [finding('COL1A1', 'GT')])

    assert [rule['id'] for rule in result['triggered_rules']] == ['safety_001']
    assert result['intensity_modifier'] == pytest.approx(0.8)
    assert result['quality_gate']['blocked'] == []


def test_missing_quality_fields_are_tolerated(engine):
    """最小输入（只有 gene/user_genotype）仍要能用——老调用方与单测依赖这一点。"""
    result = run(engine, [{'gene': 'COL1A1', 'user_genotype': 'GT'}])

    assert [rule['id'] for rule in result['triggered_rules']] == ['safety_001']


def test_quality_gate_reports_blocked_details(engine):
    result = run(engine, [
        finding('COL1A1', 'GT', status='panel_mismatch'),
        finding('MMP3', 'TT', confidence_score=0.1),
        finding('SOD2', 'TT'),
    ])

    blocked = {item['gene']: item['reason'] for item in result['quality_gate']['blocked']}
    assert set(blocked) == {'COL1A1', 'MMP3'}
    assert 'panel_mismatch' in blocked['COL1A1']
    assert '置信度' in blocked['MMP3']
    # 通过门控的位点仍然参与推理（SOD2 TT 单独不足以触发规则）
    assert result['quality_gate']['usable_genes'] == 1


# ------------------------------------------------------------------ 安全边界

def test_cumulative_intensity_reduction_is_floored(engine):
    """多条降强度规则连乘后不得低于 1 - MAX_INTENSITY_REDUCTION。"""
    findings = [
        finding('COL1A1', 'GT'),   # -20%
        finding('COL5A1', 'TT'),   # -15%
        finding('GDF5', 'TT'),     # -10%
    ]
    result = run(engine, findings)

    assert result['intensity_modifier'] == pytest.approx(1 - Config.MAX_INTENSITY_REDUCTION)
    clamped = {item['field'] for item in result['clamps_applied']}
    assert 'intensity_modifier' in clamped


def test_volume_reduction_is_floored(engine):
    findings = [
        finding('SOD2', 'TT'),   # safety_003: 量 -15%
        finding('MMP3', 'TT'),   # safety_004: 量 -10%
        finding('IL6', 'GG'),    # safety_003/recovery_002
    ]
    result = run(engine, findings)

    assert result['volume_modifier'] >= 1 - Config.MAX_VOLUME_REDUCTION - 1e-6
    assert result['volume_modifier'] <= 1.0


def test_aerobic_ratio_stays_within_bounds(engine):
    """占比规则一路叠加也必须在 [MIN, MAX] 区间内，且两者互补。"""
    findings = [
        finding('ACTN3', 'TT'),
        finding('ACE', 'II'),
        finding('FTO', 'CC'),
        finding('PPARG', 'GG'),
        finding('PPARGC1A', 'AA'),
        finding('PPARA', 'GG'),
    ]
    result = run(engine, findings)

    assert Config.MIN_AEROBIC_RATIO <= result['aerobic_ratio'] <= Config.MAX_AEROBIC_RATIO
    assert result['aerobic_ratio'] + result['strength_ratio'] == pytest.approx(1.0)


def test_rest_days_never_exceed_limit(engine):
    findings = [
        finding('SOD2', 'TT'),
        finding('IL6', 'GG'),
        finding('TNF', 'AA'),
    ]
    result = run(engine, findings)

    assert result['rest_days'] <= Config.MAX_REST_DAYS


def test_weekly_increase_is_capped_with_baseline(engine):
    """恢复良好时每周递增受 MAX_WEEKLY_* 限制（渐进式超负荷的安全边界）。"""
    profile = {
        'avg_fatigue': 2, 'avg_soreness': 2, 'avg_completion_rate': 98,
        'pain_sessions': 0, 'max_pain': 0, 'feedback_count': 3,
        'red_flags': [], 'sleep_quality': 'good',
    }
    baseline = {'intensity_modifier': 0.8, 'volume_modifier': 0.8,
                'aerobic_ratio': 0.4, 'strength_ratio': 0.6, 'rest_days': 2}

    result = run(engine, [], feedback_profile=profile, baseline=baseline)

    assert result['intensity_modifier'] == pytest.approx(
        0.8 + Config.MAX_WEEKLY_INTENSITY_INCREASE
    )
    assert result['volume_modifier'] == pytest.approx(
        0.8 + Config.MAX_WEEKLY_VOLUME_INCREASE
    )


def test_modifiers_never_exceed_baseline_one(engine):
    """没有任何降量规则时强度/训练量不高于 1.0。"""
    profile = {
        'avg_fatigue': 1, 'avg_soreness': 1, 'avg_completion_rate': 100,
        'pain_sessions': 0, 'max_pain': 0, 'feedback_count': 3,
        'red_flags': [], 'sleep_quality': 'good',
    }
    result = run(engine, [], feedback_profile=profile)

    assert result['intensity_modifier'] <= 1.0
    assert result['volume_modifier'] <= 1.0


# ------------------------------------------------------------------ 冲突记录

def test_ratio_overwrite_is_recorded_as_conflict(engine):
    """多条占比规则命中时必须记录冲突，而不是静默覆盖。"""
    findings = [
        finding('ACTN3', 'CC'),
        finding('ACE', 'DD'),
        finding('FTO', 'CC'),
    ]
    result = run(engine, findings)

    assert result['conflicts'], "占比互相覆盖必须记录 conflicts"
    fields = {item['field'] for item in result['conflicts']}
    assert fields <= {'aerobic_ratio', 'strength_ratio'}
    assert all(item['resolved_by'] for item in result['conflicts'])


# ---------------------------------------------------------------- 心脏风险

def test_lmna_homozygous_caps_intensity_and_requires_clearance(engine):
    result = run(engine, [finding('LMNA', 'CC')])

    assert 'safety_006' in [rule['id'] for rule in result['triggered_rules']]
    assert result['intensity_modifier'] <= Config.CARDIAC_INTENSITY_CAP
    assert result['requires_medical_clearance'] is True
    assert 'avoid_high_intensity' in result['training_restrictions']
    assert any(note['required'] for note in result['medical_notes'])


def test_kcnq1_homozygous_caps_intensity_and_restricts_vigorous_training(engine):
    result = run(engine, [finding('KCNQ1', 'AA')])

    assert 'safety_007' in [rule['id'] for rule in result['triggered_rules']]
    assert result['intensity_modifier'] <= Config.CARDIAC_INTENSITY_CAP
    assert result['requires_medical_clearance'] is True
    assert {'avoid_vigorous', 'avoid_solo_swimming'} <= set(result['training_restrictions'])


@pytest.mark.parametrize("gene,genotype", [('LMNA', 'CT'), ('KCNQ1', 'AG')])
def test_cardiac_carriers_get_caution_not_hard_block(engine, gene, genotype):
    result = run(engine, [finding(gene, genotype)])

    assert 'safety_008' in [rule['id'] for rule in result['triggered_rules']]
    assert result['intensity_modifier'] == pytest.approx(0.85)
    assert result['requires_medical_clearance'] is False   # 建议评估，不是硬性要求
    assert result['medical_notes'], "应给出评估建议"
    assert 'stop_if_symptoms' in result['training_restrictions']


def test_cardiac_risk_category_is_no_longer_zero_coverage(engine):
    """cardiac_risk 位点在报告里有结论，就必须对训练计划有约束。"""
    result = run(engine, [finding('LMNA', 'TT'), finding('KCNQ1', 'GG')])

    assert result['triggered_rules'] == [], "无风险基因型不应触发心脏规则"
    assert result['intensity_modifier'] == pytest.approx(1.0)
