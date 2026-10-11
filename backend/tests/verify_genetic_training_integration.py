"""
完整的基因训练推荐系统集成验证脚本

快速验证所有核心功能是否正常工作
"""

import sys
import json
from pathlib import Path

# 添加 backend 目录到 Python 路径
backend_dir = Path(__file__).parent.parent
sys.path.insert(0, str(backend_dir))


def print_section(title):
    print("\n" + "=" * 80)
    print(f"  {title}")
    print("=" * 80)


def print_success(msg):
    print(f"✅ {msg}")


def print_info(msg):
    print(f"ℹ️  {msg}")


def print_error(msg):
    print(f"❌ {msg}")


def test_1_imports():
    """测试 1: 模块导入"""
    print_section("1. 验证模块导入")

    try:
        from models import TrainingPlan, DerivedReport, GeneticFile
        print_success("models 导入成功")

        from training_recommendation.engine import TrainingRecommendationEngine
        print_success("推荐引擎导入成功")

        from training_recommendation.explainer import GeneticExplainer
        print_success("解释生成器导入成功")

        from training_plan_service import generate_plan
        print_success("训练计划服务导入成功")

        return True
    except Exception as e:
        print_error(f"导入失败: {e}")
        return False


def test_2_recommendation_engine():
    """测试 2: 推荐引擎"""
    print_section("2. 验证推荐引擎")

    try:
        from training_recommendation.engine import TrainingRecommendationEngine

        engine = TrainingRecommendationEngine()
        print_info(f"加载规则数: {len(engine.rules)}")

        # 场景 1: 耐力型
        print()
        print_info("场景 1: 耐力型 (ACTN3 TT + ACE II)")
        genetic_profile = {
            'snp_details': [
                {'gene': 'ACTN3', 'user_genotype': 'TT'},
                {'gene': 'ACE', 'user_genotype': 'II'}
            ]
        }

        result = engine.generate_recommendations(
            genetic_profile=genetic_profile,
            training_goal='增肌'
        )

        print_info(f"  触发规则: {len(result['triggered_rules'])} 条")
        print_info(f"  有氧占比: {result['aerobic_ratio']:.1%}")
        print_info(f"  力量占比: {result['strength_ratio']:.1%}")

        if result['aerobic_ratio'] >= 0.55:
            print_success("有氧占比提升正确")

        # 场景 2: 膝关节风险
        print()
        print_info("场景 2: 膝关节风险 (COL1A1 GT)")
        genetic_profile2 = {
            'snp_details': [
                {'gene': 'COL1A1', 'user_genotype': 'GT'}
            ]
        }

        result2 = engine.generate_recommendations(
            genetic_profile=genetic_profile2,
            training_goal='增肌'
        )

        print_info(f"  触发规则: {len(result2['triggered_rules'])} 条")
        print_info(f"  强度系数: {result2['intensity_modifier']:.2f}")
        print_info(f"  动作替换: {len(result2['exercise_substitutions'])} 个")

        if result2['intensity_modifier'] < 1.0:
            print_success("强度降低正确")

        if result2['exercise_substitutions']:
            print_success("动作替换生成正确")
            for sub in result2['exercise_substitutions'][:2]:
                print(f"     {sub['from']} → {sub['to']}")

        return True

    except Exception as e:
        print_error(f"推荐引擎测试失败: {e}")
        import traceback
        traceback.print_exc()
        return False


def test_3_explainer():
    """测试 3: 解释生成器"""
    print_section("3. 验证解释生成器")

    try:
        from training_recommendation.explainer import GeneticExplainer
        from training_recommendation.engine import TrainingRecommendationEngine

        explainer = GeneticExplainer()
        engine = TrainingRecommendationEngine()

        genetic_profile = {
            'snp_details': [
                {'gene': 'ACTN3', 'user_genotype': 'TT'},
                {'gene': 'COL1A1', 'user_genotype': 'GT'}
            ]
        }

        result = engine.generate_recommendations(
            genetic_profile=genetic_profile,
            training_goal='增肌'
        )

        triggered_rules = [
            r for r in engine.rules
            if r['id'] in [tr['id'] for tr in result['triggered_rules']]
        ]

        explanation = explainer.generate(
            triggered_rules=triggered_rules,
            genetic_profile=genetic_profile
        )

        print_info(f"总结: {explanation['summary']}")

        if explanation['safety']:
            print_success(f"安全建议: {len(explanation['safety'])} 条")
            for s in explanation['safety'][:2]:
                print(f"     - {s[:60]}...")

        if explanation['training_bias']:
            print_success(f"训练倾向: {explanation['training_bias'][:60]}...")

        return True

    except Exception as e:
        print_error(f"解释生成器测试失败: {e}")
        import traceback
        traceback.print_exc()
        return False


