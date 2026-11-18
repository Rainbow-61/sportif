/**
 * 「我的」页三张权益卡的配色守门。
 *
 * 产品 2026-10-17 二次定稿：三张卡的块面**直接取首页四张小卡片的黄 / 蓝 / 绿**
 * （Free 黄 → Premium 蓝 → Professional 绿，与首页 01/02/03 同序），
 * 文字一律深墨（与首页卡片同一套"块面 + 按面选字色"规则）。
 *
 * 两件容易静默坏掉的事：
 *   ① **颜色只能有一处定义**。曾经 `css/membership-stack.css` 自己又定义了一套
 *      `--tier-free/premium/pro` + `--t-surface`，注释还写着"本块是唯一生效值" ——
 *      改 `membership-tiers.css` 等于白改（选择器特异度一改就换人赢）。
 *      现在只留 membership-tiers.css。
 *   ② **深墨压在品牌黄/蓝/绿上必须 ≥4.5:1**，而且 `--t-muted` **不能**用透明度降级：
 *      绿卡的天花板就是 4.90，叠任何 alpha 都会掉到 4.5 以下。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const read = (relative) => fs.readFileSync(path.join(FRONTEND_DIR, relative), 'utf8');

const STYLES = read('styles.css');
const TIERS = read('css/membership-tiers.css');
const STACK = read('css/membership-stack.css');
const MY_HTML = read('my.html');

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '');

// ── 对比度 ──────────────────────────────────────────────────────────────

function srgbToLinear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex) {
  const value = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16));
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

function blend(fg, bg, alpha) {
  const toRgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
  const [f, b] = [toRgb(fg), toRgb(bg)];
  const mixed = f.map((value, i) => Math.round(value * alpha + b[i] * (1 - alpha)));
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

// ── CSS 令牌解析（tiers 里的 --t-* 是多级 var 别名，一路解到实色）────────

const DEFINITIONS = new Map();
for (const text of [TIERS, STYLES]) {
  for (const match of stripComments(text).matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
    if (!DEFINITIONS.has(match[1])) DEFINITIONS.set(match[1], match[2].trim());
  }
}

/** 顺着 `var(--x)` 一路解到最终值（实色或 rgba 字面量）。 */
function resolve(value) {
  let current = value.trim();
  for (let hop = 0; hop < 8; hop += 1) {
    const indirect = /^var\((--[\w-]+)\)$/.exec(current);
    if (!indirect) break;
    const next = DEFINITIONS.get(indirect[1]);
    assert.ok(next, `${indirect[1]} 没有定义`);
    current = next;
  }
  return current;
}

/** 取某张卡的某个 `--t-*` 声明，并解析成实色。 */
function tierColor(cardId, name) {
  const rule = new RegExp(`body\\.profile-page #${cardId}\\s*\\{([^}]*)\\}`).exec(stripComments(TIERS));
  assert.ok(rule, `membership-tiers.css 里找不到 #${cardId} 的令牌块`);
  const match = new RegExp(`--t-${name}:\\s*([^;]+);`).exec(rule[1]);
  assert.ok(match, `#${cardId} 缺 --t-${name}`);
  return resolve(match[1]);
}

const brand = (name) => resolve(`var(--${name})`);

// ── ① 颜色只有一处定义 ──

test('堆叠组件不再自己定义颜色（否则改了 tiers 等于白改）', () => {
  const stack = stripComments(STACK);
  assert.doesNotMatch(stack, /--tier-(free|premium|pro)\s*:/,
    'membership-stack.css 不许再定义 --tier-* —— 颜色只归 membership-tiers.css');
  assert.doesNotMatch(stack, /--t-surface\s*:/,
    'membership-stack.css 不许覆盖 --t-surface（会盖掉 tiers 的主题色）');
  assert.doesNotMatch(stack, /--t-text\s*:|--t-muted\s*:|--t-accent\s*:/,
    'membership-stack.css 不许再定义 --t-text / --t-muted / --t-accent');

  // 页面仍然要按顺序加载两份（tiers 定色、stack 定几何）
  assert.match(MY_HTML, /href="css\/membership-tiers\.css"/, 'my.html 缺 membership-tiers.css');
  assert.match(MY_HTML, /href="css\/membership-stack\.css"/, 'my.html 缺 membership-stack.css');
  assert.ok(
    MY_HTML.indexOf('membership-tiers.css') < MY_HTML.indexOf('membership-stack.css'),
    '先加载定色的文件，再加载几何文件',
  );
});

