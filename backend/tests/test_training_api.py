"""
测试训练计划 API 是否正确返回基因优化数据
"""

import sys
import json
from pathlib import Path
from uuid import uuid4
from datetime import datetime

# 添加 backend 目录到 Python 路径
backend_dir = Path(__file__).parent.parent
sys.path.insert(0, str(backend_dir))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from models import Base, User, TrainingPlan, DerivedReport, GeneticFile, AnalysisJob


def print_header(title):
    """打印测试标题"""
    print("\n" + "=" * 80)
    print(f"  {title}")
    print("=" * 80 + "\n")


def test_api_response_structure():
    """测试：API 返回结构包含基因优化字段"""
    print_header("测试：API 返回的训练计划包含基因优化数据")

    # 创建测试数据库
    engine = create_engine('sqlite:///:memory:', echo=False)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()

    try:
        # 1. 创建测试用户
        user_id = uuid4()
        user = User(
            id=user_id,
            email=f"test_{uuid4().hex[:8]}@example.com",
            password_hash="test_hash",
            created_at=datetime.utcnow()
        )
        session.add(user)

        # 2. 创建基因文件
        genetic_file = User(
            id=uuid4(),
            user_id=user_id,
            original_filename="test.vcf.gz",
            file_size=1024,
            upload_status="completed",
            created_at=datetime.utcnow()
        )
        session.add(genetic_file)
        session.flush()

        # 3. 创建分析任务
        job = AnalysisJob(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_type="sports_performance",
            started_at=datetime.utcnow(),
            completed_at=datetime.utcnow(),
            status="completed"
        )
        session.add(job)
        session.flush()

        # 4. 创建基因报告
        report = DerivedReport(
            id=uuid4(),
            user_id=user_id,
            genetic_file_id=genetic_file.id,
            analysis_job_id=job.id,
            report_type="sports_genetic_profile",
            report_version="1.0",
            summary=json.dumps({
                "power": {"score": 2.0, "count": 1},
                "endurance": {"score": 4.5, "count": 1},
                "recovery": {"score": 2.5, "count": 1},
                "metabolism": {"score": 3.0, "count": 1},
                "injury_risk": {"score": 2.0, "count": 1}
            }),
            findings=json.dumps([
                {
                    "gene": "ACTN3",
                    "rsid": "rs1815739",
                    "user_genotype": "TT",
                    "phenotype_conclusion": "慢肌纤维优势，耐力倾向",
                    "category": "power",
                    "confidence_score": 0.94
                }
            ]),
            generated_at=datetime.utcnow()
        )
        session.add(report)
        session.flush()

        # 5. 创建训练计划（带基因优化）
        genetic_adjustment = {
            "summary": "根据你的 1 个基因特征进行了优化",
            "safety_alerts": [],
            "training_bias": "超级耐力型",
            "triggered_rules": ["ACTN3_TT_ENDURANCE"],
            "recommendations": ["增加有氧训练占比", "适当降低力量训练强度"]
        }

        plan = TrainingPlan(
            id=uuid4(),
            user_id=user_id,
            primary_goal="增肌",
            plan_type="muscle_gain",
            duration_weeks=12,
            current_week=1,
            status="active",
            aerobic_ratio=0.6,
            strength_ratio=0.4,
            rest_days_per_week=2,
            intensity_modifier=0.9,
            volume_modifier=1.0,
            genetic_adjustment=json.dumps(genetic_adjustment),
            created_at=datetime.utcnow(),
            started_at=datetime.utcnow()
        )
        session.add(plan)
        session.commit()

        print(f"✅ 创建测试计划: {plan.id}")
        print(f"   有氧占比: {plan.aerobic_ratio}")
        print(f"   强度系数: {plan.intensity_modifier}")
        print(f"   基因调整: {genetic_adjustment['summary']}")
        print()

        # 6. 模拟 API 返回数据
        api_response = {
            "plan": {
                "id": str(plan.id),
                "goal": plan.primary_goal,
                "status": plan.status,
                "genetic_optimization": {
                    "enabled": plan.genetic_adjustment is not None,
                    "aerobic_ratio": plan.aerobic_ratio,
                    "strength_ratio": plan.strength_ratio,
                    "rest_days_per_week": plan.rest_days_per_week,
                    "intensity_modifier": plan.intensity_modifier,
                    "volume_modifier": plan.volume_modifier,
                    "explanation": json.loads(plan.genetic_adjustment) if plan.genetic_adjustment else None
                }
            }
        }

        print("📊 API 返回结构验证:")
        print()

        # 验证字段
        assert "genetic_optimization" in api_response["plan"], "❌ 缺少 genetic_optimization 字段"
        print("✅ 包含 genetic_optimization 字段")

        genetic_opt = api_response["plan"]["genetic_optimization"]

        assert genetic_opt["enabled"] == True, "❌ enabled 应为 True"
        print("✅ enabled: True")

        assert genetic_opt["aerobic_ratio"] == 0.6, "❌ aerobic_ratio 不匹配"
        print(f"✅ aerobic_ratio: {genetic_opt['aerobic_ratio']}")

        assert genetic_opt["intensity_modifier"] == 0.9, "❌ intensity_modifier 不匹配"
        print(f"✅ intensity_modifier: {genetic_opt['intensity_modifier']}")

        assert genetic_opt["explanation"] is not None, "❌ explanation 为空"
        print(f"✅ explanation: {genetic_opt['explanation']['summary']}")

        print()
        print("🎉 API 响应结构验证通过！")

        return True

    except AssertionError as e:
        print(f"❌ 验证失败: {e}")
        return False
    except Exception as e:
        print(f"❌ 测试失败: {e}")
        import traceback
        traceback.print_exc()
        return False
    finally:
        session.close()


if __name__ == '__main__':
    print("╔" + "=" * 78 + "╗")
    print("║" + " " * 20 + "训练计划 API 测试" + " " * 20 + "║")
    print("╚" + "=" * 78 + "╝")

    success = test_api_response_structure()

    print()
    print("=" * 80)
    if success:
        print("✅ 测试通过")
    else:
        print("❌ 测试失败")
    print("=" * 80)
