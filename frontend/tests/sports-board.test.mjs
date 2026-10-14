/**
 * 运动库洞洞板交互层（js/sports-board.js）的守门测试。
 *
 * 守五件事：
 *   ① 选择状态：默认全选、能持久化、**下架的运动要从选择里丢掉**
 *      （不然会留下"选了但板面上没有"的幽灵状态），坏数据不能把页面搞崩；
 *   ② 便签是**真按钮**（可聚焦、回车可用），面板用 `hidden` 收起
 *      （只改 CSS 的话收起的表单仍会被 Tab 到、读屏也会念）；
 *   ③ 板面只画勾选的（一件不勾要出空态文案，不能留一块莫名其妙的空板）；
 *   ④ **排布要均匀**：不重叠、行内间隙一致（两两最多差 1 个孔）、
 *      左右边距与件间距相同（"不要挤在边上"）、内容块垂直居中；
 *   ⑤ 便签样式与 genes 页共用 .sticky-note，且便签在**板外**右上方。
 *
 * ⚠️ 交互层跑在 vm 沙箱里，它 JSON.parse 出来的对象属于**另一个 realm** ——
 *    直接 assert.deepEqual 会比较原型而失败（数据其实一模一样）。
 *    所以统一用 JSON 字符串比较 / 展开成测试侧的数组。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createEnvironment, loadScripts } from './helpers/dom-stub.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** 去掉 JS 注释：模块头里会写"为什么取消拖拽"，断言要只看代码 */
const stripJsComments = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const SCRIPT_ORDER = [
  'data/sport-repository.js',
  'js/sports-art-print.js',
  'js/sports-art.js',
  'js/sports.js',
  'js/sports-board.js',
];

function bootBoard({ storage = {} } = {}) {
  const env = createEnvironment({
    search: '',
    storage,
    fetchImpl: () => ({ ok: true, json: async () => ({ success: true, data: [] }) }),
  });
  loadScripts(env.sandbox, SCRIPT_ORDER);
  // 交互层靠 document.querySelector('.pegboard') 找板面：给桩一个带该类的节点
  env.sandbox.document.getElementById('pegboard').classList.add('pegboard');
  return env;
}

const boardOf = (env) => env.sandbox.window.SportsBoard;
const json = (value) => JSON.stringify(value);
const spread = (value) => [...value];

// 列数取真实量级：1440 视口下板宽约 1162px → 39 列（自行车缩到 80% 后约 18 列）
const COLUMNS = 39;

test('① 选择状态：默认全选、可持久化、丢掉已下架的运动、坏数据不崩', () => {
  const env = bootBoard();
  const board = boardOf(env);
  // 期望值也必须是测试侧数组（见文件头的 realm 说明）
  const ids = spread(env.sandbox.window.SportRepository.getOnBoard()).map((s) => s.id);

  assert.deepEqual(spread(board.loadState().selected), ids, '默认应全选');

  // 键是**运动 id**（running），不是器材键（shoe）—— 两者 1:1 但语义不同
  const half = ids.slice(0, 2);
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY, JSON.stringify({ selected: half }));
  assert.deepEqual(spread(board.loadState().selected), half, '应按存下来的勾选');

  // 已下架的 id 必须丢掉（否则"选了但板面上没有"）
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY,
    JSON.stringify({ selected: [...half, 'diving', 'golf'] }));
  assert.deepEqual(spread(board.loadState().selected), half, '不在上板清单里的运动要丢掉');

  // 坏数据：回落到全选，不抛
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY, '{ not json');
  assert.deepEqual(spread(board.loadState().selected), ids, '坏数据应回落到默认全选');

  // 写入 → 读回
  board.loadState();
  board.getState().selected = ['running'];
  board.saveState();
  assert.deepEqual(spread(board.loadState().selected), ['running'], '存了应该能读回');

  // 只存"选了哪些"：位置不再持久化（拖拽已取消），旧数据里的 positions 不该被消费
  assert.equal(board.getState().positions, undefined, '状态里不该再有 positions');
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY,
    JSON.stringify({ selected: ['running'], positions: { running: { col: 9, row: 9 } } }));
  assert.equal(board.loadState().positions, undefined, '旧版写下的 positions 应被忽略');
});

