/**
 * 训练"执行 → 完成 → 反馈"写入链路的回归测试。
 *
 * 修的真实 bug（2026-10-10）：`training-active.html` 结束时调用
 * `apiClient.completeTrainingSession()` —— 该方法**从未定义**，后端也**没有会话更新路由**，
 * 异常被 try/catch 吞掉，只写 localStorage 后照样跳转。结果：
 *   · `training_sessions.completed` 永远 0、`duration_minutes` 永远 NULL；
 *   · 计划页的"已完成 / 时长 / 进度"永远不动；
 *   · 反馈页只写 localStorage（代码里写着 TODO），`training_feedback` 永远 0 行 →
 *     周度反馈聚合为空 → 基因→计划的反馈层（Layer 4）没有输入。
 *
 * 这些用例锁住修复后的契约：
 *   ① 结束训练必须 PATCH /training/sessions/<id>，带上 completed 与 duration_minutes；
 *   ② 失败必须**可见**（提示用户 + 本机备份），不能再静默；
 *   ③ 反馈必须 POST 到后端，且量表与字段符合 validate_feedback_data（0-10 / 0-100）；
 *   ④ "跳过反馈"也要把会话标记为完成（产品要求）。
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
  clickOption,
  trigger,
} from './helpers/dom-stub.mjs';

const SESSION_ID = '02c25fb9-2420-431d-8e14-610aadea2ec6';

const SESSION = {
  success: true,
  data: {
    id: SESSION_ID,
    date: '2026-10-11',
    type: '力量',
    status: 'pending',
    duration: null,
    target_muscles: ['胸', '腿'],
    exercises: [
      { exercise_id: 'e1', exercise_name: '卧推', name: '卧推', sets: 3, reps: 10, rest_seconds: 60 },
      { exercise_id: 'e2', exercise_name: '深蹲', name: '深蹲', sets: 3, reps: 10, rest_seconds: 90 },
    ],
  },
};

/** 本地保存的"刚练完"数据（结束训练时写进 localStorage 的那份） */
const LAST_SESSION = {
  sessionId: SESSION_ID,
  duration: 42,
  duration_minutes: 42,
  savedToServer: true,
  exercises: [
    { exercise_name: '卧推', sets: 3, completedSets: [{ reps: 10 }, { reps: 9 }, { reps: 8 }] },
    { exercise_name: '深蹲', sets: 3, completedSets: [{ reps: 10 }, { reps: 10 }] },
  ],
};

