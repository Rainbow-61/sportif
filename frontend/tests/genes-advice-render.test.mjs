/**
 * 基因页"训练建议"回归。
 *
 * 修复前的状态：这里渲染的是 `report.recommendations`，但 `GET /genetic/reports/<id>`
 * **根本没有这个字段** → 页面永远显示"暂无建议"（一个空壳区块）。
 *
 * 现在的契约：
 *  ① 有计划 → 规则级建议：消费 `GET /training/plans/<id>/optimization`（与训练计划页同一份数据），
 *     按层级列出命中的规则、你的基因型、证据强度、PMID，以及每条规则对训练的影响；
 *  ② 没有计划 → 回退到"报告级建议"（按位点列出训练相关结论），而不是空白；
 *  ③ 安全项（暂停/就医/限制）置顶；
 *  ④ 锚点 `#training-advice` 必须存在（训练计划页会链过来）。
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

const REPORT_LIST = {
  success: true,
  data: { reports: [{ report_id: 'r1', generated_at: '2026-10-01T00:00:00Z' }] },
};

const REPORT_DETAIL = {
  success: true,
  data: {
    report_id: 'r1',
    generated_at: '2026-10-01T00:00:00Z',
    panel_version: 'v3.0.0',
    summary: { power: { score: 4 } },
    findings: [
      {
        gene: 'ACTN3', rsid: 'rs1815739', user_genotype: 'CC', display_genotype: 'C/C',
        status: 'detected', effect_applies: true, category: 'power',
        phenotype_conclusion: '爆发力型', training_impact: '适合爆发力训练',
        recommended_actions: ['安排短距离冲刺'],
      },
      {
        gene: 'LMNA', rsid: 'rs4641', user_genotype: 'CC', status: 'detected',
        effect_applies: true, category: 'cardiac_risk', phenotype_conclusion: '心肌病风险',
        training_impact: '避免高强度', recommended_actions: ['先做心脏评估'],
      },
    ],
  },
};

const ME = {
  success: true,
  data: { id: 'u1', email: 'a@b.com', membership: { tier: 'premium' } },
};

const PLANS = {
  success: true,
  data: [{ id: 'p1', status: 'active', primary_goal: '增肌' }],
};

const OPTIMIZATION = {
  success: true,
  data: {
    plan_id: 'p1',
    goal: '增肌',
    rules_version: '1.0.0',
    generated_at: '2026-10-01T00:00:00Z',
    last_fine_tune: {
      at: '2026-10-08T00:00:00Z',
      reason: '第 1 周练后反馈',
      week_num: 1,
      signals: ['疲劳 7.0/10', '睡眠差'],
      rule_count: 2,
      rules: [],
      changes: [],
    },
    origins: [
      { source: 'genetic', label: '基因优化', at: '2026-10-01T00:00:00Z', rule_count: 9, rules: [] },
      { source: 'feedback', label: '练后反馈', at: '2026-10-08T00:00:00Z', rule_count: 2, rules: [] },
    ],
    safety: {
      source: 'feedback',
      halt_recommended: false,
      requires_medical_clearance: true,
      restrictions: [{ code: 'avoid_high_intensity', label: '避免高强度训练' }],
      medical_notes: [{ rule_id: 'safety_006', required: true, reason: '请先完成心脏专科评估' }],
      recovery_techniques: [],
      notes: [],
    },
    science: [
      {
        rule_id: 'safety_006', rule_name: '心脏风险：心肌病（LMNA）', layer: 'safety',
        layer_label: '安全', gene: 'LMNA', rsid: 'rs4641', phenotype: '心肌病风险',
        evidence_strength: '强', references: ['PMID: 12345678'],
        description: 'LMNA 变异与扩张型心肌病相关',
        your_genotype: 'CC', genotype_matched: true,
        effects: [{ type: 'intensity_cap', effect: '强度上限 0.70', reason: '避免心脏负荷峰值' }],
      },
      {
        rule_id: 'bias_004', rule_name: '爆发力倾向', layer: 'bias', layer_label: '训练倾向',
        gene: 'ACTN3', rsid: 'rs1815739', phenotype: '快肌纤维功能',
        evidence_strength: '中等', references: ['PMID: 12879365'],
        your_genotype: 'CC', genotype_matched: true,
        effects: [{ type: 'strength_ratio', effect: '力量占比 70%', reason: '快肌纤维优势' }],
      },
      {
        rule_id: 'fb_001', rule_name: '疲劳偏高', layer: 'feedback', layer_label: '训练反馈',
        gene: null, effects: [{ type: 'volume_reduction', effect: '训练量 -10%' }],
        feedback_conditions_display: [{ field: 'avg_fatigue', display: '周均疲劳 ≥ 5' }],
      },
    ],
  },
};

function buildEnv({ optimization = OPTIMIZATION, plans = PLANS } = {}) {
  return createEnvironment({
    search: '',
    token: 'test-token',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) return jsonResponse(ME);
      if (url.includes('/training/plans/') && url.includes('/optimization')) {
        return optimization
          ? jsonResponse(optimization)
          : jsonResponse({ success: false }, 500);
      }
      if (url.endsWith('/training/plans')) return jsonResponse(plans);
      if (url.endsWith('/genetic/reports')) return jsonResponse(REPORT_LIST);
      if (url.includes('/genetic/reports/')) return jsonResponse(REPORT_DETAIL);
      return jsonResponse({ success: false, data: [] }, 404);
    },
  });
}

async function boot(options) {
  const env = buildEnv(options);
  loadScripts(env.sandbox, ['data/api-client.js', 'data/genetic-repository.js', 'genes-app.js']);
  await settle(200);
  return env;
}

test('有计划时：训练建议列出规则、层级、基因型、证据与 PMID', async () => {
  const env = await boot();
  const advice = textOf(env.nodes, 'genes-main');

  assert.match(advice, /训练建议/);
  assert.doesNotMatch(advice, /暂无建议/);

  // 层级分组
  assert.match(advice, /安全（1 条）/);
  assert.match(advice, /训练倾向（1 条）/);
  assert.match(advice, /训练反馈（1 条）/);

  // 规则名 + 位点 + 你的基因型 + 证据
  assert.match(advice, /心脏风险：心肌病（LMNA）/);
  assert.match(advice, /rs4641/);
  assert.match(advice, /你的基因型/);
  assert.match(advice, /CC/);
  assert.match(advice, /证据强度：强/);

  // 产品决定（2026-10）：训练建议里**不放参考文献与机理**，只留「证据 → 改变」。
  // 这里反过来守：一旦有人把 PMID / 证据说明 / 机理加回来，这条会失败。
  assert.doesNotMatch(advice, /pubmed\.ncbi\.nlm\.nih\.gov/, '训练建议不再展示文献链接');
  assert.doesNotMatch(advice, /参考：|证据说明：/, '训练建议不再展示文献与证据说明');

  // "这条规则改了什么"（改变本身要保留）
  assert.match(advice, /强度上限 0\.70/);
  assert.match(advice, /力量占比 70%/);

  // 反馈类规则说明触发条件
  assert.match(advice, /周均疲劳 ≥ 5/);

  // 安全提示置顶
  assert.match(advice, /需要先完成医学评估/);
  assert.match(advice, /避免高强度训练/);
});

test('依据行说明来源、规则库版本与最后微调时间', async () => {
  const env = await boot();
  const advice = textOf(env.nodes, 'genes-main');

  assert.match(advice, /基因优化 命中 9 条/);
  assert.match(advice, /练后反馈 命中 2 条/);
  assert.match(advice, /规则库 v1\.0\.0/);
  assert.match(advice, /最后微调/);
  assert.match(advice, /第 1 周练后反馈/);
});

test('训练建议区块带 #training-advice 锚点（训练计划页会链过来）', async () => {
  const env = await boot();
  const html = env.nodes.get('genes-main').innerHTML;
  assert.match(html, /id="training-advice"/);
});

test('没有训练计划时回退到报告级建议，而不是"暂无建议"', async () => {
  const env = await boot({ plans: { success: true, data: [] } });
  const advice = textOf(env.nodes, 'genes-main');

  assert.doesNotMatch(advice, /暂无建议/);
  assert.match(advice, /你还没有训练计划/);
  assert.match(advice, /与训练相关的位点（2 个）/);
  assert.match(advice, /ACTN3/);
  assert.match(advice, /爆发力型/);
  assert.match(advice, /先做心脏评估/);

  // 基因名后面紧跟的 rsID 必须带显式间距类：
  // 基因名会被 emphasizeGeneNames() 包成斜体，斜体溢出会吃掉中间那个空格，
  // 只靠一个空格的话「ACTN3 rs1815739」会贴在一起。
  // （斜体本身在 gene-name-italic.test.mjs 里验证，这里只守间距类。）
  assert.match(advice, /class="locus-rsid"/, 'rsID 应带 .locus-rsid 间距类');
});

test('优化说明接口失败时也要给出报告级建议（不空白）', async () => {
  const env = await boot({ optimization: null });
  const advice = textOf(env.nodes, 'genes-main');

  assert.doesNotMatch(advice, /暂无建议/);
  assert.match(advice, /与训练相关的位点/);
});

test('★ references 是字符串时不能崩（2026-10-11 真实事故）', async () => {
  // 归一化前面板里 23/29 个位点的 references 是字符串：真引用、证据说明、甚至两者混在一起
  const stringRefs = {
    success: true,
    data: {
      ...OPTIMIZATION.data,
      science: [
        {
          ...OPTIMIZATION.data.science[0],
          references: 'PMID: 42076899 / PMID: 32239963',   // 字符串形态的真引用
          evidence_note: '',
        },
        {
          ...OPTIMIZATION.data.science[1],
          references: '万因 / PMID: 36326960',
          evidence_note: '万因',
        },
        {
          ...OPTIMIZATION.data.science[2],
          references: '候选基因研究，结果不一致',              // 完全不是引用
          evidence_note: '候选基因研究，结果不一致',
        },
        {
          ...OPTIMIZATION.data.science[2],
          rule_id: 'recovery_002', rule_name: '恢复优先',
          references: null,                                  // 缺失
          evidence_note: '',
        },
      ],
    },
  };

  const env = await boot({ optimization: stringRefs });
  const advice = textOf(env.nodes, 'genes-main');

  // 没有崩、没有走渲染错误兜底，正文照常渲染
  assert.doesNotMatch(advice, /渲染错误|暂无建议/);
  assert.match(advice, /训练建议/);
  assert.match(advice, /心脏风险：心肌病（LMNA）/);

  // 产品决定（2026-10）：训练建议不再渲染 references，这些字符串形态的引用
  // 已不进入渲染路径。这条测试的初衷是"形态异常的 references 不能把页面搞崩"，
  // 现在改成守住新契约：无论 references 是什么形态，规则照常渲染、且不出文献链接。
  assert.doesNotMatch(advice, /pubmed\.ncbi\.nlm\.nih\.gov/, '训练建议不再展示文献链接');
  assert.doesNotMatch(advice, /证据说明：/, '训练建议不再展示证据说明');
  assert.match(advice, /强度上限 0\.70/, '规则内容本身必须照常渲染');
});

test('★ effects / feedback_conditions 形态异常也不能崩', async () => {
  const odd = {
    success: true,
    data: {
      ...OPTIMIZATION.data,
      science: [
        { ...OPTIMIZATION.data.science[0], effects: '强度上限 0.70' },
        { ...OPTIMIZATION.data.science[2], feedback_conditions_display: ['周均疲劳 ≥ 5'] },
      ],
    },
  };

  const env = await boot({ optimization: odd });
  const advice = textOf(env.nodes, 'genes-main');

  assert.doesNotMatch(advice, /渲染错误/);
  assert.match(advice, /强度上限 0\.70/);
  assert.match(advice, /周均疲劳 ≥ 5/);
});

test('多基因规则按"实际命中的基因"展示，不张冠李戴', async () => {
  const multiGene = {
    success: true,
    data: {
      ...OPTIMIZATION.data,
      science: [
        {
          rule_id: 'bias_006', rule_name: '肥胖风险管理', layer: 'bias', layer_label: '训练倾向',
          gene: 'FTO', genes: ['FTO', 'PPARG'], matched_gene: 'PPARG',
          rsid: 'rs1801282', your_genotype: 'GG', genotype_matched: true,
          gene_matches: [
            { gene: 'FTO', your_genotype: 'TT', matched: false, expected_genotypes: ['CC'] },
            { gene: 'PPARG', your_genotype: 'GG', matched: true, expected_genotypes: ['GG'] },
          ],
          effects: [{ type: 'cardio_ratio', effect: '有氧占比 65%', reason: '肥胖基因风险' }],
        },
      ],
    },
  };

  const env = await boot({ optimization: multiGene });
  const advice = textOf(env.nodes, 'genes-main');

  assert.match(advice, /肥胖风险管理/);
  assert.match(advice, /PPARG/, '应显示真正命中的基因');
  assert.match(advice, /你的基因型/);
  assert.match(advice, /GG/);
  assert.match(advice, /该规则含多基因（FTO\/PPARG）/);
  // 不能把命中基因写成 FTO
  assert.doesNotMatch(advice, /FTO · rs1801282/);
});

test('封面右下角的档案标签：编号 / 日期 / 使用者 / 位点+面板版本', async () => {
  const env = await boot();
  const html = env.nodes.get('genes-main').innerHTML;

  // 四行齐全（键走 i18n，值来自真实数据）
  for (const key of ['档案编号', '生成日期', '使用者', '位点']) {
    assert.match(html, new RegExp(`folder-label__key">${key}<`), `标签缺少「${key}」行`);
  }

  // 值：report_id 短码（大写）、/auth/me 的 email、generated_at、panel_version
  assert.match(html, /folder-label__val">R1</, '档案编号应取 report_id 的短码');
  assert.match(html, /folder-label__val">a@b\.com</, '使用者应取 /auth/me 的 email');
  assert.match(html, /folder-label__val">[^<]*2026[^<]*</, '生成日期应来自 generated_at（不断言本地化格式）');
  assert.match(html, /folder-label__val">[^<]*面板 v3\.0\.0</, '位点行要带面板版本');

  // 位置：外皮内、三层之后（右下角，不是页面底部）
  // ⚠️ 必须匹配**真实标签**，不能用裸类名 —— 模板里的注释也会提到 .folder-stack
  // （"三层纸挂在其内的 .folder-stack 下"），裸 indexOf 会抓到注释、顺序判断就废了。
  const shellAt = html.indexOf('<div class="folder-shell skeu-paper">');
  const stackAt = html.indexOf('<div class="folder-stack" id="genes-folders">');
  const labelAt = html.indexOf('<div class="folder-label">');
  assert.ok(shellAt !== -1, '找不到外皮容器');
  assert.ok(shellAt < stackAt && stackAt < labelAt,
    `档案标签要在档案袋内部、且在三层之后（实际 shell=${shellAt} stack=${stackAt} label=${labelAt}）`);
});

test('档案标签取不到数据时显示 ——（不编造）', async () => {
  // 用户没有 email/user_id（报告里的 report_id/generated_at 会从列表项保留下来，
  // 所以这里只验证"使用者"这一项：拿不到就是 ——，绝不拿别的字段顶上）
  const env = createEnvironment({
    search: '',
    token: 'test-token',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) return jsonResponse({ success: true, data: { membership: { tier: 'premium' } } });
      if (url.includes('/optimization')) return jsonResponse({ success: false }, 500);
      if (url.endsWith('/training/plans')) return jsonResponse({ success: false, data: [] }, 404);
      if (url.endsWith('/genetic/reports')) return jsonResponse(REPORT_LIST);
      if (url.includes('/genetic/reports/')) {
        return jsonResponse({ success: true, data: { panel_version: 'v3.0.0', summary: {}, findings: [] } });
      }
      return jsonResponse({ success: false, data: [] }, 404);
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'data/genetic-repository.js', 'genes-app.js']);
  await settle(200);

  const html = env.nodes.get('genes-main').innerHTML;
  assert.match(html, /<div class="folder-label">/, '取不到字段时标签仍要在');
  const owner = html.match(/使用者<\/span><span class="folder-label__val">([^<]*)</);
  assert.ok(owner, '找不到"使用者"这一行的值');
  assert.equal(owner[1], '—', '取不到使用者时必须显示 ——，不能拿别的字段顶上');
});
