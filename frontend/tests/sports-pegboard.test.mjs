/**
 * 运动库洞洞板的守门测试。
 *
 * 这里守的是"数据 ↔ 图形 ↔ 门控 ↔ 交互"几件容易悄悄错的事：
 *   ① 数据里写了 gear 键、图形库里没有画法 → 挂件位置空着（页面上看不出是漏画还是没数据）；
 *   ② 待上线被做成 `<a href="#">` 这种假链接 → 看着不能点，其实能 Tab、回车还跳；
 *   ③ 鼠标悬停才出现的说明卡片，如果是**只能靠 hover**就能看到，键盘用户就永远看不到；
 *   ④ 材质又滑回"玻璃感"（blur / 滤镜压暗），或悬停动画开始碰 filter；
 *   ⑤ 板面长度被改回"刚好包住内容"（产品要求比内容长）。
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
const PAGE_JS = read('js/sports.js');

/** 把数据层 + 图形库 + 页面脚本装进 DOM 桩，拿到 window 上的对象 */
function bootSports() {
  const env = createEnvironment({ search: '', fetchImpl: () => ({ ok: true, json: async () => ({ success: true, data: [] }) }) });
  loadScripts(env.sandbox, ['data/sport-repository.js', 'js/sports-art.js', 'js/sports.js']);
  return env;
}

test('① 每个运动一件器材，且数据里的 gear 键都必须有图形（不允许空挂件）', () => {
  const env = bootSports();
  const repo = env.sandbox.window.SportRepository;
  const art = env.sandbox.window.SportsArt;

  const keys = new Set();
  for (const sport of repo.getAll()) {
    const gear = sport.gear || [];
    assert.ok(gear.length <= 1, `${sport.id} 应最多一件器材（产品决定：一个运动一个器材）`);
    gear.forEach((g) => keys.add(g));
  }
  assert.ok(keys.size >= 3, `已画好的器材键太少（${keys.size} 个）`);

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

  // 每个上板的运动都要能被画出来（否则板面会静默少一件）
  const { cardHTML } = env.sandbox.window.SportsPegboard;
  for (const sport of repo.getOnBoard()) {
    assert.notEqual(cardHTML(sport), '', `${sport.id} 上板却渲染不出内容`);
  }
});

