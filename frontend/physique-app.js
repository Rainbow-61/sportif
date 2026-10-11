/**
 * Physique App - 体质画像页
 *
 * 身体地图：`@musclemap/assets` 的 SVG 数据 + 本地 vanilla 渲染器（body-map-musclemap.js）。
 * 页面上只有这一块可视化（原来的"综合能力"雷达图已移除）。
 *
 * 数据来源：
 *   - 训练历史      GET /api/v1/training/history      → 每个肌群的近期训练负荷
 *   - 身体地图      GET /api/v1/body-map/muscle       → 训练焦点 / 基因标注（后端可能还没初始化过）
 *   - 不适热力      GET /api/v1/body-map/heatmap      → 不适反馈
 *   - 基因报告      GET /api/v1/genetic/reports[/<id>] → 悬停卡片里的相关基因
 * 任何一路失败都只是少一块信息，不会让地图整块消失。
 */

import { createBodyMap } from './body-map-musclemap.js';
import {
  buildMuscleMapModel,
  MUSCLE_LABELS,
  parseFindings,
} from './data/muscle-map-mapping.js';

(function () {
  'use strict';

  // 状态
  let trainingHistory = [];
  let bodyMapEntries = [];
  let heatmapRegions = {};
  let geneticFindings = [];
  let geneticReportError = null;
  let currentView = 'front';
  let bodyMap = null;
  let model = null;
  let pinnedGroup = null;
  let shownGroup = null;
  let shownPinned = false;
  let hideTimer = null;

  const elements = {
    bodyMapContainer: document.getElementById('bodyMapContainer'),
    bodyMapCard: document.getElementById('bodyMapCard'),
    bodyMapHint: document.getElementById('bodyMapHint'),
    bodyMapLegend: document.getElementById('bodyMapLegend'),
    bodyMapStatus: document.getElementById('bodyMapStatus'),
  };

  function currentLang() {
    return localStorage.getItem('sportif-lang') === 'en' ? 'en' : 'zh';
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

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`;
  }

  // ── 初始化 ───────────────────────────────────────────────
  async function init() {
    initBodyMap();
    setupEventListeners();

    if (!window.apiClient || !window.apiClient.token) {
      console.warn('用户未登录，显示空状态');
      renderBodyMap();
      return;
    }

    await loadData();
    renderBodyMap();
  }

  async function loadData() {
    await Promise.all([
      loadProfile(),
      loadTrainingHistory(),
      loadBodyMapData(),
      loadGeneticFindings(),
    ]);
  }

  /** 后端 gender 的取值不统一（male/female、男/女、空），这里统一归一化。 */
  function normalizeSex(gender) {
    const value = String(gender || '').trim().toLowerCase();
    if (!value) return null;
    if (value.startsWith('f') || value.includes('女')) return 'FEMALE';
    if (value.startsWith('m') || value.includes('男')) return 'MALE';
    return null;
  }

  async function loadProfile() {
    try {
      const profile = await window.apiClient.getUserProfile();
      const sex = normalizeSex(profile && profile.gender);
      if (bodyMap && sex) bodyMap.setSex(sex);
      return profile;
    } catch (error) {
      console.error('读取用户档案失败:', error);
      return null;
    }
  }

  async function loadTrainingHistory() {
    try {
      const result = await window.apiClient.getTrainingHistory(100);
      const sessions = result && result.data && result.data.sessions;
      trainingHistory = Array.isArray(sessions) ? sessions : [];
    } catch (error) {
      console.error('读取训练历史失败:', error);
      trainingHistory = [];
    }
  }

  /** 身体地图数据（未初始化时后端返回空数组，不是错误）。 */
  async function loadBodyMapData() {
    const request = (endpoint) =>
      window.apiClient.request(endpoint).then(
        (result) => result && result.data,
        (error) => {
          console.warn('身体地图接口不可用:', endpoint, error);
          return null;
        },
      );

    const [muscle, heatmap] = await Promise.all([
      request('/body-map/muscle'),
      request('/body-map/heatmap?weeks=8'),
    ]);

    bodyMapEntries = (muscle && Array.isArray(muscle.data) && muscle.data) || [];
    heatmapRegions = (heatmap && heatmap.regions) || {};
  }

  /**
   * 基因报告 findings（用于悬停卡片里的"相关基因"）。
   *
   * ⚠️ `GET /api/v1/genetic/reports` 返回的列表项字段是 **`report_id`**（不是 `id`），
   * 时间字段是 `generated_at`。取错字段会拼出 `/reports/undefined` 并让所有基因
   * 都退化成"未检测"——这里两种命名都兼容，并且会跳过没有 findings 的报告。
   */
  async function loadGeneticFindings() {
    geneticFindings = [];
    geneticReportError = null;

    if (!window.geneticRepository) {
      geneticReportError = '基因数据仓库未加载';
      return;
    }

    try {
      const reports = await window.geneticRepository.getReports();
      if (!Array.isArray(reports) || reports.length === 0) return;

      const sorted = reports
        .slice()
        .sort((a, b) =>
          String(b.generated_at || b.created_at || '').localeCompare(
            String(a.generated_at || a.created_at || ''),
          ),
        );

      for (const report of sorted) {
        const reportId = report && (report.report_id || report.id);
        if (!reportId) continue;
        const detail = await window.geneticRepository.getReportDetail(reportId);
        const findings = parseFindings(detail && detail.findings);
        if (findings.length > 0) {
          geneticFindings = findings;
          return;
        }
      }
    } catch (error) {
      geneticReportError = error && error.message ? error.message : String(error);
      console.error('读取基因报告失败:', error);
    }
  }

  // ── 身体地图 ─────────────────────────────────────────────
  function initBodyMap() {
    if (!elements.bodyMapContainer) return;
    bodyMap = createBodyMap({
      container: elements.bodyMapContainer,
      legend: elements.bodyMapLegend,
      sex: 'MALE',
      view: currentView === 'back' ? 'BACK' : 'FRONT',
      lang: currentLang(),
      onHover: handleMuscleHover,
      onSelect: handleMuscleSelect,
    });
  }

  /** 依据当前数据重建模型并刷新地图。 */
  function renderBodyMap() {
    if (!bodyMap) return;

    model = buildMuscleMapModel({
      sessions: trainingHistory,
      bodyMapEntries,
      heatmap: heatmapRegions,
      findings: geneticFindings,
    });
    bodyMap.render(model);
    renderStatus();
  }

  function renderStatus() {
    if (!elements.bodyMapStatus) return;
    const trained = model
      ? Object.keys(model.groups).filter((group) => model.groups[group].sessionCount > 0)
      : [];
    const notes = [];
    if (trained.length === 0) notes.push('窗口内还没有训练记录，地图暂时按"未训练"着色。');
    if (model && model.unmappedExercises.length > 0) {
      notes.push(
        `未识别动作 ${model.unmappedExercises.length} 个（不计入负荷）：${model.unmappedExercises
          .slice(0, 3)
          .join('、')}`,
      );
    }
    if (geneticFindings.length === 0) {
      notes.push(
        geneticReportError
          ? `基因报告读取失败（${geneticReportError}），悬停卡片里的基因只显示名称。`
          : '还没有可用的基因报告，悬停卡片里的基因只显示名称。',
      );
    }
    elements.bodyMapStatus.innerHTML = notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('');
  }

  // ── 悬停 / 点击卡片 ───────────────────────────────────────
  // 悬停在肌肉之间快速移动时，mouseenter/mouseleave 会高频触发；这里做两件事防止
  // 卡片被反复重建（重建会连带触发整个 section 的重排/重绘）：
  //   1. 同一个肌群不重复渲染卡片；
  //   2. 移出后延迟一小段时间再收起（鼠标从一块肌肉划到另一块时不闪）。
  const HIDE_DELAY_MS = 140;

  function handleMuscleHover(payload) {
    if (!elements.bodyMapCard) return;
    // 已经固定了某个肌群时，悬停不再改卡片（否则固定内容会被鼠标划过的部位覆盖）
    if (pinnedGroup) return;

    if (!payload) {
      if (hideTimer) return;
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!pinnedGroup) hideCard();
      }, HIDE_DELAY_MS);
      return;
    }

    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    showCard(payload.group);
  }

  function handleMuscleSelect(payload) {
    pinnedGroup = payload.group;
    showCard(payload.group, { pinned: true, force: true });
  }

  function hideCard() {
    if (!elements.bodyMapCard) return;
    if (shownGroup === null) return;
    shownGroup = null;
    shownPinned = false;
    elements.bodyMapCard.hidden = true;
    elements.bodyMapCard.innerHTML = '';
    if (elements.bodyMapHint) elements.bodyMapHint.hidden = false;
  }

  function showCard(group, { pinned = false, force = false } = {}) {
    if (!elements.bodyMapCard || !model || !model.groups[group]) return;
    if (!force && shownGroup === group && shownPinned === pinned && !elements.bodyMapCard.hidden) {
      return; // 同一个肌群、同样的固定状态：不重建 DOM
    }
    shownGroup = group;
    shownPinned = pinned;

    const info = model.groups[group];
    const label = MUSCLE_LABELS[group] || { zh: group, en: group };
    const trendText = { UP: '↑ 上升', DOWN: '↓ 下降', STABLE: '→ 持平' }[info.trend] || '—';

    const geneRows = (info.genes || []).map((insight) => {
      if (!insight.hasData) {
        return `<li class="muscle-card-gene is-empty">
          <span class="gene-name">${escapeHtml(insight.gene)}</span>
          <span class="gene-note">未检测 / 数据不可用</span>
        </li>`;
      }
      const genotype = insight.genotype
        ? `<span class="gene-genotype">${escapeHtml(insight.genotype)}</span>`
        : '';
      const risk = insight.risk ? '<span class="gene-risk">需留意</span>' : '';
      return `<li class="muscle-card-gene${insight.risk ? ' is-risk' : ''}">
        <span class="gene-name">${escapeHtml(insight.gene)}</span>${genotype}${risk}
        <span class="gene-note">${escapeHtml(insight.summary || insight.trainingImpact || '')}</span>
      </li>`;
    });

    const discomfort =
      Number.isFinite(info.discomfort) && info.discomfort > 0
        ? `<div class="muscle-card-row"><span>不适反馈</span><strong>${info.discomfort.toFixed(1)} / 10（${info.feedbackCount || 0} 次）</strong></div>`
        : '';

    elements.bodyMapCard.innerHTML = `
      <div class="muscle-card-head">
        <div>
          <p class="muscle-card-eyebrow">${pinned ? '已选中' : '肌肉部位'}</p>
          <h3>${escapeHtml(label.zh)} <span>${escapeHtml(label.en)}</span></h3>
        </div>
        ${pinned ? '<div class="muscle-card-actions"><button type="button" class="muscle-card-close" aria-label="关闭">×</button></div>' : ''}
      </div>
      <div class="muscle-card-rows">
        <div class="muscle-card-row is-score">
          <span>近 ${model.windowDays} 天负荷分</span>
          <strong>${info.score} <em>/ 100</em></strong>
        </div>
        <div class="muscle-card-row"><span>近 ${model.windowDays} 天训练</span><strong>${info.sessionCount} 次</strong></div>
        <div class="muscle-card-row"><span>最近训练</span><strong>${formatDate(info.lastTrainedAt)}</strong></div>
        <div class="muscle-card-row"><span>负荷趋势</span><strong>${trendText}</strong></div>
        ${info.focus ? '<div class="muscle-card-row"><span>训练焦点</span><strong>是</strong></div>' : ''}
        ${discomfort}
      </div>
      <p class="muscle-card-footnote">
        负荷分按训练量加权（主力动作 ×1、辅助 ×0.5，越近权重越高），约 5 次主力训练记满分；地图颜色用的就是它。
      </p>
      <div class="muscle-card-genes">
        <p class="muscle-card-section-title">相关基因</p>
        <ul>${geneRows.join('') || '<li class="muscle-card-gene is-empty">暂无关联基因</li>'}</ul>
      </div>
      ${info.geneticRisk ? '<p class="muscle-card-warning">该部位相关基因存在风险提示，训练前请确认已在计划中做相应调整。</p>' : ''}
    `;
    elements.bodyMapCard.hidden = false;
    if (elements.bodyMapHint) elements.bodyMapHint.hidden = true;
  }

  // ── 事件 ─────────────────────────────────────────────────
  function setupEventListeners() {
    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        const view = event.currentTarget.dataset.view;
        switchView(view);
      });
    });

    document.addEventListener('languageChanged', (event) => {
      const lang = event.detail && event.detail.lang;
      if (bodyMap) bodyMap.setLang(lang === 'en' ? 'en' : 'zh');
    });

    if (elements.bodyMapCard) {
      elements.bodyMapCard.addEventListener('mouseleave', () => {
        if (!pinnedGroup) hideCard();
      });
      elements.bodyMapCard.addEventListener('click', (event) => {
        if (event.target.closest('.muscle-card-close')) {
          pinnedGroup = null;
          if (bodyMap) bodyMap.select(null);
          hideCard();
        }
      });
    }
  }

  function switchView(view) {
    currentView = view === 'back' ? 'back' : 'front';

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === currentView);
    });

    pinnedGroup = null;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    hideCard();
    if (bodyMap) {
      bodyMap.select(null);
      bodyMap.setView(currentView === 'back' ? 'BACK' : 'FRONT');
    }
  }

  // 当 DOM 加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
