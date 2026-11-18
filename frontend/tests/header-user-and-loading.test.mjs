/**
 * 页头用户资料（profile-pill）与两页的加载骨架。
 *
 * 修的两个真实问题：
 *
 * 1. **`sports.html` / `exercise-library.html` 页头一直是占位的 "Alex"**。
 *    旧实现只在自己 `DOMContentLoaded` 里 `await getCurrentUser(); updateUserDisplay();`，
 *    依赖"api-client 的监听器一定先注册、且这个请求一定先跑完"这两个巧合；
 *    一旦时序不成立（接口慢、脚本顺序变化），页头就永远停在占位名字。
 *    现在 `getCurrentUser()` 成功后会广播 `sportif:user`，展示层监听它 —— 事件是确定的。
 *
 * 2. **基因档案 / 体质画像在等接口时没有加载动画**：前者只有一行静态"加载中…"，
 *    后者整块空白（身体地图区要等三个接口），看着像坏了。现在两页都有骨架，
 *    并且骨架必须**在所有分支**都被收掉（否则会留下"永远在加载"）。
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
  fireDocumentEvent,
  FRONTEND_DIR,
} from './helpers/dom-stub.mjs';

const PAGES_WITH_PILL = [
  'index.html',
  'sports.html',
  'exercise-library.html',
  'genes.html',
  'gene-detail.html',
  'physique.html',
  'training-plan.html',
];

function read(file) {
  return fs.readFileSync(path.join(FRONTEND_DIR, file), 'utf8');
}

/** `/auth/me` 的真实响应形状。 */
function meData({ nickname = null, email = 'runner@example.com', tier = 'premium' } = {}) {
  return {
    success: true,
    data: {
      user_id: 'u-1',
      email,
      nickname,
      membership: { tier, status: 'active', expires_at: null, auto_renew: false },
    },
  };
}

/**
 * 建一个"页头有 profile-pill"的页面环境。
 *
 * ⚠️ 桩的 DOM 是惰性的，而且 `document.querySelectorAll` **只遍历 `nodes` 映射**，
 * 不解析 DOM 树。所以这里必须手写三层节点（pill → avatar/name），
 * 而不是指望 body.innerHTML 里的字符串被解析出来。
 */
function createProfileEnv({ me = meData(), fetchDelayMs = 0 } = {}) {
  const env = createEnvironment({
    token: 'test-token',
    fetchImpl: async (url) => {
      if (url.includes('/auth/me')) {
        if (fetchDelayMs) await new Promise((resolve) => setTimeout(resolve, fetchDelayMs));
        if (!me) return jsonResponse({ success: false, error: { code: 'X' } }, 500);
        return jsonResponse(me);
      }
      return jsonResponse({ success: true, data: {} });
    },
  });

  const { sandbox } = env;
  const pill = sandbox.document.getElementById('headerPill');
  pill.classList.add('profile-pill');
  const avatarSpan = sandbox.document.getElementById('pillAvatar');
  avatarSpan.classList.add('avatar');
  avatarSpan.textContent = '—';
  const nameSpan = sandbox.document.getElementById('pillName');
  // 与页面 HTML 一致：名字节点带显式标记类（api-client 靠它定位）
  nameSpan.classList.add('profile-pill__name');
  nameSpan.textContent = '—';
  pill.appendChild(avatarSpan);
  pill.appendChild(nameSpan);
  sandbox.document.body.appendChild(pill);

  return { env, pill, avatarSpan, nameSpan };
}

/** 页头当前显示的 (头像字, 名字)。 */
function readPill(env) {
  const pill = env.sandbox.document.querySelectorAll('.profile-pill')[0];
  assert.ok(pill, '桩里应当能看到 profile-pill');
  return {
    avatar: pill.querySelector('.avatar').textContent,
    name: pill.querySelector('.profile-pill__name').textContent,
  };
}

/**
 * 加载 api-client 并像浏览器一样派发 DOMContentLoaded。
 *
 * 桩自己不会派发这个事件（`readyState` 直接是 'complete'），不补这一下，
 * 页头的更新逻辑根本不会被触发 —— 测试会假失败。
 */
async function bootHeader(env, waitMs = 200) {
  loadScripts(env.sandbox, ['data/api-client.js']);
  fireDocumentEvent(env, 'DOMContentLoaded');
  await settle(waitMs);
}

test('页头占位名字不再是写死的 Alex/User（接口失败时不显示假名字）', () => {
  for (const page of PAGES_WITH_PILL) {
    const html = read(page);
    const pill = html.match(/<a class="profile-pill"[\s\S]{0,200}?<\/a>/);
    assert.ok(pill, `${page} 里找不到 profile-pill`);
    assert.doesNotMatch(pill[0], />\s*(Alex|User)\s*</,
      `${page} 的 profile-pill 仍是写死的占位名字 —— 真实昵称由 api-client 注入`);
    assert.match(pill[0], /—/, `${page} 的占位应是中性的 "—"`);
    // 名字节点必须有显式标记类：api-client 靠它定位，不靠"第 2 个 span"
    assert.match(pill[0], /class="profile-pill__name"/,
      `${page} 的名字 span 缺少 .profile-pill__name（api-client 会定位不到）`);
  }
});

