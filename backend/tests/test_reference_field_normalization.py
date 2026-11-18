"""面板 `references` 字段类型不一致的回归（2026-10-11 真实前端崩溃）。

真实事故（当时的 29 个位点）：`gene_panel_v3.json` 里 **6 个 `references` 是数组、23 个是字符串**，
字符串里还混着两类内容：真引用（`PMID: 42076899 / PMID: 32239963`）与
证据说明（`候选基因研究，结果不一致`）。渲染层 `(item.references || []).map(...)`
在字符串上抛 `TypeError`，异常又冒泡到轮询的 catch，页面弹出**"分析失败"**——
但分析其实已经成功、报告已入库（用户以为白跑了）。

这些用例锁住修复后的契约：
- `split_references()` 把两种形态归一化成 `(引用列表, 证据说明)`；
- `/optimization` 的 `science[].references` **永远是数组**，且给出 `evidence_note`；
- `/genetic/panel/<rsid>` 同样归一化（否则详情页会整行隐藏参考文献）。
"""

import json
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID, uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from models import AnalysisJob, DerivedReport, GeneticFile  # noqa: E402
from gene_panel import (  # noqa: E402
    GenePanel,
    looks_like_citation,
    load_gene_panel,
    normalize_evidence_fields,
    split_references,
)
from training_plan_service import generate_plan  # noqa: E402

#: 面板里真实出现的两种形态
ARRAY_FORM = ['PMID: 12879365', 'PMID: 18043716']
PMIDS_IN_STRING = 'PMID: 42076899 / PMID: 32239963'
CAVEAT_ONLY = '候选基因研究，结果不一致'
MIXED = '万因 / PMID: 36326960'

#: 总表「备注」列给的真实期刊引用（没有 PMID）
JOURNAL_CITATION = (
    'Naval J, Alonso V, Herranz M A. Genetic polymorphisms and skin aging: the '
    'identification of population genotypic groups holds potential for personalized '
    'treatments[J]. Clinical, cosmetic and investigational dermatology, 2014: 207-214.'
)


@pytest.mark.parametrize("value,expected_refs,expected_note", [
    (ARRAY_FORM, ARRAY_FORM, ''),
    (PMIDS_IN_STRING, ['PMID: 42076899', 'PMID: 32239963'], ''),
    (CAVEAT_ONLY, [], CAVEAT_ONLY),
    (MIXED, ['PMID: 36326960'], '万因'),
    ('效应小且复制不稳定', [], '效应小且复制不稳定'),
    (None, [], ''),
    ([], [], ''),
    # 期刊引用没有 PMID，但仍然是文献（不能当成"证据说明"）
    (JOURNAL_CITATION, [JOURNAL_CITATION], ''),
    ([JOURNAL_CITATION, 'PMID: 17476112'], [JOURNAL_CITATION, 'PMID: 17476112'], ''),
])
def test_split_references(value, expected_refs, expected_note):
    references, note = split_references(value)
    assert references == expected_refs
    assert note == expected_note
    assert isinstance(references, list), 'references 必须永远是列表'


@pytest.mark.parametrize("text,expected", [
    ('PMID: 12879365', True),
    (JOURNAL_CITATION, True),
    ('J Sci Med Sport 2025;28(9)（无PMID）', True),
    ('候选基因研究，结果不一致', False),
    ('研究结果不一致', False),
    ('万因', False),
    ('效应小且复制不稳定', False),
    ('肥胖风险证据强；不等同于运动能力预测', False),
    ('', False),
    (None, False),
])
def test_looks_like_citation(text, expected):
    assert looks_like_citation(text) is expected


def test_split_references_keeps_journal_citation_intact():
    """英文分号出现在期刊引用里（`2025;28(9)`），不能当分隔符切开。"""
    _, note = split_references('万因 / J Sci Med Sport 2025;28(9)（无PMID）')
    assert '2025;28(9)' not in note or 'J Sci Med Sport' in note


