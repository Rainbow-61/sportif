/**
 * 训练计划页「目标部位」必须显示**肌群**，不能显示动作名。
 *
 * 事故症状：详情区显示「目标部位: 卧推、高位下拉、侧平举」——和下面「动作列表」一模一样。
 * 根因：后端 `training_sessions.target_muscle_groups`（接口字段 `target_muscles`）里存的是
 * **动作名**（backend/training_plan_service.py 的 `_extract_muscle_groups()` 直接抄
 * `exercises_data[].name`），前端当年把它当肌群直接渲染。
 *
 * 现在的契约：
 *   1. 用 `data/muscle-map-mapping.js` 的 `EXERCISE_MUSCLE_MAP` 把动作名翻成肌群
 *      （与体质画像页共用一份表，不再复制词表）；
 *   2. 标签走 `MUSCLE_LABELS`，跟随当前语言（zh / en）；
 *   3. 认不出的名字**不冒充部位**（显示"—"），绝不把动作名再显示一遍；
 *   4. 页面里必须真的挂上映射表（`window.SportifMuscleMap`）——只有测试里手动注入
 *      就说明真实页面取不到表，会永远显示"—"。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  createEnvironment,
  jsonResponse,
  loadScripts,
  settle,
  textOf,
  FRONTEND_DIR,
} from './helpers/dom-stub.mjs';
import { EXERCISE_MUSCLE_MAP, muscleGroupsForExercise } from '../data/muscle-map-mapping.js';

// 用真实映射表当注入值（页面里由 training-plan.html 的 module 脚本挂同一个模块）
const MUSCLE_MAPPING = await import('../data/muscle-map-mapping.js');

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
      aerobic_ratio: 0.5,
      strength_ratio: 0.5,
      rest_days_per_week: 3,
      intensity_modifier: 0.8,
      volume_modifier: 1.0,
    },
    sessions: [],
  },
};

/** 后端真实形态：`target_muscles` 里是动作名（见 routes/training.py 的 get_sessions）。 */
const SESSION = {
  id: 's1',
  date: '2026-10-02',
  type: '胸肩',
  status: 'pending',
  duration: 60,
  target_muscles: ['卧推', '哑铃卧推', '侧平举'],
  exercises: [
    { name: '卧推', sets: 4, reps: 8 },
    { name: '哑铃卧推', sets: 3, reps: 10 },
    { name: '侧平举', sets: 3, reps: 12 },
  ],
};

function boot({ sessions = [SESSION], mapping = MUSCLE_MAPPING, lang } = {}) {
  const env = createEnvironment({
    storage: lang ? { 'sportif-lang': lang } : {},
    fetchImpl: (url) => {
      if (url.endsWith('/training/plans')) return jsonResponse(PLAN_LIST);
      if (url.includes('/training/plans/p1/optimization')) {
        return jsonResponse({ success: false }, 404);
      }
      if (url.includes('/training/sessions')) return jsonResponse({ success: true, data: sessions });
      if (url.includes('/training/plans/')) return jsonResponse(PLAN_DETAIL);
      return jsonResponse({ success: false }, 404);
    },
  });

  if (mapping) env.sandbox.SportifMuscleMap = mapping;

  loadScripts(env.sandbox, ['data/api-client.js', 'training-plan-app.js']);
  return env;
}

/** 打开某个会话的详情（与点击进度卡片同一条路径），返回详情区文本。 */
async function openSessionDetail(env, sessionId = 's1') {
  await settle(150);
  assert.equal(typeof env.sandbox.showSessionDetail, 'function', 'showSessionDetail 未挂出');
  env.sandbox.showSessionDetail(sessionId);
  return textOf(env.nodes, 'sessionDetail');
}

test('「目标部位」显示肌群，不再显示动作名', async () => {
  const detail = await openSessionDetail(boot());

  assert.match(detail, /目标部位/);
  assert.match(detail, /胸大肌/, '应显示动作对应的肌群（卧推 → 胸大肌）');
  assert.match(detail, /三角肌中束/, '侧平举 → 三角肌中束');

  // 事故本体：部位一栏里出现了动作名（动作列表里出现是应该的，这里只看部位那一行）
  const targetLine = detail.split('目标部位')[1].split('</p>')[0];
  assert.doesNotMatch(targetLine, /卧推/, '「目标部位」里不得出现动作名');
  assert.doesNotMatch(targetLine, /侧平举/, '「目标部位」里不得出现动作名');
});

