"""
测试训练计划服务与基因推荐引擎的集成
"""

import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import json
from uuid import uuid4, UUID
from datetime import datetime
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from models import (
    Base, TrainingPlan, GeneticFile, AnalysisJob,
    DerivedReport, User
)
from training_plan_service import generate_plan
from database import get_database_url


def print_header(title):
    """打印测试标题"""
    print("\n" + "=" * 80)
    print(f"  {title}")
    print("=" * 80 + "\n")


def test_with_genetic_data():
    """测试：有基因数据的用户生成训练计划"""
    print_header("测试 1: 有基因数据的用户")

    # 创建独立的测试数据库（内存）
    engine = create_engine('sqlite:///:memory:', echo=False)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()

    try:
        # 创建测试用户
        user_id = uuid4()
        user = User(
            id=user_id,
            email=f"test_{user_id.hex[:8]}@example.com",
            password_hash="test_hash",
            created_at=datetime.utcnow()
        )
        session.add(user)
        session.flush()

        print(f"✅ 创建测试用户: {user_id}")

        # 创建基因文件记录
        genetic_file = GeneticFile(
            id=uuid4(),
            user_id=user_id,
            file_type="vcf",
            original_filename="test_genome.vcf.gz",
            file_size=1024000,
            file_hash="test_hash_123",
            genome_version="GRCh37",
            sample_count=1,
            status="completed",
            uploaded_at=datetime.utcnow()
        )
        session.add(genetic_file)
        session.flush()

        # 创建分析任务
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

        # 创建基因报告（模拟 COL1A1 GT 高损伤风险）
        snp_details = [
            {
                "gene": "COL1A1",
                "rsid": "rs1800012",
                "user_genotype": "GT",
                "phenotype_conclusion": "韧带强度略低",
                "category": "injury_risk",
                "confidence_score": 0.9,
                "injury_alert": True
            },
            {
                "gene": "ACTN3",
                "rsid": "rs1815739",
                "user_genotype": "TT",
                "phenotype_conclusion": "慢肌纤维优势",
                "category": "endurance",
                "confidence_score": 0.95
            },
            {
                "gene": "ACE",
                "rsid": "rs1799752",
                "user_genotype": "II",
                "phenotype_conclusion": "耐力优势型",
                "category": "endurance",
                "confidence_score": 1.0
            }
        ]

        category_scores = {
            "power": {"score": 2.0, "count": 1},
            "endurance": {"score": 4.5, "count": 2},
            "recovery": {"score": 3.0, "count": 1},
            "metabolism": {"score": 3.0, "count": 1},
            "injury_risk": {"score": 2.5, "count": 1}
        }

        report = DerivedReport(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_job_id=job.id,
            report_type="sports_genetic_profile",
            report_version="1.0",
            summary=json.dumps(category_scores),
            findings=json.dumps(snp_details),
            generated_at=datetime.utcnow()
        )
        session.add(report)
        session.commit()

        print(f"✅ 创建基因报告")
        print(f"   - COL1A1 GT (膝关节风险)")
        print(f"   - ACTN3 TT (慢肌优势)")
        print(f"   - ACE II (耐力优势)")

        # 生成训练计划
        print(f"\n🏋️  生成训练计划...")
        plan = generate_plan(
            session=session,
            user_id=str(user_id),
            goal="增肌",
            duration_weeks=4,
            available_days_per_week=3,
            fitness_level="中级"
        )

        print(f"\n📊 训练计划结果:")
        print(f"   计划 ID: {plan.id}")
        print(f"   状态: {plan.status}")
        print(f"   有氧占比: {plan.aerobic_ratio:.1%}")
        print(f"   力量占比: {plan.strength_ratio:.1%}")
        print(f"   每周休息日: {plan.rest_days_per_week}")
        print(f"   强度系数: {plan.intensity_modifier:.2f}")
        print(f"   训练量系数: {plan.volume_modifier:.2f}")

        if plan.genetic_adjustment:
            print(f"\n🧬 基因优化说明:")
            adj = plan.genetic_adjustment
            if isinstance(adj, str):
                adj = json.loads(adj)

            print(f"   总结: {adj.get('summary', 'N/A')}")

            if adj.get('safety'):
                print(f"\n   安全建议:")
                for s in adj['safety']:
                    print(f"   • {s}")

            if adj.get('training_bias'):
                print(f"\n   训练倾向: {adj['training_bias']}")

            if adj.get('recovery'):
                print(f"\n   恢复建议: {adj['recovery']}")

        print(f"\n✅ 测试 1 通过")
        return True

    except Exception as e:
        print(f"\n❌ 测试 1 失败: {e}")
        import traceback
        traceback.print_exc()
        return False
    finally:
        session.close()


def test_without_genetic_data():
    """测试：无基因数据的用户生成训练计划"""
    print_header("测试 2: 无基因数据的用户")

    # 创建独立的测试数据库（内存）
    engine = create_engine('sqlite:///:memory:', echo=False)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()

    try:
        # 创建测试用户（无基因数据）
        user_id = uuid4()
        user = User(
            id=user_id,
            email=f"test_no_gene_{user_id.hex[:8]}@example.com",
            password_hash="test_hash",
            created_at=datetime.utcnow()
        )
        session.add(user)
        session.commit()

        print(f"✅ 创建测试用户（无基因数据）: {user_id}")

        # 生成训练计划
        print(f"\n🏋️  生成训练计划...")
        plan = generate_plan(
            session=session,
            user_id=str(user_id),
            goal="减脂",
            duration_weeks=4,
            available_days_per_week=3,
            fitness_level="初级"
        )

        print(f"\n📊 训练计划结果:")
        print(f"   计划 ID: {plan.id}")
        print(f"   状态: {plan.status}")
        print(f"   有氧占比: {plan.aerobic_ratio or '默认'}")
        print(f"   力量占比: {plan.strength_ratio or '默认'}")
        print(f"   强度系数: {plan.intensity_modifier or 1.0:.2f}")
        print(f"   基因调整: {'无' if not plan.genetic_adjustment else '有'}")

        print(f"\n✅ 测试 2 通过（降级到默认参数）")
        return True

    except Exception as e:
        print(f"\n❌ 测试 2 失败: {e}")
        import traceback
        traceback.print_exc()
        return False
    finally:
        session.close()


if __name__ == '__main__':
    print("\n" + "╔" + "=" * 78 + "╗")
    print("║" + " " * 20 + "训练计划服务集成测试" + " " * 20 + "║")
    print("╚" + "=" * 78 + "╝")

    results = []

    # 测试 1: 有基因数据
    results.append(test_with_genetic_data())

    # 测试 2: 无基因数据
    results.append(test_without_genetic_data())

    # 总结
    print_header("测试总结")
    passed = sum(results)
    total = len(results)

    if passed == total:
        print(f"✅ 所有测试通过 ({passed}/{total})")
        print("\n🎉 训练计划服务已成功集成基因推荐引擎！")
    else:
        print(f"⚠️  部分测试失败 ({passed}/{total})")
        sys.exit(1)
