/**
 * 「我的」页面会员等级的"当前"标记回归（item 6）。
 *
 * 修的真实 bug：`my.html` 里 Free 卡片的"当前"是**写死的静态标记**，而
 * `my-app.js` 只清理 `.current-tier-marker`（静态那个没有这个类），
 * 于是用户升级到 Premium 后，Free 卡片上仍然显示"当前"，
 * 同时 Premium 卡片又冒出一个"✓ 当前" → 页面上出现两个"当前"。
 *
 * 现在的契约：三张卡片各有 `#<tier>TierMarker` 与 `#<tier>UpgradeBtn`，
 * JS 按当前 tier **幂等地**显隐（不嗅探文本、不插入节点）：
 *  · free → 只有 Free 显示"当前"；
 *  · premium → Free 的隐藏、Premium 显示"当前"、Premium 升级按钮禁用；
 *  · professional → 只有 Professional 显示"当前"。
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

function meResponse(tier) {
  return {
    success: true,
    data: { id: 'u1', email: 'a@b.com', nickname: '测试', membership: { tier } },
  };
}

async function boot(tier) {
  const env = createEnvironment({
    search: '',
    token: 'test-token',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) return jsonResponse(meResponse(tier));
      return jsonResponse({ success: true, data: {} });
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'my-app.js']);
  await settle(150);
  return env;
}

test('my.html 的等级标记由 JS 控制（Free 的"当前"不再是写死的）', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'my.html'), 'utf8');

  assert.match(html, /id="freeTierMarker"/);
  assert.match(html, /id="premiumTierMarker"/);
  assert.match(html, /id="professionalTierMarker"/);
  assert.match(html, /id="premiumUpgradeBtn"/);
  assert.match(html, /id="professionalUpgradeBtn"/);

  // 不能有裸露的静态"当前"（必须带 tier-current-marker 类且默认隐藏）
  const bareCurrent = /<span(?![^>]*tier-current-marker)[^>]*data-i18n="my_current"/;
  assert.doesNotMatch(html, bareCurrent, '不应存在不受 JS 控制的静态"当前"标记');
});

test('premium 用户：Free 的"当前"必须隐藏，Premium 显示"当前"并禁用升级', async () => {
  const env = await boot('premium');

  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none',
    'Free 卡片不应再显示"当前"');
  assert.notEqual(env.nodes.get('premiumTierMarker').style.display, 'none',
    'Premium 卡片应显示"当前"');
  assert.equal(env.nodes.get('professionalTierMarker').style.display, 'none');

  const button = env.nodes.get('premiumUpgradeBtn');
  assert.equal(button.disabled, true, '已是 premium 时升级按钮应禁用');
  assert.equal(button.dataset.i18n, 'my_current');
});

test('free 用户：只有 Free 显示"当前"，两张升级卡都可点', async () => {
  const env = await boot('free');

  assert.notEqual(env.nodes.get('freeTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('premiumTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('professionalTierMarker').style.display, 'none');

  assert.equal(env.nodes.get('premiumUpgradeBtn').disabled, false);
  assert.equal(env.nodes.get('professionalUpgradeBtn').disabled, false);
  assert.equal(env.nodes.get('premiumUpgradeBtn').dataset.i18n, 'my_upgrade');
});

test('professional 用户：只有 Professional 显示"当前"', async () => {
  const env = await boot('professional');

  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('premiumTierMarker').style.display, 'none');
  assert.notEqual(env.nodes.get('professionalTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('professionalUpgradeBtn').disabled, true);
});
