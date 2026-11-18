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
const LOGIN_APP = readFileSync(new URL('../login-app.js', import.meta.url), 'utf8');
// 产品 2026-10-17：转场动画只剩两个落点 —— 登录后首跳（index）+ 我的页。
const PAGES = ['index.html', 'my.html']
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
  // 去掉注释再断言：规则里的注释会举例（"原来的 clamp(…17.5vw…) 不能用"），
  // 直接匹配会把注释当成声明。
  const wordmark = CSS.match(/\.splash-screen__wordmark\s*\{[^}]*\}/)[0]
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const size = wordmark.match(/font-size:\s*clamp\(([\d.]+)rem/);
  assert.ok(size, '字标要有 clamp 字号');
  assert.ok(parseFloat(size[1]) >= 3.5, `字标下限 ${size[1]}rem 偏小（产品要求再大一点）`);
  assert.doesNotMatch(wordmark, /font-family/, '字标不参与衬线标题规则（品牌标识保持无衬线）');

  /**
   * ⚠️ 字标是**唯一**允许用 `vw` 的字号，而且**必须带上下限**。
   *
   * 背景：产品要求"字号至少是原来的 4 倍"，那必然大到要跟视口走（固定 rem 会溢出）。
   * 代价是不同窗口宽度下大小不同 —— 可以接受，因为这是**同一个元素**在不同视口下的
   * 正常表现，而不是"各页面字号不一样"（后者才是要避免的，见 ⑧：字体必须每页都加载）。
   *
   * 真正要守住的是**不能没有边界**：纯 `36vw` 在超宽屏会大到只剩半个字、
   * 在窄窗口会小到看不出是品牌转场，所以 clamp 的上下限必须都是 rem。
   */
  assert.match(wordmark, /font-size:\s*clamp\([^)]*vw[^)]*\)/,
    '字标应当用带上下限的 clamp（vw 中值 + rem 上下限）');
});

/**
 * ⑦ 转场 splash **只允许出现在两个地方**：登录后首跳（index）+「我的」页。
 *
 * 产品 2026-10-17 收敛（原话："其他时候不要都出现过场动画，这样有点冗杂"）：
 * 以前 9 个应用页全带这块 2.9 秒的遮罩，翻页这种高频动作每翻一次就盖一次。
 * 现在的契约：
 *   · `my.html` 带 `data-splash="always"` —— 每次进"我的"都播（这个页面是"回到自己"的动作，值得）；
 *   · `index.html` 带 `data-splash="after-login"` —— 只有登录成功后的第一跳才播
 *     （`login-app.js` 写 `sessionStorage` 标记，`script.js` 读完即清）；
 *   · **其余页面一律不许有**，两块标记之间也不许漂移。
 */