function bootActive({ patchStatus = 200 } = {}) {
  const env = createEnvironment({
    search: `?session=${SESSION_ID}`,
    fetchImpl: (url, options) => {
      if (options.method === 'PATCH' || options.method === 'PUT') {
        return patchStatus === 200
          ? jsonResponse({ success: true, data: { id: SESSION_ID, status: 'completed', duration: 42 } })
          : jsonResponse({ success: false, error: { code: 'INTERNAL_ERROR' } }, patchStatus);
      }
      return jsonResponse(SESSION);
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-active-app.js']);
  return env;
}

test('结束训练会 PATCH 会话（completed + duration_minutes）', async () => {
  const env = bootActive();
  await settle(60);

  click(env.nodes, 'endBtn');          // confirm() 默认返回 true
  await settle(80);

  const patches = env.calls.filter((call) => call.method === 'PATCH');
  assert.equal(patches.length, 1, `应恰好发一次 PATCH，实际：${JSON.stringify(env.calls)}`);
  assert.match(patches[0].url, new RegExp(`/training/sessions/${SESSION_ID}$`));
  assert.equal(patches[0].body.completed, true);
  assert.ok(Number.isFinite(patches[0].body.duration_minutes));
  assert.ok(patches[0].body.duration_minutes >= 1, '时长至少 1 分钟，避免 0 被当成"没练"');
  assert.ok(Array.isArray(patches[0].body.exercises));

  // 本机备份保留，便于反馈页读取
  const saved = JSON.parse(env.store.get('lastTrainingSession'));
  assert.equal(saved.sessionId, SESSION_ID);
  assert.equal(saved.savedToServer, true);
  assert.equal(env.alerts.length, 0, '保存成功时不应弹错误提示');
});

test('结束训练保存失败时必须提示用户，而不是静默', async () => {
  const env = bootActive({ patchStatus: 500 });
  await settle(60);

  click(env.nodes, 'endBtn');
  await settle(80);

  assert.ok(env.alerts.length >= 1, '保存失败必须 alert 提示');
  assert.match(env.alerts.join('\n'), /未能保存到服务器/);

  const saved = JSON.parse(env.store.get('lastTrainingSession'));
  assert.equal(saved.savedToServer, false, '失败也要留下本机备份供反馈页重试');
});

test('反馈提交会 POST 到后端，量表与字段符合后端约束', async () => {
  const env = createEnvironment({
    search: `?session=${SESSION_ID}`,
    storage: { lastTrainingSession: LAST_SESSION },
    fetchImpl: () => jsonResponse({ success: true, data: { feedback_id: 'f1', warnings: null } }, 201),
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-feedback-app.js']);
  await settle(60);

  // 量表是 0-10（HTML 不再手写按钮，由脚本渲染）
  assert.equal(clickOption(env.nodes, 'fatigueRating', 7), 1, '疲劳量表应渲染出 0-10 按钮');
  assert.equal(clickOption(env.nodes, 'sorenessRating', 4), 1);

  // 完成率按已完成组数自动预估（5/6 ≈ 83%），这里改成 80
  const rateInput = env.nodes.get('completionRate');
  rateInput.value = '80';
  trigger(env.nodes, 'completionRate', 'input');

  env.nodes.get('notesTextarea').value = '睡得不好，膝盖有点疼';

  click(env.nodes, 'submitBtn');
  await settle(80);

  const posts = env.calls.filter((call) => call.method === 'POST');
  assert.equal(posts.length, 1, `应恰好发一次 POST，实际：${JSON.stringify(env.calls)}`);
  assert.match(posts[0].url, new RegExp(`/training/sessions/${SESSION_ID}/feedback$`));

  const body = posts[0].body;
  assert.equal(body.fatigue_level, 7);
  assert.equal(body.soreness_level, 4);
  assert.equal(body.completion_rate, 80);
  assert.equal(body.subjective_feedback, '睡得不好，膝盖有点疼');
  assert.equal(body.duration_minutes, 42);
  assert.equal(body.pain_presence, false);
  assert.ok(body.fatigue_level <= 10 && body.soreness_level <= 10, '量表必须是 0-10');
  assert.ok(body.completion_rate <= 100, '完成率必须是 0-100');

  assert.match(env.alerts.join('\n'), /已提交/);
  assert.equal(env.store.has('lastTrainingSession'), false, '提交成功后清掉本机训练数据');
});

test('反馈提交失败时不跳转、保留草稿并提示', async () => {
  const env = createEnvironment({
    search: `?session=${SESSION_ID}`,
    storage: { lastTrainingSession: LAST_SESSION },
    fetchImpl: () => jsonResponse({ success: false, error: { message: 'boom' } }, 500),
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-feedback-app.js']);
  await settle(60);

  clickOption(env.nodes, 'fatigueRating', 5);
  clickOption(env.nodes, 'sorenessRating', 3);
  click(env.nodes, 'submitBtn');
  await settle(80);

  assert.match(env.alerts.join('\n'), /反馈提交失败/);
  assert.equal(env.sandbox.location.href, '', '失败时不应跳转');
  assert.equal(env.store.has('lastTrainingSession'), true, '草稿必须保留');
});

test('跳过反馈也要把会话标记为完成', async () => {
  const env = createEnvironment({
    search: `?session=${SESSION_ID}`,
    storage: { lastTrainingSession: LAST_SESSION },
    fetchImpl: (url, options) => (
      options.method === 'PATCH'
        ? jsonResponse({ success: true, data: { id: SESSION_ID, status: 'completed' } })
        : jsonResponse({ success: true, data: {} })
    ),
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'training-feedback-app.js']);
  await settle(60);

  click(env.nodes, 'skipBtn');
  await settle(80);

  const patches = env.calls.filter((call) => call.method === 'PATCH');
  assert.equal(patches.length, 1, `跳过时也要补写完成状态，实际：${JSON.stringify(env.calls)}`);
  assert.equal(patches[0].body.completed, true);
  assert.equal(patches[0].body.duration_minutes, 42);
  assert.equal(env.confirms.length, 1, '跳过需要用户确认');
});