// ── ② 三张卡 = 首页的黄 / 蓝 / 绿 + 深墨字 ──

test('三张卡的块面是首页的黄 / 蓝 / 绿，文字统一深墨', () => {
  const mapping = [
    ['free-tier-card', 'brand-yellow', '黄'],
    ['premium-tier-card', 'brand-blue', '蓝'],
    ['professional-tier-card', 'brand-green', '绿'],
  ];
  const ink = brand('brand-ink');

  mapping.forEach(([cardId, surface, label]) => {
    assert.equal(tierColor(cardId, 'surface').toLowerCase(), brand(surface).toLowerCase(),
      `#${cardId} 的块面应为 ${label}（--${surface}）`);
    assert.equal(tierColor(cardId, 'text').toLowerCase(), ink.toLowerCase(),
      `#${cardId} 的正文应为深墨 --brand-ink`);
    assert.equal(tierColor(cardId, 'accent').toLowerCase(), ink.toLowerCase(),
      `#${cardId} 的强调件应为深墨 --brand-ink`);
  });

  // 三张的块面互不相同（别三张同色）
  const surfaces = mapping.map(([cardId]) => tierColor(cardId, 'surface'));
  assert.equal(new Set(surfaces).size, 3, '三张卡必须是三种不同的颜色');
});

test('深墨压在三种块面上都 ≥4.5:1；--t-muted 不得用透明度降级', () => {
  const ink = brand('brand-ink');
  ['brand-yellow', 'brand-blue', 'brand-green'].forEach((name) => {
    const surface = brand(name);
    const ratio = contrast(ink, surface);
    assert.ok(ratio >= 4.5, `深墨压 --${name} 只有 ${ratio.toFixed(2)}:1（正文要求 ≥4.5）`);
  });

  // muted 必须等于正文色：绿卡 4.90 是天花板，叠 alpha 立刻掉到 4.5 以下
  ['free-tier-card', 'premium-tier-card', 'professional-tier-card'].forEach((cardId) => {
    assert.equal(tierColor(cardId, 'muted').toLowerCase(), ink.toLowerCase(),
      `#${cardId} 的 --t-muted 必须等于深墨（用 rgba 降透明度会掉到 4.5 以下）`);
  });
  const green = brand('brand-green');
  const degraded = contrast(blend(ink, green, 0.85), green);
  assert.ok(degraded < 4.5,
    `这条断言本身就是"为什么要禁止透明度"的证明：ink@0.85 压绿只有 ${degraded.toFixed(2)}:1`);
});

test('描边颜色对块面 ≥3:1（用深墨的不透明度，而不是另配一个颜色）', () => {
  const ink = brand('brand-ink');
  const pairs = [
    ['free-tier-card', 'brand-yellow'],
    ['premium-tier-card', 'brand-blue'],
    ['professional-tier-card', 'brand-green'],
  ];
  pairs.forEach(([cardId, surfaceName]) => {
    const surface = brand(surfaceName);
    const line = tierColor(cardId, 'line');
    const alpha = /^rgba\(\s*43\s*,\s*26\s*,\s*16\s*,\s*([\d.]+)\s*\)$/.exec(line);
    assert.ok(alpha, `--t-line 应写成 rgba(43, 26, 16, a)，实际是 ${line}`);
    const ratio = contrast(blend(ink, surface, Number(alpha[1])), surface);
    assert.ok(ratio >= 3, `描边压 --${surfaceName} 只有 ${ratio.toFixed(2)}:1（图形/描边要求 ≥3）`);
  });
});

// ── ③ "当前"印章在彩色块面要转深墨 ──

test('"当前"印章用 invert 转成深墨（米白压品牌色只有 1.57–3.05:1）', () => {
  const rule = /body\.profile-page \.membership-card \.tier-current-marker\s*\{([\s\S]*?)\n\}/.exec(TIERS);
  assert.ok(rule, '找不到印章规则');
  assert.match(rule[1], /filter:\s*invert\(1\)/, '印章必须 invert(1) 翻成深墨');
  assert.match(rule[1], /color:\s*transparent !important/, '"当前"二字要靠 SVG 字形，不能露出文字');

  // 米白线稿原色压这三块确实不合格（说明为什么必须 invert）
  ['brand-yellow', 'brand-blue', 'brand-green'].forEach((name) => {
    const ratio = contrast('#f7f2e6', brand(name));
    assert.ok(ratio < 4.5, `米白压 --${name} 竟然有 ${ratio.toFixed(2)}:1 —— 那就不需要 invert 了`);
  });
});
