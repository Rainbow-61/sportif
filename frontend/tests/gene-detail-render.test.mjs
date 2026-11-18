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
 * 2026-10 结构收敛（"一页只回答三个问题"，详见 gene-detail-app.js 文件头）后又加了：
 *   6. 结果区先给结论，基因型直接出示（不再解释"参考/变异等位基因"）；
 *   7. 面板静态 recommendations 不再渲染 —— 训练影响一律来自规则引擎；
 *   8. 只列**本位点命中**的 safety/bias/recovery 规则，练后反馈不得出现在本页；
 *   9. 面板定义的其他基因型整节删除（页面只讲你自己）；
 *  10. GQ/DP/FILTER/质量分/判定枚举/坐标降级进默认折叠的"技术细节"；
 *  11. 科学依据**只出示文献**，不展示"证据强度"分档；面板没有文献时必须明说；
 *  12. 只有真正的 PMID 才生成 PubMed 链接（期刊引用不得被链到某个年份）。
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
    references: [
      // 已是标准引用（fetch_pubmed_citations.py 的产物形态）
      'Pimenta E M, Coelho D B, Valente A, et al. ACTN3 R577X and sprint performance'
        + '[J]. Journal of sports sciences, 2010;30(4):355-363. PMID: 12879365',
      // 面板里尚未补元数据的裸 PMID
      'PMID: 18043716',
    ],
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
  /** 期刊引用但**没有** PMID（rs679620 的真实面板引用就是这样）。 */
  rs679620: {
    rsid: 'rs679620',
    gene: 'MMP3',
    chromosome: '11',
    position_grch38: 102842889,
    category: 'injury_risk',
    phenotype: '软组织损伤（肌腱/韧带）',
    description: '与肌腱/韧带损伤风险相关。',
    evidence_strength: '中等',
    references: ['J Sci Med Sport 2025;28(9)（无PMID）'],
    evidence_note: '来源标注：万因（所属体系/人群频率来源；总表未提供对应文献）',
    source_label: '万因',
    alt_requires_homozygous: false,
    population_frequency_east_asian: {},
    genotype_effects: {
      CC: { interpretation: '软组织损伤风险无额外升高' },
    },
    panel_name: 'Sportif 运动基因面板 v3.0',
    panel_version: '3.0.0',
    reference_genome: 'GRCh38/hg38',
  },
  /** 面板未提供任何文献的位点（真实：NAT2 rs1208）。 */
  rs1208: {
    rsid: 'rs1208',
    gene: 'NAT2',
    chromosome: '8',
    position_grch38: 18400806,
    category: 'power',
    phenotype: '无氧效率',
    description: '与无氧效率较高相关。',
    evidence_strength: '中等',
    references: [],
    evidence_note: '来源标注：万因（所属体系/人群频率来源；总表未提供对应文献）',
    source_label: '万因',
    alt_requires_homozygous: false,
    population_frequency_east_asian: {},
    genotype_effects: {
      GG: { interpretation: '无氧效率处于常规水平' },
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

/** 计划里"为什么长这样"：三条规则，只有第一条属于本位点且属于训练依据层。 */
const OPTIMIZATION = {
  rules_version: '1.0.0',
  science: [
    {
      rule_id: 'bias_001', rule_name: '爆发力倾向训练占比', layer: 'bias',
      layer_label: '基因倾向', rsid: 'rs1815739', gene: 'ACTN3',
      your_genotype: 'CC', genotype_matched: true,
      effects: [{ effect: '力量训练占比上调 10%', reason: 'ACTN3 快肌倾向' }],
    },
    {
      rule_id: 'feedback_003', rule_name: '疲劳累积降量', layer: 'feedback',
      layer_label: '练后反馈', rsid: null, effects: [{ effect: '训练量 -10%' }],
    },
    {
      rule_id: 'bias_999', rule_name: '其他位点规则', layer: 'bias',
      layer_label: '基因倾向', rsid: 'rs4880', gene: 'SOD2',
      effects: [{ effect: '恢复日 +1' }],
    },
  ],
};

/** 带训练计划与优化说明的桩。 */
function apiStubWithPlan(url, options, calls) {
  if (url.endsWith('/training/plans')) {
    return jsonResponse({ success: true, data: [{ id: 'p1', status: 'active' }] });
  }
  if (url.includes('/training/plans/p1/optimization')) {
    return jsonResponse({ success: true, data: OPTIMIZATION });
  }
  return apiStub(url, options, calls);
}

async function render(search, fetchImpl = apiStub) {
  const env = createEnvironment({ search, fetchImpl });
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

  assert.ok(
    calls.some((call) => call.url.includes('/genetic/panel/rs1815739')),
    `应调用面板接口，实际请求：${calls.map((call) => call.url).join(', ')}`,
  );
});

test('① 结果区先给结论，基因型直接出示（不再解释参考/变异等位基因）', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /result-conclusion">快肌纤维优势，爆发力倾向</, '一句话结论要出现在结果区');
  assert.match(html, /confidence-level--high">高</, '可信度要分级展示，不是裸百分比');
  assert.match(html, /已直接检出/, '要说明这是直接检出还是推定');
  assert.ok(!html.includes('两个参考等位基因'), '等位基因构成解释已删除，直接看基因型即可');
  assert.ok(!html.includes('变异等位基因'), 'REF/ALT 解释行已删除');
});

test('② 只讲你的基因型；面板静态"训练建议"清单已删除', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /正常 ACTN3 表达/, '应给出解读');
  assert.match(html, /适合短跑、举重等爆发力项目/, '应给出训练影响');
  assert.match(html, /ACTN3 基因编码α-辅肌动蛋白-3。/, '应给出基因功能');
  assert.ok(
    !html.includes('力量训练'),
    '面板 genotype_effects.recommendations 不是建议、没有消费者，不得再渲染',
  );
});

