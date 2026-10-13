/**
 * 运动库洞洞板的守门测试。
 *
 * 这里守的是"数据 ↔ 图形 ↔ 门控"三件容易悄悄错的事：
 *   ① 数据里写了 gear 键、图形库里没有画法 → 挂件位置空着（页面上看不出是漏画还是没数据）；
 *   ② 待上线（reserved）被做成 `<a href="#">` 这种假链接 → 看着不能点，其实能 Tab、回车还跳；
 *   ③ 材质又滑回"玻璃感"（blur / 半透明描边 / 滤镜压暗），或悬停动画开始碰 filter。
 * 另外钉住加载顺序：图形库必须在页面脚本之前（否则渲染时 window.SportsArt 还不存在）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createEnvironment, loadScripts } from './helpers/dom-stub.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const HTML = read('sports.html');
const PEG_CSS = read('css/pegboard.css');
const NAV = read('nav-component.js');

/** 把数据层 + 图形库 + 页面脚本装进 DOM 桩，拿到 window 上的对象 */
function bootSports() {
  const env = createEnvironment({ search: '', fetchImpl: () => ({ ok: true, json: async () => ({ success: true, data: [] }) }) });
  loadScripts(env.sandbox, ['data/sport-repository.js', 'js/sports-art.js', 'js/sports.js']);
  return env;
}

