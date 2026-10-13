/**
 * 转场 splash 的 "if" 颜色池与字标摆放守门。
 *
 * 为什么单独一条：这里踩过一次"看不见的字"——"if" 曾经用 --accent-ink（黄）
 * 压在浅色 splash 底上，对比度只有 1.33:1，等于半个 logo 消失了。
 * 现在颜色是从主题色里**随机**取（产品要求，排除棕色），随机就意味着
 * "某一次加载会很难看"这种事必然发生，所以池子本身必须被断言守住：
 *   ① 池子里只能说 文字档 token（块面色在浅底上不可读）；
 *   ② 每个池成员对 splash 的实际底色 ≥4.5:1；
 *   ③ 不含棕色（产品明确要求排除）；
 *   ④ 随机与逐字摆放确实接上了（否则"随机变化 / 手写随意感"是空头承诺）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CSS = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const SCRIPT = readFileSync(new URL('../script.js', import.meta.url), 'utf8');
const PAGES = ['exercise-library.html', 'training-plan.html']
  .map((p) => [p, readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')]);

/** :root 里的 token 表 */
const TOKENS = new Map(
  [...CSS.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
);

const parseRgb = (value) => {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = value.trim().match(/^rgba?\(([^)]+)\)$/i);
  if (rgba) {
    const parts = rgba[1].split(',').map((s) => parseFloat(s.trim()));
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  return null;
};

/** 跟一层层 var() 引用拿到最终颜色（最多 5 跳） */
const resolveColor = (name) => {
  let raw = TOKENS.get(name);
  for (let i = 0; i < 5 && raw && raw.includes('var('); i += 1) {
    const ref = raw.match(/var\(\s*(--[\w-]+)\s*\)/);
    if (!ref) break;
    raw = TOKENS.get(ref[1]);
  }
  return raw ? parseRgb(raw) : null;
};

/** 半透明色压在底色上的合成结果 */
const over = (fg, bg) => {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ];
};

const luminance = ([r, g, b]) => {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};

const contrast = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

/** splash 的实际底色：两层半透明 surface 压在 --bg 上，取**更暗**的一层当最坏情况 */
const SPLASH_BG = (() => {
  const page = resolveColor('--bg');
  const cool = over(resolveColor('--surface-translucent'), page);
  const warm = over(resolveColor('--surface-warm-translucent-strong'), page);
  return (luminance(cool) < luminance(warm) ? cool : warm);
})();

/** 从 script.js 里取出随机颜色池 */
const POOL = (() => {
  const block = SCRIPT.match(/const SPLASH_IF_COLORS = \[([\s\S]*?)\];/);
  assert.ok(block, 'script.js 里找不到 SPLASH_IF_COLORS');
  return [...block[1].matchAll(/'(--[\w-]+)'/g)].map((m) => m[1]);
})();

test('① "if" 的颜色池：每个都 ≥4.5:1（随机也不许出现看不见的字）', () => {
  assert.ok(POOL.length >= 3, `颜色池太小（${POOL.length} 个），随机就没意义了`);

  for (const name of POOL) {
    const rgb = resolveColor(name);
    assert.ok(rgb, `颜色池里的 ${name} 在 :root 里解析不到`);
    const ratio = contrast(rgb, SPLASH_BG);
    assert.ok(ratio >= 4.5,
      `${name} 对 splash 底色的对比度只有 ${ratio.toFixed(2)}:1 —— 随机到它会看不见（历史事故：黄色 1.33:1）`);
  }
});

test('② 颜色池必须排除棕色（产品要求）', () => {
  const browns = ['--brand-brown', '--brand-ink', '--ink', '--ink-strong', '--text'];
  for (const brown of browns) {
    assert.ok(!POOL.includes(brown), `颜色池里不应有棕色系 ${brown}`);
  }
});

test('③ 颜色池必须是"文字档"，不能拿块面色当字', () => {
  // 块面色（黄/蓝/绿 + 红）在浅底上当文字都不安全；文字档 token 命名带 -text
  const blockColors = ['--accent', '--accent-2', '--success', '--danger'];
  for (const block of blockColors) {
    assert.ok(!POOL.includes(block), `${block} 是块面色，不能当文字色（见 styles.css 文件头的硬规则）`);
  }
  // 至少要有两个不同色相，否则"随机变化"看不出来
  assert.ok(new Set(POOL).size === POOL.length, '颜色池里有重复项');
});

test('④ 随机与逐字摆放确实接上了（否则只是空头承诺）', () => {
  assert.match(SCRIPT, /Math\.random\(\)[\s\S]{0,80}SPLASH_IF_COLORS/, '必须随机取池中的一个');
  assert.match(SCRIPT, /setProperty\('--if-color'/, '随机结果要写进 --if-color');
  assert.match(SCRIPT, /function jitterWordmark\(/, '要有逐字摆放');
  assert.match(SCRIPT, /setProperty\('--rot'/, '每个字要有随机旋转');
  assert.match(SCRIPT, /setProperty\('--dy'/, '每个字要有随机升降');
  // CSS 侧要真的消费这些变量，否则属性写了没用
  assert.match(CSS, /\.splash-screen__letter\s*\{[^}]*rotate\(var\(--rot/, 'CSS 要消费 --rot');
  assert.match(CSS, /\.splash-screen__letter\s*\{[^}]*translateY\(var\(--dy/, 'CSS 要消费 --dy');
  assert.match(CSS, /\.splash-screen__if\s*\{[^}]*var\(--if-color/, 'CSS 要消费 --if-color');
});

test('⑤ 字标拆字后仍要能被读出来（aria-label 不被破坏）', () => {
  for (const [page, html] of PAGES) {
    assert.ok(html.includes('id="splashScreen"'), `${page} 应该有 splash`);
    assert.match(html, /<h1 class="splash-screen__wordmark" aria-label="sportif">/,
      `${page}: 字标被拆成单字后，h1 必须保留 aria-label（屏幕阅读器读不了碎字）`);
  }
});

test('⑥ 字标字号放大且不并入衬线标题规则（品牌标识保持无衬线）', () => {
  const wordmark = CSS.match(/\.splash-screen__wordmark\s*\{[^}]*\}/)[0];
  const size = wordmark.match(/font-size:\s*clamp\(([\d.]+)rem/);
  assert.ok(size, '字标要有 clamp 字号');
  assert.ok(parseFloat(size[1]) >= 3.5, `字标下限 ${size[1]}rem 偏小（产品要求再大一点）`);
  assert.doesNotMatch(wordmark, /font-family/, '字标不参与衬线标题规则（品牌标识保持无衬线）');
});
