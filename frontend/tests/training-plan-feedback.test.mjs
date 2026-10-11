/**
 * 训练计划页"当前计划为何是这样"卡片（合并了原「基因优化」+「训练反馈调整」两张卡）。
 *
 * 覆盖 2026-10-10 的改造：
 *  1. 单一数据源：页面调用 `GET /training/plans/<id>/optimization`（与基因页共用），
 *     详情接口的 `genetic_optimization` 仅作为降级回退；
 *  2. 必须直接告诉用户"最后一次微调是什么时候、因为什么"（练后反馈 / 基因数据）；
 *  3. 安全项（暂停 / 就医 / 训练限制 / 恢复手段）与命中的规则要可见；
 *  4. 点击"根据本周反馈调整计划"仍要真的调用 apply-adjustment。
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
  click,
  textOf,
} from './helpers/dom-stub.mjs';

const PLAN_LIST = {
  success: true,
  data: [{
    id: 'p1',
    goal: '增肌',
    plan_type: '增肌',
    duration_weeks: 4,
    current_week: 2,
    status: 'active',
    created_at: '2026-10-01T00:00:00Z',
  }],
};

const PLAN_DETAIL = {
  success: true,
  data: {
    plan: {
      id: 'p1',
      current_week: 2,
      duration_weeks: 4,
      aerobic_ratio: 0.65,
      strength_ratio: 0.35,
      rest_days_per_week: 3,
      intensity_modifier: 0.7,
      volume_modifier: 0.77,
      genetic_optimization: {
        enabled: true,
        aerobic_ratio: 0.65,
        strength_ratio: 0.35,
        rest_days_per_week: 2,
        intensity_modifier: 0.7,
        volume_modifier: 1.0,
        rules_version: '1.0.0',
        triggered_rules: [{ id: 'safety_006', name: '心脏风险：心肌病（LMNA）', layer: 'safety' }],
        quality_gate: { usable_genes: 26, blocked: [{ gene: 'LMNA', reason: 'x' }] },
        conflicts: [{ field: 'aerobic_ratio', from: 0.6, to: 0.65, resolved_by: 'bias_006' }],
        clamps_applied: [{ field: 'intensity_modifier', from: 0.612, to: 0.7 }],
      },
    },
    sessions: [],
  },
};

/** 后端新端点：`GET /training/plans/p1/optimization` 的形状（真实字段名） */
const OPTIMIZATION = {
  success: true,
  data: {
    plan_id: 'p1',
    goal: '增肌',
    rules_version: '1.0.0',
    generated_at: '2026-10-01T00:00:00Z',
    last_fine_tune: {
      at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      source: 'feedback',
      reason: '第 2 周练后反馈',
      reason_code: 'week_2_feedback',
      week_num: 2,
      signals: ['本周 2 条反馈', '疲劳 7.0/10', '睡眠差'],
      rule_count: 3,
      rules: [{ id: 'fb_001', name: '疲劳偏高', layer: 'feedback' }],
      changes: [
        {
          field: 'volume_modifier', label: '训练量系数',
          from: 1.0, to: 0.77, from_display: '1.00', to_display: '0.77',
        },
      ],
    },
    origins: [
      { source: 'genetic', label: '基因优化', at: '2026-10-01T00:00:00Z', rule_count: 9, rules: [] },
      { source: 'feedback', label: '练后反馈', at: '2026-10-08T00:00:00Z', rule_count: 3, rules: [] },
    ],
    current_parameters: {
      aerobic_ratio: 0.65, strength_ratio: 0.35, rest_days_per_week: 3,
      intensity_modifier: 0.7, volume_modifier: 0.77,
    },
    current_parameters_display: {
      aerobic_ratio: '65%', strength_ratio: '35%', rest_days_per_week: '3 天',
      intensity_modifier: '0.70', volume_modifier: '0.77',
    },
    changes: [
      {
        field: 'volume_modifier', label: '训练量系数',
        from: 1.0, to: 0.77, from_display: '1.00', to_display: '0.77',
      },
    ],
    safety: {
      source: 'feedback',
      halt_recommended: false,
      requires_medical_clearance: true,
      restrictions: [
        { code: 'avoid_high_intensity', label: '避免高强度训练' },
        { code: 'stop_if_symptoms', label: '出现胸闷/心悸/晕厥等症状立即停止' },
      ],
      medical_notes: [{ rule_id: 'safety_006', required: true, reason: '请先完成心脏专科评估' }],
      recovery_techniques: [{ code: 'sleep_hygiene', label: '睡眠管理' }],
      notes: ['睡眠不足期间维持现有强度，不安排递增'],
    },
    quality_gate: { usable_genes: 26, blocked: [{ gene: 'LMNA', reason: 'x' }] },
    conflicts: [{ field: 'aerobic_ratio', from: 0.6, to: 0.65, resolved_by: 'bias_006' }],
    clamps_applied: [{ field: 'intensity_modifier', from: 0.612, to: 0.7 }],
    science: [
      {
        rule_id: 'safety_006', rule_name: '心脏风险：心肌病（LMNA）', layer: 'safety',
        layer_label: '安全', gene: 'LMNA', rsid: 'rs4641', phenotype: '心肌病风险',
        evidence_strength: '强', references: ['PMID: 12345678'],
        your_genotype: 'CC', genotype_matched: true,
        effects: [{ type: 'intensity_cap', effect: '强度上限 0.70', reason: '避免心脏负荷峰值' }],
      },
      {
        rule_id: 'fb_001', rule_name: '疲劳偏高', layer: 'feedback', layer_label: '训练反馈',
        gene: null, effects: [{ type: 'volume_reduction', effect: '训练量 -10%', reason: '周均疲劳偏高' }],
        feedback_conditions_display: [{ field: 'avg_fatigue', display: '周均疲劳 ≥ 5' }],
      },
    ],
  },
};

