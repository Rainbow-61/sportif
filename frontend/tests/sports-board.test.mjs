/**
 * 运动库洞洞板交互层（js/sports-board.js）的守门测试。
 *
 * 守四件事：
 *   ① 选择状态的默认值与持久化：默认全选、存了就读、**下架的运动要从选择里丢掉**
 *      （不然会留下"选了但板面上没有"的幽灵状态），坏数据不能把页面搞崩；
 *   ② 便签是**真按钮**（可聚焦、回车可用），面板用 `hidden` 收起
 *      （只改 CSS 的话收起的表单仍会被 Tab 到、读屏也会念）；
 *   ③ 板面只画勾选的（一件不勾要出空态文案，不能留一块莫名其妙的空板）；
 *   ④ 便签样式与 genes 页的两个动作便签**共用** .sticky-note（别再各写一套）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createEnvironment, loadScripts, textOf } from './helpers/dom-stub.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const SCRIPT_ORDER = [
  'data/sport-repository.js',
  'js/sports-art-print.js',
  'js/sports-art.js',
  'js/sports.js',
  'js/sports-board.js',
];

function bootBoard({ storage = {} } = {}) {
  const env = createEnvironment({ search: '', storage, fetchImpl: () => ({ ok: true, json: async () => ({ success: true, data: [] }) }) });
  loadScripts(env.sandbox, SCRIPT_ORDER);
  // 交互层靠 document.querySelector('.pegboard') 找板面：给桩一个带该类的节点
  env.sandbox.document.getElementById('pegboard').classList.add('pegboard');
  return env;
}

const boardOf = (env) => env.sandbox.window.SportsBoard;

/**
 * ⚠️ 交互层跑在 vm 沙箱里，它 `JSON.parse` 出来的对象属于**另一个 realm** ——
 * 直接 `assert.deepEqual` 会比较原型而失败（数据其实一模一样）。
 * 所以这里统一用 JSON 字符串比较 / 展开成测试侧的数组。
 */
const json = (value) => JSON.stringify(value);
const spread = (value) => [...value];

test('① 选择状态：默认全选、可持久化、丢掉已下架的运动、坏数据不崩', () => {
  const env = bootBoard();
  const board = boardOf(env);
  // 期望值也必须是测试侧数组（见上面 json/spread 的说明）
  const ids = spread(env.sandbox.window.SportRepository.getOnBoard()).map((s) => s.id);

  // 默认全选（与"全部上板"的现状一致）
  assert.deepEqual(spread(board.loadState().selected), ids, '默认应全选');

  // 存了就读（⚠️ 键是**运动 id**（running），不是器材键（shoe）——
  //     两者容易混：一个运动一件器材，但记录按运动 id，器材换了位置也还在）
  const half = ids.slice(0, 2);
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY, JSON.stringify({ selected: half, positions: { running: { col: 3, row: 1 } } }));
  const loaded = board.loadState();
  assert.deepEqual(spread(loaded.selected), half, '应按存下来的勾选');
  assert.equal(json(loaded.positions), json({ running: { col: 3, row: 1 } }), '位置也要读回来');

  // 已下架的 id 必须丢掉（否则"选了但板面上没有"）
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY, JSON.stringify({ selected: [...half, 'diving', 'golf'] }));
  assert.deepEqual(spread(board.loadState().selected), half, '不在上板清单里的运动要丢掉');

  // 坏数据：回落到全选，不抛
  env.sandbox.window.localStorage.setItem(board.STORAGE_KEY, '{ not json');
  assert.deepEqual(spread(board.loadState().selected), ids, '坏数据应回落到默认全选');

  // 写入 → 读回
  board.loadState();
  board.getState().selected = ['running'];
  board.saveState();
  assert.deepEqual(spread(board.loadState().selected), ['running'], '存了应该能读回');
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
  for (const sport of env.sandbox.window.SportRepository.getOnBoard()) {
    assert.match(panel, new RegExp(`<input type="checkbox" value="${sport.id}"`), `${sport.id} 要有复选框`);
  }
  assert.equal((panel.match(/<input type="checkbox"/g) || []).length,
    env.sandbox.window.SportRepository.getOnBoard().length, '复选框数量应等于可勾选运动数');
  // 默认全选 → 全部 checked
  assert.equal((panel.match(/ checked>/g) || []).length,
    env.sandbox.window.SportRepository.getOnBoard().length, '默认全选时每个框都应勾上');

  // 编辑模式：板面加类 + aria + hidden 三者一起变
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
  const ids = env.sandbox.window.SportRepository.getOnBoard().map((s) => s.id);

  env.sandbox.window.SportsPegboard.render([ids[0]]);
  const host = env.sandbox.document.getElementById('pegboardGrid');
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, 1, '只该画 1 件');

  env.sandbox.window.SportsPegboard.render([]);
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, 0);
  assert.match(host.innerHTML, /class="peg-empty"/, '空板要有提示文案');

  env.sandbox.window.SportsPegboard.render(ids);
  assert.equal((host.innerHTML.match(/class="peg-sport"/g) || []).length, ids.length, '全选时都画出来');
});

