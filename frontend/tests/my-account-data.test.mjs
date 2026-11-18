/**
 * 「我的」页真实数据回归：昵称、四个统计数字、以及**不再有 mock 兜底**。
 *
 * 修的三件事（都在页面上产生过"看起来正常"的错误结果）：
 *
 * 1. `getMockUserStats()` 恒返回 45 天 / 68 次 / 82 小时 / 7 天连击，与用户实际
 *    训练记录无关；`my.html` 里四个数字还写死着 `0`。
 *    → 现在断言数字来自 `GET /training/stats`，读不到时是 0 + 明确提示。
 * 2. 拿不到登录态时 `getMockUser()` 会兜底成 `Alex / alex@example.com / free`，
 *    于是一个 **Premium 账号也会看到"当前"落在 Free 卡片上**（用户报告的
 *    "升级后下方当前权益还是 free"）。→ 现在失败必须回登录页，绝不渲染假账户。
 * 3. 昵称输入框的默认值写死在 HTML 里，保存只改内存（`// TODO: 发送到API`），
 *    后端 `users` 表根本没有这个字段。→ 现在保存必须真的 PATCH `/auth/me`。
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
  FRONTEND_DIR,
} from './helpers/dom-stub.mjs';

/** `/auth/me` 的真实响应形状。 */
function meData({ tier = 'free', nickname = null, email = 'runner@example.com' } = {}) {
  return {
    success: true,
    data: {
      user_id: 'u-1',
      email,
      nickname,
      language: 'zh_CN',
      status: 'active',
      membership: { tier, status: 'active', expires_at: null, auto_renew: false },
    },
  };
}

const STATS = {
  success: true,
  data: { total_days: 12, total_sessions: 30, total_hours: 27.5, current_streak: 3 },
};

/**
 * 启动页面。
 *
 * @param {object} options
 * @param {object} [options.me] `/auth/me` 响应体；传 `null` 让接口失败（模拟掉登录态）
 * @param {object} [options.stats] `/training/stats` 响应体；传 `null` 让接口失败
 * @param {boolean} [options.authenticated] localStorage 里是否带 token
 */
async function boot({ me = meData(), stats = STATS, authenticated = true } = {}) {
  const env = createEnvironment({
    token: authenticated ? 'test-token' : '',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) {
        if (!me) return jsonResponse({ success: false, error: { code: 'X' } }, 500);
        return jsonResponse(me);
      }
      if (url.includes('/training/stats')) {
        if (!stats) return jsonResponse({ success: false, error: { code: 'X' } }, 500);
        return jsonResponse(stats);
      }
      return jsonResponse({ success: true, data: {} });
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'my-app.js']);
  await settle(150);
  return env;
}

function text(env, id) {
  // 真实 DOM 的 textContent setter 会把数字转成字符串，桩保留原值，这里统一成字符串。
  return String(env.nodes.get(id).textContent);
}

// ── 四个统计数字 ────────────────────────────────────────────────────────────

test('统计数字来自 /training/stats，不再有任何 mock 常量', async () => {
  const env = await boot();

  assert.equal(text(env, 'totalDays'), '12');
  assert.equal(text(env, 'totalSessions'), '30');
  assert.equal(text(env, 'totalHours'), '27.5h');
  assert.equal(text(env, 'currentStreak'), '3');

  assert.ok(env.calls.some((call) => call.url.includes('/training/stats')),
    '页面必须真的去读训练统计');
});

test('my.html / my-app.js 里不许再出现那组 mock 数字与 mock 数据源', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'my.html'), 'utf8');
  const app = fs.readFileSync(path.join(FRONTEND_DIR, 'my-app.js'), 'utf8');

  // 注释里提到这两个名字是"历史说明"，这里只禁**函数定义**（真·数据源复活）。
  assert.doesNotMatch(app, /function\s+getMockUserStats|function\s+getMockUser\b/,
    'mock 数据源不得复活');
  assert.doesNotMatch(app, /totalDays:\s*45|totalSessions:\s*68|totalHours:\s*82|currentStreak:\s*7/);
  // 统计卡初值必须是 "—"（读回来之前显示 0 会被读成"你确实没练过"）
  assert.doesNotMatch(html, /class="stat-value" id="totalDays">0</);
  assert.match(html, /class="stat-value" id="totalDays">—</);
});

test('零训练时四个数字是 0（不是任何非零兜底）', async () => {
  const env = await boot({
    stats: {
      success: true,
      data: { total_days: 0, total_sessions: 0, total_hours: 0, current_streak: 0 },
    },
  });

  assert.equal(text(env, 'totalDays'), '0');
  assert.equal(text(env, 'totalSessions'), '0');
  assert.equal(text(env, 'totalHours'), '0h');
  assert.equal(text(env, 'currentStreak'), '0');
});

test('统计接口失败时保持 0 并提示，而不是编造数字或白屏', async () => {
  const env = await boot({ stats: null });

  assert.equal(text(env, 'totalDays'), '0');
  assert.notEqual(env.nodes.get('statsError').style.display, 'none',
    '读不到统计时必须明确提示');
  // 用户信息仍然正常渲染（统计失败不影响账号信息）
  assert.equal(text(env, 'userEmail'), 'runner@example.com');
});

// ── 会员卡片（issue 2）───────────────────────────────────────────────────────

