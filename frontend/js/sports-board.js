/**
 * 运动库洞洞板的交互层：**编辑便签（勾选运动项目）** + **均匀自动排布**。
 * ----------------------------------------------------------------------------
 * 分工：js/sports.js 只负责"画"（render(selectedIds)）；这里负责"选"与"摆"。
 *
 * 状态只存 localStorage 的 `sportif-peg-board`：{ selected: [运动 id] }
 *   · **键一律是"运动 id"**（如 running），不是器材键（如 shoe）——
 *     两者 1:1 但语义不同：记录挂在运动上，以后换器材图形也不会把勾选弄丢；
 *   · 默认**全选**（与产品现有的"全部上板"一致）；
 *   · 读的时候会丢掉"已不在上板清单里"的 id（运动下架/改名不会留下幽灵选择）；
 *   · localStorage 在隐私模式下会抛 → 全部 try/catch 兜住，存不了也不影响本次会话。
 *   ⚠️ 产品决定（2026-10）**取消拖拽与吸附**：位置不再由用户摆、也不再持久化，
 *     一律自动排布。所以早期版本写过的 `positions` 字段读进来会被忽略（不再消费）。
 *
 * 排布规则（"均匀、不要挤在边上"）：
 *   1. 按宽度贪心折行（放不下就换行）；
 *   2. **每行把剩余空间等分**：左右边距与件间距相同（多出来的 1~2 个孔让给最后一档，
 *      避免四舍五入后右边距明显偏窄）；
 *   3. 行高取该行最高的一件，行与行之间留 ROW_GAP 个孔；
 *   4. 整个内容块在板面里**垂直居中**（上下留一样的空，不贴着上边）；
 *   5. 板面行数 = 内容行数 + 上下各一行，并有下限（少量挂件时板子也不至于变薄片）。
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
  /* 挂钩在挂件顶部占的高度：挂钩 34px − margin-bottom(-12px) + 与图形的 8px 间距。
     ⚠️ 漏掉那 8px 间距会**少留一行**，最下面那件就可能贴到板面下边框。
     不吃挂钩的器材（自行车，靠底板站着）不加这段。 */
  const HOOK_ALLOWANCE = 30;
  const ROW_GAP = 2;         // 行与行之间空几个孔
  const EDGE_ROWS = 2;       // 内容块上下各留几行（板面高度的下限与居中都用它）
  const MIN_ROWS = 10;       // 板面高度下限（行）：少量挂件时也别变成一条
  const DEFAULT_COLUMNS = 20;// 量不到板宽时（首帧/测试桩）用的列数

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

  function selectedSports() {
    const ids = state.selected;
    return sports().filter((sport) => ids.includes(sport.id));
  }

  function sportName(sport) {
    const names = sport.names || {};
    return names[currentLanguage()] || names.zh || names.en || sport.id;
  }

  let state = { selected: [] };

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
    state = {
      // 丢掉已下架的运动，避免"选了但板面上没有"的幽灵状态
      selected: stored ? stored.filter((id) => ids.includes(id)) : ids.slice(),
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

  // ── 尺寸与排布（纯函数，便于测试）──────────────────────────────

  /**
   * 一件挂件占几列几行 —— **按渲染尺寸换算成"几个孔"**：
   *   span = ceil(宽 / 孔距)，rows = ceil((高 + 挂钩) / 孔距)。
   * ⚠️ 不能用"CSS 栅格跨几列"那套启发式：那是按列宽算的、与孔距无关。
   */
  function sizeOf(sport) {
    const art = window.SportsArt;
    const key = (sport && sport.gear ? sport.gear[0] : '') || '';
    const width = art && typeof art.width === 'function' ? art.width(key) : BASE_PX;
    const height = art && typeof art.height === 'function' ? art.height(key) : BASE_PX;
    const freestanding = Boolean(art && typeof art.isFreestanding === 'function' && art.isFreestanding(key));
    return {
      span: Math.max(1, Math.ceil(width / PITCH)),
      rows: Math.max(1, Math.ceil((height + (freestanding ? 0 : HOOK_ALLOWANCE)) / PITCH)),
    };
  }

  /** 一个位置覆盖的格子（测试用：确认两件不会叠在一起） */
  function cellsOf(pos, size) {
    const cells = [];
    for (let col = pos.col; col < pos.col + size.span; col += 1) {
      for (let row = pos.row; row < pos.row + size.rows; row += 1) {
        cells.push(`${col},${row}`);
      }
    }
    return cells;
  }

  /**
   * **均匀排布**：折行 → 每行等分剩余空间 → 内容块垂直居中。
   * @param {object[]} list 运动（含 gear）
   * @param {number} columns 板面列数
   * @returns {{placed: object, rows: number}} placed = { 运动 id: {col,row} }
   */
  function layoutEven(list, columns) {
    const sizes = {};
    list.forEach((sport) => { sizes[sport.id] = sizeOf(sport); });

    // 1) 贪心折行：放不下就换行（单件比整板还宽时也自成一行，不丢件）
    const rows = [];
    let current = [];
    let used = 0;
    list.forEach((sport) => {
      const { span } = sizes[sport.id];
      if (current.length && used + span > columns) {
        rows.push({ items: current, used });
        current = [];
        used = 0;
      }
      current.push(sport);
      used += span;
    });
    if (current.length) rows.push({ items: current, used });

    // 2) 每行等分剩余空间：左右边距 = 件间距（余数给最后一档，避免右边偏窄）
    const rowHeights = rows.map((row) => Math.max(...row.items.map((s) => sizes[s.id].rows)));
    const contentRows = rowHeights.reduce((sum, h) => sum + h, 0)
      + Math.max(0, rows.length - 1) * ROW_GAP;
    const boardRows = Math.max(contentRows + 2 * EDGE_ROWS, MIN_ROWS);
    const startRow = Math.max(EDGE_ROWS, Math.floor((boardRows - contentRows) / 2));

    const placed = {};
    let rowCursor = startRow;
    rows.forEach((row, index) => {
      const count = row.items.length;
      const leftover = Math.max(0, columns - row.used);
      // 等分：count+1 个间隙（左右边距 + 件间距）
      const baseGap = count > 0 ? Math.floor(leftover / (count + 1)) : 0;
      const extra = count > 0 ? leftover - baseGap * (count + 1) : 0;
      // 余数**逐档 +1** 摊到末尾几个间隙（不是全塞给最后一档）：
      // 这样任意两个间隙最多差 1 个孔，看上去才是均匀的。
      const gaps = [];
      for (let g = 0; g < count + 1; g += 1) {
        gaps.push(baseGap + (g >= count + 1 - extra ? 1 : 0));
      }
      let cursor = 0;
      row.items.forEach((sport, itemIndex) => {
        cursor += gaps[itemIndex];
        placed[sport.id] = { col: Math.round(cursor), row: rowCursor };
        cursor += sizes[sport.id].span;
      });
      rowCursor += rowHeights[index] + ROW_GAP;
    });

    return { placed, rows: boardRows };
  }

  // ── DOM 侧 ─────────────────────────────────────────────────────

  function board() {
    return document.querySelector('.pegboard');
  }

  /**
   * 写行内 CSS 变量。
   * ⚠️ 极简 DOM（测试桩、某些非浏览器环境）没有 style.setProperty，要兜住 ——
   *    否则摆位这一步会把整个挂载流程带崩。
   */
  function setVar(el, name, value) {
    if (!el || !el.style) return;
    if (typeof el.style.setProperty === 'function') el.style.setProperty(name, value);
    else el[name] = value;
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

  /** 按均匀排布写 --peg-col/--peg-row，并按内容定板面高度 */
  function applyLayout() {
    const boardEl = board();
    const host = document.getElementById('pegboardGrid');
    if (!boardEl || !host) return;

    const columns = columnsFor(boardEl);
    const { placed, rows } = layoutEven(selectedSports(), columns);

    host.querySelectorAll('.peg-sport').forEach((item) => {
      const pos = placed[item.getAttribute('data-sport')];
      if (!pos) return;
      setVar(item, '--peg-col', String(pos.col));
      setVar(item, '--peg-row', String(pos.row));
    });

    setVar(boardEl, '--board-rows', String(rows));
  }

  /** 重画板面并重新排布（选择变化、切语言、视口变化都走这里） */
  function paint() {
    if (window.SportsPegboard && typeof window.SportsPegboard.render === 'function') {
      window.SportsPegboard.render(state.selected);
    }
    applyLayout();
  }

  // ── 便签与面板 ─────────────────────────────────────────────────

  /** 便签：点它展开/收起勾选面板 */
  function noteHTML() {
    return `<button type="button" class="sticky-note" id="sportsEditNote"`
      + ` aria-expanded="false" aria-controls="sportsEditPanel">`
      + `${escapeHtml(t('sports_edit_note', '编辑我的项目'))}</button>`;
  }

  /** 面板：每个运动一个复选框 + 全选/清除/完成 */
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
    if (note) note.setAttribute('aria-expanded', String(editing));
    if (panel) panel.hidden = !editing;   // 收起时移出 Tab 序列，读屏也不会念
    if (boardEl) boardEl.classList.toggle('is-editing', editing);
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
        const set = new Set(state.selected);
        if (box.checked) set.add(box.value); else set.delete(box.value);
        state.selected = sports().map((sport) => sport.id).filter((id) => set.has(id));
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
  // 视口变化会改变列数：重新排布
  window.addEventListener('resize', () => {
    if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(applyLayout);
    else applyLayout();
  });
  // 首帧的板宽还没稳定（字体/装饰图加载会让布局回流），加载完成后再排一次
  window.addEventListener('load', () => applyLayout());

  // 供守门测试直接调用（排布部分是纯函数，不需要 DOM）
  window.SportsBoard = {
    STORAGE_KEY,
    PITCH,
    MIN_ROWS,
    ROW_GAP,
    mount,
    loadState,
    saveState,
    paint,
    applyLayout,
    setEditing,
    isEditing,
    noteHTML,
    panelHTML,
    sizeOf,
    cellsOf,
    layoutEven,
    getState: () => state,
  };
}());