test('② 便签是真按钮、面板用 hidden 收起', () => {
  const env = bootBoard();
  const board = boardOf(env);
  board.loadState();   // 面板按"当前选择"渲染，先读状态（页面里 mount() 会做这件事）

  const note = board.noteHTML();
  assert.match(note, /^<button type="button"/, '便签必须是真按钮（可聚焦、回车可用）');
  assert.match(note, /aria-expanded="false"/, '要有 aria-expanded');
  assert.match(note, /aria-controls="sportsEditPanel"/, '要指向面板');
  assert.match(note, /class="sticky-note"/, '便签样式要复用 .sticky-note');

  const panel = board.panelHTML();
  assert.match(panel, /id="sportsEditPanel" hidden/, '面板必须用 hidden 收起（只改 CSS 仍会被 Tab 到）');
  const sports = spread(env.sandbox.window.SportRepository.getOnBoard());
  for (const sport of sports) {
    assert.match(panel, new RegExp(`<input type="checkbox" value="${sport.id}"`), `${sport.id} 要有复选框`);
  }
  assert.equal((panel.match(/<input type="checkbox"/g) || []).length, sports.length,
    '复选框数量应等于可勾选运动数');
  assert.equal((panel.match(/ checked>/g) || []).length, sports.length, '默认全选时每个框都应勾上');
  // 拖拽已取消：面板里不该再有拖动提示
  assert.doesNotMatch(panel, /拖动/, '面板不该再提拖动');

  board.setEditing(true);
  assert.ok(board.isEditing(), '应进入编辑模式');
  assert.equal(env.sandbox.document.getElementById('sportsEditNote').getAttribute('aria-expanded'), 'true');
  assert.equal(env.sandbox.document.getElementById('sportsEditPanel').hidden, false, '展开时不能藏');
  board.setEditing(false);
  assert.equal(board.isEditing(), false, '应退出编辑模式');
  assert.equal(env.sandbox.document.getElementById('sportsEditPanel').hidden, true, '收起时要藏');
});

test('③ 板面只画勾选的；一件都不勾时给空态文案', () => {
  const env = bootBoard();
  const ids = spread(env.sandbox.window.SportRepository.getOnBoard()).map((s) => s.id);
  const host = env.sandbox.document.getElementById('pegboardGrid');

  env.sandbox.window.SportsPegboard.render([ids[0]]);
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, 1, '只该画 1 件');

  env.sandbox.window.SportsPegboard.render([]);
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, 0);
  assert.match(host.innerHTML, /class="peg-empty"/, '空板要有提示文案');

  env.sandbox.window.SportsPegboard.render(ids);
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, ids.length, '全选时都画出来');
});

test('④ 尺寸按**孔数**换算（不是按"CSS 栅格跨几列"）', () => {
  const env = bootBoard();
  const board = boardOf(env);
  const byGear = (gear) => spread(env.sandbox.window.SportRepository.getOnBoard())
    .find((s) => s.gear[0] === gear);

  const shoe = board.sizeOf(byGear('shoe'));
  const bike = board.sizeOf(byGear('bicycle'));
  assert.equal(shoe.span, Math.ceil(env.sandbox.window.SportsArt.width('shoe') / board.PITCH),
    'span 必须由渲染宽度 ÷ 孔距得来');
  assert.ok(bike.span >= 15, `自行车（缩到 80% 后）应仍是最宽的一件，实际 ${bike.span} 孔`);
  assert.ok(bike.rows > shoe.rows, '自行车应比跑鞋占更多行');
  assert.ok(bike.span < board.sizeOf(byGear('snowboard')).span * 4, '自行车不该再是夸张的巨大件');
});

test('⑥ 均匀排布：不重叠、行内间隙一致、左右边距与件间距相同', () => {
  const env = bootBoard();
  const board = boardOf(env);
  const sports = spread(env.sandbox.window.SportRepository.getOnBoard());

  const { placed, rows } = board.layoutEven(sports, COLUMNS);
  assert.equal(Object.keys(placed).length, sports.length, '每件都要有位置');
  assert.ok(rows >= 4, `板面行数应够放内容，实际 ${rows}`);

  // 1) 两两不重叠
  const claimed = new Set();
  for (const sport of sports) {
    const pos = placed[sport.id];
    const size = board.sizeOf(sport);
    assert.ok(pos.col >= 0 && pos.row >= 0, `${sport.id} 坐标不能为负`);
    assert.ok(pos.col + size.span <= COLUMNS, `${sport.id} 不能超出列数`);
    for (const cell of board.cellsOf(pos, size)) {
      assert.ok(!claimed.has(cell), `${sport.id} 与其它挂件重叠在 ${cell}`);
      claimed.add(cell);
    }
  }

  // 2) 逐行检查"均匀"：左侧边距、件间距、右侧边距 两两最多差 1 个孔
  const byRow = new Map();
  for (const sport of sports) {
    const pos = placed[sport.id];
    if (!byRow.has(pos.row)) byRow.set(pos.row, []);
    byRow.get(pos.row).push({ sport, pos, size: board.sizeOf(sport) });
  }
  for (const [row, items] of byRow) {
    items.sort((a, b) => a.pos.col - b.pos.col);
    const gaps = [items[0].pos.col];   // 左边距
    for (let i = 1; i < items.length; i += 1) {
      const prev = items[i - 1];
      gaps.push(items[i].pos.col - (prev.pos.col + prev.size.span));
    }
    const last = items[items.length - 1];
    gaps.push(COLUMNS - (last.pos.col + last.size.span));   // 右边距
    const min = Math.min(...gaps);
    const max = Math.max(...gaps);
    assert.ok(max - min <= 1, `第 ${row} 行的间隙不均匀（最小 ${min}、最大 ${max}）：${gaps.join(',')}`);
    assert.ok(min >= 1, `第 ${row} 行贴边了（左边距 ${gaps[0]}）：内容不该挤在边上`);
  }

  // 3) 内容块垂直居中：上下留白最多差 1 行
  const firstRow = Math.min(...sports.map((s) => placed[s.id].row));
  const lastRow = Math.max(...sports.map((s) => placed[s.id].row + board.sizeOf(s).rows));
  const top = firstRow;
  const bottom = rows - lastRow;
  assert.ok(Math.abs(top - bottom) <= 1, `内容块应垂直居中（上 ${top} 行、下 ${bottom} 行）`);
});