test('① 数据里的每个 gear 键都必须有图形（不允许空挂件）', () => {
  const env = bootSports();
  const repo = env.sandbox.window.SportRepository;
  const art = env.sandbox.window.SportsArt;

  const keys = new Set();
  for (const sport of repo.getAll()) {
    for (const gear of sport.gear || []) keys.add(gear);
  }
  assert.ok(keys.size >= 6, `器材键太少（${keys.size} 个），首发应覆盖 3 个运动的器材`);

  const known = new Set(art.gearKeys());
  for (const key of keys) {
    assert.ok(known.has(key), `数据里的 gear "${key}" 没有图形画法（js/sports-art.js 缺键）`);
    const svg = art.gear(key);
    assert.match(svg, /^<svg class="art art--/, `${key} 应返回 SVG 字符串`);
    assert.match(svg, /viewBox="0 0 64 64"/, `${key} 的 viewBox 必须是 64×64 基准`);
    assert.match(svg, /aria-hidden="true"/, `${key} 是装饰性图形，必须 aria-hidden`);
  }

  // 未知键返回空串（调用方据此不占位），不能静默画个空壳
  assert.equal(art.gear('no-such-gear'), '', '未知器材键应返回空串');
  assert.match(art.hook(), /class="art art--hook"/, '挂钩是每个挂件的基础件');
});

test('② 图形不含"玻璃感"与外部依赖', () => {
  const env = bootSports();
  const art = env.sandbox.window.SportsArt;

  const all = [art.hook(), ...art.gearKeys().map((k) => art.gear(k))].join('\n');
  assert.doesNotMatch(all, /blur\(|filter\s*:/, '图形里不许出现滤镜/模糊');
  assert.doesNotMatch(all, /<image|xlink:href|https?:\/\//, '图形必须是自绘的，不许外链或位图');
  assert.doesNotMatch(all, /#[0-9a-fA-F]{3,6}/, '图形里不许写死颜色（颜色由 CSS 类给）');
  assert.match(all, /class="art__/, '形状要用 art__* 类上色');
});

test('③ 门控：已上线是真链接，待上线不可点、不进 Tab 序列', () => {
  const env = bootSports();
  const { cardHTML } = env.sandbox.window.SportsPegboard;
  const repo = env.sandbox.window.SportRepository;

  const activeHtml = cardHTML(repo.getById('fitness'));
  assert.match(activeHtml, /data-status="active"/);
  assert.match(activeHtml, /<a class="peg-label" href="training-plan\.html">/, '已上线要能点进训练计划');

  for (const id of ['running', 'cycling']) {
    const html = cardHTML(repo.getById(id));
    assert.match(html, /data-status="reserved"/, `${id} 应为待上线`);
    assert.doesNotMatch(html, /<a\b/, `${id} 待上线不得是链接（假链接能被 Tab 到、回车会跳页）`);
    assert.match(html, /aria-disabled="true"/, `${id} 待上线要标注 aria-disabled`);
    assert.match(html, /peg-label--locked/);
  }
});

test('④ 渲染的卡片数 = 已上板运动数（器材图为空的暂不上板）', () => {
  const env = bootSports();
  const repo = env.sandbox.window.SportRepository;

  const onBoard = repo.getOnBoard();
  const all = repo.getAll();
  assert.ok(onBoard.length >= 3, '首发至少 3 个运动上板');
  assert.ok(onBoard.length < all.length,
    '器材图未补齐的运动应留在数据里、但不上板（getOnBoard 与 getAll 不该相等）');
  for (const sport of onBoard) {
    assert.ok((sport.gear || []).length >= 2, `${sport.id} 上板时至少要有 2 件器材，否则板面很空`);
  }

  // 真渲染一次：卡片之间用 peg-sport 分隔
  env.sandbox.document.getElementById('pegboardGrid');
  env.sandbox.window.SportsPegboard.render();
  const host = env.nodes ? env.nodes.get('pegboardGrid') : null;
  if (host) {
    assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, onBoard.length);
  }
});

test('⑤ 材质契约：孔走背景平铺、悬停只动 transform、无模糊无滤镜', () => {
  const body = stripComments(PEG_CSS);

  assert.doesNotMatch(body, /\bblur\(/, '禁止 blur()');
  assert.doesNotMatch(body, /\b(?:saturate|brightness|backdrop-filter)\s*\(/, '禁止滤镜压暗/饱和');

  // 孔必须是 background-image 平铺（一个孔一个 div 会吃掉整页性能）
  assert.match(body, /\.pegboard\s*\{[^}]*background-image:[^;]*radial-gradient/s,
    '孔要用 background-image 的 radial-gradient 平铺画出');
  assert.match(body, /background-size:\s*28px 28px/, '孔距要显式声明');

  // 投影走硬投影 token；描边实色
  assert.match(body, /box-shadow:\s*var\(--skeu-shadow-1\)/, '纸标签要用硬投影 token');
  assert.match(body, /border:\s*var\(--skeu-line-width\) solid var\(--skeu-line\)/, '纸标签要用实色描边');

  // 悬停规则里不许出现 filter（body-map 的教训：滤镜会让复杂 SVG 逐帧重栅格化）
  for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/:hover|:active|:focus/.test(rule[1])) continue;
    assert.doesNotMatch(rule[2], /filter\s*:/, `悬停/焦点规则里不许用 filter：${rule[1].trim()}`);
  }
});

test('⑥ 页面装配：CSS/脚本齐备且图形库先于页面脚本', () => {
  for (const needle of [
    '<link rel="stylesheet" href="css/variables-skeu.css" />',
    '<link rel="stylesheet" href="css/pegboard.css" />',
    '<script src="i18n/sports.js"></script>',
    '<script src="script.js"></script>',
    '<script src="nav-component.js"></script>',
    '<script src="data/sport-repository.js"></script>',
    '<script src="js/sports-art.js"></script>',
    '<script src="js/sports.js"></script>',
  ]) {
    assert.notEqual(HTML.indexOf(needle), -1, `sports.html 未加载 ${needle}`);
  }

  const order = ['data/sport-repository.js', 'js/sports-art.js', 'js/sports.js']
    .map((n) => HTML.indexOf(`<script src="${n}"></script>`));
  assert.ok(order[0] < order[1] && order[1] < order[2], '数据 → 图形 → 页面脚本的顺序不能乱');

  // 页面契约（page-integrity 也查，这里靠近失败点再钉一次）
  assert.match(HTML, /<nav class="product-nav product-nav--rail"/, '要有左侧主导航位');
  assert.match(HTML, /page-shell[^"]*home-shell/, '要有 home-shell 栅格');
  assert.match(HTML, /product-nav--rail[\s\S]*?<\/nav>/, 'nav 必须是空容器（交给 nav-component.js）');
  assert.doesNotMatch(/(<nav class="product-nav product-nav--rail"[\s\S]*?<\/nav>)/.exec(HTML)[0], /<a\s/,
    'nav 里不许手写链接');

  // 导航第 7 项排在动作教学库之后
  assert.match(NAV, /exercise-library\.html',[\s\S]{0,120}sports\.html/,
    'nav-component.js 里 sports 要排在动作教学库之后');
  assert.match(NAV, /href: 'sports\.html', key: 'nav_sports'/);
});