test('升级到 premium 后：Free 卡片的"当前"必须消失', async () => {
  const env = await boot({ me: meData({ tier: 'premium' }) });

  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none');
  assert.notEqual(env.nodes.get('premiumTierMarker').style.display, 'none');
  assert.equal(text(env, 'membershipBadge'), 'PREMIUM');
});

test('拿不到登录态时必须回登录页，而不是渲染 mock 的 Free 账户', async () => {
  const env = await boot({ me: null, stats: null });

  assert.equal(env.sandbox.location.href, 'login.html',
    '接口失败不能静默显示一个假账户');
  // 关键：绝不能出现 mock 兜底里的 Alex / alex@example.com
  assert.notEqual(text(env, 'userEmail'), 'alex@example.com');
  assert.equal(text(env, 'userName'), '');
});

test('未登录（没有 token）时也回登录页', async () => {
  const env = await boot({ authenticated: false });
  assert.equal(env.sandbox.location.href, 'login.html');
});

test('等级名大小写混写也能认出来（不能被兜底成 FREE）', async () => {
  const env = await boot({ me: meData({ tier: 'Professional' }) });

  assert.equal(text(env, 'membershipBadge'), 'PROFESSIONAL');
  assert.notEqual(env.nodes.get('professionalTierMarker').style.display, 'none');
});

// ── 昵称（issue 3）─────────────────────────────────────────────────────────

test('没设过昵称时输入框留空、显示回退成邮箱前缀', async () => {
  const env = await boot({ me: meData({ nickname: null }) });

  assert.equal(env.nodes.get('nicknameInput').value, '');
  assert.equal(text(env, 'userName'), 'runner', '没设昵称时显示邮箱前缀作为占位');
  assert.equal(text(env, 'avatarText'), 'R');
});

test('设过昵称时输入框与卡片都用昵称', async () => {
  const env = await boot({ me: meData({ nickname: '铁人小王' }) });

  assert.equal(env.nodes.get('nicknameInput').value, '铁人小王');
  assert.equal(text(env, 'userName'), '铁人小王');
  assert.equal(text(env, 'avatarText'), '铁');
});

test('保存昵称会 PATCH /auth/me（不再只改内存）', async () => {
  const env = await boot({ me: meData({ nickname: null }) });

  env.nodes.get('nicknameInput').value = '  铁人小王  ';
  env.nodes.get('saveAccountBtn').click();
  await settle(50);

  const patch = env.calls.find((call) => call.method === 'PATCH' && call.url.includes('/auth/me'));
  assert.ok(patch, '保存必须真的发请求，否则刷新就丢');
  assert.deepEqual(patch.body, { nickname: '铁人小王' }, '提交前要去掉首尾空白');
  assert.equal(env.alerts.at(-1), '账户信息已保存');
});

test('昵称为空时不发请求，直接提示', async () => {
  const env = await boot({ me: meData({ nickname: 'Alex' }) });

  env.nodes.get('nicknameInput').value = '   ';
  env.nodes.get('saveAccountBtn').click();
  await settle(50);

  assert.ok(!env.calls.some((call) => call.method === 'PATCH'), '空昵称不该打后端');
  assert.equal(env.alerts.at(-1), '昵称不能为空');
});

test('超长昵称前端先拦下（提示里带上限）', async () => {
  const env = await boot({ me: meData({ nickname: 'Alex' }) });

  env.nodes.get('nicknameInput').value = 'x'.repeat(41);
  env.nodes.get('saveAccountBtn').click();
  await settle(50);

  assert.ok(!env.calls.some((call) => call.method === 'PATCH'));
  assert.match(env.alerts.at(-1), /40/);
});

test('后端拒绝时把原因说清楚，而不是静默失败', async () => {
  const env = createEnvironment({
    token: 'test-token',
    fetchImpl: (url, options) => {
      if (url.includes('/auth/me') && (options.method || 'GET').toUpperCase() === 'PATCH') {
        return jsonResponse(
          { success: false, error: { code: 'INVALID_REQUEST', message: '请求参数无效' } },
          400,
        );
      }
      if (url.includes('/auth/me')) return jsonResponse(meData({ nickname: 'Alex' }));
      if (url.includes('/training/stats')) return jsonResponse(STATS);
      return jsonResponse({ success: true, data: {} });
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'my-app.js']);
  await settle(150);

  env.nodes.get('nicknameInput').value = 'x'.repeat(41);
  env.nodes.get('saveAccountBtn').click();
  await settle(50);

  assert.match(env.alerts.at(-1), /40/, '后端拒绝也要给出可读原因');
});

test('保存成功后页面立即显示新昵称（并用后端返回刷新会员信息）', async () => {
  const env = createEnvironment({
    token: 'test-token',
    fetchImpl: (url, options) => {
      if (url.includes('/auth/me') && (options.method || 'GET').toUpperCase() === 'PATCH') {
        return jsonResponse(meData({ tier: 'premium', nickname: '铁人小王' }));
      }
      if (url.includes('/auth/me')) return jsonResponse(meData({ nickname: null }));
      if (url.includes('/training/stats')) return jsonResponse(STATS);
      return jsonResponse({ success: true, data: {} });
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'my-app.js']);
  await settle(150);

  env.nodes.get('nicknameInput').value = '铁人小王';
  env.nodes.get('saveAccountBtn').click();
  await settle(50);

  assert.equal(text(env, 'userName'), '铁人小王');
  assert.equal(text(env, 'membershipBadge'), 'PREMIUM');
  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none');
});
