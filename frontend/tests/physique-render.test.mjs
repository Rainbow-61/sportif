/**
 * physique.html 页面级回归（Node + DOM 桩，无浏览器）。
 *
 * 覆盖需求里真正会坏的三件事：
 *   1. 正/背按钮切换的是 MuscleMap 的 FRONT / BACK 两张图；
 *   2. 悬停肌肉弹出卡片，且卡片里能看到相关信息与"相关基因"（读基因报告 findings）；
 *   3. 点击肌肉会突出显示并固定卡片。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createDomEnvironment,
  findAll,
  musclePaths,
  settle,
} from './helpers/svg-dom-stub.mjs';
import { EMPTY_MUSCLE_COLOR } from '../data/muscle-map-mapping.js';
import { BODY_PALETTE } from '../body-map-musclemap.js';
import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const SESSIONS = [
  {
    id: 's1',
    session_date: new Date().toISOString(),
    session_type: '力量',
    exercises: [{ name: '卧推', sets: 4 }, { name: '深蹲', sets: 4 }],
    feedback: null,
  },
];

const FINDINGS = JSON.stringify([
  {
    gene: 'ACTN3',
    rsid: 'rs1815739',
    status: 'detected',
    effect_applies: true,
    display_genotype: 'C/C',
    category: 'power',
    phenotype_conclusion: '快肌纤维优势，爆发力倾向',
    confidence_score: 0.94,
  },
  {
    gene: 'GDF5',
    rsid: 'rs143383',
    status: 'detected',
    effect_applies: true,
    injury_alert: true,
    category: 'injury_risk',
    phenotype_conclusion: '膝关节骨关节炎风险',
  },
]);

function createViewButtons(env) {
  const front = env.node('button');
  front.dataset = { view: 'front' };
  front.attrs = { class: 'view-btn active', 'data-view': 'front' };

  const back = env.node('button');
  back.dataset = { view: 'back' };
  back.attrs = { class: 'view-btn', 'data-view': 'back' };

  return { front, back };
}

async function bootPage({ store, apiClient, geneticRepository, setup } = {}) {
  const env = createDomEnvironment({ store });
  // 对应 physique.html 里 <aside id="bodyMapCard" … hidden>：卡片默认收起。
  env.getNode('bodyMapCard').hidden = true;
  if (setup) setup(env);

  const globals = globalThis;
  globals.document = env.document;
  globals.localStorage = env.localStorage;
  globals.window = globals;
  globals.apiClient = apiClient;
  globals.geneticRepository = geneticRepository;
  delete globals.Chart;

  await import(`../physique-app.js?case=${Math.random()}`);
  await settle(600);

  return env;
}

function createApiClient({ calls = [], trainingHistory = SESSIONS } = {}) {
  return {
    token: 'test-token',
    calls,
    async request(endpoint) {
      calls.push(endpoint);
      if (endpoint.startsWith('/body-map/muscle')) {
        return {
          success: true,
          data: {
            data: [
              {
                muscle_group_name: '胸',
                muscle_group_name_en: 'Chest',
                last_training_focus: true,
                genetic_highlight: false,
                genetic_injury_risk: null,
              },
            ],
          },
        };
      }
      if (endpoint.startsWith('/body-map/heatmap')) {
        return { success: true, data: { regions: {} } };
      }
      throw new Error(`未预期的请求：${endpoint}`);
    },
    async getUserProfile() {
      return { gender: 'male', has_genetic_data: true };
    },
    async getTrainingHistory() {
      return { success: true, data: { sessions: trainingHistory } };
    },
  };
}

// 刻意使用**真实 API 形状**：列表项字段是 report_id / generated_at（不是 id / created_at），
// findings 是双重编码的 JSON 字符串。取错字段会让所有基因退化成"未检测"，这里做守门。
const geneticRepository = {
  async getReports() {
    return [{ report_id: 'report-1', generated_at: '2026-03-01T00:00:00', report_type: 'sports_performance' }];
  },
  async getReportDetail(reportId) {
    if (!reportId || reportId === 'undefined') {
      throw new Error('报告不存在');
    }
    return { findings: JSON.stringify(FINDINGS) };
  },
};

test('页面：正/背按钮切换到不同视图', async () => {
  const calls = [];
  const buttons = {};

  const page = await bootPage({
    store: new Map([['sportif-lang', 'zh']]),
    apiClient: createApiClient({ calls }),
    geneticRepository,
    setup: (env) => {
      const created = createViewButtons(env);
      buttons.front = created.front;
      buttons.back = created.back;
      env.document.querySelectorAll = (selector) =>
        selector === '[data-view]' ? [created.front, created.back] : [];
    },
  });

  const container = page.getNode('bodyMapContainer');
  assert.ok(musclePaths(container).length > 0, '正面图应已渲染');

  // 数据请求都发生了
  assert.ok(calls.includes('/body-map/muscle'), '应读取身体地图接口');
  assert.ok(calls.includes('/body-map/heatmap?weeks=8'), '应读取不适热力接口');

  // 切到背面
  assert.equal(buttons.back.dispatch('click'), 1);
  await settle(400);

  const groups = new Set(musclePaths(container).map((path) => path.attrs['data-group']));
  assert.ok(groups.has('LATS'), '背面图应包含背阔肌');
  assert.equal(groups.has('CHEST'), false, '背面图不应有胸大肌');
  assert.ok(buttons.back.classList.contains('active'));
  assert.equal(buttons.front.classList.contains('active'), false);
});

test('页面：悬停出卡片（含基因信息），点击固定并高亮', async () => {
  const page = await bootPage({
    store: new Map([['sportif-lang', 'zh']]),
    apiClient: createApiClient({}),
    geneticRepository,
  });

  const card = page.getNode('bodyMapCard');
  const container = page.getNode('bodyMapContainer');
  assert.equal(card.hidden, true, '初始不应显示卡片');

  // 报告读取失败时状态行会明说；这里必须没有（否则说明 report_id 又取错了）
  const status = page.getNode('bodyMapStatus');
  assert.equal(
    status.innerHTML.includes('基因报告读取失败'),
    false,
    `基因报告读取失败：${status.innerHTML}`,
  );

  const chest = musclePaths(container).find((path) => path.attrs['data-group'] === 'CHEST');
  assert.ok(chest, '正面图应有胸大肌');

  chest.dispatch('mouseenter');
  assert.equal(card.hidden, false, '悬停应显示卡片');
  assert.match(card.innerHTML, /胸大肌/);
  // 负荷分必须是"带标签 + 量纲"的正文行，不能是右上角一个没解释的数字
  assert.match(card.innerHTML, /近 28 天负荷分/, '负荷分要有标签');
  assert.match(card.innerHTML, /\d+ <em>\/ 100<\/em>/, '负荷分要带 /100 量纲');
  assert.match(card.innerHTML, /muscle-card-footnote/, '要有负荷分的口径说明');
  assert.equal(card.innerHTML.includes('muscle-card-score'), false, '角标数字应已移除');
  assert.match(card.innerHTML, /ACTN3/, '卡片应显示相关基因');
  assert.match(card.innerHTML, /C\/C/, '卡片应显示用户基因型');
  assert.match(card.innerHTML, /爆发力倾向/, '卡片应显示基因结论');
  assert.equal(card.innerHTML.includes('muscle-card-close'), false, '悬停态不显示关闭按钮');

  // 鼠标移开：延迟收起（避免在肌肉之间移动时卡片闪烁）
  chest.dispatch('mouseleave');
  assert.equal(card.hidden, false, '刚移开时先不收起');
  await settle(220);
  assert.equal(card.hidden, true, '超过延迟后应收起');

  // 点击固定
  chest.dispatch('click');
  assert.equal(card.hidden, false);
  assert.match(card.innerHTML, /已选中/);
  assert.match(card.innerHTML, /muscle-card-close/);
  assert.ok(chest.classList.contains('is-selected'), '被选中的肌肉要突出显示');
  assert.equal(chest.attrs.stroke, BODY_PALETTE.selectedStroke);

  // 移开鼠标时固定卡片不应消失
  chest.dispatch('mouseleave');
  await settle(220);
  assert.equal(card.hidden, false, '固定后移开鼠标不应收起卡片');

  // 同一个肌群反复悬停不得反复重建卡片 DOM（重建会连带重排/重绘整个 section）
  const writesBefore = card.innerHTMLWrites;
  for (let i = 0; i < 6; i += 1) {
    chest.dispatch('mouseenter');
    chest.dispatch('mouseleave');
  }
  assert.equal(card.innerHTMLWrites, writesBefore, '同一肌群不应重复渲染卡片');

  // 换一个肌群点击：卡片应换成该肌群的基因信息。
  // QUADS 现在只关联 ACTN3（骨骼肌基因）—— 结缔组织类位点（GDF5/COL12A1…）已从
  // MUSCLE_GENES 移除，不再出现在地图与悬停卡片里（见 muscle-map-mapping.js 的注释）。
  const quads = musclePaths(container).find((path) => path.attrs['data-group'] === 'QUADS');
  quads.dispatch('mouseenter');
  assert.match(card.innerHTML, /胸大肌/, '固定后悬停其他肌群不应覆盖卡片');
  quads.dispatch('click');
  assert.match(card.innerHTML, /ACTN3/);
  assert.doesNotMatch(card.innerHTML, /GDF5/, '结缔组织类基因不该再出现在地图卡片里');
});

test('页面：未登录时不报错，只渲染空地图', async () => {
  const page = await bootPage({
    store: new Map(),
    apiClient: { token: null, request: async () => ({ success: true, data: null }) },
    geneticRepository: null,
  });

  const container = page.getNode('bodyMapContainer');
  assert.ok(musclePaths(container).length > 0, '未登录也要出图（全中性色）');
  assert.equal(page.getNode('bodyMapCard').hidden, true);

  const fills = new Set(musclePaths(container).map((path) => path.attrs.fill));
  assert.deepEqual(Array.from(fills), [EMPTY_MUSCLE_COLOR], '无数据时应全部是"未训练"色');
});

test('页面：不再有独立的"基因影响"卡片，斜纹含义改由图例说明', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'physique.html'), 'utf8');

  // 删除理由：与悬停卡片、genes.html 三重重复，且与地图无交互；详见 CLAUDE.md
  assert.equal(html.includes('geneImpactCard'), false, '基因影响卡片应已移除');
  assert.equal(html.includes('gene-impact-item'), false, '基因影响样式应已移除');
  assert.equal(html.includes('radarChart'), false, '雷达图应保持移除状态');

  // 但"斜纹 = 该部位近期有不适反馈"必须有人解释，并保留去基因档案页的入口
  assert.match(html, /muscle-map-legend-note/);
  assert.match(html, /斜纹填充：该部位近期有不适反馈/);
  assert.match(html, /genes\.html/);
  // 斜纹的含义已从"基因风险"改为"不适反馈"；细虚线描边方案已废弃
  assert.doesNotMatch(html, /stroke-dasharray/, '不应再有虚线描边的样式');
});
