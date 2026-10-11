/**
 * 基因详情页（gene-detail.html + gene-detail-app.js）渲染回归。
 *
 * 这曾经是"假数据重灾区"：页面内嵌 6 个位点的 GENE_METADATA、伪造东亚基因型频率、
 * 并且只能通过 localStorage['current-snp'] 拿到数据（刷新或直接打开链接必然失败）。
 * 这些用例锁住修复后的契约：
 *   1. 数据只能来自报告与面板 API（不再有硬编码副本）；
 *   2. 面板未提供人群频率时不许编造；
 *   3. 没有 report 参数（= 刷新/分享链接）也能渲染；
 *   4. 报告内容按不可信文本转义；
 *   5. 缺参数/位点不存在时给出错误态。
 *
 * 运行：cd frontend && node --test tests/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEnvironment,
  jsonResponse,
  loadScripts,
  htmlOf,
  settle,
} from './helpers/dom-stub.mjs';

const SCRIPTS = ['data/api-client.js', 'data/genetic-repository.js', 'gene-detail-app.js'];

/** 面板参考数据桩（字段与 GET /api/v1/genetic/panel/<rsid> 一致）。 */
const PANEL = {
  rs1815739: {
    rsid: 'rs1815739',
    gene: 'ACTN3',
    chromosome: '11',
    position_grch38: 66560624,
    category: 'power',
    phenotype: '快肌纤维功能',
    description: 'ACTN3 基因编码α-辅肌动蛋白-3。',
    evidence_strength: '中等',
    references: ['PMID: 12879365', 'PMID: 18043716'],
    alt_requires_homozygous: false,
    population_frequency_east_asian: { C: 0.78, T: 0.22 },
    genotype_effects: {
      CC: { interpretation: '正常 ACTN3 表达', phenotype: '快肌纤维优势' },
      CT: { interpretation: '部分 ACTN3 表达', phenotype: '平衡型' },
      TT: { interpretation: 'ACTN3 缺失', phenotype: '慢肌纤维优势' },
    },
    panel_name: 'Sportif 运动基因面板 v3.0',
    panel_version: '3.0.0',
    reference_genome: 'GRCh38/hg38',
  },
  rs4994: {
    rsid: 'rs4994',
    gene: 'ADRB3',
    chromosome: '8',
    position_grch38: 37966280,
    category: 'metabolism',
    phenotype: '脂解/肥胖表型',
    description: 'ADRB3 说明文本。',
    evidence_strength: '中等',
    references: ['PMID: 12345678'],
    alt_requires_homozygous: false,
    population_frequency_east_asian: {},
    genotype_effects: {
      TT: { interpretation: '无明确代谢优势' },
      CT: { interpretation: '中间状态' },
    },
    panel_name: 'Sportif 运动基因面板 v3.0',
    panel_version: '3.0.0',
    reference_genome: 'GRCh38/hg38',
  },
};

/** 有真实人群频率的位点（字段取自真实报告 findings）。 */
const FINDING_WITH_FREQUENCY = {
  gene: 'ACTN3',
  rsid: 'rs1815739',
  chromosome: '11',
  position: 66560624,
  status: 'detected',
  user_genotype: 'CC',
  display_genotype: 'C/C',
  vcf_genotype: 'C/C',
  genotype_class: 'HOM_REF',
  alt_requires_homozygous: false,
  effect_applies: true,
  genotype_source: 'VCF_genotyping',
  phenotype_conclusion: '快肌纤维优势，爆发力倾向',
  interpretation: '正常 ACTN3 表达',
  training_impact: '适合短跑、举重等爆发力项目',
  recommended_actions: ['力量训练', '爆发力训练'],
  population_reference: {
    allele_frequency: { C: 0.78, T: 0.22 },
    database: 'panel:population_frequency_east_asian',
    sample_count: null,
    is_estimated: false,
  },
  confidence_score: 0.94,
  data_quality: { quality_score: 1.0, genotype_quality: 67, filter_status: 'PASS', depth: 36 },
  evidence: { strength: '中等', relevant_studies: ['PMID: 12879365'] },
  category: 'power',
  injury_alert: false,
  notes: [],
};