test('目标部位跟随语言（en → 英文肌群名）', async () => {
  const detail = await openSessionDetail(boot({ lang: 'en' }));
  const targetLine = detail.split('目标部位')[1].split('</p>')[0];

  assert.match(targetLine, /Chest/);
  assert.match(targetLine, /Side delts/);
  assert.doesNotMatch(targetLine, /胸大肌/);
});

test('target_muscles 缺失时退回 exercises 里的动作名', async () => {
  const noTargets = { ...SESSION, id: 's2', target_muscles: undefined };
  const detail = await openSessionDetail(boot({ sessions: [noTargets] }), 's2');
  const targetLine = detail.split('目标部位')[1].split('</p>')[0];

  assert.match(targetLine, /胸大肌/);
  assert.doesNotMatch(targetLine, /卧推/);
});

test('认不出的名字不冒充部位（显示"—"）', async () => {
  const unknown = {
    ...SESSION,
    id: 's3',
    target_muscles: ['波比跳'],
    exercises: [{ name: '波比跳', sets: 3, reps: 15 }],
  };
  const detail = await openSessionDetail(boot({ sessions: [unknown] }), 's3');
  const targetLine = detail.split('目标部位')[1].split('</p>')[0];

  assert.match(targetLine, /—/, '认不出时给占位符');
  assert.doesNotMatch(targetLine, /波比跳/, '不得把认不出的动作名当成部位');
});

test('没有映射表时宁可显示"—"，也不退回动作名', async () => {
  const detail = await openSessionDetail(boot({ mapping: null }));
  const targetLine = detail.split('目标部位')[1].split('</p>')[0];

  assert.match(targetLine, /—/);
  assert.doesNotMatch(targetLine, /卧推/, '映射表缺失时不得退回旧实现');
});

test('training-plan.html 真的挂上了映射表（否则真实页面永远显示"—"）', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'training-plan.html'), 'utf8');

  assert.match(html, /<script type="module">/, '页面需要一个 module 脚本引入 ESM 映射表');
  assert.match(html, /data\/muscle-map-mapping\.js/, '必须引入 muscle-map-mapping.js');
  assert.match(html, /window\.SportifMuscleMap\s*=/, '必须把模块挂到 window.SportifMuscleMap');
});

test('训练模板里的每个动作都认得出主发力肌群（新增模板动作时不能漏）', () => {
  // 与 backend/training_plan_service.py 的 TRAINING_TEMPLATES 对齐（增肌 / 减脂 / 力量）
  const templateExercises = [
    '卧推', '高位下拉', '侧平举', '深蹲', '腿部屈伸', '俯卧撑', '划船', '推举',
    '窄握卧推', '引体向上', '杠铃硬拉', '弯举', '腿部下压', '哑铃卧推', '跑步',
    '骑行', '平板支撑', '跳绳',
  ];

  templateExercises.forEach((name) => {
    assert.ok(
      muscleGroupsForExercise(name).primary.length > 0,
      `动作「${name}」没有主发力肌群，「目标部位」会缺一块`,
    );
  });
  assert.ok(Object.keys(EXERCISE_MUSCLE_MAP).length > 0);
});

test('基因规则追加的支持肌群动作也有部位（且不被子串匹配带错）', () => {
  // backend/training_recommendation/rules/safety_rules.py 的 add_support_exercises
  const supportExercises = ['臀中肌激活', '股二头肌弯举', '肩袖肌群训练'];

  supportExercises.forEach((name) => {
    assert.ok(
      muscleGroupsForExercise(name).primary.length > 0,
      `支持肌群动作「${name}」没有主发力肌群`,
    );
  });

  // 「股二头肌弯举」是腘绳肌，不是肱二头肌（精确键必须压过「弯举」的子串匹配）
  assert.deepEqual(muscleGroupsForExercise('股二头肌弯举').primary, ['HAMSTRINGS']);
  assert.deepEqual(muscleGroupsForExercise('臀中肌激活').primary, ['GLUTES', 'ABDUCTORS']);
  assert.deepEqual(muscleGroupsForExercise('肩袖肌群训练').primary, ['SHOULDERS_REAR']);
});
