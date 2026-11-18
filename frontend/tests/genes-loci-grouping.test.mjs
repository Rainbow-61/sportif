/**
 * `genes.html` 位点卡片的分组与"结论倾向"色标。
 *
 * 产品要求（2026-10-17）：
 *   ① 卡片按**面板类别**分组展示，"风险"类置顶（与训练建议里 safety 置顶同口径）；
 *   ② 每张卡用底色/左侧色条/角标标出这个结果对用户的结论
 *      （风险 / 需留意 / 有优势 / 中性 / 未检出）；
 *   ③ "风险"只指健康与安全风险 —— ACTN3 慢肌型这类"某方面不突出"必须是中性，
 *      否则用户会以为自己有毛病（这条口径必须写在页面上）；
 *   ④ "未检出"必须从"中性"里分出来："没测到"与"测了没事"是两件事。
 *
 * 效价**不能**在这层重新计算：它来自后端 findings 的 `classification`
 * （面板 `genotype_effects[X].classification` 的拷贝）。这个测试也守着这一点：
 * 老报告没有该字段时必须不加角标，而不是按文案或状态猜一个。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEnvironment,
  jsonResponse,
  loadScripts,
  settle,
  textOf,
} from './helpers/dom-stub.mjs';

const ME = { success: true, data: { id: 'u1', email: 'a@b.com', membership: { tier: 'premium' } } };
const REPORT_LIST = { success: true, data: { reports: [{ report_id: 'r1', generated_at: '2026-10-17T00:00:00Z' }] } };

/** 与真实报告同形：跨 5 个类别、覆盖全部倾向，外加一条"老报告"缺字段的位点。 */
const FINDINGS = [
  // power：优势 + 中性（ACTN3 TT 慢肌型 —— 不是风险）
  {
    gene: 'ACTN3', rsid: 'rs1815739', category: 'power', status: 'detected',
    user_genotype: 'CC', display_genotype: 'C/C', effect_applies: true,
    classification: 'advantage', phenotype_conclusion: '快肌纤维优势，爆发力倾向',
  },
  {
    gene: 'ACTN3B', rsid: 'rs9999999', category: 'power', status: 'detected',
    user_genotype: 'TT', display_genotype: 'T/T', effect_applies: true,
    classification: 'neutral', phenotype_conclusion: '慢肌纤维优势，耐力倾向',
  },
  // recovery：需留意
  {
    gene: 'SOD2', rsid: 'rs4880', category: 'recovery', status: 'detected',
    user_genotype: 'TT', display_genotype: 'T/T', effect_applies: true,
    classification: 'caution', phenotype_conclusion: '氧化应激敏感',
  },
  // injury_risk：风险 + 中性 + 携带者（不适用）
  {
    gene: 'COL5A1', rsid: 'rs12722', category: 'injury_risk', status: 'detected',
    user_genotype: 'TT', display_genotype: 'T/T', effect_applies: true,
    classification: 'risk', injury_alert: true, phenotype_conclusion: '肌腱/韧带风险可能升高',
  },
  {
    gene: 'COL1A1', rsid: 'rs1800012', category: 'injury_risk', status: 'detected',
    user_genotype: 'GG', display_genotype: 'G/G', effect_applies: true,
    classification: 'neutral', injury_alert: true, phenotype_conclusion: '标准结缔组织强度',
  },
  {
    gene: 'COL12A1', rsid: 'rs970547', category: 'injury_risk', status: 'detected',
    user_genotype: 'AG', display_genotype: 'A/G', effect_applies: false,
    classification: 'neutral', injury_alert: true, phenotype_conclusion: 'ACL损伤风险无额外升高',
  },
  // cardiac_risk：风险（置顶类别）
  {
    gene: 'LMNA', rsid: 'c.427T>C', category: 'cardiac_risk', status: 'detected',
    user_genotype: 'CT', display_genotype: 'C/T', effect_applies: true,
    classification: 'risk', injury_alert: true, phenotype_conclusion: '携带扩张型心肌病相关变异（杂合），需心脏专科评估',
  },
  // 未检出：必须单列，不能算中性
  {
    gene: 'MMP3', rsid: 'rs679620', category: 'injury_risk', status: 'not_called',
    user_genotype: null, display_genotype: null, effect_applies: false,
    classification: 'not_tested', phenotype_conclusion: '该位点未检出',
  },
];

const COVERAGE = {
  total_snps: FINDINGS.length,
  detected_snps: 7,
  inferred_hom_ref_snps: 0,
  not_called_snps: 1,
  panel_mismatch_snps: 0,
  error_snps: 0,
};

