/**
 * 「我的」页面会员等级的"当前"标记回归（item 6）。
 *
 * 这里修过两次同一个症状：**同一屏出现两个"当前"**。
 *
 * 2026-10-10：`my.html` 里 Free 卡片的"当前"是写死的静态标记，而 `my-app.js` 只清理
 * `.current-tier-marker`（静态那个没有这个类），于是升级到 Premium 后 Free 卡片上仍然
 * 显示"当前"，Premium 卡片又冒出一个"✓ 当前"。
 *
 * 2026-10-15（用户截图）：改成 `#<tier>TierMarker` 之后，**同一张 Premium 卡上**又有了
 * 两个"当前"—— 当前等级的升级按钮被改写成"当前"文案，右侧的标记也写着"✓ 当前"。
 *
 * 现在的契约：三张卡片各有 `#<tier>TierMarker`（唯一的"当前"）与 `#<tier>UpgradeBtn`，
 * JS 按当前 tier **幂等地**显隐（不嗅探文本、不插入节点）：
 *  · free → 只有 Free 的标记可见，两张升级卡的按钮都可点；
 *  · premium → Free 标记隐藏、Premium 标记显示，**Premium 按钮整体收起**；
 *  · professional → 只有 Professional 的标记可见，Professional 按钮收起。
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
    // 与后端 `/auth/me` 的真实形状一致：`user_id` / `nickname` / `membership.tier`。
    data: { user_id: 'u1', email: 'a@b.com', nickname: '测试', membership: { tier } },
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

/** 元素当前是否可见（内联 display: none 即不可见）。 */
function visible(env, id) {
  return env.nodes.get(id).style.display !== 'none';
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

test('my.html 已删掉"当前权益"/"升级权益"两个小标题', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'my.html'), 'utf8');

  assert.doesNotMatch(html, /my_membership_title/, '旧小标题不得复活');
  assert.doesNotMatch(html, /my_upgrade_title/, '旧小标题不得复活');
  assert.doesNotMatch(html, /当前权益|升级权益/);
});

test('premium 用户：卡片上只剩一个"当前"，升级按钮收起', async () => {
  const env = await boot('premium');

  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none',
    'Free 卡片不应再显示"当前"');
  assert.equal(visible(env, 'premiumTierMarker'), true, 'Premium 卡片应显示"当前"');
  assert.equal(env.nodes.get('professionalTierMarker').style.display, 'none');

  // ⚠️ 这条是用户截图里的 bug：按钮文案也变成"当前" → 同一张卡两个"当前"。
  const button = env.nodes.get('premiumUpgradeBtn');
  assert.equal(button.style.display, 'none', '当前等级的升级按钮必须收起');
  assert.equal(button.textContent, '升级');
  assert.equal(button.dataset.i18n, 'my_upgrade');
});

test('free 用户：只有 Free 显示"当前"，两张升级卡都可点', async () => {
  const env = await boot('free');

  assert.notEqual(env.nodes.get('freeTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('premiumTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('professionalTierMarker').style.display, 'none');

  assert.equal(env.nodes.get('premiumUpgradeBtn').disabled, false);
  assert.equal(env.nodes.get('professionalUpgradeBtn').disabled, false);
  assert.equal(env.nodes.get('premiumUpgradeBtn').dataset.i18n, 'my_upgrade');
  assert.equal(visible(env, 'premiumUpgradeBtn'), true, '非当前等级的按钮必须可见');
});

test('professional 用户：只有 Professional 显示"当前"', async () => {
  const env = await boot('professional');

  assert.equal(env.nodes.get('freeTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('premiumTierMarker').style.display, 'none');
  assert.notEqual(env.nodes.get('professionalTierMarker').style.display, 'none');
  assert.equal(env.nodes.get('professionalUpgradeBtn').style.display, 'none');
});

test('等级变化后按钮状态跟着翻转（不是一次性写入）', async () => {
  // 已是 premium：按钮收起
  const premium = await boot('premium');
  assert.equal(premium.nodes.get('premiumUpgradeBtn').style.display, 'none');

  // 换一个账号/会员状态重新进页面（真实路径：`/auth/me` 每次重新查库）：
  // 按钮必须恢复可见且文案回到"升级"，标记也要跟着换。
  const free = await boot('free');
  assert.equal(free.nodes.get('premiumUpgradeBtn').style.display, '', '按钮必须恢复可见');
  assert.equal(free.nodes.get('premiumUpgradeBtn').disabled, false);
  assert.equal(free.nodes.get('premiumUpgradeBtn').textContent, '升级');
  assert.equal(free.nodes.get('premiumTierMarker').style.display, 'none');
  assert.notEqual(free.nodes.get('freeTierMarker').style.display, 'none');
});