/**
 * 有页头昵称的页面**必须**加载 `data/api-client.js`。
 *
 * 这是"昵称不显示"最隐蔽的一种原因：标记、样式、更新逻辑全对，
 * 但页面压根没引 api-client.js —— 于是没有 `window.apiClient`、没人取 `/auth/me`，
 * 页头永远停在占位符。`sports.html` / `exercise-library.html` 就是这么漏了很久
 * （排查时一路以为是自己改坏了 CSS/JS，实际是少了一行 script）。
 */
test('有 .profile-pill 的页面都必须引入 data/api-client.js', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { FRONTEND_DIR } = await import('./helpers/dom-stub.mjs');

  const offenders = [];
  for (const page of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, page), 'utf8');
    if (!html.includes('class="profile-pill"')) continue;
    if (!/<script[^>]+src="data\/api-client\.js"/.test(html)) offenders.push(page);
  }

  assert.deepEqual(offenders, [],
    `这些页面有页头昵称却没引 api-client.js（昵称永远不会被写入）：${offenders.join(', ')}`);
});

test('页头在"用户资料晚于页面加载"时也会被刷新（sportif:user 事件）', async () => {
  // 关键：让 /auth/me 慢于 DOMContentLoaded —— 这正是旧实现失效的时序
  const { env } = createProfileEnv({ fetchDelayMs: 40 });

  await bootHeader(env, 260);

  assert.equal(readPill(env).name, 'runner', '晚到的用户资料也必须刷到页头');
});

test('设过昵称时页头用昵称，没设过才回退邮箱前缀', async () => {
  const withNickname = createProfileEnv({ me: meData({ nickname: '铁人小王' }) });
  await bootHeader(withNickname.env, 200);
  assert.deepEqual(readPill(withNickname.env), { avatar: '铁', name: '铁人小王' });

  const noNickname = createProfileEnv({ me: meData({ nickname: null, email: 'runner@example.com' }) });
  await bootHeader(noNickname.env, 200);
  assert.deepEqual(readPill(noNickname.env), { avatar: 'R', name: 'runner' });
});

// ── 加载骨架 ────────────────────────────────────────────────────────────────

test('基因档案：首屏有会动的加载骨架（不再是纯文字）', () => {
  const html = read('genes.html');
  assert.match(html, /class="loading-state loading-state--animated"/);
  assert.match(html, /class="loading-state__pulse"/, '缺少呼吸点，只剩静态文字');
  assert.match(html, /skeleton-block/, '缺少骨架块');
  // 骨架只在"还没渲染"时短暂存在；渲染后由 watchLoadingState 摘掉 aria-busy
  assert.match(html, /id="genes-main"[^>]*aria-busy="true"/);
  assert.match(read('genes-app.js'), /function watchLoadingState/);
  assert.match(read('genes-app.js'), /removeAttribute\('aria-busy'\)/);
});

test('体质画像：身体地图有加载骨架，且数据到了会被收掉', () => {
  const html = read('physique.html');
  assert.match(html, /id="bodyMapLoading"[\s\S]{0,300}?skeleton-block/, '缺少地图骨架');
  assert.match(html, /data-i18n="physique_loading"/, '骨架文案没接入 i18n');
  // 收骨架的钩子：CSS 认 `.body-map-stage.is-ready`。
  // ⚠️ 页面专属样式已从 inline <style> 抽到 css/physique.css（纸面外壳那次改动），
  //    所以这里要连着读页面 CSS —— 只读 HTML 会放过"样式搬走后钩子丢了"。
  assert.match(html, /href="css\/physique\.css"/, 'physique.html 没有引入页面样式');
  assert.match(read('css/physique.css'), /\.body-map-stage\.is-ready #bodyMapLoading/);

  const app = read('physique-app.js');
  assert.match(app, /function hideBodyMapSkeleton/);
  assert.match(app, /classList\.add\('is-ready'\)/);
  // ⚠️ 三条路径都要收：正常渲染、地图模块没起来、未登录。
  //    漏掉后两条会留下一块"永远在加载"的骨架，比没有骨架更像坏了。
  const calls = app.match(/hideBodyMapSkeleton\(\)/g) || [];
  assert.ok(calls.length >= 4, `hideBodyMapSkeleton 调用点太少（${calls.length} 处）`);
});

test('骨架动画遵守 prefers-reduced-motion', () => {
  const css = read('styles.css');
  const block = css.slice(css.indexOf('.skeleton-block {'));
  const reduced = block.slice(block.indexOf('prefers-reduced-motion'));
  assert.match(reduced, /animation:\s*none/, '减少动态偏好下必须关掉骨架动画');
});

test('骨架样式不引用只在 variables-skeu.css 里定义的 token', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '');   // 去掉注释再查
  const start = css.indexOf('.loading-state--animated');
  const block = css.slice(start, start + 2000);
  assert.doesNotMatch(block, /var\(--skeu-/,
    'styles.css 必须自洽：--skeu-* 来自另一个文件，页面不一定加载它');
});