function reportDetail({ findings = FINDINGS, coverage = COVERAGE } = {}) {
  return {
    success: true,
    data: {
      report_id: 'r1',
      generated_at: '2026-10-17T00:00:00Z',
      panel_version: '3.1.0',
      summary: { power: { score: 3.5, count: 2 }, recovery: { score: 2.5, count: 1 } },
      coverage,
      findings,
    },
  };
}

async function boot(options = {}) {
  const detail = reportDetail(options);
  const env = createEnvironment({
    search: '',
    token: 'test-token',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) return jsonResponse(ME);
      if (url.endsWith('/genetic/reports')) return jsonResponse(REPORT_LIST);
      if (url.includes('/genetic/reports/')) return jsonResponse(detail);
      if (url.endsWith('/training/plans')) return jsonResponse({ success: true, data: [] });
      return jsonResponse({ success: false, data: [] }, 404);
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'data/genetic-repository.js', 'genes-app.js']);
  await settle(200);
  return env;
}

/** 取出某个 rsid 的卡片 HTML（卡片里嵌套了 <div>，按"下一条卡片"截断更稳）。 */
function cardOf(html, rsid) {
  const start = html.indexOf(`data-rsid="${rsid}"`);
  assert.ok(start >= 0, `没找到 ${rsid} 的卡片`);

  const open = html.lastIndexOf('class="gene-card', start);
  const cardStart = html.lastIndexOf('<', open);

  const nextOpen = html.indexOf('class="gene-card snp-card', start + 10);
  const cardEnd = nextOpen === -1 ? html.length : html.lastIndexOf('<', nextOpen);
  return html.slice(cardStart, cardEnd);
}

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

test('★ 卡片按面板类别分组，且风险类（心脏 → 损伤）置顶', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const order = [...html.matchAll(/<section class="loci-group" data-category="([a-z_]+)"/g)]
    .map(match => match[1]);
  assert.deepEqual(order, ['cardiac_risk', 'injury_risk', 'power', 'recovery']);

  // 组标题带类别名与位点数
  assert.match(html, /loci-group__name">心脏风险/);
  assert.match(html, /loci-group__name">损伤风险/);
  assert.equal(countOccurrences(html, 'class="loci-group"'), 4);
});

test('★ 每张卡片的底色/色条/角标来自 findings 的 classification', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const expectations = [
    ['rs12722', 'risk', '风险'],
    ['rs4880', 'caution', '需留意'],
    ['rs1815739', 'advantage', '有优势'],
    ['rs1800012', 'neutral', '中性'],
    ['rs679620', 'not_tested', '未检出'],
  ];
  for (const [rsid, bucket, label] of expectations) {
    const card = cardOf(html, rsid);
    assert.match(card, new RegExp(`snp-card--${bucket}`), `${rsid} 的卡片没有 ${bucket} 样式类`);
    assert.match(card, new RegExp(`data-classification="${bucket}"`));
    assert.match(card, new RegExp(`snp-badge--${bucket}">${label}<`), `${rsid} 缺少「${label}」角标`);
  }
});

test('★ ACTN3 慢肌型是中性而不是风险（"某方面不突出"≠健康风险）', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const card = cardOf(html, 'rs9999999');
  assert.match(card, /data-classification="neutral"/);
  assert.doesNotMatch(card, /snp-card--risk|snp-badge--risk/);
});

test('★ 未检出与中性分开：not_called 的位点不算"测了没事"', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const card = cardOf(html, 'rs679620');
  assert.match(card, /data-classification="not_tested"/);
  assert.match(card, /未检出/);
  assert.doesNotMatch(card, /snp-card--neutral/);

  // 覆盖率行把"未检出或无法解读"单独报出来
  assert.match(html, /loci-legend__coverage/);
  assert.match(html, /共 8 个位点：直接观测 7 · 推定参考 0 · 未检出或无法解读 1/);
});

test('effect_applies=false（杂合携带者）归中性，不套用 ALT 的风险', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const card = cardOf(html, 'rs970547');
  assert.match(card, /data-classification="neutral"/);
  assert.doesNotMatch(card, /snp-card--risk/);
});

