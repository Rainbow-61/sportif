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

/** 把数据层 + 图形库（含印刷插画模块）+ 页面脚本装进 DOM 桩，拿到 window 上的对象 */
function bootSports() {
  const env = createEnvironment({ search: '', fetchImpl: () => ({ ok: true, json: async () => ({ success: true, data: [] }) }) });
  // ⚠️ 顺序与 sports.html 一致：印刷插画模块必须先于 sports-art.js（门面）
  loadScripts(env.sandbox, ['data/sport-repository.js', 'js/sports-art-print.js', 'js/sports-art.js', 'js/sports.js']);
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
    // 两套画法的基准不同：简笔画 64×64、印刷插画按各器材比例（240×140 / 140×180…），
    // 所以只要求"有 viewBox"，不写死尺寸。
    assert.match(svg, /viewBox="0 0 [\d.]+ [\d.]+"/, `${key} 必须带 viewBox（方便缩放）`);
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

  // 板面高度由"孔位行数"决定（产品要求板比内容长）：默认行数要够多，
  // 且高度必须是从 --board-rows 算出来的，不能写死一个 px。
  const boardRule = /\.pegboard\s*\{[^}]*\}/s.exec(body);
  assert.ok(boardRule, '找不到 .pegboard 规则');
  assert.match(boardRule[0], /--board-rows:\s*(\d+)/, '板面要有默认行数');
  const rows = Number(/--board-rows:\s*(\d+)/.exec(boardRule[0])[1]);
  assert.ok(rows >= 12, `板面默认行数 ${rows} 太少（产品要求"板比内容长"）`);
  assert.match(boardRule[0], /height:\s*calc\(\s*var\(--board-rows\)\s*\*\s*var\(--peg-pitch\)/s,
    '板面高度必须由行数 × 孔距算出（内容变高时 JS 只改行数）');
  assert.doesNotMatch(boardRule[0], /min-height:\s*\d+px/, '别再用写死的 min-height 表达板长');

  assert.doesNotMatch(body, /\bblur\(/, '禁止 blur()');
  assert.doesNotMatch(body, /\b(?:saturate|brightness|backdrop-filter)\s*\(/, '禁止滤镜压暗/饱和');

  assert.match(body, /\.pegboard\s*\{[^}]*background-image:[^;]*radial-gradient/s,
    '孔要用 background-image 的 radial-gradient 平铺画出');
  // 孔距是**唯一的**排布基准：背景孔阵与挂件吸附都跟着它走，
  // 窄屏换成 24px 时两边不会脱节（所以这里必须看到 var(--peg-pitch)，不能写死 px）。
  assert.match(boardRule[0], /--peg-pitch:\s*28px/, '孔距要有显式默认值');
  assert.match(boardRule[0], /background-size:\s*var\(--peg-pitch\)/,
    '孔阵的平铺尺寸要跟着 --peg-pitch（否则吸附位置会与看到的孔错位）');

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

test('⑧ 印刷插画：颜色走类不走 hex、共享 defs、无宽高、几何与参考版同步', () => {
  const printSrc = read('js/sports-art-print.js');
  const skeuCss = read('css/variables-skeu.css');
  const env = bootSports();
  const print = env.sandbox.window.SportsArtPrint;
  const art = env.sandbox.window.SportsArt;

  assert.ok(print, '印刷插画模块必须挂在 window.SportsArtPrint');
  const keys = print.gearKeys();
  assert.ok(keys.length >= 3, `已迁移的器材太少（${keys.length}）`);
  const all = keys.map((k) => print.gear(k)).join('\n');

  // ① 颜色一律走类名（这样换整组配色只改 --print-* 那 10 行）
  assert.doesNotMatch(all, /#[0-9a-fA-F]{3,6}/, '印刷插画里不许写死 hex（走 .pt-* 类）');
  assert.doesNotMatch(all, /<filter/, '不用 filter（网点/条纹用 pattern）');
  assert.doesNotMatch(all, /<image|xlink:href|https?:\/\//, '不许外部引用');

  // ② 单张插图不写 <defs>、不写宽高：defs 由页面注入一次（各带一份会撞 id）
  assert.doesNotMatch(all, /<defs/, '单张插图不许自带 <defs>（共享 defs 见 defs()）');
  assert.doesNotMatch(all, /<svg[^>]*\s(?:width|height)=/, '单张插图不许写宽高（交给 CSS 的 --art-size）');
  const defs = print.defs();
  assert.match(defs, /<pattern id="pt-screen"/, 'defs 里要有网点 pattern');
  assert.match(defs, /<pattern id="pt-strings"/, 'defs 里要有线床 pattern');
  assert.match(defs, /<clipPath id="pt-head-clip"/, 'defs 里要有拍面裁剪');
  assert.doesNotMatch(defs, /#[0-9a-fA-F]{3,6}/, 'defs 里也不许写死 hex');
  // 页面只注入一次
  assert.match(read('js/sports.js'), /getElementById\('sportsArtDefs'\)/, '注入前要检查是否已存在');
  assert.match(read('js/sports.js'), /holder\.innerHTML = defs/, 'defs 由页面注入');

  // ③ 用到的每个 .pt-* 类都必须有定义（SVG 默认填充是黑色，漏了会渲染成黑块）
  const used = new Set([...all.matchAll(/class="([^"]+)"/g)]
    .flatMap((m) => m[1].split(/\s+/)).filter((c) => c.startsWith('pt-')));
  const defined = new Set([...skeuCss.matchAll(/\.(pt-[\w-]+)/g)].map((m) => m[1]));
  const missing = [...used].filter((c) => !defined.has(c));
  assert.deepEqual(missing, [], `这些 pt 类没有样式定义，会渲染成黑块：${missing.join(', ')}`);

  // ④ 色阶 token 必须齐备（换配色就改这 10 行）
  const tokens = ['--print-yellow', '--print-yellow-dark', '--print-yellow-light',
    '--print-teal', '--print-teal-dark', '--print-brick', '--print-brick-dark',
    '--print-brick-light', '--print-brown', '--print-steel'];
  for (const token of tokens) {
    assert.match(skeuCss, new RegExp(`${token}:\\s*#[0-9a-fA-F]{6}`), `缺少色阶 ${token}`);
  }

  // ⑤ 门面：所有器材都已迁到印刷插画（简笔画表已删除，只留挂钩）
  assert.ok(keys.length === art.gearKeys().length, '门面必须覆盖印刷版的全部键');
  for (const key of art.gearKeys()) {
    assert.ok(art.isPrint(key), `${key} 还没迁到印刷插画`);
    assert.match(art.gear(key), /art--print/, `${key} 要带 art--print 标记`);
  }
  assert.ok(art.defs().length > 0, '门面要透传 defs()');
  assert.match(art.hook(), /art--hook/, '挂钩仍由门面提供（它是唯一没迁移的元件）');

  // ⑥ 几何与 tests/fixtures/*.svg 同步（改了一边忘了另一边会被这条抓到）
  //    参考版可能**少**东西（如自行车参考版没有底板），所以只查单向包含。
  //
  // ⚠️ 这三只 SVG 以前放在 `design-refs/`（参考素材目录，2026-10-17 整体删除），
  //    但它们是**被这条断言消费的图形来源**，不是"随手参考"，所以搬到了 `tests/fixtures/`。
  //    要改器材外形时：先改 fixtures 里的参考版，再改 `js/sports-art-print.js`，否则这里会红。
  //
  // ⚠️ **这条断言此前一直是空跑的**：路径写的是 `design-refs/x.svg`（相对 `frontend/`），
  //    而那个目录在仓库根下 —— `read()` 直接抛错、被 `catch { continue; }` 当成"没有参考版"跳过。
  //    搬进 `frontend/tests/fixtures/` 之后它才真的开始比对，于是暴露出网球的两条绒边曲线
  //    在模块里被简化掉了。**记录漂移**（而不是回头删掉断言或改参考版）。
  const ALLOWED_DRIFT = {
    // 参考版里的 `<defs>` 标记箭头（模块不搬 defs，defs 由站点注入）
    // + 网球的两条绒边曲线（模块里简化掉了，靠 .pt-felt 的网点表达材质）
    tennis: new Set(['M0 0v7M0 0h7', 'M15 158q9 8 0 16', 'M37 158q-9 8 0 16']),
  };
  for (const key of keys) {
    const refPath = `tests/fixtures/${key}.svg`;
    let ref;
    try {
      ref = read(refPath);
    } catch (error) {
      continue; // 不是所有器材都有独立参考版
    }
    const pathsOf = (s) => new Set([...s.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1].trim()));
    const allowed = ALLOWED_DRIFT[key] || new Set();
    const missingInModule = [...pathsOf(ref)]
      .filter((d) => !pathsOf(print.gear(key)).has(d) && !allowed.has(d));
    assert.deepEqual(missingInModule, [],
      `${refPath} 里有 ${missingInModule.length} 条路径在 js/sports-art-print.js 的 ${key} 里找不到（改了一边？）`);
  }

  // ⑦ 端口装配：印刷模块必须先于门面加载
  const printAt = HTML.indexOf('<script src="js/sports-art-print.js"></script>');
  const facadeAt = HTML.indexOf('<script src="js/sports-art.js"></script>');
  assert.ok(printAt !== -1 && printAt < facadeAt, 'sports-art-print.js 必须先于 sports-art.js');
  assert.match(printSrc, /window\.SportsArtPrint =/, '必须挂出 window.SportsArtPrint');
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
  assert.ok(Math.abs(art.scale('bicycle') / bag - Math.sqrt(7 * 2.5) * 0.8) < 1e-6,
    '自行车：面积先按**包**的 7 倍、再"2.5 倍"，最后产品要求缩到 **80%**（线性 ×0.8）');
  assert.ok(Math.abs(art.scale('snowboard') / bag - Math.sqrt(2.7)) < 1e-6,
    '雪板：面积应是**包**的 2.7 倍（线性 = √2.7 × 包）');
  assert.equal(art.scale('tennis'), bag, '网球拍应与包差不多大');
  assert.equal(art.scale('badminton'), bag, '羽毛球拍应与包差不多大');

  // 宽度倍率必须按各自 viewBox 比例折算：
  // 直接把线性倍率当宽度，会让"竖长件"面积暴涨（雪板曾算出 327px 高）
  const ratioOf = (key) => {
    const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(art.gear(key));
    return Number(box[2]) / Number(box[1]);
  };
  for (const key of art.gearKeys()) {
    const expected = art.scale(key) / Math.sqrt(ratioOf(key));
    assert.ok(Math.abs(art.widthScale(key) - expected) < 1e-9,
      `${key} 的宽度倍率没按 viewBox 比例折算（期望 ${expected.toFixed(3)}，实际 ${art.widthScale(key).toFixed(3)}）`);
    // 折算后"实际面积"应等于目标面积 (56 × 线性倍率)²
    const width = art.width(key);
    const actual = width * width * ratioOf(key);
    const target = (56 * art.scale(key)) ** 2;
    assert.ok(Math.abs(actual - target) / target < 0.01,
      `${key} 实际面积与目标面积差太多（${actual.toFixed(0)} vs ${target.toFixed(0)}）`);
  }

  // 倍率由 JS 写成行内 --art-scale（CSS 只负责算边长）；
  // 占几列几行由交互层按孔距算，不再往 HTML 上输出跨列标记
  const bike = cardHTML(repo.getById('cycling'));
  assert.match(bike, /style="--art-scale: [\d.]+"/, '倍率要由 JS 写成行内变量');
  assert.doesNotMatch(bike, /data-span/, '跨列标记已废弃（布局按孔数算）');
  assert.doesNotMatch(cardHTML(repo.getById('running')), /data-span/);

  // 板面顺序：自行车排最后（产品要求放在洞洞板下部；渲染顺序 = 数据数组顺序）
  const gearOrder = repo.getOnBoard().map((s) => s.gear[0]);
  assert.equal(gearOrder[gearOrder.length - 1], 'bicycle', '自行车应排在最后');

  // 自行车靠底板站着：不挂挂钩；其它器材照常挂
  assert.doesNotMatch(bike, /art--hook/, '自行车不该再有挂钩（它站在底板上）');
  assert.match(bike, /art--bicycle/);
  assert.match(cardHTML(repo.getById('running')), /art--hook/, '其它器材照常挂挂钩');
  assert.match(art.gear('bicycle'), /class="pt-fill-steel" x="2" y="129" width="236"/,
    '底板要画在自行车图形内（240×140 画布上那条通宽的浅灰蓝横条）');

  // CSS 侧：尺寸机制 + **孔位定位**；倍率不该再写死在 CSS 里
  const body = stripComments(PEG_CSS);
  assert.match(body, /--art-size:\s*calc\(var\(--art-base[^)]*\)\s*\*\s*var\(--art-scale/s,
    '尺寸要由 base × scale 算出');
  assert.match(body, /height:\s*auto/, '高度要按 viewBox 比例自适应（印刷插画比例各不相同）');
  // 洞洞板已从 CSS 栅格改成**孔位绝对定位**（自由摆放 + 吸附的前提）：
  // 挂件位置由 --peg-col/--peg-row 决定，挂钩对准孔心。
  assert.match(body, /\.peg-grid\s*\{[^}]*position:\s*absolute/s, '孔位容器要绝对定位铺满板面');
  assert.match(body, /\.peg-sport\s*\{[^}]*left:\s*calc\(var\(--peg-half\)[^;]*var\(--peg-col/s,
    '挂件左边要由孔位坐标算出');
  assert.match(body, /\.peg-sport\s*\{[^}]*translateX\(-50%\)/s, '挂件要水平居中在孔位上');
  assert.doesNotMatch(body, /grid-template-columns/, '不该再靠 CSS 栅格排布挂件');
  assert.doesNotMatch(body, /\.art--backpack/, '倍率已移到图形库的尺寸表，不该再写死在 CSS');

  // 图形里不写文字（缩放后会糊，也不便于换语言）
  assert.doesNotMatch(read('js/sports-art.js'), /<text|font-family/);
  assert.doesNotMatch(read('js/sports-art-print.js'), /<text|font-family/);
});
