/**
 * 运动库洞洞板的交互层：**编辑便签**（勾选）+ **孔位布局与拖拽吸附**。
 * ----------------------------------------------------------------------------
 * 分工：js/sports.js 只负责"画"（render(selectedIds)）；这里负责"选、摆、存"。
 *
 * 状态存在 localStorage（`sportif-peg-board`）：{ selected: [运动 id], positions: { 运动 id: {col,row} } }
 *   · **键一律是"运动 id"**（如 running），不是器材键（如 shoe）——
 *     两者 1:1 但语义不同：一个运动一件器材，记录挂在运动上，
 *     以后换器材图形/换器材也不会把位置和勾选弄丢；
 *   · 位置是**孔位坐标**（第几个孔），不是像素：窄屏换孔距时不用重算；
 *   · 默认**全选**（与产品现有的"全部上板"一致）；
 *   · 读的时候会丢掉"已不在上板清单里"的 id（运动下架/改名不会留下幽灵选择）；
 *   · localStorage 在隐私模式下会抛 → 全部 try/catch 兜住，存不了也不影响本次会话。
 *
 * 布局规则：
 *   · 每件挂件的**挂钩对准孔心**（孔心 = half + k × pitch，见 css/pegboard.css）；
 *   · 默认按顺序自动排到**第一个放得下的空位**（一件占 span 列 × rows 行，
 *     rows 由图形高度换算），所以初始板面就是规整的；
 *   · 拖动松手 / 方向键 → 吸附到**最近的空孔位**；被占住就自动让位，绝不叠在一起；
 *   · 板面高度由行数决定（JS 写 --board-rows），下限 MIN_ROWS 保证"板比内容长"。
 *
 * ⚠️ 便签与面板都从 JS 生成（清单依赖数据层，静态 HTML 写不出来）；
 *    便签是 <button>（可聚焦、回车可用），面板用 `hidden` 切换 ——
 *    只改 CSS 的话收起的表单仍会被 Tab 到、读屏也会念出来。
 * ⚠️ 本文件含中文，**不要用 shell 改写**（PowerShell 会按系统编码读、写出乱码，
 *    这个坑已经踩过四次；一律用编辑工具改）。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'sportif-peg-board';
  const PITCH = 28;          // 与 css/pegboard.css 的 --peg-pitch 默认值一致
  const BASE_PX = 56;        // 与 --art-base 默认值一致
  const HOOK_ALLOWANCE = 22; // 挂钩在挂件顶部占的高度（34px 里扣掉 -12px 重叠）
  const MIN_ROWS = 19;       // 板面高度下限（行）—— 产品要求"板比内容长"
  const DEFAULT_COLUMNS = 20;// 量不到板宽时（首帧/测试桩）用的列数
  const MAX_SEARCH = 40;     // 找空位时向外搜索的最大半径（格）

  /** 与其它页面同样的本地 t 包装：有全局词典就用它，没有就插值内联兜底。 */
  function t(key, fallback, params) {
    const values = params || {};
    if (typeof window !== 'undefined' && typeof window.t === 'function') {
      return window.t(key, values);
    }
    return String(fallback).replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
    );
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[char]));
  }

  function currentLanguage() {
    if (typeof window.currentLang === 'function') return window.currentLang();
    try {
      return window.localStorage.getItem('sportif-lang') || 'zh';
    } catch (error) {
      return 'zh';
    }
  }

  /** 可勾选的运动 = 已上板（有器材画法）的那些 */
  function sports() {
    const repo = window.SportRepository;
    return repo && typeof repo.getOnBoard === 'function' ? repo.getOnBoard() : [];
  }

  function sportById(id) {
    return sports().find((sport) => sport.id === id) || null;
  }

  function selectedSports() {
    const ids = state.selected;
    return sports().filter((sport) => ids.includes(sport.id));
  }

  function sportName(sport) {
    const names = sport.names || {};
    return names[currentLanguage()] || names.zh || names.en || sport.id;
  }

  let state = { selected: [], positions: {} };

  // ── 持久化 ─────────────────────────────────────────────────────

  /** 读状态：坏数据/无数据都回落到"全选" */
  function loadState() {
    let parsed = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      parsed = raw ? JSON.parse(raw) : null;
    } catch (error) {
      parsed = null;   // 隐私模式 / 别人写坏的数据
    }

    const ids = sports().map((sport) => sport.id);
    const stored = parsed && Array.isArray(parsed.selected) ? parsed.selected : null;
    const selected = stored
      ? stored.filter((id) => ids.includes(id))   // 丢掉已下架的运动，避免幽灵选择
      : ids.slice();                              // 默认全选

    state = {
      selected,
      positions: (parsed && typeof parsed.positions === 'object' && parsed.positions) || {},
    };
    return state;
  }

  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      /* 存不了就算了：本次会话仍然是对的，只是刷新后回到默认 */
    }
  }

  // ── 孔位布局（纯函数，便于测试）────────────────────────────────

  /**
   * 一件挂件占几列几行 —— **按渲染尺寸换算成"几个孔"**：
   *   span = ceil(宽 / 孔距)，rows = ceil((高 + 挂钩) / 孔距)。
   * ⚠️ 不能用"CSS 栅格跨几列"那套启发式：那是按列宽算的，与孔距无关，
   *    结果 70px 宽的跑鞋只算 1 个孔，横向全叠在一起（踩过一次）。
   */
  function sizeOf(sport) {
    const art = window.SportsArt;
    const key = (sport && sport.gear ? sport.gear[0] : '') || '';
    const width = art && typeof art.width === 'function' ? art.width(key) : BASE_PX;
    const height = art && typeof art.height === 'function' ? art.height(key) : BASE_PX;
    return {
      span: Math.max(1, Math.ceil(width / PITCH)),
      rows: Math.max(1, Math.ceil((height + HOOK_ALLOWANCE) / PITCH)),
    };
  }

  /** 一个位置覆盖的格子（左闭右开） */
  function cellsOf(pos, size) {
    const cells = [];
    for (let col = pos.col; col < pos.col + size.span; col += 1) {
      for (let row = pos.row; row < pos.row + size.rows; row += 1) {
        cells.push(`${col},${row}`);
      }
    }
    return cells;
  }

  function fits(pos, size, occupied, columns) {
    if (pos.col < 0 || pos.row < 0) return false;
    if (pos.col + size.span > columns) return false;
    return cellsOf(pos, size).every((cell) => !occupied.has(cell));
  }

  /** 把已放好的运动登记进占位表 */
  function occupiedFrom(list, positions) {
    const occupied = new Set();
    list.forEach((sport) => {
      const pos = positions[sport.id];
      if (!pos) return;
      cellsOf(pos, sizeOf(sport)).forEach((cell) => occupied.add(cell));
    });
    return occupied;
  }

  /**
   * 自动布局：**先安置存下来的位置**（放得下就用），其余按顺序放到第一个空位。
   * @returns {object} { 运动 id: {col,row} }
   */
  function layoutPositions(list, stored, columns) {
    const occupied = new Set();
    const placed = {};

    // 第一轮：尊重用户摆过的位置（旧数据重叠时也能自愈：放不下就退回自动排）
    list.forEach((sport) => {
      const pos = stored && stored[sport.id];
      if (!pos || typeof pos.col !== 'number' || typeof pos.row !== 'number') return;
      const size = sizeOf(sport);
      if (!fits(pos, size, occupied, columns)) return;
      placed[sport.id] = { col: pos.col, row: pos.row };
      cellsOf(pos, size).forEach((cell) => occupied.add(cell));
    });

    // 第二轮：没位置的按顺序找第一个空位
    list.forEach((sport) => {
      if (placed[sport.id]) return;
      const size = sizeOf(sport);
      for (let row = 0; row < 200; row += 1) {
        let done = false;
        for (let col = 0; col + size.span <= columns; col += 1) {
          if (!fits({ col, row }, size, occupied, columns)) continue;
          placed[sport.id] = { col, row };
          cellsOf({ col, row }, size).forEach((cell) => occupied.add(cell));
          done = true;
          break;
        }
        if (done) break;
      }
    });

    return placed;
  }

  /** 目标点被占时，向外找**最近的空位**（按曼哈顿距离优先，尽量留在原位附近） */
  function nearestFree(target, size, occupied, columns) {
    const maxCol = Math.max(0, columns - size.span);
    const base = {
      col: Math.min(Math.max(0, Math.floor(target.col)), maxCol),
      row: Math.max(0, Math.floor(target.row)),
    };
    if (fits(base, size, occupied, columns)) return base;

    for (let radius = 1; radius <= MAX_SEARCH; radius += 1) {
      const ring = [];
      for (let dc = -radius; dc <= radius; dc += 1) {
        for (let dr = -radius; dr <= radius; dr += 1) {
          if (Math.max(Math.abs(dc), Math.abs(dr)) !== radius) continue;
          ring.push({ col: base.col + dc, row: base.row + dr });
        }
      }
      ring.sort((a, b) => (Math.abs(a.col - base.col) + Math.abs(a.row - base.row))
        - (Math.abs(b.col - base.col) + Math.abs(b.row - base.row)));
      for (const candidate of ring) {
        const pos = { col: Math.max(0, candidate.col), row: Math.max(0, candidate.row) };
        if (fits(pos, size, occupied, columns)) return pos;
      }
    }
    return base;   // 实在找不到：放回原处（不抛、也不把挂件弄丢）
  }

  // ── DOM 侧 ─────────────────────────────────────────────────────

  function board() {
    return document.querySelector('.pegboard');
  }

  /**
   * 读写行内 CSS 变量。
   * ⚠️ 极简 DOM（测试桩、某些非浏览器环境）没有 style.setProperty/getPropertyValue，
   *    要兜住 —— 否则摆位这一步会把整个挂载流程带崩。
   */
  function setVar(el, name, value) {
    if (!el || !el.style) return;
    if (typeof el.style.setProperty === 'function') el.style.setProperty(name, value);
    else el[name] = value;
  }

  function getVar(el, name) {
    if (!el || !el.style) return '';
    if (typeof el.style.getPropertyValue === 'function') return el.style.getPropertyValue(name);
    return el[name] == null ? '' : String(el[name]);
  }

  function readPx(el, name, fallback) {
    if (!el || typeof window.getComputedStyle !== 'function') return fallback;
    const value = parseFloat(window.getComputedStyle(el).getPropertyValue(name));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  /** 板面能放几列（量不到就用默认列数，例如首帧或测试桩） */
  function columnsFor(boardEl) {
    const pitch = readPx(boardEl, '--peg-pitch', PITCH);
    const width = boardEl && boardEl.clientWidth ? boardEl.clientWidth : 0;
    if (!width) return DEFAULT_COLUMNS;
    return Math.max(4, Math.floor((width - 2 * pitch) / pitch));
  }

  function pitchOf(boardEl) {
    return readPx(boardEl, '--peg-pitch', PITCH);
  }

  /** 按孔位摆放：写 --peg-col/--peg-row，并按内容抬高板面 */
  function applyPositions() {
    const boardEl = board();
    const host = document.getElementById('pegboardGrid');
    if (!boardEl || !host) return;

    const list = selectedSports();
    const columns = columnsFor(boardEl);
    const placed = layoutPositions(list, state.positions, columns);

    let maxRow = 0;
    host.querySelectorAll('.peg-sport').forEach((item) => {
      const id = item.getAttribute('data-sport');
      const pos = placed[id];
      if (!pos) return;
      setVar(item, '--peg-col', String(pos.col));
      setVar(item, '--peg-row', String(pos.row));
      const sport = sportById(id);
      maxRow = Math.max(maxRow, pos.row + (sport ? sizeOf(sport).rows : 1));
    });

    setVar(boardEl, '--board-rows', String(Math.max(maxRow + 1, MIN_ROWS)));
  }

  /** 重画板面并重新摆位（选择变化、切语言、尺寸自适应都走这里） */
  function paint() {
    if (window.SportsPegboard && typeof window.SportsPegboard.render === 'function') {
      window.SportsPegboard.render(state.selected);
    }
    applyPositions();
  }

  /** 把某件挂件放到目标孔位（被占就吸附到最近空位），存下来 */
  function dropAt(item, col, row) {
    const id = item.getAttribute('data-sport');
    const sport = sportById(id);
    if (!sport) return;
    const columns = columnsFor(board());
    // 自己先让开，否则会撞上自己原来的占位
    const others = selectedSports().filter((s) => s.id !== id);
    const occupied = occupiedFrom(others, state.positions);
    state.positions[id] = nearestFree({ col, row }, sizeOf(sport), occupied, columns);
    saveState();
    applyPositions();
  }

  /**
   * 编辑模式下开始拖某件挂件：跟手移动，松手吸附到最近空位。
   * ⚠️ 事件必须**委托在板面容器上**（见 bindBoardEvents），不能逐个挂件挂监听：
   *    paint() 会重画 innerHTML，重画后旧节点的监听器全丢，
   *    表现就是"勾选一次之后就再也拖不动"（这个坑踩过）。
   */
  function startDrag(item, event) {
    const pitch = pitchOf(board());
    const startX = Number(event.clientX) || 0;
    const startY = Number(event.clientY) || 0;
    const originCol = Number(getVar(item, '--peg-col')) || 0;
    const originRow = Number(getVar(item, '--peg-row')) || 0;
    item.classList.add('is-dragging');

    const move = (moveEvent) => {
      const dx = (Number(moveEvent.clientX) || 0) - startX;
      const dy = (Number(moveEvent.clientY) || 0) - startY;
      item.style.transform = `translateX(-50%) translate(${dx}px, ${dy}px)`;
    };
    const finish = (upEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      item.classList.remove('is-dragging');
      item.style.transform = '';
      const dx = (Number(upEvent.clientX) || 0) - startX;
      const dy = (Number(upEvent.clientY) || 0) - startY;
      dropAt(item, originCol + Math.round(dx / pitch), originRow + Math.round(dy / pitch));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  }

  /** 从事件目标往上找挂件（事件可能落在 svg/path/span 上） */
  function closestItem(node) {
    let el = node;
    while (el && el.classList) {
      if (el.classList.contains('peg-sport')) return el;
      el = el.parentNode;
    }
    return null;
  }

  let boardEventsBound = false;

  /**
   * 板面级事件委托（只绑一次）：
   *   · pointerdown → 编辑模式下开始拖；同时拦掉链接跳转
   *   · keydown → 编辑模式下方向键走一格（挂件是 <a>/<div tabindex>，事件会冒泡上来）
   */
  function bindBoardEvents() {
    if (boardEventsBound) return;
    const host = document.getElementById('pegboardGrid');
    if (!host || typeof host.addEventListener !== 'function') return;
    boardEventsBound = true;

    host.addEventListener('pointerdown', (event) => {
      const item = closestItem(event.target);
      if (!item || !isEditing() || event.button !== 0) return;
      event.preventDefault();   // 编辑模式下不要触发链接跳转
      startDrag(item, event);
    });

    host.addEventListener('keydown', (event) => {
      const item = closestItem(event.target);
      if (!item || !isEditing()) return;
      const step = {
        ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
      }[event.key];
      if (!step) return;
      event.preventDefault();
      dropAt(item,
        (Number(getVar(item, '--peg-col')) || 0) + step[0],
        (Number(getVar(item, '--peg-row')) || 0) + step[1]);
    });
  }

  // ── 便签与面板 ─────────────────────────────────────────────────

  /** 便签：点它进入/退出编辑模式 */
  function noteHTML() {
    return `<button type="button" class="sticky-note" id="sportsEditNote"`
      + ` aria-expanded="false" aria-controls="sportsEditPanel">`
      + `${escapeHtml(t('sports_edit_note', '编辑我的项目'))}</button>`;
  }

  /** 编辑面板：每个运动一个复选框 + 全选/清除/完成 + 拖动提示 */
  function panelHTML() {
    const items = sports().map((sport) => {
      const id = escapeHtml(sport.id);
      const checked = state.selected.includes(sport.id) ? ' checked' : '';
      return `<li class="peg-check">
        <label>
          <input type="checkbox" value="${id}"${checked}>
          <span>${escapeHtml(sportName(sport))}</span>
        </label>
      </li>`;
    }).join('');

    return `<div class="peg-panel" id="sportsEditPanel" hidden>`
      + `<p class="peg-panel__title">${escapeHtml(t('sports_edit_title', '我的运动项目'))}</p>`
      + `<p class="peg-panel__hint">${escapeHtml(t('sports_edit_hint', '勾选要挂在洞洞板上的运动'))}</p>`
      + `<ul class="peg-panel__list">${items}</ul>`
      + `<p class="peg-panel__drag">${escapeHtml(t('sports_edit_drag_hint', '编辑模式下可拖动挂件换位置，会自动吸附到孔位'))}</p>`
      + `<div class="peg-panel__actions">`
      + `<button type="button" class="peg-panel__btn" data-act="all">${escapeHtml(t('sports_edit_all', '全选'))}</button>`
      + `<button type="button" class="peg-panel__btn" data-act="none">${escapeHtml(t('sports_edit_none', '清除'))}</button>`
      + `<button type="button" class="peg-panel__btn peg-panel__btn--primary" data-act="done">${escapeHtml(t('sports_edit_done', '完成'))}</button>`
      + `</div></div>`;
  }

  function setEditing(editing) {
    const boardEl = board();
    const note = document.getElementById('sportsEditNote');
    const panel = document.getElementById('sportsEditPanel');
    if (boardEl) boardEl.classList.toggle('is-editing', editing);
    if (note) note.setAttribute('aria-expanded', String(editing));
    if (panel) panel.hidden = !editing;   // 收起时移出 Tab 序列，读屏也不会念
    // 拖拽是**板面级事件委托**（只绑一次），所以这里不需要按节点重新挂监听
    if (editing) bindBoardEvents();
  }

  function isEditing() {
    const boardEl = board();
    return Boolean(boardEl && boardEl.classList.contains('is-editing'));
  }

  function bind() {
    const note = document.getElementById('sportsEditNote');
    const panel = document.getElementById('sportsEditPanel');
    if (!note || !panel) return;

    note.addEventListener('click', () => setEditing(!isEditing()));

    // 勾选：只改状态，不重画面板（否则焦点会丢）
    panel.querySelectorAll('input[type="checkbox"]').forEach((box) => {
      box.addEventListener('change', () => {
        const id = box.value;
        const set = new Set(state.selected);
        if (box.checked) set.add(id); else set.delete(id);
        state.selected = sports().map((sport) => sport.id).filter((sid) => set.has(sid));
        saveState();
        paint();
      });
    });

    panel.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.getAttribute('data-act');
        if (act === 'all') {
          state.selected = sports().map((sport) => sport.id);
          panel.querySelectorAll('input[type="checkbox"]').forEach((box) => { box.checked = true; });
        } else if (act === 'none') {
          state.selected = [];
          panel.querySelectorAll('input[type="checkbox"]').forEach((box) => { box.checked = false; });
        } else if (act === 'done') {
          setEditing(false);
          return;
        }
        saveState();
        paint();
      });
    });
  }

  /** 便签容器：HTML 里在板面**外**的右上方；没有就临时造一个插在板面前面 */
  function noteSlot() {
    const existing = document.getElementById('sportsEditNoteSlot');
    if (existing) return existing;
    const boardEl = board();
    if (!boardEl) return null;
    const slot = document.createElement('div');
    slot.className = 'peg-note-slot';
    slot.id = 'sportsEditNoteSlot';
    const parent = boardEl.parentNode;
    if (parent && typeof parent.insertBefore === 'function') parent.insertBefore(slot, boardEl);
    else boardEl.appendChild(slot);
    return slot;
  }

  function mount() {
    const slot = noteSlot();
    if (!slot) return;
    loadState();
    slot.innerHTML = noteHTML() + panelHTML();
    bind();
    paint();
  }

  document.addEventListener('DOMContentLoaded', mount);
  document.addEventListener('languageChanged', () => {
    const slot = document.getElementById('sportsEditNoteSlot');
    if (!slot) return;
    const editing = isEditing();
    loadState();
    slot.innerHTML = noteHTML() + panelHTML();
    bind();
    setEditing(editing);
    paint();
  });
  // 视口变化会改变列数：重新摆位（板面列数变了，旧坐标可能放不下）
  window.addEventListener('resize', () => {
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(applyPositions);
    else applyPositions();
  });
  // 首帧的板宽还没稳定（字体/装饰图加载会让布局回流），加载完成后再摆一次 ——
  // 否则会出现"同一块板上一半按旧列数摆、一半按新列数摆"的错位。
  window.addEventListener('load', () => applyPositions());

  // 供守门测试直接调用（布局部分是纯函数，不需要 DOM）
  window.SportsBoard = {
    STORAGE_KEY,
    PITCH,
    MIN_ROWS,
    mount,
    loadState,
    saveState,
    paint,
    applyPositions,
    setEditing,
    isEditing,
    noteHTML,
    panelHTML,
    sizeOf,
    cellsOf,
    fits,
    occupiedFrom,
    layoutPositions,
    nearestFree,
    dropAt,
    getState: () => state,
  };
}());
