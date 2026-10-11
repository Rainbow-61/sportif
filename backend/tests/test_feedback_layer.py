"""Layer 4 反馈层：反馈规则、文本信号解释器与安全闸门。

原则验证：**数值只由规则决定**，LLM（这里用桩件模拟）只提供信号；
即使模型返回垃圾，规则也会回退到关键词模式，且数值仍被夹紧。
"""

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from training_recommendation.config import Config, clamp_recommendations  # noqa: E402
from training_recommendation.engine import TrainingRecommendationEngine  # noqa: E402
from training_recommendation.interpreter import FeedbackInterpreter, merge_signals  # noqa: E402


@pytest.fixture(scope="module")
def engine():
    return TrainingRecommendationEngine()


def profile(**overrides):
    """健康的默认周（数值都在"正常"区间）。"""
    data = {
        'avg_fatigue': 2, 'avg_soreness': 2, 'avg_completion_rate': 95,
        'pain_sessions': 0, 'max_pain': 0, 'feedback_count': 3,
        'red_flags': [], 'sleep_quality': 'good', 'stress_level': None,
    }
    data.update(overrides)
    return data


def run(engine, feedback, baseline=None):
    return engine.generate_recommendations(
        genetic_profile={'category_scores': {}, 'snp_details': []},
        training_goal='增肌',
        feedback_profile=feedback,
        baseline=baseline,
    )


def ids(result):
    return [rule['id'] for rule in result['triggered_rules']]


# -------------------------------------------------------------- 反馈层安全规则

def test_high_pain_halts_and_requires_medical_clearance(engine):
    result = run(engine, profile(max_pain=9, pain_sessions=2))

    assert 'fb_safety_001' in ids(result)
    assert result['halt_recommended'] is True
    assert result['requires_medical_clearance'] is True
    assert result['intensity_modifier'] <= 0.7
    assert 'stop_if_pain' in result['training_restrictions']


def test_red_flag_symptoms_halt_training(engine):
    result = run(engine, profile(red_flags=['chest_pain']))

    assert 'fb_safety_002' in ids(result)
    assert result['halt_recommended'] is True
    assert result['requires_medical_clearance'] is True
    assert 'no_vigorous_until_cleared' in result['training_restrictions']


def test_high_fatigue_reduces_load(engine):
    result = run(engine, profile(avg_fatigue=6))

    assert 'fb_001' in ids(result)
    assert result['intensity_modifier'] < 1.0
    assert result['volume_modifier'] < 1.0
    assert result['rest_days'] >= 3


def test_high_soreness_reduces_volume(engine):
    result = run(engine, profile(avg_soreness=8))

    assert 'fb_002' in ids(result)
    assert result['volume_modifier'] < 1.0
    assert 'foam_rolling' in result['recovery_techniques']


def test_low_completion_reduces_volume_not_intensity(engine):
    result = run(engine, profile(avg_completion_rate=60))

    assert 'fb_003' in ids(result)
    assert result['volume_modifier'] < 1.0
    assert result['intensity_modifier'] == pytest.approx(1.0), "完成率低不该惩罚强度"
    assert result['notes'], "应给出'先保证练完'的提示"


def test_poor_sleep_suppresses_progression(engine):
    result = run(engine, profile(sleep_quality='poor'))

    assert 'fb_004' in ids(result)
    assert 'fb_005' not in ids(result), "睡眠差时不应触发递增"
    assert result['volume_modifier'] < 1.0


def test_good_recovery_is_the_only_path_to_progression(engine):
    result = run(engine, profile())
    assert 'fb_005' in ids(result)

    # 任一条件被破坏都不递增
    for broken in (
        {'avg_fatigue': 5}, {'avg_completion_rate': 80}, {'feedback_count': 1},
        {'pain_sessions': 1, 'max_pain': 3}, {'red_flags': ['palpitations']},
        {'sleep_quality': 'poor'},
    ):
        assert 'fb_005' not in ids(run(engine, profile(**broken))), broken


def test_feedback_layer_does_nothing_without_feedback(engine):
    result = run(engine, None)

    assert result['triggered_rules'] == []
    assert result['intensity_modifier'] == pytest.approx(1.0)


def test_feedback_progression_is_capped_by_weekly_limit(engine):
    baseline = {
        'intensity_modifier': 0.9, 'volume_modifier': 0.9,
        'aerobic_ratio': 0.5, 'strength_ratio': 0.5, 'rest_days': 2,
    }
    result = run(engine, profile(), baseline=baseline)

    assert result['intensity_modifier'] == pytest.approx(
        0.9 + Config.MAX_WEEKLY_INTENSITY_INCREASE
    )
    assert result['volume_modifier'] <= 0.9 + Config.MAX_WEEKLY_VOLUME_INCREASE


def test_load_reduction_and_progression_cannot_both_apply(engine):
    """疲劳高 + 完成率高：不得同时降量与加量，最终必须是降量。"""
    result = run(engine, profile(avg_fatigue=7))

    assert 'fb_001' in ids(result)
    assert 'fb_005' not in ids(result)
    assert result['intensity_modifier'] < 1.0