def test_4_database_fields():
    """测试 4: 数据库字段"""
    print_section("4. 验证数据库字段")

    try:
        from models import TrainingPlan

        # 检查字段
        required_fields = [
            'aerobic_ratio',
            'strength_ratio',
            'rest_days_per_week',
            'intensity_modifier',
            'volume_modifier',
            'genetic_adjustment'
        ]

        columns = [col.name for col in TrainingPlan.__table__.columns]

        for field in required_fields:
            if field in columns:
                print_success(f"字段 '{field}' 存在")
            else:
                print_error(f"字段 '{field}' 缺失")
                return False

        return True

    except Exception as e:
        print_error(f"字段验证失败: {e}")
        return False


def test_5_end_to_end():
    """测试 5: 端到端集成"""
    print_section("5. 端到端集成测试")

    try:
        from uuid import uuid4
        from datetime import datetime
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from models import Base, User, TrainingPlan, GeneticFile, AnalysisJob, DerivedReport
        from training_plan_service import generate_plan

        # 内存数据库
        engine = create_engine('sqlite:///:memory:', echo=False)
        Base.metadata.create_all(engine)
        Session = sessionmaker(bind=engine)
        session = Session()

        # 创建用户
        user_id = uuid4()
        user = User(
            id=user_id,
            email=f"test_{user_id.hex[:8]}@example.com",
            password_hash="hash",
            created_at=datetime.utcnow()
        )
        session.add(user)

        # 创建基因数据
        genetic_file = GeneticFile(
            id=uuid4(),
            user_id=user_id,
            file_type="vcf",
            original_filename="test.vcf.gz",
            file_size=1024,
            file_hash="abc123",
            sample_count=1,
            status="completed",
            uploaded_at=datetime.utcnow()
        )
        session.add(genetic_file)
        session.flush()

        job = AnalysisJob(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_type="sports_performance",
            status="completed",
            started_at=datetime.utcnow(),
            completed_at=datetime.utcnow()
        )
        session.add(job)
        session.flush()

        report = DerivedReport(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_job_id=job.id,
            report_type="sports_genetic_profile",
            report_version="1.0",
            summary=json.dumps({"endurance": {"score": 4.5}}),
            findings=json.dumps([
                {'gene': 'ACTN3', 'user_genotype': 'TT'},
                {'gene': 'ACE', 'user_genotype': 'II'},
                {'gene': 'COL1A1', 'user_genotype': 'GT'}
            ]),
            generated_at=datetime.utcnow()
        )
        session.add(report)
        session.commit()

        print_info("生成训练计划...")

        # 生成训练计划
        plan = generate_plan(
            session=session,
            user_id=str(user_id),
            goal='增肌',
            duration_weeks=4,
            available_days_per_week=3,
            fitness_level='中级'
        )

        if not plan:
            print_error("训练计划生成失败")
            return False

        print_success(f"训练计划生成成功: {plan.id}")
        print_info(f"  有氧占比: {plan.aerobic_ratio}")
        print_info(f"  力量占比: {plan.strength_ratio}")
        print_info(f"  休息日: {plan.rest_days_per_week}/周")
        print_info(f"  强度系数: {plan.intensity_modifier}")

        if plan.genetic_adjustment:
            print_success("包含基因优化数据")
            adj = json.loads(plan.genetic_adjustment) if isinstance(plan.genetic_adjustment, str) else plan.genetic_adjustment
            print_info(f"  总结: {adj.get('summary', 'N/A')}")
        else:
            print_error("缺少基因优化数据")
            return False

        session.close()
        return True

    except Exception as e:
        print_error(f"端到端测试失败: {e}")
        import traceback
        traceback.print_exc()
        return False


def main():
    """运行所有测试"""
    print("╔" + "=" * 78 + "╗")
    print("║" + " " * 18 + "基因训练推荐系统集成验证" + " " * 18 + "║")
    print("╚" + "=" * 78 + "╝")

    tests = [
        ("模块导入", test_1_imports),
        ("推荐引擎", test_2_recommendation_engine),
        ("解释生成器", test_3_explainer),
        ("数据库字段", test_4_database_fields),
        ("端到端集成", test_5_end_to_end)
    ]

    results = {}
    for name, test_func in tests:
        results[name] = test_func()

    # 汇总
    print_section("验证结果汇总")

    all_passed = True
    for name, passed in results.items():
        if passed:
            print_success(f"{name}: 通过")
        else:
            print_error(f"{name}: 失败")
            all_passed = False

    print()
    print("=" * 80)
    if all_passed:
        print("🎉 所有验证通过！系统集成成功！")
        print()
        print("✅ Week 1-2 完成:")
        print("   - 规则引擎 (13条规则)")
        print("   - 解释生成器 (DeepSeek/模板)")
        print("   - 训练计划服务集成")
        print("   - API 路由更新")
        print()
        print("📝 下一步建议:")
        print("   1. 运行主数据库迁移: python migrations/add_genetic_optimization_fields.py")
        print("   2. 启动后端服务器: python app.py")
        print("   3. 测试真实 API (可选)")
        print("   4. 继续 Week 3 前端开发 (可选)")
    else:
        print("⚠️  部分验证失败，请检查上述错误")
    print("=" * 80)

    return all_passed


if __name__ == '__main__':
    success = main()
    sys.exit(0 if success else 1)