test('③ 训练影响只列本位点命中的基因层规则，不含练后反馈', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1', apiStubWithPlan);

  assert.match(html, /爆发力倾向训练占比/, '应列出本位点命中的规则');
  assert.match(html, /力量训练占比上调 10%/, '应给出这条规则对训练的具体影响');
  assert.ok(!html.includes('疲劳累积降量'), '练后反馈（feedback 层）不属于基因详情页');
  assert.ok(!html.includes('其他位点规则'), '别的 rsid 的规则不得混进来');
  assert.match(html, /练后反馈带来的调整不在这里/, '必须说明练后反馈去哪里看');
});

test('③ 没有计划时不空转：给出明确提示', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /还没有可读取的训练计划/, '无计划要有说明，而不是空白或编造建议');
});

test('④ 科学依据只出示文献，不展示证据强度；没有文献要说清楚', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /PubMed: 12879365/, 'PMID 要以 PubMed 链接出示');
  assert.match(html, /PubMed: 18043716/, '裸 PMID 条目同样要出链接');
  assert.match(
    html,
    /Pimenta E M, Coelho D B, Valente A, et al\. ACTN3 R577X and sprint performance\[J\]\./,
    '标准引用的正文必须渲染出来，不能只剩一个 PubMed 链接',
  );
  assert.ok(!html.includes('证据强度'), '证据强度分档已按要求移除');
  assert.ok(!html.includes('中等'), '面板的"中等"枚举不得出现在页面上');

  const withoutReference = await render('?rsid=rs1208&report=r1');
  assert.match(
    withoutReference.html,
    /该位点面板未提供文献/,
    '面板没有文献时必须明说，否则会被当成漏了',
  );
  assert.match(withoutReference.html, /万因/, '来源体系仍要标出');
  assert.match(
    withoutReference.html,
    /数据来源体系名，不是文献/,
    '来源体系必须标注它不是文献',
  );
});