test('④ 便签样式与 genes 页共用（.sticky-note 不是各写一套）', () => {
  const css = read('styles.css');
  assert.match(css, /^\.sticky-note\s*\{/m, '便签基础样式要在 styles.css 里');
  assert.match(css, /\.sticky-note::before\s*\{/, '纸胶带也要在共用样式里');
  assert.match(css, /\.sticky-note--alt\s*\{/, '第二张便签的变体也要共用');

  // genes 页的两个动作便签必须用同一套（否则样式会分叉）
  const genes = read('genes-app.js');
  assert.match(genes, /class="sticky-note btn-secondary"/, 'genes 的"上传新文件"便签要用 .sticky-note');
  assert.match(genes, /class="sticky-note sticky-note--alt btn-primary"/, 'genes 的"下载 PDF"便签要用变体');

  // 运动库的便签由交互层生成
  assert.match(read('js/sports-board.js'), /class="sticky-note"/, '运动库便签要用 .sticky-note');
  // 旧的按位置写的选择器不该再出现（样式的唯一来源）
  assert.doesNotMatch(css, /\.report-actions > button\s*\{/, '旧的 .report-actions > button 规则应已抽走');
});

test('⑥ 孔位布局：自动排位不重叠、尊重存下来的位置、放不下时自愈', () => {
  const env = bootBoard();
  const board = boardOf(env);
  const sports = spread(env.sandbox.window.SportRepository.getOnBoard());
  // 列数取真实量级：1440 视口下板宽约 1162px → 39 列（自行车要 22 列，窄了放不下）
  const COLUMNS = 39;

  // 默认全排：两两不重叠，且都在列范围内
  const placed = board.layoutPositions(sports, {}, COLUMNS);
  assert.equal(Object.keys(placed).length, sports.length, '每件都要有位置');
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

  // 存下来的位置要优先保留（放得下就用它）
  const target = sports[0];
  const stored = { [target.id]: { col: 7, row: 3 } };
  const withStored = board.layoutPositions(sports, stored, COLUMNS);
  assert.equal(json(withStored[target.id]), json({ col: 7, row: 3 }), '存下来的位置应被保留');

  // 存的位置放不下（越界/重叠）时自愈：退回自动排，不能让挂件消失
  const broken = board.layoutPositions(sports, { [target.id]: { col: 98, row: 0 } }, COLUMNS);
  assert.ok(broken[target.id], '越界的位置应被丢弃并自动重排，而不是把挂件弄丢');
  assert.ok(broken[target.id].col + board.sizeOf(target).span <= COLUMNS, '重排后也要在列内');

  // 板子比"最宽的挂件"还窄时：不能抛，其余挂件照常排（最宽那件退回 CSS 默认位，仍会渲染）
  assert.doesNotThrow(() => board.layoutPositions(sports, {}, 8), '列数过小时不能抛');
  const narrow = board.layoutPositions(sports, {}, 8);
  assert.ok(Object.keys(narrow).length >= 1, '窄板上至少还能放下小件');
  for (const sport of sports) {
    const pos = narrow[sport.id];
    if (!pos) continue;
    assert.ok(pos.col + board.sizeOf(sport).span <= 8, `${sport.id} 在窄板上也不能越界`);
  }
});

test('⑦ 吸附：目标点被占时找最近的空位；越界会被夹回板内', () => {
  const env = bootBoard();
  const board = boardOf(env);
  const sports = spread(env.sandbox.window.SportRepository.getOnBoard());
  const size = { span: 1, rows: 2 };
  const columns = 10;

  // 空板：目标点直接用
  assert.equal(json(board.nearestFree({ col: 3, row: 4 }, size, new Set(), columns)),
    json({ col: 3, row: 4 }), '空板上应贴着目标点落位');

  // 目标点被占：让到最近的可放位置（不会与占位重叠）
  const occupied = new Set(board.cellsOf({ col: 3, row: 4 }, size));
  const moved = board.nearestFree({ col: 3, row: 4 }, size, occupied, columns);
  assert.notEqual(json(moved), json({ col: 3, row: 4 }), '被占了就该让位');
  for (const cell of board.cellsOf(moved, size)) {
    assert.ok(!occupied.has(cell), `吸附后不该压在 ${cell} 上`);
  }

  // 越界（负数 / 超出列数）要夹回板内
  const clamped = board.nearestFree({ col: -5, row: -5 }, size, new Set(), columns);
  assert.ok(clamped.col >= 0 && clamped.row >= 0, '负数坐标要夹回 0');
  const right = board.nearestFree({ col: 999, row: 0 }, size, new Set(), columns);
  assert.ok(right.col + size.span <= columns, '右侧越界要夹回列内');

  // 真的能找到空位：把一整列占满后仍能落位
  const full = new Set();
  for (let row = 0; row < 6; row += 1) board.cellsOf({ col: 5, row }, size).forEach((c) => full.add(c));
  const away = board.nearestFree({ col: 5, row: 1 }, size, full, columns);
  for (const cell of board.cellsOf(away, size)) assert.ok(!full.has(cell), '不能落在已占格上');

  // 挂件尺寸：件件都要占至少 1 列 1 行，且行数随图形高度增长
  const tall = board.sizeOf(sports.find((s) => s.gear[0] === 'bicycle'));
  const small = board.sizeOf(sports.find((s) => s.gear[0] === 'frisbee'));
  assert.ok(tall.rows > small.rows, '自行车应比飞盘占更多行');
  assert.ok(tall.span >= 4, '自行车要跨 4 列');
});

test('⑧ 便签在洞洞板**外**的右上方（面板浮在板面上方，不推动板面）', () => {
  const html = read('sports.html');
  const slotAt = html.indexOf('id="sportsEditNoteSlot"');
  const boardAt = html.indexOf('<div class="pegboard');
  assert.ok(slotAt !== -1, 'sports.html 要有便签容器');
  assert.ok(slotAt < boardAt, '便签容器必须在洞洞板**之前**（板外右上方）');

  const css = stripComments(read('css/pegboard.css'));
  assert.match(css, /\.peg-note-slot\s*\{[^}]*justify-content:\s*flex-end/s, '便签要右对齐');
  assert.doesNotMatch(css, /\.peg-note-slot\s*\{[^}]*position:\s*absolute/s,
    '便签不该再绝对定位在板面里（那是上一版的做法）');
  assert.match(css, /\.peg-panel\s*\{[^}]*position:\s*absolute/s,
    '面板要绝对定位（展开时浮在板面上方，不推动板面）');
});

test('⑨ 拖拽用**板面级事件委托**（重画之后仍能拖）', () => {
  const src = read('js/sports-board.js');

  // ⚠️ 这条守的是一个真实事故：原先给每个挂件节点挂 pointerdown，
  //    而 paint() 会重画 innerHTML —— 勾选一次之后再拖就完全没反应
  //    （表现："拖动有问题 / 松手停不住"）。
  assert.match(src, /function bindBoardEvents\(/, '要有板面级事件委托');
  assert.match(src, /host\.addEventListener\('pointerdown'/, 'pointerdown 要绑在板面容器的委托上');
  assert.match(src, /host\.addEventListener\('keydown'/, '键盘移动也要走委托');
  assert.match(src, /function closestItem\(/, '委托要能从事件目标往上找到挂件');
  assert.doesNotMatch(src, /item\.addEventListener\('pointerdown'/,
    '不许给单个挂件挂 pointerdown（重画后监听器会丢）');
  assert.doesNotMatch(src, /item\.addEventListener\('keydown'/,
    '不许给单个挂件挂 keydown（同上）');
  // 只绑一次
  assert.match(src, /if \(boardEventsBound\) return;/, '委托只能绑一次（否则每次进入编辑模式都会叠加）');
  // 手势被打断也要收尾（否则挂件会卡在 is-dragging 状态）
  assert.match(src, /addEventListener\('pointercancel', finish\)/, '要处理 pointercancel');
});

test('⑤ 装配：交互层在 sports.js 之后加载，且能挂载不抛', () => {
  const html = read('sports.html');
  const at = (needle) => html.indexOf(needle);
  assert.ok(at('<script src="js/sports.js"></script>') < at('<script src="js/sports-board.js"></script>'),
    'sports-board.js 必须在 sports.js 之后（mount 里要调 SportsPegboard.render）');

  const env = bootBoard();
  assert.doesNotThrow(() => boardOf(env).mount(), 'mount() 不能抛');
  // 挂载后板面应该有内容（默认全选）
  const host = env.sandbox.document.getElementById('pegboardGrid');
  assert.ok((host.innerHTML.match(/class="peg-sport"/g) || []).length > 0, '挂载后应画出板面');
});