/** 面板没有人群频率、且结论里带注入 HTML 的位点。 */
const FINDING_WITHOUT_FREQUENCY = {
  gene: 'ADRB3',
  rsid: 'rs4994',
  chromosome: '8',
  position: 37966280,
  status: 'inferred_hom_ref',
  user_genotype: 'TT',
  display_genotype: 'T/T',
  genotype_class: 'HOM_REF',
  alt_requires_homozygous: false,
  effect_applies: true,
  genotype_source: 'inferred_from_variant_only_callset',
  phenotype_conclusion: '无明确代谢优势 <img src=x onerror=alert(1)>',
  interpretation: '无明确代谢优势',
  training_impact: '均衡训练',
  recommended_actions: [],
  population_reference: {
    allele_frequency: null,
    database: null,
    sample_count: null,
    is_estimated: null,
    note: '面板未提供东亚人群频率数据',
  },
  confidence_score: 0.7,
  data_quality: { quality_score: 0.6, filter_status: 'PASS' },
  evidence: { strength: '中等', relevant_studies: '效应小且人群差异大' },
  category: 'metabolism',
  injury_alert: false,
  notes: ['该位点为推定值'],
};

const FINDINGS = [FINDING_WITH_FREQUENCY, FINDING_WITHOUT_FREQUENCY];

/** 报告 + 面板的 API 桩。 */
function apiStub(url, options, calls) {
  if (url.includes('/genetic/reports/')) {
    return jsonResponse({ success: true, data: { report_id: 'r1', findings: FINDINGS } });
  }
  if (url.endsWith('/genetic/reports')) {
    return jsonResponse({ success: true, data: { reports: [{ report_id: 'r1' }] } });
  }
  if (url.includes('/genetic/panel/')) {
    const rsid = decodeURIComponent(url.split('/genetic/panel/')[1]);
    const locus = PANEL[rsid];
    return locus
      ? jsonResponse({ success: true, data: locus })
      : jsonResponse({ success: false, error: { code: 'NOT_FOUND' } }, 404);
  }
  return jsonResponse({ success: false }, 404);
}

async function render(search) {
  const env = createEnvironment({ search, fetchImpl: apiStub });
  loadScripts(env.sandbox, SCRIPTS);
  await settle();
  return { html: htmlOf(env.nodes), calls: env.calls, env };
}

test('带 report 参数：渲染真实报告 + 面板数据', async () => {
  const { html, calls } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /ACTN3/, '应显示基因名');
  assert.match(html, /C\/C/, '应显示基因型');
  assert.match(html, /94%/, '应显示置信度');
  assert.match(html, /78\.0%/, '应显示真实等位基因频率');
  assert.match(html, /你携带/, '应标出用户携带的等位基因');
  assert.match(html, /pubmed\.ncbi\.nlm\.nih\.gov\/12879365/, '应给出 PMID 链接');
  assert.match(html, /3\.0\.0/, '应显示面板版本');

  for (const genotype of ['CC', 'CT', 'TT']) {
    assert.match(html, new RegExp(`>${genotype}<`), `应列出面板定义的全部基因型 ${genotype}`);
  }

  assert.ok(
    calls.some((call) => call.url.includes('/genetic/panel/rs1815739')),
    `应调用面板接口，实际请求：${calls.map((call) => call.url).join(', ')}`,
  );
});

test('不带 report 参数（刷新/分享链接）：回退到最新报告', async () => {
  const { html, calls } = await render('?rsid=rs1815739');

  assert.match(html, /ACTN3/, '刷新页面也必须能渲染');
  assert.match(html, /C\/C/);
  assert.ok(
    calls.some((call) => call.url.endsWith('/genetic/reports')),
    '应先取报告列表再取详情',
  );
  assert.ok(
    !calls.some((call) => call.url.includes('/auth/me')),
    '详情页不应依赖 apiClient.getCurrentUser()',
  );
});

test('面板没有人群频率时：显示说明，不伪造频率条', async () => {
  const { html } = await render('?rsid=rs4994&report=r1');

  assert.match(html, /推定/, '推定纯合参考要有提示');
  assert.match(html, /面板未提供东亚人群频率数据/, '应显示后端给出的说明');
  assert.ok(!html.includes('freq-bar-fill'), '不应渲染任何人群频率条');
  assert.match(html, /效应小且人群差异大/, 'evidence.relevant_studies 为字符串时也要显示');
});

test('报告文本按不可信内容转义（XSS）', async () => {
  const { html } = await render('?rsid=rs4994&report=r1');

  assert.ok(!html.includes('<img src=x'), '注入的标签必须被转义');
  assert.match(html, /&lt;img src=x/, '转义后的文本应可见');
});

test('位点不在面板也不在报告里：给出错误态', async () => {
  const { html } = await render('?rsid=rs9999999&report=r1');

  assert.match(html, /未找到位点 rs9999999/);
});

test('缺少 rsid 参数：给出错误态', async () => {
  const { html } = await render('?report=r1');

  assert.match(html, /缺少位点参数/);
});