test('④ 只有真正的 PMID 才生成链接（期刊引用不得被链到某个年份）', async () => {
  // rs679620 的引用是 `J Sci Med Sport 2025;28(9)（无PMID）`：旧实现用 /(\d+)/ 抓第一个数字，
  // 会把 2025 当成 PMID 链到 pubmed/2025 —— 一个不存在的条目。
  const { html } = await render('?rsid=rs679620&report=r1');

  assert.match(html, /J Sci Med Sport 2025;28\(9\)/, '期刊引用应原样出示');
  assert.ok(!html.includes('pubmed'), '非 PMID 引用不得生成 PubMed 链接');
});

test('⑤ 其他基因型整节已删除（页面只讲你自己）', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.ok(!html.includes('面板定义的其他基因型'), '该区块已删除');
  for (const genotype of ['CT', 'TT']) {
    assert.ok(!html.includes(`>${genotype}<`), `不得再列出别人的基因型 ${genotype}`);
  }
});

test('⑥ 技术细节默认折叠：GQ/DP/FILTER 不在结论之前出现', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.match(html, /<details class="gene-detail-fold">/, '技术细节应是折叠块');
  assert.ok(!/<details[^>]*\sopen/.test(html), '折叠块默认必须是收起的');

  // ⚠️ 锚点不能带 emoji：全站已清掉装饰性 emoji（`🔎 技术细节` → `技术细节`），
  // 带 emoji 的 split 会切不开、把整页当成"技术细节之前"，断言就白写了。
  const beforeTechnical = html.split('技术细节')[0];
  for (const hidden of ['GQ', '深度 DP', 'FILTER', '质量分']) {
    assert.ok(!beforeTechnical.includes(hidden), `${hidden} 属于分析过程量，不应出现在技术细节之前`);
  }
  assert.match(html, /GRCh38 11:66560624/, '坐标属于技术细节');
  assert.match(html, /纯合参考：两个等位基因都是参考型/, '判定枚举要转成人话，不能直接显示 HOM_REF');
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
  assert.ok(!/样本数\s*</.test(html), 'sample_count 为 null 时不得留下"样本数"空尾巴');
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

/**
 * 结论倾向（`classification`）：与 genes.html 卡片底色同源，但这一页只是一条元信息。
 *
 * 产品 2026-10-17：分组与色标在列表页负责"一眼扫出分类"，详情页负责解释这一个位点，
 * 所以这里只出一行字（不铺色块），但它必须真的出现 —— 否则用户从一张红卡点进来，
 * 会落到一个只字不提风险的页面。
 */
function withClassification(patch) {
  const findings = [{ ...FINDING_WITH_FREQUENCY, ...patch }];
  return (url, options, calls) => {
    if (url.includes('/genetic/reports/')) {
      return jsonResponse({ success: true, data: { report_id: 'r1', findings } });
    }
    return apiStub(url, options, calls);
  };
}

test('① 结果区给出一条"结论倾向"，与列表页卡片同一份数据', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1', withClassification({ classification: 'risk' }));

  assert.match(html, /结论倾向/, '应给出这一行');
  assert.match(html, /valence-text--risk">风险</, '风险要带对应的语气色');
});

test('缺 classification 的老报告不显示"结论倾向"（不猜、也不冒充中性）', async () => {
  const { html } = await render('?rsid=rs1815739&report=r1');

  assert.ok(!html.includes('结论倾向'), '没有结论倾向时必须整行省掉');
  assert.ok(!html.includes('valence-text--neutral'), '不得默认成中性');
});

test('未得出基因型的位点写成"未得出结果"，不是"中性"', async () => {
  const stub = withClassification({
    status: 'not_called',
    user_genotype: null,
    display_genotype: null,
    effect_applies: false,
    classification: 'not_tested',
  });
  const { html } = await render('?rsid=rs1815739&report=r1', stub);

  assert.match(html, /valence-text--not_tested">未得出结果</);
  assert.ok(!html.includes('valence-text--neutral'), '"没测到"不能显示成"中性"');
});

