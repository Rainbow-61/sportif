"""知识库（规则库）完整性与"规则能落地"的守门测试。

三件事必须由测试保证，否则规则会静默失效：

1. 每条规则都有 ``id/name/priority/layer/version/source/trigger/actions``，
   ``version`` 与 ``Config.RULES_VERSION`` 一致（规则改了必须显式升版本）。
2. 基因规则的触发基因与基因型必须能在**现役面板**里找到
   （面板改了写法而规则没跟着改 → 这里失败，而不是"规则永不再触发"）。
3. 规则里的 ``exercise_substitute`` 目标必须能解析到动作库里
   （2026-10-10 的缺口：``腿举``/``哑铃推举`` 查不到 → 深蹲直接消失）。
"""

import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from gene_panel import load_gene_panel  # noqa: E402
from genetic_analysis_engine import DEFAULT_GENE_PANEL_PATH  # noqa: E402
from models import ExerciseLibrary  # noqa: E402
from training_recommendation.config import Config  # noqa: E402
from training_recommendation.engine import (  # noqa: E402
    SUPPORTED_ACTIONS,
    TrainingRecommendationEngine,
)
from training_recommendation.exercise_aliases import resolve_exercise_name  # noqa: E402

#: 反馈层规则允许读取的字段（防止规则里出现拼错的字段名而永不触发）
FEEDBACK_FIELDS = {
    'week_num', 'avg_fatigue', 'avg_soreness', 'avg_completion_rate',
    'pain_sessions', 'max_pain', 'feedback_count', 'session_count',
    'pain_locations', 'sleep_quality', 'stress_level', 'red_flags',
    'pain_mentions', 'interpreter_source', 'interpreter_notes',
}


@pytest.fixture(scope="module")
def engine():
    return TrainingRecommendationEngine()


def test_knowledge_base_has_no_problems(engine):
    """知识库自检（字段/版本/动作类型/比较符/id 唯一）。"""
    assert engine.problems() == []


def test_rules_version_is_declared_and_consistent(engine):
    assert Config.RULES_VERSION
    assert engine.rules_version == Config.RULES_VERSION
    for rule in engine.rules:
        assert rule['version'] == Config.RULES_VERSION, rule['id']
        assert rule['source'], rule['id']


def test_every_layer_is_populated(engine):
    """四层都要有规则：安全 / 基因倾向 / 恢复 / 反馈（Layer 4）。"""
    layers = {rule['layer'] for rule in engine.rules}
    assert layers == {'safety', 'bias', 'recovery', 'feedback'}


def test_gene_rules_reference_live_panel_genotypes(engine):
    """基因规则的触发基因与基因型必须被现役面板定义。"""
    panel = load_gene_panel(DEFAULT_GENE_PANEL_PATH)
    by_gene = {}
    for snp in panel.snps:
        by_gene.setdefault(snp['gene'], snp)

    problems = []
    for rule in engine.rules:
        trigger = rule['trigger']
        if 'feedback' in trigger:
            continue
        for gene, genotypes in trigger.get('genotypes', {}).items():
            locus = by_gene.get(gene)
            if locus is None:
                problems.append(f"{rule['id']}: 面板里没有基因 {gene}")
                continue
            defined = set((locus.get('genotype_effects') or {}).keys())
            for genotype in genotypes:
                if genotype not in defined:
                    problems.append(
                        f"{rule['id']}: {gene}={genotype} 不在面板 {sorted(defined)}"
                    )
    assert problems == [], "; ".join(problems)


def test_feedback_rules_only_use_known_profile_fields(engine):
    problems = []
    for rule in engine.rules:
        for condition in rule['trigger'].get('feedback', []):
            field = condition.get('field')
            if field not in FEEDBACK_FIELDS:
                problems.append(f"{rule['id']}: 未知反馈字段 {field!r}")
    assert problems == [], "; ".join(problems)


def test_cardiac_risk_category_now_has_rules(engine):
    """cardiac_risk 位点（LMNA/KCNQ1）必须至少各有一条规则。"""
    wired = set()
    for rule in engine.rules:
        wired |= set(rule['trigger'].get('genes', []))
    assert {'LMNA', 'KCNQ1'} <= wired


def test_substitution_targets_exist_in_exercise_library(engine, flask_app):
    """规则的替换目标必须能在动作库里找到（经别名解析）。

    这是"替换静默变成动作消失"的守门测试：曾经 ``腿举``/``哑铃推举`` 都不在库里，
    规则命中后深蹲/推举直接被移除，而日志与前端都没有任何提示。
    """
    library_names = {
        row[0] for row in flask_app.db.query(ExerciseLibrary.name).all()
    }
    assert library_names, "动作库未播种"

    missing = []
    for rule in engine.rules:
        for action in rule['actions']:
            if action['type'] != 'exercise_substitute':
                continue
            target = resolve_exercise_name(action['to'])
            if target not in library_names:
                missing.append(
                    f"{rule['id']}: {action['from']} -> {action['to']}"
                    f"（解析为 {target}）不在动作库"
                )
    assert missing == [], "; ".join(missing)


def test_every_supported_action_is_used_or_documented(engine):
    """规则里出现的动作类型都在引擎支持列表内（反向：支持列表允许更大）。"""
    used = {
        action['type']
        for rule in engine.rules
        for action in rule['actions']
    }
    assert used <= SUPPORTED_ACTIONS