const APPLY_RESPONSE = {
  success: true,
  data: {
    applied: true,
    week_num: 2,
    previous_parameters: { intensity_modifier: 0.8 },
    new_parameters: { intensity_modifier: 0.75 },
    halt_recommended: false,
  },
};

function buildFetch({ optimization = OPTIMIZATION } = {}) {
  return (url) => {
    if (url.includes('apply-adjustment')) return jsonResponse(APPLY_RESPONSE);
    if (url.includes('/optimization')) {
      return optimization
        ? jsonResponse(optimization)
        : jsonResponse({ success: false, error: { message: 'boom' } }, 500);
    }
    if (url.endsWith('/training/plans')) return jsonResponse(PLAN_LIST);
    if (url.includes('/training/plans/')) return jsonResponse(PLAN_DETAIL);
    if (url.includes('/training/sessions')) return jsonResponse({ success: true, data: [] });
    return jsonResponse({ success: false }, 404);
  };
}

async function boot({ optimization = OPTIMIZATION, planDetail = PLAN_DETAIL } = {}) {
  const calls = [];
  const env = createEnvironment({
    search: '',
    fetchImpl: (url) => {
      calls.push(url);
      if (url.includes('/training/plans/') && url.endsWith('/p1') && planDetail !== PLAN_DETAIL) {
        return jsonResponse(planDetail);
      }
      return buildFetch({ optimization })(url);
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-plan-app.js']);
  await settle(150);
  return { ...env, calls };
}

test('页面读取统一数据源，并直接说明"最后微调时间 + 原因"', async () => {
  const { nodes, calls } = await boot();

  assert.ok(
    calls.some((url) => /\/training\/plans\/p1\/optimization$/.test(url)),
    `应请求优化说明接口，实际：${calls.join(', ')}`,
  );

  assert.equal(nodes.get('planRationaleCard').style.display, 'block');

  const fineTune = textOf(nodes, 'rationaleFineTune');
  assert.match(fineTune, /最后微调/);
  assert.match(fineTune, /2 小时前/);
  assert.match(fineTune, /练后反馈/);
  assert.match(fineTune, /第 2 周/);
  assert.match(fineTune, /疲劳 7\.0\/10/);
  assert.match(fineTune, /训练量系数 1\.00→0\.77/);
});

test('来源标签区分基因数据与练后反馈', async () => {
  const { nodes } = await boot();

  const origins = textOf(nodes, 'rationaleOrigins');
  assert.match(origins, /基因优化 · 命中 9 条/);
  assert.match(origins, /练后反馈 · 命中 3 条/);
  // 相对时间（"1 天前" / "10 天前" 都算合格）
  assert.match(origins, /天前|小时前|分钟前/);
});

test('当前参数来自后端（含训练量），变化有前后对比', async () => {
  const { nodes } = await boot();

  assert.match(textOf(nodes, 'aerobicValue'), /65%/);
  assert.match(textOf(nodes, 'strengthValue'), /35%/);
  assert.match(textOf(nodes, 'intensityValue'), /0\.70/);
  assert.match(textOf(nodes, 'volumeValue'), /0\.77/);
  assert.match(textOf(nodes, 'restDaysValue'), /3 天/);

  const changes = textOf(nodes, 'rationaleChanges');
  assert.match(changes, /训练量系数/);
  assert.match(changes, /1\.00/);
  assert.match(changes, /0\.77/);
});

test('安全提示、训练限制与命中规则可见', async () => {
  const { nodes } = await boot();

  const alerts = textOf(nodes, 'geneticAlerts');
  assert.match(alerts, /需要先完成医学评估/);
  assert.match(alerts, /请先完成心脏专科评估/);

  const details = textOf(nodes, 'geneticDetails');
  assert.match(details, /避免高强度训练/);
  assert.match(details, /出现胸闷\/心悸\/晕厥等症状立即停止/);
  assert.match(details, /睡眠管理/);
  assert.match(details, /睡眠不足期间维持现有强度/);
  assert.match(details, /心脏风险：心肌病（LMNA）/);
  assert.match(details, /证据 强/);
  assert.match(details, /强度上限 0\.70/);

  const meta = textOf(nodes, 'geneticMeta');
  assert.match(meta, /规则库 v1\.0\.0/);
  assert.match(meta, /命中 2 条规则/);
  assert.match(meta, /1 个位点因质量\/方向问题未参与决策/);
  assert.match(meta, /1 处占比覆盖/);
  assert.match(meta, /1 项被安全边界夹紧/);
});

test('没有反馈微调时，明确写"尚未因练后反馈微调"', async () => {
  const noFineTune = {
    success: true,
    data: { ...OPTIMIZATION.data, last_fine_tune: null, changes: [], origins: [OPTIMIZATION.data.origins[0]] },
  };
  const { nodes } = await boot({ optimization: noFineTune });

  const fineTune = textOf(nodes, 'rationaleFineTune');
  assert.match(fineTune, /尚未因练后反馈微调/);
  assert.match(fineTune, /基因优化/);
  assert.equal(nodes.get('rationaleChanges').style.display, 'none');
});

test('优化说明接口失败时降级用计划详情字段，而不是白屏', async () => {
  const { nodes } = await boot({ optimization: null });

  assert.equal(nodes.get('planRationaleCard').style.display, 'block');
  assert.match(textOf(nodes, 'rationaleFineTune'), /基因优化|练后反馈/);
  assert.match(textOf(nodes, 'aerobicValue'), /65%/);
});

test('点击"根据本周反馈调整计划"会调用 apply-adjustment 接口', async () => {
  const { nodes, calls } = await boot();

  const handled = click(nodes, 'applyAdjustmentBtn');
  assert.equal(handled, 1, '按钮应绑定 click 处理器');
  await settle(150);

  assert.ok(
    calls.some((url) => url.includes('/training/plans/p1/apply-adjustment')),
    `应调用调整接口，实际：${calls.join(', ')}`,
  );
  assert.match(textOf(nodes, 'feedbackAdjustmentStatus'), /已应用/);
});

test('没有基因数据也没有计划优化时不显示卡片', async () => {
  const env = createEnvironment({
    fetchImpl: (url) => {
      if (url.includes('/optimization')) return jsonResponse({ success: true, data: {} });
      if (url.endsWith('/training/plans')) return jsonResponse(PLAN_LIST);
      if (url.includes('/training/plans/')) {
        return jsonResponse({
          success: true,
          data: {
            plan: { id: 'p1', current_week: 1, duration_weeks: 2, genetic_optimization: { enabled: false } },
            sessions: [],
          },
        });
      }
      return jsonResponse({ success: true, data: [] });
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-plan-app.js']);
  await settle(150);

  assert.equal(env.nodes.get('planRationaleCard').style.display, 'none');
});

test('折叠：头部（标题 + 最后微调 + 参数）始终可见，其余收进 #rationaleBody', async () => {
  const { nodes, store } = await boot();

  const body = nodes.get('rationaleBody');
  const toggle = nodes.get('rationaleToggle');
  const label = nodes.get('rationaleToggleLabel');

  // 默认展开，且 aria 与视觉状态一致
  assert.equal(body.hidden, false, '默认应展开');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(label.textContent, '收起');

  click(nodes, 'rationaleToggle');
  assert.equal(body.hidden, true, '点击应收起正文');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false', 'aria-expanded 必须同步');
  assert.equal(label.textContent, '展开');
  assert.equal(store.get('sportif-rationale-collapsed'), '1', '折叠状态要记进 localStorage');

  // 折叠的只是正文：结论行与参数仍在头部（否则这页就丢了"现状"）
  assert.match(textOf(nodes, 'rationaleFineTune'), /基因优化|练后反馈/);
  assert.match(textOf(nodes, 'aerobicValue'), /65%/);

  click(nodes, 'rationaleToggle');
  assert.equal(body.hidden, false);
  assert.equal(label.textContent, '收起');
  assert.equal(store.get('sportif-rationale-collapsed'), '0');
});

test('折叠状态跨刷新保持（localStorage 里有记录就按记录初始渲染）', async () => {
  const env = createEnvironment({
    search: '',
    storage: { 'sportif-rationale-collapsed': '1' },
    fetchImpl: buildFetch({ optimization: OPTIMIZATION }),
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-plan-app.js']);
  await settle(150);

  assert.equal(env.nodes.get('rationaleBody').hidden, true, '记住的折叠状态应在初始化时生效');
  assert.equal(env.nodes.get('rationaleToggle').getAttribute('aria-expanded'), 'false');
  assert.equal(env.nodes.get('rationaleToggleLabel').textContent, '展开');
});