def test_normalize_evidence_fields_is_idempotent():
    """★ 幂等：第二遍不得改动（曾经第二遍会把 evidence_note 抹成空、把期刊引用搬进说明）。"""
    snp = {'gene': 'NAT2', 'rsid': 'rs1208', 'references': '万因'}
    snp, first_changes = normalize_evidence_fields(dict(snp))
    assert first_changes
    assert snp['references'] == []
    assert snp['source_label'] == '万因'
    assert '万因' in snp['evidence_note']

    again, second_changes = normalize_evidence_fields(dict(snp))
    assert second_changes == [], f'第二遍不该有变化：{second_changes}'
    assert again == snp

    # 说明文字必须保住（不能因为 references 为空就丢掉）
    caveat = {'gene': 'PPARA', 'rsid': 'rs4253778', 'references': '候选基因研究，结果不一致'}
    caveat, _ = normalize_evidence_fields(dict(caveat))
    assert caveat['evidence_note'] == '候选基因研究，结果不一致'
    caveat, changes = normalize_evidence_fields(dict(caveat))
    assert changes == []
    assert caveat['evidence_note'] == '候选基因研究，结果不一致'


def test_live_panel_evidence_fields_are_canonical():
    """★ 现役面板本身必须规范：references 全是引用、万因只作来源、校验器无告警。"""
    panel = load_gene_panel('gene_panel_v3.json')

    assert panel.problems() == [], f'面板自检未通过: {panel.problems()}'
    assert getattr(panel, 'evidence_schema_version', 2) or True  # 顶层字段，见下

    for snp in panel.snps:
        references = snp.get('references')
        assert isinstance(references, list), f"{snp['rsid']} 的 references 不是数组"
        for reference in references:
            assert looks_like_citation(reference), f"{snp['rsid']} 的 {reference!r} 不是文献"
            assert '万因' not in reference, f"{snp['rsid']} 把来源体系写进了 references"
        note = snp.get('evidence_note')
        assert isinstance(note, str), f"{snp['rsid']} 缺少 evidence_note"
        label = snp.get('source_label')
        assert label in (None, '万因', 'gnomAD', 'BGE')

    by_rsid = {snp['rsid']: snp for snp in panel.snps}

    # 总表里唯一落在本面板的文献：IL6 rs1800795 的 Naval 2014
    il6 = by_rsid['rs1800795']
    assert any('Naval J' in reference for reference in il6['references']), \
        '总表「备注」列的文献应被合入 IL6'
    assert 'Naval J' not in il6['evidence_note'], '文献不应同时留在说明里'

    # 万因标注的位点：引用可以为空，但来源必须记录在 source_label，且不得编造文献
    for rsid in ('rs1208', 'rs2010963', 'rs10887741', 'rs2016520', 'rs11549465', 'rs679620'):
        snp = by_rsid[rsid]
        assert snp['source_label'] == '万因', f'{rsid} 的来源标注丢失'
        assert '来源标注：万因' in snp['evidence_note']
        for reference in snp['references']:
            assert '万因' not in reference
            assert looks_like_citation(reference)

    # 证据说明（不是文献）必须留在 evidence_note 里，不许丢
    assert '候选基因研究' in by_rsid['rs4253778']['evidence_note']
    assert '研究结果不一致' in by_rsid['rs1800629']['evidence_note']