test('⑦ 转场 splash 只在 index（登录后首跳）与 my（每次进入）', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { FRONTEND_DIR } = await import('./helpers/dom-stub.mjs');

  const EXPECTED = {
    'index.html': 'after-login',
    'my.html': 'always',
  };

  const pages = fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html')).sort();
  const missing = [];
  const unexpected = [];
  const blocks = new Map();

  for (const page of pages) {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, page), 'utf8');
    const has = html.includes('id="splashScreen"');
    const mode = EXPECTED[page];

    if (!mode) {
      if (has) unexpected.push(page);
      continue;
    }
    if (!has) {
      missing.push(page);
      continue;
    }
    assert.match(
      html,
      new RegExp(`data-splash="${mode}"`),
      `${page} 的 splash 必须声明 data-splash="${mode}"（决定它什么时候播）`,
    );

    // 抽掉缩进后逐字节比较：只允许排版与 data-splash 差异，不允许内容差异。
    //
    // ⚠️ 先归一化行尾再比。仓库是 `core.autocrlf=true` 且没有 `.gitattributes`，
    // 工作区的行尾取决于"最后是谁写的这个文件" —— 实测同一份代码里 `sports.html`
    // 是 LF、`my.html` 是 CRLF，于是同一段标记因为每行末尾多一个 `\r` 被判成"漂移"，
    // 报出来的却是"splash 内容不一致"，排查方向完全被带偏（行尾不是内容）。
    const normalizeEol = (text) => text.replace(/\r\n?/g, '\n');
    const block = normalizeEol(html.slice(
      html.indexOf('<div class="splash-screen"'),
      html.indexOf('</div>', html.indexOf('splash-screen__wordmark')) + 6,
    ));
    blocks.set(page, block.replace(/^[ \t]+/gm, '').replace(/\sdata-splash="[^"]*"/, '').trim());
  }

  assert.deepEqual(missing, [],
    `这些页面应当有 splash 标记，但找不到：${missing.join(', ')}`);
  assert.deepEqual(unexpected, [],
    `这些页面不该再有转场 splash（每次切页盖 2.9 秒遮罩太冗杂）：${unexpected.join(', ')}`);

  const [first, ...rest] = [...blocks.entries()];
  const drifted = rest.filter(([, block]) => block !== first[1]).map(([page]) => page);
  assert.deepEqual(drifted, [],
    `两块 splash 标记漂移了（应与 ${first[0]} 完全一致）：${drifted.join(', ')}`);

  // 播放闸门本身也要守住：少任何一环，结果都是"要么每次都播、要么永远不播"
  assert.match(SCRIPT, /SPLASH_AFTER_LOGIN_KEY/, 'script.js 要有"登录后首跳"的标记键');
  assert.match(SCRIPT, /dataset\.splash === 'after-login'/, 'script.js 要按 data-splash 判定');
  assert.match(SCRIPT, /sessionStorage\.removeItem/, '标记读完要清掉（刷新不该重播）');
  assert.match(LOGIN_APP, /setItem\('sportif-splash-after-login', '1'\)/,
    'login-app.js 登录成功时要写这个标记');
  // 没有标记就必须把节点摘掉：不透明遮罩留在 DOM 里会一直盖住页面
  assert.match(SCRIPT, /splash\.remove\(\);/, '不该播时要移除节点，不能只靠 CSS 藏');
});

/**
 * ⑧ 加载动画的**字体**在各页必须一致 —— 前提是每页都引同一套字体。
 *
 * 真实症状：splash 的 CSS 完全一样，但只有 5 个页面引了 Google Fonts，
 * 其余页面回退到系统字体。于是同一个转场，在"运动库"上是 Space Grotesk，
 * 在"我的"上是系统的 Helvetica/微软雅黑 —— 看起来就是"字体不统一"。
 * CSS 一模一样并不够，**字体本身得先加载**。
 */
test('⑧ 每页都引同一套字体，且加载文案的字号不靠继承', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { FRONTEND_DIR } = await import('./helpers/dom-stub.mjs');

  const links = new Map();
  const withoutFonts = [];
  for (const page of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html')).sort()) {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, page), 'utf8');
    // ⚠️ 取**全部** css2 link（最初只取第一条）：字体拆成两条 link 之后（基础三族 +
    //    展示衬线 Bodoni Moda），只比对第一条等于允许第二条各页乱写。
    const all = [...html.matchAll(/href="(https:\/\/fonts\.googleapis\.com\/css2[^"]+)"/g)]
      .map((m) => m[1]);
    if (all.length === 0) { withoutFonts.push(page); continue; }
    links.set(page, all.join('\n'));
  }

  assert.deepEqual(withoutFonts, [],
    `这些页面没有引入字体（会回退系统字体，与其他页的字形不一致）：${withoutFonts.join(', ')}`);

  const distinct = new Set(links.values());
  assert.equal(distinct.size, 1,
    `各页引的字体不一样（应为同一套 Space Grotesk / IBM Plex Mono / Noto Serif SC / Playfair Display）：\n${[...distinct].join('\n---\n')}`);

  // 展示衬线必须在**每个**页面都加载：`--font-serif` 已经是 Playfair Display，
  // 少一个 link 拉丁字形就静默回落到 Georgia（与中文宋体配不上）。
  [...links.entries()].forEach(([page, all]) => {
    assert.match(all, /Playfair\+Display/, `${page}: 缺少展示衬线 Playfair Display 的字体 link`);
  });

  // 共享的 CSS 里，加载文案必须显式定字号与字族（否则跟随各页 body 的继承）
  const loading = CSS.match(/^\.loading-state\s*\{[^}]*\}/m);
  assert.ok(loading, '找不到 .loading-state 规则');
  assert.match(loading[0], /font-family:\s*var\(--font-mono\)/,
    '加载文案要显式给字族，不能靠继承（各页 body 字号不同）');
  assert.match(loading[0], /font-size:\s*var\(--text-sm\)/,
    '加载文案要显式给字号，不能靠继承');
});