test('② 图形不含"玻璃感"与外部依赖', () => {
  const env = bootSports();
  const art = env.sandbox.window.SportsArt;

  const all = [art.hook(), ...art.gearKeys().map((k) => art.gear(k))].join('\n');
  assert.doesNotMatch(all, /blur\(|filter\s*:/, '图形里不许出现滤镜/模糊');
  assert.doesNotMatch(all, /<image|xlink:href|https?:\/\//, '图形必须是自绘的，不许外链或位图');
  assert.doesNotMatch(all, /#[0-9a-fA-F]{3,6}/, '图形里不许写死颜色（颜色由 CSS 类给）');
  assert.match(all, /class="art__/, '形状要用 art__* 类上色');

  // ⚠️ 图形里用到的每个 art__* 类都必须在 CSS 里有定义：
  //    SVG 的默认填充是**黑色**，类名写错或漏定义会直接渲染成一块黑，
  //    而且很容易被当成"设计就是这样"从而漏过去。
  const artSource = read('js/sports-art.js');
  const used = new Set([...artSource.matchAll(/class="(art__[\w-]+)"/g)].map((m) => m[1]));
  const defined = new Set([...stripComments(PEG_CSS).matchAll(/\.(art__[\w-]+)/g)].map((m) => m[1]));
  const missing = [...used].filter((c) => !defined.has(c));
  assert.deepEqual(missing, [], `这些类没有样式定义，会渲染成黑块：${missing.join(', ')}`);
});

test('③ 门控：已上线是真链接；待上线不是链接（但键盘仍能看到说明卡片）', () => {
  const env = bootSports();
  const { cardHTML } = env.sandbox.window.SportsPegboard;
  const repo = env.sandbox.window.SportRepository;

  const active = repo.getAll().find((s) => s.status === 'active');
  assert.ok(active, '至少要有一个已上线的运动');
  const activeHtml = cardHTML(active);
  assert.match(activeHtml, /data-status="active"/);
  assert.match(activeHtml, /<a [^>]*href="training-plan\.html"/, '已上线要能点进训练计划');

  for (const sport of repo.getAll().filter((s) => s.status === 'reserved' && (s.gear || []).length)) {
    const html = cardHTML(sport);
    assert.doesNotMatch(html, /<a\b/, `${sport.id} 待上线不得是链接（假链接能被 Tab 到、回车会跳页）`);
    assert.match(html, /role="group"/, `${sport.id} 待上线要是可聚焦的 group（否则键盘看不到卡片）`);
    assert.match(html, /tabindex="0"/, `${sport.id} 待上线要可聚焦`);
    assert.match(html, /aria-describedby="peg-tip-/, `${sport.id} 的说明卡片要能被读屏按描述读出来`);
  }
});

test('④ 悬停卡片承载名称/说明/状态，且没有常驻标签', () => {
  const env = bootSports();
  const { cardHTML } = env.sandbox.window.SportsPegboard;
  const repo = env.sandbox.window.SportRepository;

  for (const sport of repo.getOnBoard()) {
    const html = cardHTML(sport);
    assert.match(html, /class="peg-tip"[^>]*role="tooltip"/, `${sport.id} 要有悬停卡片`);
    assert.match(html, /peg-tip__name">[^<]+</, `${sport.id} 卡片要有名称`);
    assert.match(html, /peg-tip__desc">[^<]+</, `${sport.id} 卡片要有说明`);
    assert.match(html, /peg-tip__status">(?:已上线|待上线)</, `${sport.id} 卡片要标状态`);
    // 卡片 id 与 aria-describedby 必须对上
    const id = /id="(peg-tip-[\w-]+)"/.exec(html);
    assert.ok(id, `${sport.id} 卡片要有 id`);
    assert.match(html, new RegExp(`aria-describedby="${id[1]}"`), `${sport.id} 的 aria-describedby 要指向卡片自身`);
  }

  // 标签已经删掉：页面脚本与 CSS 里都不该再有 .peg-label
  assert.doesNotMatch(PAGE_JS, /peg-label/, '挂件下面不再有常驻标签');
  assert.doesNotMatch(stripComments(PEG_CSS), /\.peg-label/, 'CSS 里的标签样式应一并删除');

  // 键盘可达性：卡片必须在 :hover 与 :focus-visible 两种情况下都出现
  assert.match(stripComments(PEG_CSS), /\.peg-sport:hover \.peg-tip/, '鼠标悬停要显示卡片');
  assert.match(stripComments(PEG_CSS), /\.peg-sport:focus-visible \.peg-tip/, '键盘聚焦也要显示卡片');
});

test('⑤ 板面比内容长（2.5 倍），孔走背景平铺，悬停无 filter', () => {
  const body = stripComments(PEG_CSS);

  const minHeight = /\.pegboard\s*\{[^}]*min-height:\s*(\d+)px/s.exec(body);
  assert.ok(minHeight, '.pegboard 要有 min-height（板面要比内容长）');
  assert.ok(Number(minHeight[1]) >= 600, `板面至少 600px 高（原来约 250px，产品要求 2.5 倍），实际 ${minHeight[1]}px`);

  assert.doesNotMatch(body, /\bblur\(/, '禁止 blur()');
  assert.doesNotMatch(body, /\b(?:saturate|brightness|backdrop-filter)\s*\(/, '禁止滤镜压暗/饱和');

  assert.match(body, /\.pegboard\s*\{[^}]*background-image:[^;]*radial-gradient/s,
    '孔要用 background-image 的 radial-gradient 平铺画出');
  assert.match(body, /background-size:\s*28px 28px/, '孔距要显式声明');

  assert.match(body, /box-shadow:\s*var\(--skeu-shadow-2\)/, '卡片/板面要用硬投影 token');
  assert.match(body, /border:\s*var\(--skeu-line-width\) solid var\(--skeu-line\)/, '卡片要用实色描边');

  // 产品要求：**所有挂件都是 100% 不透明**。
  // 曾经为了表达"待上线"，给 .art 写过一条 opacity: .82 —— 飞盘/登山包看着像蒙了层灰。
  // 状态差异交给悬停卡片里的文案，不要靠整体透明度。
  // ⚠️ 只看"最后一个复合选择器是不是器材外壳本身"：`.art .art__mark` 是给**内部部件**
  //    上色（白标/高光有自己的透明度），不算"把整件器材调透明"。
  const targetsArtShell = (selector) => selector
    .split(',')
    .some((part) => /(^|[.\[])(art|art--[\w-]+)(?![\w-])/.test(part.trim().split(/\s+/).pop() || ''));

  for (const rule of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!targetsArtShell(rule[1])) continue;
    assert.doesNotMatch(rule[2], /(?:^|;)\s*opacity\s*:/,
      `不许给器材整体降透明度（产品要求 100%）：${rule[1].trim()}`);
  }

  // 悬停/焦点规则里不许出现 filter（body-map 的教训：滤镜会让复杂 SVG 逐帧重栅格化）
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
  assert.doesNotMatch(/(<nav class="product-nav product-nav--rail"[\s\S]*?<\/nav>)/.exec(HTML)[0], /<a\s/,
    'nav 里不许手写链接');

  // 导航里 sports 排在动作教学库之后
  assert.match(NAV, /exercise-library\.html',[\s\S]{0,140}sports\.html/,
    'nav-component.js 里 sports 要排在动作教学库之后');
  assert.match(NAV, /href: 'sports\.html', key: 'nav_sports'/);
});

test('⑦ 尺寸表在图形库里（单一来源），大件跨两列，自行车靠底板站着', () => {
  const env = bootSports();
  const art = env.sandbox.window.SportsArt;
  const repo = env.sandbox.window.SportRepository;
  const { cardHTML } = env.sandbox.window.SportsPegboard;

  // 产品口径：按"看起来大几倍"（= 面积倍数）提需求 → 线性 = √面积
  const bag = art.scale('backpack');
  assert.equal(bag, 2, '登山包是参照物：面积 4 倍于跑鞋 → 线性 2');
  assert.ok(Math.abs(art.scale('bicycle') / bag - Math.sqrt(7)) < 1e-6,
    '自行车：面积应是**包**的 7 倍（线性 = √7 × 包）');
  assert.ok(Math.abs(art.scale('snowboard') / bag - Math.sqrt(2.7)) < 1e-6,
    '雪板：面积应是**包**的 2.7 倍（线性 = √2.7 × 包）');
  assert.equal(art.scale('tennis'), bag, '网球拍应与包差不多大');
  assert.equal(art.scale('badminton'), bag, '羽毛球拍应与包差不多大');

  // 倍率由 JS 写成行内 --art-scale（CSS 只负责算边长），大件跨两列
  const bike = cardHTML(repo.getById('cycling'));
  assert.match(bike, /style="--art-scale: [\d.]+"/, '倍率要由 JS 写成行内变量');
  assert.match(bike, /data-span="2"/, '大件（自行车）要跨两列');
  assert.doesNotMatch(cardHTML(repo.getById('running')), /data-span/, '跑鞋这种小件不跨列');

  // 自行车靠底板站着：不挂挂钩；其它器材照常挂
  assert.doesNotMatch(bike, /art--hook/, '自行车不该再有挂钩（它站在底板上）');
  assert.match(bike, /art--bicycle/);
  assert.match(cardHTML(repo.getById('running')), /art--hook/, '其它器材照常挂挂钩');
  assert.match(art.gear('bicycle'), /class="art__metal" x="2" y="54"/, '底板要画在自行车图形内');

  // CSS 侧：尺寸机制 + 跨列规则；倍率不该再写死在 CSS 里
  const body = stripComments(PEG_CSS);
  assert.match(body, /--art-size:\s*calc\(var\(--art-base[^)]*\)\s*\*\s*var\(--art-scale/s,
    '尺寸要由 base × scale 算出');
  assert.match(body, /\.peg-sport\[data-span="2"\]\s*\{[^}]*grid-column:\s*span 2/, '跨列规则要在');
  assert.doesNotMatch(body, /\.art--backpack/, '倍率已移到图形库的尺寸表，不该再写死在 CSS');

  // 包体上的印刷标不能写成文字（这个尺寸下字会糊）
  assert.match(body, /\.art__mark\s*\{/, '印刷/品牌标要有 art__mark 类（只用白条，不写文字）');
  const artSource = read('js/sports-art.js');
  assert.match(artSource, /class="art__mark"/, '登山包要用 art__mark 画印刷标');
  assert.doesNotMatch(artSource, /<text|font-family/, '图形里不写文字（缩放后会糊，也不便于换语言）');
});