test('⑦ 排布在窄板上也不炸（单件比整板还宽时自成一行）', () => {
  const env = bootBoard();
  const board = boardOf(env);
  const sports = spread(env.sandbox.window.SportRepository.getOnBoard());

  assert.doesNotThrow(() => board.layoutEven(sports, 8), '列数过小时不能抛');
  const { placed, rows } = board.layoutEven(sports, 8);
  assert.equal(Object.keys(placed).length, sports.length, '窄板上也不能丢件');
  for (const sport of sports) {
    assert.ok(placed[sport.id].row >= 0, `${sport.id} 仍要有位置`);
  }
  assert.ok(rows > 4, '窄板上行数会变多（折行更多）');

  // 空选择：给得出空结果，不抛
  assert.deepEqual(spread(Object.keys(board.layoutEven([], COLUMNS).placed)), [], '空列表应返回空排布');
});

test('⑧ 便签在洞洞板**外**的右上方，且与 genes 页共用 .sticky-note', () => {
  const html = read('sports.html');
  const slotAt = html.indexOf('id="sportsEditNoteSlot"');
  const boardAt = html.indexOf('<div class="pegboard');
  assert.ok(slotAt !== -1, 'sports.html 要有便签容器');
  assert.ok(slotAt < boardAt, '便签容器必须在洞洞板**之前**（板外右上方）');

  const css = stripComments(read('css/pegboard.css'));
  assert.match(css, /\.peg-note-slot\s*\{[^}]*justify-content:\s*flex-end/s, '便签要右对齐');
  assert.doesNotMatch(css, /\.peg-note-slot\s*\{[^}]*position:\s*absolute/s,
    '便签不该再绝对定位在板面里');
  assert.match(css, /\.peg-panel\s*\{[^}]*position:\s*absolute/s,
    '面板要绝对定位（展开时浮在板面上方，不推动板面）');

  // 便签样式是**共用**的（genes 页那两个动作便签用同一套），别再各写一份
  const shared = read('styles.css');
  assert.match(shared, /^\.sticky-note\s*\{/m, '便签基础样式要在 styles.css 里');
  assert.match(shared, /\.sticky-note::before\s*\{/, '纸胶带也要在共用样式里');
  assert.match(shared, /\.sticky-note--alt\s*\{/, '第二张便签的变体也要共用');
  assert.match(read('genes-app.js'), /class="sticky-note btn-secondary"/, 'genes 的动作便签要用同一套');
  assert.doesNotMatch(shared, /\.report-actions > button\s*\{/, '旧的按位置写的规则应已抽走');
});

test('⑨ 拖拽与吸附已取消（不要复活）', () => {
  const src = stripJsComments(read('js/sports-board.js'));
  for (const [pattern, name] of [
    [/pointerdown|pointermove|pointerup|pointercancel/, '指针拖拽事件'],
    [/nearestFree|dropAt|occupiedFrom|is-dragging|isDragging/, '吸附/落位'],
    [/positions/, '位置持久化'],
  ]) {
    assert.doesNotMatch(src, pattern, `产品已取消拖拽吸附，不该再有${name}`);
  }
  const css = stripComments(read('css/pegboard.css'));
  assert.doesNotMatch(css, /is-dragging|cursor:\s*grab/, 'CSS 里不该还有拖拽态');

  // 便签只剩"勾选"这一件事：i18n 里不该还留着拖动提示
  assert.doesNotMatch(read('i18n/sports.js'), /拖动/, 'i18n 里不该还留着拖动提示');

  // 旧版写过的跨列标记也已无用（布局自己按孔数算）
  assert.doesNotMatch(read('js/sports.js'), /data-span/, 'sports.js 不该再输出 data-span');
  assert.doesNotMatch(read('js/sports-art.js'), /span:\s*\(/, '图形库不该再导出 span()');
});

test('⑤ 装配：交互层在 sports.js 之后加载，且能挂载不抛', () => {
  const html = read('sports.html');
  const at = (needle) => html.indexOf(needle);
  assert.ok(at('<script src="js/sports.js"></script>') < at('<script src="js/sports-board.js"></script>'),
    'sports-board.js 必须在 sports.js 之后（mount 里要调 SportsPegboard.render）');

  const env = bootBoard();
  assert.doesNotThrow(() => boardOf(env).mount(), 'mount() 不能抛');
  const host = env.sandbox.document.getElementById('pegboardGrid');
  assert.ok((host.innerHTML.match(/class="peg-sport"/g) || []).length > 0, '挂载后应画出板面');
});
