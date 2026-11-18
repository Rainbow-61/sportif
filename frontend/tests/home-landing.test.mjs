/**
 * 首页（index.html）展示层回归。
 *
 * 产品 2026-10-17 的定稿（详见 CLAUDE.md「首页」一节）：
 *   ① 首屏是**纸面海报**：超大衬线字标 sportif + 一句话 + 圆形印章 + 一条硬数据（30–80%，
 *      三条真实文献），照参考图的结构但用本项目的纸面语言；
 *   ② 下面四张长卡片 = 平台特色四项，**红蓝绿黄四块实色**（01 黄 / 02 蓝 / 03 绿 / 04 红），
 *      与训练计划页四张统计卡同一套 token，块面文字按面选色；
 *   ③ 没有照片、没有悬停浮层 —— 卡片本身就是全部内容（最初的参考设计里有黑白照片浮层，
 *      产品决定删掉）；
 *   ④ 动效只有"滚到屏幕中部放大 1.025"，原生 IntersectionObserver 实现（**不引 GSAP**），
 *      减少动效 / 触屏一律静态；
 *   ⑤ 首屏不请求任何接口（静态文案），登录态由页头 .profile-pill 自己处理。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  FRONTEND_DIR,
  createEnvironment,
  jsonResponse,
  loadScripts,
} from './helpers/dom-stub.mjs';

const INDEX = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
const CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'styles.css'), 'utf8');
const LANDING_JS = fs.readFileSync(path.join(FRONTEND_DIR, 'js', 'home-landing.js'), 'utf8');
const I18N = fs.readFileSync(path.join(FRONTEND_DIR, 'i18n', 'index.js'), 'utf8');

// ── 对比度（sRGB 线性化 → 相对亮度 → 比值），与 styles.css 文件头的算法一致 ──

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

/** 从 styles.css 的 :root 里取一个 token，并顺着 `var(--other)` 一路解析到实色
 *  （`--ink` → `--text` → `--brand-brown` 是两级跳）。 */