test('老报告没有 classification 时不加角标（不猜、也不当成中性）', async () => {
  const legacy = [{
    gene: 'COL5A1', rsid: 'rs12722', category: 'injury_risk', status: 'detected',
    user_genotype: 'TT', display_genotype: 'T/T', effect_applies: true,
    phenotype_conclusion: '肌腱/韧带风险可能升高',
  }];
  const env = await boot({ findings: legacy, coverage: null });
  const html = textOf(env.nodes, 'genes-main');

  const card = cardOf(html, 'rs12722');
  assert.match(card, /data-classification="unknown"/);
  assert.doesNotMatch(card, /snp-badge--risk"?>风险</, '缺字段时不得显示"风险"角标');
  assert.doesNotMatch(card, /snp-badge--neutral/, '也不得冒充中性');
  // 分类角标（面板类别）仍然保留
  assert.match(card, /snp-badge--category">损伤风险</);
});

test('卡片保留面板类别角标（分组之外仍能看出这基因管什么）', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  assert.match(cardOf(html, 'rs12722'), /snp-badge--category">损伤风险</);
  assert.match(cardOf(html, 'rs4880'), /snp-badge--category">恢复</);
});

test('页面必须写明"风险"的边界与图例口径', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const note = (html.match(/<p class="loci-legend__note">([\s\S]*?)<\/p>/) || [, ''])[1];
  assert.match(note, /风险只指有证据支持的健康与安全风险/, '必须解释"风险"只指健康/安全风险');
  assert.match(note, /算中性，不算风险/, '必须明确"某方面不突出"不算风险');

  // 五个图例项各有一条说明
  const legend = (html.match(/<ul class="loci-legend__items">([\s\S]*?)<\/ul>/) || [, ''])[1];
  for (const label of ['风险', '需留意', '有优势', '中性', '未检出']) {
    assert.match(legend, new RegExp(`>${label}<`), `图例缺少「${label}」`);
  }
});

test('组内小结只数非中性项，且无风险时不编造', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  // 损伤风险组：1 风险 + 1 中性 + 1 携带者(中性) + 1 未检出
  const injuryGroup = html.slice(
    html.indexOf('data-category="injury_risk"'),
    html.indexOf('data-category="power"'),
  );
  assert.match(injuryGroup, /loci-group__tally">风险 1</);
  assert.doesNotMatch(injuryGroup, /有优势/, '损伤风险组里没有优势项，不该出现"有优势"');

  // 爆发力组：1 优势 + 1 中性，不出现"风险"
  const powerGroup = html.slice(html.indexOf('data-category="power"'));
  assert.match(powerGroup, /loci-group__tally">有优势 1</);
});

test('组内排序把风险项排在前面（安全优先）', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  const injuryGroup = html.slice(
    html.indexOf('data-category="injury_risk"'),
    html.indexOf('data-category="power"'),
  );
  const rsids = [...injuryGroup.matchAll(/data-rsid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(rsids[0], 'rs12722', '风险项应排在该组最前');
  assert.ok(rsids.indexOf('rs679620') > rsids.indexOf('rs1800012'), '未检出项应排在最后');
});

/* --------------------------------------------------------------------------
   卡片排布统一 + 整卡可点（产品 2026-10-17）
   -------------------------------------------------------------------------- */

test('★ 每张卡的排布一致：基因名 + 基因型一行，rsid 单独一行', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  for (const rsid of ['rs12722', 'rs4880', 'rs1815739', 'rs679620']) {
    const card = cardOf(html, rsid);
    // 第一行：<h3>基因名</h3><span class="snp-genotype">基因型</span>，都在 .snp-header 里
    const header = (card.match(/<div class="snp-header">([\s\S]*?)<\/div>/) || [, ''])[1];
    assert.match(header, /<h3>[^<]+<\/h3>/, `${rsid}: 基因名要在第一行`);
    assert.match(header, /<span class="snp-genotype">[^<]+<\/span>/, `${rsid}: 基因型要在第一行`);
    assert.ok(
      header.indexOf('<h3>') < header.indexOf('snp-genotype'),
      `${rsid}: 基因名在左、基因型在右`,
    );
    // 第二行：rsid 自己的块，且不在 header 里
    assert.match(card, /<\/div>\s*<span class="snp-rsid">[^<]+<\/span>/, `${rsid}: rsid 要单独一行`);
    assert.ok(!header.includes('snp-rsid'), `${rsid}: rsid 不能再挤在第一行`);
  }
});

test('★ 不再有"查看详情"：整张卡就是指向详情页的链接', async () => {
  const env = await boot();
  const html = textOf(env.nodes, 'genes-main');

  assert.ok(!html.includes('查看详情'), '按钮文案要消失（i18n 键也已删除）');
  assert.ok(!html.includes('btn-link'), '不能再留 .btn-link 按钮');

  const card = cardOf(html, 'rs12722');
  assert.match(card, /^<a class="gene-card snp-card/, '卡片本身应是 <a>');
  assert.match(
    card,
    /href="gene-detail\.html\?rsid=rs12722(?:&amp;|&)report=r1"/,
    'href 要带 rsid 与 report（详情页自己按这两个参数取数）',
  );
  assert.match(card, /<\/a>\s*$/, '卡片应以 </a> 收尾');
});
