/**
 * 运动库（洞洞板）渲染。
 * ----------------------------------------------------------------------------
 * 数据：data/sport-repository.js（getOnBoard() = 有器材画法的运动才上板）
 * 图形：js/sports-art.js（按 gear 键画 SVG，一个运动一件器材）
 * 样式：css/pegboard.css（木板/冲孔/挂钩/悬停卡片）
 *
 * 约定：
 *   · **挂件下面不再有常驻标签**（产品决定）：名称与说明放"悬停小卡片"，
 *     鼠标悬停、键盘聚焦都能看到（`.peg-sport:hover` / `:focus-visible`）。
 *   · 已上线（active）→ 真 <a> 进训练计划；
 *     待上线（reserved）→ 不是链接，但**可聚焦**（role="group" + tabindex="0"），
 *     否则键盘用户根本看不到那张说明卡片。用假 <a href="#"> 是最容易犯的错
 *     （看着不能点，其实能 Tab 到、回车还跳页）。
 *   · 运动名/说明按当前语言取 names / descs（不走 i18n 词典，避免两套词表）。
 *   · 未知 gear 键**不画空挂件**（数据层有守门测试保证不会出现）。
 */
(function () {
  'use strict';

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
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[char]));
  }

  function currentLanguage() {
    if (typeof window.currentLang === 'function') return window.currentLang();
    try {
      return window.localStorage.getItem('sportif-lang') || 'zh';
    } catch (error) {
      return 'zh';   // 隐私模式下 localStorage 会抛，不能让它把整页渲染带崩
    }
  }

  /** 取当前语言的字段（names / descs 同构）；取不到依次回落 zh → en → 兜底 */
  function localized(sport, field, fallback) {
    const bag = sport[field] || {};
    return bag[currentLanguage()] || bag.zh || bag.en || fallback || '';
  }

  /** 一个"挂钩 + 器材"的挂件；没有画法就不占位。
   *  靠底板站着的器材（自行车）不挂挂钩 —— 上面再挂个钩子会自相矛盾。 */
  function unitHTML(gearKey) {
    const art = window.SportsArt;
    if (!art) return '';
    const gear = art.gear(gearKey);
    if (!gear) return '';
    const hook = typeof art.isFreestanding === 'function' && art.isFreestanding(gearKey)
      ? ''
      : art.hook();
    return `<div class="peg-unit">${hook}${gear}</div>`;
  }

  function cardHTML(sport) {
    const isActive = sport.status === 'active';
    const gearKey = (sport.gear || [])[0];      // 一个运动一件器材
    const unit = unitHTML(gearKey);
    if (!unit) return '';                        // 没画法就不硬塞一个空挂件

    const name = localized(sport, 'names', sport.id);
    const desc = localized(sport, 'descs', '');
    const status = isActive
      ? t('sports_status_active', '已上线')
      : t('sports_status_reserved', '待上线');

    const tipId = `peg-tip-${sport.id}`;
    // 悬停卡片：名称 + 说明 + 状态。role="tooltip" 便于读屏按描述读出来。
    const tip = `<span class="peg-tip" id="${tipId}" role="tooltip">`
      + `<span class="peg-tip__name">${escapeHtml(name)}</span>`
      + (desc ? `<span class="peg-tip__desc">${escapeHtml(desc)}</span>` : '')
      + `<span class="peg-tip__status">${escapeHtml(status)}</span>`
      + '</span>';

    const rack = `<span class="peg-rack">${unit}</span>`;
    // 尺寸：**宽度**倍率（已按 viewBox 比例折算过目标面积）+ 跨列数。
    // 两者都来自图形库，页面只负责写成行内变量与 data 属性。
    const art = window.SportsArt;
    const widthScale = art && typeof art.widthScale === 'function' ? art.widthScale(gearKey) : 1;
    const span = art && typeof art.span === 'function' ? art.span(gearKey) : 1;
    const spanAttr = span > 1 ? ` data-span="${span}"` : '';
    const common = `class="peg-sport" data-sport="${escapeHtml(sport.id)}" data-status="${escapeHtml(sport.status)}"`
      + `${spanAttr} style="--art-scale: ${widthScale.toFixed(4)}"`;

    // 已上线：真链接；待上线：可聚焦的 group（不是链接，但键盘也能看到卡片）
    return isActive
      ? `<a ${common} href="training-plan.html" aria-describedby="${tipId}">${rack}${tip}</a>`
      : `<div ${common} role="group" tabindex="0" aria-label="${escapeHtml(`${name} · ${status}`)}" aria-describedby="${tipId}">${rack}${tip}</div>`;
  }

  /**
   * 渲染洞洞板。
   * @param {string[]} [selectedIds] 只渲染这些运动（不传 = 全部上板的运动）。
   *   选择状态由 js/sports-board.js 管理（localStorage），这里只负责画。
   */
  function render(selectedIds) {
    const host = document.getElementById('pegboardGrid');
    if (!host) return;

    // 共享 defs（网点/条纹/线床/裁剪）**只注入一次**：
    // 每张插图各带一份 <defs> 会撞 id（只有第一份生效），而且重复定义也没意义。
    // 放在 body 下的隐藏容器里：直接塞进 #pegboardGrid 会多出一个网格项、挤歪排版。
    const defs = window.SportsArt && typeof window.SportsArt.defs === 'function'
      ? window.SportsArt.defs()
      : '';
    if (defs && !document.getElementById('sportsArtDefs')) {
      const holder = document.createElement('div');
      holder.id = 'sportsArtDefs';
      holder.setAttribute('aria-hidden', 'true');
      holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      holder.innerHTML = defs;
      document.body.appendChild(holder);
    }

    const repo = window.SportRepository;
    const all = repo && typeof repo.getOnBoard === 'function' ? repo.getOnBoard() : [];
    const list = Array.isArray(selectedIds)
      ? all.filter((sport) => selectedIds.includes(sport.id))
      : all;

    if (!list.length) {
      // 一件都没勾：把空态说出来，不要留一块莫名其妙的空板
      host.innerHTML = `<p class="peg-empty">${t('sports_edit_empty', '一件都没选——洞洞板空着')}</p>`;
      return;
    }
    host.innerHTML = list.map(cardHTML).join('');
  }

  document.addEventListener('DOMContentLoaded', render);
  document.addEventListener('languageChanged', render);

  // 供守门测试直接调用（测试环境不跑 DOMContentLoaded）
  window.SportsPegboard = { render, cardHTML, localized };
}());
