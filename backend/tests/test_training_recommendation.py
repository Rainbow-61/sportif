"""训练推荐引擎测试脚本"""

import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from training_recommendation.engine import TrainingRecommendationEngine
from training_recommendation.explainer import GeneticExplainer


def test_engine_basic():
    """测试引擎基本功能"""
    print("=" * 80)
    print("🧪 测试 1: 引擎初始化")
    print("=" * 80)

    engine = TrainingRecommendationEngine()
    print(f"✅ 引擎初始化成功")
    print(f"   加载规则数: {len(engine.rules)}")
    print(f"   最高优先级: {engine.rules[0]['priority']}")
    print()


def test_knee_protection():
    """测试膝关节保护规则"""
    print("=" * 80)
    print("🧪 测试 2: 膝关节保护规则 (COL1A1 TT)")
    print("=" * 80)

    engine = TrainingRecommendationEngine()

    genetic_profile = {
        'snp_details': [
            {'gene': 'COL1A1', 'user_genotype': 'TT', 'rsid': 'rs1800012'}
        ]
    }

    result = engine.generate_recommendations(
        genetic_profile=genetic_profile,
        training_goal='增肌'
    )

    print(f"✅ 推荐生成成功")
    print(f"   强度系数: {result['intensity_modifier']:.2f} (应 < 1.0)")
    print(f"   动作替换: {len(result['exercise_substitutions'])} 个")
    print(f"   支持肌群: {len(result['support_exercises'])} 个")
    print(f"   触发规则: {len(result['triggered_rules'])} 条")

    for rule in result['triggered_rules']:
        print(f"      - {rule['name']} (优先级 {rule['priority']})")

    assert result['intensity_modifier'] < 1.0, "强度应该降低"
    assert len(result['exercise_substitutions']) > 0, "应该有动作替换"
    print()


def test_endurance_bias():
    """测试耐力倾向规则"""
    print("=" * 80)
    print("🧪 测试 3: 耐力倾向规则 (ACTN3 TT + ACE II)")
    print("=" * 80)

    engine = TrainingRecommendationEngine()

    genetic_profile = {
        'snp_details': [
            {'gene': 'ACTN3', 'user_genotype': 'TT', 'rsid': 'rs1815739'},
            {'gene': 'ACE', 'user_genotype': 'II', 'rsid': 'rs1799752'}
        ]
    }

    result = engine.generate_recommendations(
        genetic_profile=genetic_profile,
        training_goal='增肌'
    )

    print(f"✅ 推荐生成成功")
    print(f"   有氧占比: {result['aerobic_ratio']:.1%}")
    print(f"   力量占比: {result['strength_ratio']:.1%}")
    print(f"   触发规则: {len(result['triggered_rules'])} 条")

    for rule in result['triggered_rules']:
        print(f"      - {rule['name']} (优先级 {rule['priority']})")

    assert result['aerobic_ratio'] >= 0.55, "有氧占比应该提升"
    print()


def test_recovery():
    """测试恢复能力规则"""
    print("=" * 80)
    print("🧪 测试 4: 恢复能力差 (SOD2 TT)")
    print("=" * 80)

    engine = TrainingRecommendationEngine()

    genetic_profile = {
        'snp_details': [
            {'gene': 'SOD2', 'user_genotype': 'TT', 'rsid': 'rs4880'}
        ]
    }

    result = engine.generate_recommendations(
        genetic_profile=genetic_profile,
        training_goal='增肌'
    )

    print(f"✅ 推荐生成成功")
    print(f"   休息日: {result['rest_days']} 天/周")
    print(f"   训练量系数: {result['volume_modifier']:.2f}")
    print(f"   触发规则: {len(result['triggered_rules'])} 条")

    for rule in result['triggered_rules']:
        print(f"      - {rule['name']} (优先级 {rule['priority']})")

    assert result['rest_days'] >= 3, "休息日应该增加"
    print()


def test_no_genetic_data():
    """测试无基因数据的情况"""
    print("=" * 80)
    print("🧪 测试 5: 无基因数据")
    print("=" * 80)

    engine = TrainingRecommendationEngine()

    genetic_profile = {'snp_details': []}

    result = engine.generate_recommendations(
        genetic_profile=genetic_profile,
        training_goal='增肌'
    )

    print(f"✅ 推荐生成成功（使用默认值）")
    print(f"   有氧占比: {result['aerobic_ratio']:.1%}")
    print(f"   力量占比: {result['strength_ratio']:.1%}")
    print(f"   强度系数: {result['intensity_modifier']:.2f}")
    print(f"   触发规则: {len(result['triggered_rules'])} 条")

    assert result['aerobic_ratio'] == 0.3, "应该使用增肌的默认值"
    assert result['intensity_modifier'] == 1.0, "无调整时强度系数应为 1.0"
    print()


def test_explainer():
    """测试解释生成器"""
    print("=" * 80)
    print("🧪 测试 6: 解释生成器")
    print("=" * 80)

    engine = TrainingRecommendationEngine()
    explainer = GeneticExplainer()

    genetic_profile = {
        'snp_details': [
            {'gene': 'COL1A1', 'user_genotype': 'TT', 'rsid': 'rs1800012'},
            {'gene': 'ACTN3', 'user_genotype': 'TT', 'rsid': 'rs1815739'}
        ]
    }

    result = engine.generate_recommendations(
        genetic_profile=genetic_profile,
        training_goal='增肌'
    )

    # 获取触发的完整规则对象
    triggered_rule_objs = [
        r for r in engine.rules
        if r['id'] in [tr['id'] for tr in result['triggered_rules']]
    ]

    explanation = explainer.generate(
        triggered_rules=triggered_rule_objs,
        genetic_profile=genetic_profile
    )

    print(f"✅ 解释生成成功")
    print(f"   总结: {explanation['summary']}")
    print(f"   安全建议: {len(explanation['safety'])} 条")

    for i, safety in enumerate(explanation['safety'], 1):
        print(f"      {i}. {safety}")

    if explanation['training_bias']:
        print(f"   训练调整: {explanation['training_bias']}")

    if explanation['recovery']:
        print(f"   恢复建议: {explanation['recovery']}")

    assert 'summary' in explanation, "应该有总结"
    print()


def main():
    """运行所有测试"""
    print()
    print("╔" + "=" * 78 + "╗")
    print("║" + " " * 20 + "训练推荐引擎测试套件" + " " * 38 + "║")
    print("╚" + "=" * 78 + "╝")
    print()

    try:
        test_engine_basic()
        test_knee_protection()
        test_endurance_bias()
        test_recovery()
        test_no_genetic_data()
        test_explainer()

        print("=" * 80)
        print("✅ 所有测试通过！")
        print("=" * 80)
        print()

    except AssertionError as e:
        print(f"❌ 测试失败: {e}")
        return 1
    except Exception as e:
        print(f"❌ 错误: {e}")
        import traceback
        traceback.print_exc()
        return 1

    return 0


if __name__ == '__main__':
    sys.exit(main())
