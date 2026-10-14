/**
 * 运动库洞洞板的交互层：**编辑便签**（勾选运动项目）+ 选择状态的持久化。
 * ----------------------------------------------------------------------------
 * 分工：js/sports.js 只负责"画"（render(selectedIds)）；这里负责"选"与"存"。
 *
 * 状态存在 localStorage（`sportif-peg-board`）：{ selected: [运动 id], positions: { 运动 id: {col,row} } }
 *   · **键一律是"运动 id"**（如 running），不是器材键（如 shoe）——
 *     两者 1:1 但语义不同：一个运动一件器材，记录挂在运动上，
 *     以后换器材图形/换器材也不会把位置和勾选弄丢；
 *   · 默认**全选**（与产品现有的"全部上板"一致）；
 *   · 读的时候会丢掉"已不在上板清单里"的 id（运动下架/改名不会留下幽灵选择）；
 *   · localStorage 在隐私模式下会抛 → 全部 try/catch 兜住，存不了也不影响本次会话。
 *
 * 便签与面板都从 JS 生成（清单依赖数据层，静态 HTML 里写不出来）。
 * 便签样式复用 styles.css 的 .sticky-note（与 genes 页的两个动作便签同一套）。
 *
 * ⚠️ 便签是 <button>（可聚焦、回车可用），面板用 `hidden` 属性切换而不是只改 CSS ——
 *    否则收起的表单仍会被键盘 Tab 到、读屏也会念出来。
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'sportif-peg-board';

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

  function sportName(sport) {
    const names = sport.names || {};
    return names[currentLanguage()] || names.zh || names.en || sport.id;
  }

  let state = { selected: [], positions: {} };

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

  function board() {
    return document.querySelector('.pegboard');
  }

  /** 便签：点它进入/退出编辑模式 */
  function noteHTML() {
    return `<button type="button" class="sticky-note" id="sportsEditNote"`
      + ` aria-expanded="false" aria-controls="sportsEditPanel">`
      + `${escapeHtml(t('sports_edit_note', '编辑我的项目'))}</button>`;
  }

  /** 编辑面板：每个运动一个复选框 + 全选/清除/完成 */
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

  /** 勾选变化 → 存 → 重画板面 */
  function applySelection() {
    saveState();
    if (window.SportsPegboard && typeof window.SportsPegboard.render === 'function') {
      window.SportsPegboard.render(state.selected);
    }
  }

  function setEditing(editing) {
    const boardEl = board();
    const note = document.getElementById('sportsEditNote');
    const panel = document.getElementById('sportsEditPanel');
    if (boardEl) boardEl.classList.toggle('is-editing', editing);
    if (note) note.setAttribute('aria-expanded', String(editing));
    if (panel) panel.hidden = !editing;   // 收起时移出 Tab 序列，读屏也不会念
  }

  function isEditing() {
    return Boolean(board() && board().classList.contains('is-editing'));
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
        applySelection();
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
        applySelection();
      });
    });
  }

  /** 挂载：插入便签与面板 → 读状态 → 画板面 → 绑事件 */
  function mount() {
    const boardEl = board();
    if (!boardEl) return;
    loadState();

    const holder = document.createElement('div');
    holder.className = 'peg-note-slot';
    holder.innerHTML = noteHTML() + panelHTML();
    boardEl.appendChild(holder);

    if (window.SportsPegboard && typeof window.SportsPegboard.render === 'function') {
      window.SportsPegboard.render(state.selected);
    }
    bind();
  }

  document.addEventListener('DOMContentLoaded', mount);
  // 切语言：便签/面板文案要跟着变（板面由 sports.js 自己监听 languageChanged 重画）
  document.addEventListener('languageChanged', () => {
    const holder = document.querySelector('.peg-note-slot');
    if (!holder) return;
    const editing = isEditing();
    holder.innerHTML = noteHTML() + panelHTML();
    bind();
    setEditing(editing);
  });

  // 供守门测试直接调用
  window.SportsBoard = {
    STORAGE_KEY,
    mount,
    loadState,
    saveState,
    applySelection,
    setEditing,
    isEditing,
    noteHTML,
    panelHTML,
    getState: () => state,
  };
}());
