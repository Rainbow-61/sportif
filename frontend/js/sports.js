/**
 * 运动库（洞洞板）渲染。
 * ----------------------------------------------------------------------------
 * 数据：data/sport-repository.js（getOnBoard() = 有器材画法的运动才上板）
 * 图形：js/sports-art.js（按 gear 键画 SVG）
 * 样式：css/pegboard.css（木板/冲孔/挂钩/纸标签）
 *
 * 约定：
 *   · 已上线（status: 'active'）→ 真 <a> 进训练计划，可点、可 Tab；
 *     待上线（'reserved'）→ <span aria-disabled="true">，**不可点、不进 Tab 序列**
 *     （用假的 <a href="#"> 是最容易犯的错：看着不能点，其实能 Tab 到、回车还跳页）。
 *   · 运动名按当前语言取 names.zh / names.en（不走 i18n 词典，避免两套词表）。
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

  /** 运动名：按当前语言取，取不到回落到 zh，再不行用 id（不显示空白标签） */
  function sportName(sport) {
    const names = sport.names || {};
    return names[currentLanguage()] || names.zh || names.en || sport.id;
  }

  /** 一个"挂钩 + 器材"的挂件；没有画法就不占位 */
  function unitHTML(gearKey) {
    const art = window.SportsArt;
    if (!art) return '';
    const gear = art.gear(gearKey);
    if (!gear) return '';
    return `<div class="peg-unit">${art.hook()}${gear}</div>`;
  }

  function cardHTML(sport) {
    const isActive = sport.status === 'active';
    const name = sportName(sport);
    const status = isActive
      ? t('sports_status_active', '已上线')
      : t('sports_status_reserved', '待上线');

    const inner = `<span class="peg-label__name">${escapeHtml(name)}</span>`
      + `<span class="peg-label__status">${escapeHtml(status)}</span>`;

    // 已上线可点；待上线是 span（不可点、不进 Tab 序列）
    const label = isActive
      ? `<a class="peg-label" href="training-plan.html">${inner}</a>`
      : `<span class="peg-label peg-label--locked" aria-disabled="true">${inner}</span>`;

    const units = (sport.gear || []).map(unitHTML).join('');

    return `<article class="peg-sport" data-sport="${escapeHtml(sport.id)}" data-status="${escapeHtml(sport.status)}">`
      + `<div class="peg-rack">${units}</div>`
      + label
      + '</article>';
  }

  function render() {
    const host = document.getElementById('pegboardGrid');
    if (!host) return;

    const repo = window.SportRepository;
    const sports = repo && typeof repo.getOnBoard === 'function' ? repo.getOnBoard() : [];
    host.innerHTML = sports.map(cardHTML).join('');
  }

  document.addEventListener('DOMContentLoaded', render);
  document.addEventListener('languageChanged', render);

  // 供守门测试直接调用（测试环境不跑 DOMContentLoaded）
  window.SportsPegboard = { render, cardHTML, sportName };
}());