function token(name) {
  const read = (key) => {
    const match = new RegExp(`--${key}:\\s*([^;]+);`).exec(CSS);
    return match ? match[1].trim() : null;
  };
  let value = read(name);
  assert.ok(value, `styles.css 里找不到 --${name}`);
  for (let hop = 0; hop < 5; hop += 1) {
    const indirect = /^var\(--([\w-]+)\)$/.exec(value);
    if (!indirect) break;
    value = read(indirect[1]);
    assert.ok(value, `--${name} 的引用链断了`);
  }
  assert.match(value, /^#[0-9a-fA-F]{6}$/, `--${name} 不是可直接算对比度的实色：${value}`);
  return value;
}

// ── ① 首屏 ──

test('首屏：字标、宣言、定位、硬数据与三条文献都在，且不靠图片', () => {
  // 字标 = 品牌符号 sport + if（与 splash 同一个写法），必须保留 aria-label
  assert.match(INDEX, /<h1 class="home-hero__wordmark" id="homeWordmark" aria-label="sportif">/,
    '首屏必须有一个 aria-label 为 sportif 的巨大字标（拆字后屏幕阅读器读不出来）');
  assert.match(INDEX, /<span class="home-hero__sport">sport<\/span><span class="home-hero__if">if<\/span>/,
    '字标必须是 sport + if 两段（if 蓝色，与 splash 同一品牌符号）');

  ['index_hero_statement', 'index_hero_lede',
    'index_hero_stat_label', 'index_hero_stat_sources', 'index_hero_name_note',
    'index_hero_stamp'].forEach((key) => {
    assert.match(INDEX, new RegExp(`data-i18n="${key}"`), `首屏缺少 ${key}`);
  });

  // 硬数据：30–80%，且三条文献是产品提供的真实出处（不许改写、不许编造）
  assert.match(INDEX, /30–80/, '首屏缺 30–80% 这条硬数据');
  assert.match(INDEX, /Bouchard et al\. J Appl Physiol, 1998/, '缺 Bouchard 1998');
  assert.match(INDEX, /Eco J C de Geus\. Exerc Sport Sci Rev, 2023/, '缺 de Geus 2023');
  assert.match(INDEX, /Pitsiladis et al\. Br J Sports Med, 2016/, '缺 Pitsiladis 2016');
  assert.match(I18N, /30–80|Pitsiladis/, '文献文案必须进页面词典（否则切英文会掉字）');

  // 出处**跟着数字走**：文献必须在 .home-hero__facts 里（数据带），不在宣言区。
  // 用下标比较而不是正则切块 —— claim 里嵌着 claim-text，`[\s\S]*?</div>` 会提前收尾。
  const claimAt = INDEX.indexOf('class="home-hero__claim"');
  const factsAt = INDEX.indexOf('class="home-hero__facts"');
  const sourcesAt = INDEX.indexOf('class="home-hero__sources"');
  assert.ok(claimAt > -1 && factsAt > claimAt, '首屏顺序应为 .home-hero__claim → .home-hero__facts');
  assert.ok(sourcesAt > factsAt, '文献出处必须在数据带里（紧贴 30–80% 下方），不许留在宣言区');
  assert.ok(INDEX.indexOf('30–80') < factsAt, '30–80% 在上，文献在其下方');

  // 首屏不请求接口、不用图片
  assert.doesNotMatch(INDEX, /<img\b/, '首屏/卡片都不放图片（产品已删掉照片层）');
});

test('首屏与区块标题都不带眉标小字（产品 2026-10-17 二次定稿）', () => {
  assert.doesNotMatch(INDEX, /home-hero__eyebrow|home-features__eyebrow|index_hero_eyebrow|index_features_eyebrow/,
    '「基因组学 × 训练」「我们有什么不一样」这类眉标已删除，不得复活');
  assert.doesNotMatch(CSS.replace(/\/\*[\s\S]*?\*\//g, ''), /home-(hero|features)__eyebrow/,
    '对应的 CSS 规则也要删干净');
  assert.doesNotMatch(I18N, /index_hero_eyebrow|index_features_eyebrow/,
    '旧键必须从词典里删掉（无死键守门）');
});

// ── ② 四张长卡片 ──

test('四张长卡片：顺序、配色、链接与文案齐全', () => {
  const order = ['yellow', 'blue', 'green', 'red'];
  const hrefs = ['training-plan.html', 'genes.html', 'physique.html', 'genes.html#training-advice'];

  order.forEach((tone, index) => {
    const card = new RegExp(
      `class="feature-card feature-card--${tone}" href="${hrefs[index].replace(/[.#]/g, '\\$&')}"`,
    );
    assert.match(INDEX, card, `第 ${index + 1} 张卡应为 ${tone} 且链到 ${hrefs[index]}`);

    ['title', 'desc', 'tags', 'cta'].forEach((field) => {
      assert.match(
        INDEX,
        new RegExp(`data-i18n="index_feature_${index + 1}_${field}"`),
        `第 ${index + 1} 张卡缺少 ${field} 文案键`,
      );
    });
  });

  // 卡片顺序 = 01..04，序号是文本而不是自动编号（读屏也念得出）
  const numbers = [...INDEX.matchAll(/feature-card__no">(\d{2})</g)].map((m) => m[1]);
  assert.deepEqual(numbers, ['01', '02', '03', '04']);

  // 照片浮层已按产品要求删除：不许残留 img / overlay / 悬停卡
  assert.doesNotMatch(INDEX, /feature-card__overlay|feature-card__photo/, '悬停浮层已删除，不得复活');
});

test('旧的「快速开始」四张入口卡与欢迎区不得复活', () => {
  assert.doesNotMatch(INDEX, /quick-link|index_quick_start|index_card_plan_title/, '旧入口卡已删除');
  assert.doesNotMatch(INDEX, /欢迎使用 Sportif/, '旧欢迎标题已删除（首屏改由字标 + 宣言承担）');
  assert.doesNotMatch(I18N, /index_quick_start|index_welcome_title|index_card_/,
    '旧键必须从词典里删掉（无死键守门）');
});

// ── ③ 配色：块面 / 文字必须成对且可读 ──

test('四块实色的块面与字色成对，对比度都 ≥ 4.5:1', () => {
  const pairs = [
    { tone: 'yellow', surface: 'brand-yellow', text: 'text-on-block' },
    { tone: 'blue', surface: 'brand-blue', text: 'text-on-block' },
    { tone: 'green', surface: 'brand-green', text: 'text-on-block' },
    { tone: 'red', surface: 'brand-red', text: 'text-inverse' },
  ];

  pairs.forEach(({ tone, surface, text }) => {
    const rule = new RegExp(`\\.feature-card--${tone}\\s*\\{[^}]*background:\\s*var\\(--${surface}\\)[^}]*color:\\s*var\\(--${text}\\)`);
    assert.match(CSS, rule, `.feature-card--${tone} 必须用 --${surface} 块面 + --${text} 文字`);
    const ratio = contrast(token(surface), token(text));
    assert.ok(ratio >= 4.5,
      `${tone} 卡的文字对比度只有 ${ratio.toFixed(2)}:1（块面/字色配错了，或改色后没重算）`);
  });

  // 红墨（--title）只允许出现在纸白（--surface）上，且 ≥4.5
  assert.ok(contrast(token('title'), token('surface')) >= 4.5, '--title 压 --surface 不足 4.5:1');
});

// ── ④ 动效：按滚动位置算、rAF 合并、只动 transform、静态降级 ──

test('滚动缩放按"卡片中心 vs 视口中心"算，rAF 合并，不用 GSAP', () => {
  assert.match(INDEX, /<script src="js\/home-landing\.js"><\/script>/, '首页必须引入 js/home-landing.js');
  // 注释里会写"不使用 IntersectionObserver / 不引 GSAP"，那是说明不是依赖 —— 去掉注释再查
  const code = LANDING_JS.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /new IntersectionObserver\(/,
    '不要再用 IntersectionObserver 判居中：它只报"相交变没变"，在页面底部/视口变化后会与实际位置脱节（卡片卡在放大态）');
  assert.doesNotMatch(code, /gsap|ScrollTrigger/i, '本项目不引 GSAP（无构建、零依赖）');

  // 位置驱动 + 三种触发（滚动 / 缩放 / 切回标签页）都要重算
  assert.match(code, /function centeredIndex\(rects, viewportHeight\)/, '判定要抽成纯函数，便于测试');
  assert.match(code, /addEventListener\('scroll', sync, \{ passive: true \}\)/,
    '滚动监听必须是 passive，并直接重算（不套 rAF：回调被丢一帧就会永远停在放大态）');
  assert.match(code, /addEventListener\('resize', sync\)/, '窗口尺寸变化后必须重算');
  assert.match(code, /addEventListener\('visibilitychange', sync\)/,
    '切回标签页要重算（后台标签页不派发滚动，否则状态停在切走之前）');

  // 不再有"防重入"的帧 id 守卫 —— 那个守卫一旦丢帧就永久吞掉后续更新
  assert.doesNotMatch(code, /if \(frame\) return;/, '不要用帧 id 守卫更新循环（丢帧即永久卡住）');
  assert.doesNotMatch(code, /requestAnimationFrame/, '不需要 rAF 合并：4 张卡的同步重算是廉价的');

  assert.match(code, /classList\.contains\('is-centered'\) !== shouldScale/,
    '只在状态变化时写 class（每帧无脑 toggle 会让样式系统白算）');
  assert.match(code, /index === active/, '同一时刻只允许一张卡在放大态（离中心最近的那张）');
  assert.match(code, /function init\(\)[\s\S]*?\n    sync\(\);/, '初始化时必须先对齐一次');

  // 两种静态降级 + 不写内联样式
  assert.match(code, /prefers-reduced-motion: reduce/, '减少动效时必须保持静态');
  assert.match(code, /'\(hover: none\)'/, '触屏没有"滚到中间"的语义，保持静态');
  assert.doesNotMatch(code, /\.style\./, 'JS 只切 class，不要写内联样式');
});

test('判定纯函数：只有离视口中心最近的那张放大，页外一律缩回（"卡在放大"的回归）', () => {
  // 伪造 getBoundingClientRect 的返回值，直接在 Node 里驱动真实脚本
  const env = createEnvironment({ fetchImpl: () => jsonResponse({ success: true, data: [] }) });
  loadScripts(env.sandbox, ['js/home-landing.js']);
  const { centeredIndex } = env.sandbox.SportifHomeLanding;
  assert.equal(typeof centeredIndex, 'function', '纯函数没有挂到 window.SportifHomeLanding');

  const vh = 900;
  const card = (top, height = 120) => ({ top, height });
  const centeredTop = vh / 2 - 60;

  // 一张在正中 → 就是它
  assert.equal(centeredIndex([card(centeredTop)], vh), 0);
  // 相邻两张都落在容差内 → **只取更近的那张**（同时放大看着像没对准）
  assert.equal(centeredIndex([card(centeredTop - 40), card(centeredTop + 10)], vh), 1);
  // 全部滚出视口（顶部/底部之外）→ 一个都不放大
  assert.equal(centeredIndex([card(-400), card(-250), card(vh + 200), card(vh + 400)], vh), -1);
  // 比判定带还高的卡（跨越中心）→ 放大
  assert.equal(centeredIndex([card(vh / 2 - 300, 600)], vh), 0);
  // 边界：空数组 / 视口高度为 0
  assert.equal(centeredIndex([], vh), -1);
  assert.equal(centeredIndex([card(centeredTop)], 0), -1);
});

test('CSS：只缩放 transform，并有减少动效与窄屏布局', () => {
  assert.match(CSS, /\.feature-card\s*\{[^}]*transform:\s*scale\(1\)/, '基础态必须是 transform: scale(1)');
  assert.match(CSS, /\.feature-card\.is-centered\s*\{\s*transform:\s*scale\(1\.025\)/, '居中态 1.025');
  assert.doesNotMatch(CSS, /\.feature-card[^{]*\{[^}]*\b(width|height):\s*\d+%/, '缩放不许改宽高');

  const reduced = CSS.match(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\.feature-card[\s\S]*?\n\}/);
  assert.ok(reduced, '必须有一段 prefers-reduced-motion 把卡片动效关掉');
  assert.match(CSS, /@media \(hover: none\)\s*\{[\s\S]*?\.feature-card\.is-centered\s*\{\s*transform:\s*none/,
    '触屏下要取消缩放');

  // 缩放**只能有一个来源**（.is-centered）：悬停如果再 scale，鼠标移开后就会停在放大态
  const hoverRule = /\.feature-card:hover,\s*\.feature-card:focus-visible\s*\{([^}]*)\}/.exec(CSS);
  assert.ok(hoverRule, '找不到 .feature-card 的悬停规则');
  assert.doesNotMatch(hoverRule[1], /transform:/, '悬停不许改 transform（唯一缩放来源是 .is-centered）');
  assert.match(hoverRule[1], /translate:\s*0 -2px/, '悬停改成用 translate 抬起');

  assert.match(CSS, /\.home-hero__stamp\s*\{[^}]*border-radius:\s*50%/, '印章是圆形');

  // 印章必须在文档流里：绝对定位会压住左边那行文献（截图实测过）
  const stampRule = /\.home-hero__stamp\s*\{[^}]*\}/.exec(CSS)[0];
  assert.doesNotMatch(stampRule, /position:\s*absolute/, '印章不许绝对定位（会盖住文献那行）');
  assert.match(CSS, /\.home-hero__claim\s*\{[^}]*display:\s*flex/, '定位/释义/印章同一行（flex 排布）');
  const claimAt = INDEX.indexOf('class="home-hero__claim"');
  const factsAt = INDEX.indexOf('class="home-hero__facts"');
  const stampAt = INDEX.indexOf('class="home-hero__stamp"');
  assert.ok(claimAt > -1 && stampAt > claimAt && stampAt < factsAt,
    '印章要在 .home-hero__claim 行里（不是独立浮层，也不在数据带里）');
});

test('首屏配色：棕色主体 + 蓝色 if + 绿色宣言 + 红色数据（都不许用块面色当字）', () => {
  const rule = (name) => {
    const hit = new RegExp(`\\.home-hero__${name}\\s*\\{[^}]*\\}`).exec(CSS);
    assert.ok(hit, `找不到 .home-hero__${name} 规则`);
    return hit[0];
  };

  // ① 主体沿用加载页的棕色（splash 字标就是 --ink → --text → --brand-brown）
  assert.match(rule('sport'), /color:\s*var\(--ink\)/, '字标主体必须与加载页同一个棕色（--ink）');
  // ② "if" 用蓝色文字档（块面蓝 --brand-blue 在纸白上只有 2.77:1，测试会拦）
  assert.match(rule('if'), /color:\s*var\(--accent-2-text\)/, '"if" 必须是蓝色文字档');
  // ③ 宣言不再是红色（产品 2026-10-17）
  assert.match(rule('statement'), /color:\s*var\(--success-text\)/, '宣言用绿色文字档');
  assert.doesNotMatch(rule('statement'), /--brand-red|--title|--danger/, '宣言不许再用红色');
  // ④ 红只留给那条硬数据
  assert.match(rule('stat-value'), /color:\s*var\(--brand-red\)/, '30–80% 用红色');

  // 五处颜色都要在纸白海报上可读（大字 ≥3:1，这里一律按 4.5 卡）
  const surface = token('surface');
  [
    ['sport（棕）', 'ink'],
    ['if（蓝）', 'accent-2-text'],
    ['statement（绿）', 'success-text'],
    ['stat-value（红）', 'brand-red'],
  ].forEach(([label, name]) => {
    const ratio = contrast(token(name), surface);
    assert.ok(ratio >= 4.5, `${label} 压在纸白海报上只有 ${ratio.toFixed(2)}:1`);
  });

  // 块面色不得当文字（黄/蓝/绿在纸白上 1.63–3.15:1）
  ['brand-yellow', 'brand-blue', 'brand-green', 'accent', 'success'].forEach((block) => {
    assert.doesNotMatch(
      [rule('sport'), rule('if'), rule('statement'), rule('stat-value')].join('\n'),
      new RegExp(`color:\\s*var\\(--${block}\\)`),
      `块面色 --${block} 不能当文字色`,
    );
  });
});

test('首屏海报是纸白实色，字标字号按海报宽度…且有 vw 回退', () => {
  assert.match(CSS, /\.home-hero\s*\{[^}]*background:\s*var\(--surface\)/,
    '首屏必须是纸白实色（半透明叠色在 kraft 上会发脏）');
  assert.match(CSS, /\.home-hero\s*\{[^}]*container-type:\s*inline-size/, '字标要按海报宽度缩放');

  const wordmark = /\.home-hero__wordmark\s*\{([^}]*)\}/.exec(CSS);
  assert.ok(wordmark, '找不到 .home-hero__wordmark 规则');
  const sizes = [...wordmark[1].matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.equal(sizes.length, 2, '字标要给两条 font-size：vw 回退 + cqw');
  assert.match(sizes[0], /vw/, '第一条是不支持容器查询时的 vw 回退');
  assert.match(sizes[1], /cqw/, '第二条按海报宽度（cqw）');
});

// ── ⑤ 字体：展示衬线（Playfair Display）+ 中文回落 ──

test('衬线 token 先拉丁后中文，且页面真的加载了 Playfair Display', () => {
  assert.match(CSS, /--font-serif:\s*"Playfair Display",\s*"Noto Serif SC"/,
    '--font-serif 必须"先 Playfair 后 Noto Serif SC"（顺序反了拉丁字形排不到 Playfair）');
  const links = [...INDEX.matchAll(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/g)].map((m) => m[1]);
  assert.equal(links.length, 2, '字体拆成两条 link：基础三族 + 展示衬线');
  assert.match(links[1], /Playfair\+Display/, '第二条必须是 Playfair Display');
  // Bodoni Moda 在 Chrome 里会切字并多出一道细线（截图比对过），不得换回去。
  // 注释里解释这件事是允许的，只看真正的声明。
  assert.doesNotMatch(CSS.replace(/\/\*[\s\S]*?\*\//g, ''), /Bodoni/,
    '不要换回 Bodoni Moda（大字号下 Chrome 渲染有缺陷）');
});

// ── ⑥ 静态首屏：不发请求 ──

test('首屏是静态文案：页面脚本里没有任何数据请求', () => {
  assert.doesNotMatch(INDEX, /apiClient\.[a-zA-Z]+\(/, '首屏不许请求接口（登录后的个性化由各页自己处理）');
  // api-client.js 仍要在 <head>（页头 .profile-pill 靠它广播 sportif:user）
  assert.match(INDEX, /<script src="data\/api-client\.js"><\/script>/,
    '有 .profile-pill 的页面必须引入 api-client.js（否则昵称永远停在 —）');
});