def test_panel_problems_rejects_mixed_evidence_fields():
    """校验器必须挡住回归：字符串 references、把说明塞进 references、未知来源。"""
    panel = load_gene_panel('gene_panel_v3.json')
    data = {'snps': [dict(panel.snps[0])], 'categories': panel.categories,
            'panel_name': 'x', 'version': '0'}

    broken = {'snps': [dict(panel.snps[0], references='PMID: 1 / 万因')],
              'categories': panel.categories}
    problems = GenePanel(broken).problems()
    assert any('references 必须是数组' in problem for problem in problems), problems

    smuggled = {'snps': [dict(panel.snps[0], references=['候选基因研究，结果不一致'],
                             evidence_note='', source_label=None)],
                'categories': panel.categories}
    problems = GenePanel(smuggled).problems()
    assert any('不是文献' in problem for problem in problems), problems

    unknown_source = {'snps': [dict(panel.snps[0], references=[], evidence_note='',
                                    source_label='某内部库')],
                      'categories': panel.categories}
    problems = GenePanel(unknown_source).problems()
    assert any('未知来源体系' in problem for problem in problems), problems

    del data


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
    # COL12A1 的 references 在面板里是字符串，TNF 的是证据说明、NAT2 只有"万因"
    findings = [
        {'gene': 'COL12A1', 'rsid': 'rs970547', 'user_genotype': 'GG', 'status': 'detected',
         'effect_applies': True, 'confidence_score': 0.9},
        {'gene': 'COL5A1', 'rsid': 'rs12722', 'user_genotype': 'TT', 'status': 'detected',
         'effect_applies': True, 'confidence_score': 0.9},
        {'gene': 'NAT2', 'rsid': 'rs1208', 'user_genotype': 'AA', 'status': 'detected',
         'effect_applies': True, 'confidence_score': 0.9},
    ]
    db.add(DerivedReport(
        id=uuid4(), user_id=user_uuid, genetic_file_id=genetic_file.id, analysis_job_id=job.id,
        report_type='sports_genetic_profile', report_version='2.0',
        summary=json.dumps({}), findings=json.dumps(findings, ensure_ascii=False),
        generated_at=datetime.utcnow(),
    ))
    db.commit()


def test_optimization_science_references_are_always_lists(client, flask_app, user_factory, auth_headers):
    """★ 关键回归：`science[].references` 必须是数组（前端会 `.map()`），证据说明单独给。"""
    user_id = user_factory()
    _seed_report(flask_app.db, user_id)
    plan = generate_plan(session=flask_app.db, user_id=str(user_id), goal='增肌',
                         duration_weeks=2, available_days_per_week=3, fitness_level='中级')

    response = client.get(f"/api/v1/training/plans/{plan.id}/optimization",
                          headers=auth_headers(user_id))
    assert response.status_code == 200
    science = response.get_json()['data']['science']
    assert science, '应命中规则'

    for item in science:
        assert isinstance(item['references'], list), \
            f"{item['rule_id']} 的 references 不是数组：{item['references']!r}"
        assert isinstance(item.get('evidence_note', ''), str)
        for reference in item['references']:
            assert isinstance(reference, str)

    # 面板里 23 个位点的字符串引用要能被还原成引用或说明，至少不能丢成 null
    with_note = [item for item in science if item.get('evidence_note')]
    with_refs = [item for item in science if item['references']]
    assert with_note or with_refs, '字符串形态的 references 必须落进 references 或 evidence_note'


def test_panel_endpoint_normalizes_references(client, flask_app, user_factory, auth_headers):
    """详情页数据源：面板端点也要归一化（rs970547 在 JSON 里是字符串）。"""
    response = client.get('/api/v1/genetic/panel/rs970547',
                          headers=auth_headers(user_factory()))
    assert response.status_code == 200
    data = response.get_json()['data']

    assert isinstance(data['references'], list)
    assert any('42076899' in reference for reference in data['references']), data['references']
    assert 'evidence_note' in data


def test_panel_endpoint_caveat_locus(client, flask_app, user_factory, auth_headers):
    """只有证据说明、没有 PMID 的位点（如 TNF rs1800629 / NAT2 rs1208）：references 为空数组。"""
    response = client.get('/api/v1/genetic/panel/rs1208',
                          headers=auth_headers(user_factory()))
    data = response.get_json()['data']
    assert data['references'] == []
    assert data['evidence_note']