# ------------------------------------------------------------------ 解释器

def test_interpreter_keyword_fallback_detects_signals():
    interpreter = FeedbackInterpreter(use_llm=False)
    signals = interpreter.interpret('这周睡得不好，工作压力大，练完膝盖有点疼')

    assert signals['source'] == 'rules'
    assert signals['sleep_quality'] == 'poor'
    assert signals['stress_level'] == 'high'
    assert 'knee' in signals['pain_mentions']


@pytest.mark.parametrize("text,expected", [
    ('训练时胸口疼', 'chest_pain'),
    ('有点心悸，心跳很快', 'palpitations'),
    ('差点晕倒，眼前发黑', 'syncope'),
    ('喘不上气，呼吸困难', 'dyspnea'),
])
def test_interpreter_detects_red_flags(text, expected):
    signals = FeedbackInterpreter(use_llm=False).interpret(text)
    assert expected in signals['red_flags']


def test_interpreter_returns_empty_for_no_text():
    signals = FeedbackInterpreter(use_llm=False).interpret(None)

    assert signals['red_flags'] == []
    assert signals['sleep_quality'] is None
    assert signals['source'] == 'none'


def test_interpreter_validates_and_sanitizes_llm_output():
    """LLM 返回未知取值/垃圾字段时必须丢弃，并用关键词补齐红旗症状。"""
    interpreter = FeedbackInterpreter(use_llm=False)

    class FakeClient:
        class chat:  # noqa: N801 - 模拟 openai 结构
            class completions:  # noqa: N801
                @staticmethod
                def create(**_kwargs):
                    class Message:
                        content = ('{"sleep_quality":"terrible","stress_level":"high",'
                                   '"red_flags":["chest_pain","alien_invasion"],'
                                   '"pain_mentions":["knee"],"mood":"meh",'
                                   '"notes":"ok"}')

                    class Choice:
                        message = Message()

                    class Response:
                        choices = [Choice()]

                    return Response()

        def __init__(self):
            self.chat = FakeClient.chat()

    interpreter.client = FakeClient()
    interpreter.use_llm = True
    signals = interpreter.interpret('胸闷，睡不好')

    assert signals['source'] == 'llm'
    assert signals['sleep_quality'] == 'poor'          # 非法值丢弃后由关键词补上
    assert signals['stress_level'] == 'high'           # 合法值保留
    assert signals['red_flags'] == ['chest_pain']      # 白名单过滤 + 去重
    assert signals['mood'] is None                     # 非法 mood 丢弃
    assert signals['pain_mentions'] == ['knee']


def test_interpreter_falls_back_when_llm_raises():
    interpreter = FeedbackInterpreter(use_llm=False)

    class ExplodingClient:
        class chat:  # noqa: N801
            class completions:  # noqa: N801
                @staticmethod
                def create(**_kwargs):
                    raise RuntimeError('网络挂了')

        def __init__(self):
            self.chat = ExplodingClient.chat()

    interpreter.client = ExplodingClient()
    interpreter.use_llm = True
    signals = interpreter.interpret('胸口疼')

    assert signals['source'] == 'rules'
    assert 'chest_pain' in signals['red_flags']


def test_merge_signals_takes_worst_case_and_unions_flags():
    merged = merge_signals([
        {'sleep_quality': 'good', 'stress_level': 'low', 'red_flags': [],
         'pain_mentions': ['knee'], 'notes': 'a', 'source': 'rules'},
        {'sleep_quality': 'poor', 'stress_level': 'high', 'red_flags': ['chest_pain'],
         'pain_mentions': [], 'notes': 'b', 'source': 'llm'},
    ])

    assert merged['sleep_quality'] == 'poor'
    assert merged['stress_level'] == 'high'
    assert merged['red_flags'] == ['chest_pain']
    assert merged['pain_mentions'] == ['knee']
    assert merged['source'] == 'llm'


# ------------------------------------------------------ 夹紧函数自身的契约

def test_clamp_is_the_single_place_that_limits_numbers():
    recommendations = {
        'intensity_modifier': 0.2,
        'volume_modifier': 0.1,
        'aerobic_ratio': 0.95,
        'strength_ratio': 1.0,
        'rest_days': 9,
    }
    clamp_recommendations(recommendations)

    assert recommendations['intensity_modifier'] == pytest.approx(
        1 - Config.MAX_INTENSITY_REDUCTION
    )
    assert recommendations['volume_modifier'] == pytest.approx(
        1 - Config.MAX_VOLUME_REDUCTION
    )
    assert recommendations['aerobic_ratio'] <= Config.MAX_AEROBIC_RATIO
    assert recommendations['rest_days'] <= Config.MAX_REST_DAYS
    assert recommendations['aerobic_ratio'] + recommendations['strength_ratio'] == pytest.approx(1.0)
    assert recommendations['clamps_applied']
