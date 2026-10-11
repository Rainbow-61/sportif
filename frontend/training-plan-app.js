/**
 * Training Plan App
 * 训练计划页面逻辑
 */

(function() {
  'use strict';

  // 使用全局的 t() 函数（来自 script.js）
  const t = window.t || ((key) => key);

  // 状态
  let currentPlan = null;
  let allPlans = []; // 新增：存储所有计划
  let currentMonth = new Date();
  let sessions = [];
  //: 当前计划的"优化说明"（GET /training/plans/<id>/optimization）：
  //: 来源（基因/练后反馈）、最后微调时间与原因、参数变化、安全项、科学依据
  let currentOptimization = null;

  // DOM元素
  const elements = {
    emptyState: document.getElementById('emptyState'),
    emptyStateCreateBtn: document.getElementById('emptyStateCreateBtn'),
    statusCards: document.getElementById('statusCards'),
    currentWeek: document.getElementById('currentWeek'),
    completedCount: document.getElementById('completedCount'),
    totalDuration: document.getElementById('totalDuration'),
    planProgress: document.getElementById('planProgress'),
    calendarGrid: document.getElementById('calendarGrid'),
    yearSelector: document.getElementById('yearSelector'),
    monthSelector: document.getElementById('monthSelector'),
    prevMonth: document.getElementById('prevMonth'),
    nextMonth: document.getElementById('nextMonth'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText'),
    progressList: document.getElementById('progressList'),
    sessionSelector: document.getElementById('sessionSelector'),
    sessionDetail: document.getElementById('sessionDetail'),
    // 新增元素
    planSelectorBtn: document.getElementById('planSelectorBtn'),
    currentPlanName: document.getElementById('currentPlanName'),
    planDropdown: document.getElementById('planDropdown'),
    createPlanBtn: document.getElementById('createPlanBtn'),
    createPlanModal: document.getElementById('createPlanModal'),
    createPlanForm: document.getElementById('createPlanForm'),
    closeModalBtn: document.getElementById('closeModalBtn'),
    cancelModalBtn: document.getElementById('cancelModalBtn')
  };

  /**
   * 初始化
   */
  function init() {
    console.log('🚀 Training Plan App initialized');
    initYearSelector();
    initMonthSelector();
    loadPlan();
    setupEventListeners();
  }

  /**
   * 初始化年份选择器
   */
  function initYearSelector() {
    const currentYear = new Date().getFullYear();
    const startYear = currentYear - 5;
    const endYear = currentYear + 5;

    for (let year = startYear; year <= endYear; year++) {
      const option = document.createElement('option');
      option.value = year;
      option.textContent = `${year}年`;
      if (year === currentYear) {
        option.selected = true;
      }
      elements.yearSelector.appendChild(option);
    }
  }

  /**
   * 初始化月份选择器
   */
  function initMonthSelector() {
    const currentMonth = new Date().getMonth();
    const monthNames = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

    monthNames.forEach((name, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = name;
      if (index === currentMonth) {
        option.selected = true;
      }
      elements.monthSelector.appendChild(option);
    });
  }

  /**
   * 加载训练计划
   */
  async function loadPlan() {
    try {
      // 从API加载训练计划
      const response = await window.apiClient.getTrainingPlans();
      const plans = response?.data || response; // 兼容不同的响应格式

      console.log('Loaded plans:', plans); // 调试信息

      if (!plans || !Array.isArray(plans) || plans.length === 0) {
        showEmptyState();
        return;
      }

      // 保存所有计划
      allPlans = plans;

      // 获取第一个活跃计划
      currentPlan = plans.find(p => p.status === 'active') || plans[0];

      // 列表接口不含基因优化/最近调整信息，详情接口才有：取一次合并进来
      try {
        const detailResponse = await window.apiClient.getTrainingPlan(currentPlan.id);
        const planDetail = detailResponse?.data?.plan || detailResponse?.plan;
        if (planDetail) {
          currentPlan = { ...currentPlan, ...planDetail };
        }
      } catch (detailError) {
        console.warn('Failed to load plan detail:', detailError);
      }

      // "当前计划为何是这样"：来源 / 最后微调 / 参数变化 / 安全项 / 科学依据
      // 单一数据源（后端 /optimization），与基因页共用，避免两页各自拼文案
      try {
        const optimizationResponse = await window.apiClient.getPlanOptimization(currentPlan.id);
        currentOptimization = optimizationResponse?.data || optimizationResponse || null;
      } catch (optimizationError) {
        console.warn('Failed to load plan optimization:', optimizationError);
        currentOptimization = null;
      }

      console.log('Current plan:', currentPlan); // 调试信息

      // 更新计划选择器
      updatePlanSelector();

      // 加载该计划的训练会话
      const sessionsResponse = await window.apiClient.getTrainingSessions(currentPlan.id);
      sessions = sessionsResponse?.data || sessionsResponse;

      renderPlan();
    } catch (error) {
      console.error('Failed to load plan:', error);
      // 如果API失败，使用mock数据
      currentPlan = getMockPlan();
      sessions = getMockSessions();
      allPlans = currentPlan ? [currentPlan] : [];

      if (!currentPlan) {
        showEmptyState();
        return;
      }

      updatePlanSelector();
      renderPlan();
    }
  }

  /**
   * 显示空状态
   */
  function showEmptyState() {
    elements.emptyState.style.display = 'block';
    elements.statusCards.style.display = 'none';
    document.querySelector('.mode-toggle').style.display = 'none';
    document.querySelector('.training-content').style.display = 'none';
  }

  /**
   * 渲染训练计划
   */
  function renderPlan() {
    renderStatusBar();
    renderPlanRationale();   // "当前计划为何是这样"（基因 + 练后反馈，单一数据源）
    renderCalendar();
    renderProgress();
    renderSessionSelector();
  }

  /**
   * 渲染状态栏
   */
  function renderStatusBar() {
    const completedSessions = sessions.filter(s => s.status === 'completed');
    const totalDuration = completedSessions.reduce((sum, s) => sum + (s.duration || 0), 0);
    const progress = Math.round((completedSessions.length / sessions.length) * 100);

    elements.currentWeek.textContent = `${currentPlan.current_week} / ${currentPlan.duration_weeks}`;
    elements.completedCount.textContent = completedSessions.length;
    elements.totalDuration.textContent = `${totalDuration}分钟`;
    elements.planProgress.textContent = `${progress}%`;
  }

  /**
   * 相对时间（"刚刚 / 12 分钟前 / 3 小时前 / 2 天前"）
   *
   * 后端时间一律带 Z（UTC），否则 new Date() 会按本地时区解析，"多久之前"会差一个时区。
   */
  function formatRelativeTime(iso) {
    if (!iso) return '未知时间';
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return String(iso);

    const seconds = Math.max(0, Math.floor((Date.now() - then.getTime()) / 1000));
    if (seconds < 60) return '刚刚';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} 分钟前`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} 小时前`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} 天前`;
    return then.toISOString().slice(0, 10);
  }

  /**
   * 后端不可用时，用计划详情里的旧字段凑出同形状的数据（降级但不空白）
   */
  function normalizeOptimization() {
    if (currentOptimization && (currentOptimization.origins || []).length) {
      return currentOptimization;
    }

    const genetic = (currentPlan && currentPlan.genetic_optimization) || null;
    const last = (currentPlan && currentPlan.last_adjustment) || null;
    if (!genetic && !last) return null;

    const origins = [];
    if (genetic && genetic.enabled) {
      origins.push({
        source: 'genetic',
        label: '基因优化',
        at: currentPlan.created_at || null,
        rule_count: (genetic.triggered_rules || []).length,
        rules: genetic.triggered_rules || [],
        summary: (genetic.explanation || {}).summary,
      });
    }
    if (last) {
      origins.push({
        source: 'feedback',
        label: '练后反馈',
        at: last.date || null,
        week_num: last.week_num,
        rule_count: (last.triggered_rules || []).length,
        rules: last.triggered_rules || [],
        summary: (last.explanation || {}).summary,
      });
    }

    // 既没有基因优化、也没有反馈调整 → 不显示卡片（避免出现一张空卡）
    if (!origins.length) return null;

    return {
      rules_version: genetic ? genetic.rules_version : null,
      generated_at: currentPlan.created_at || null,
      origins,
      current_parameters: null,
      changes: [],
      last_fine_tune: last ? {
        at: last.date || null,
        reason: '练后反馈微调',
        week_num: last.week_num,
        signals: [],
        changes: [],
        rule_count: (last.triggered_rules || []).length,
      } : null,
      safety: {
        source: last ? 'feedback' : 'genetic',
        halt_recommended: Boolean((last || genetic || {}).halt_recommended),
        requires_medical_clearance: Boolean((last || genetic || {}).requires_medical_clearance),
        restrictions: ((last || genetic || {}).training_restrictions || [])
          .map(code => ({ code, label: code })),
        medical_notes: (last || genetic || {}).medical_notes || [],
        recovery_techniques: [],
        notes: (last || genetic || {}).notes || [],
      },
      quality_gate: (genetic || {}).quality_gate || {},
      conflicts: (last || {}).conflicts || (genetic || {}).conflicts || [],
      clamps_applied: (last || {}).clamps_applied || (genetic || {}).clamps_applied || [],
      science: [],
    };
  }

  /**
   * "当前计划为何是这样"：来源、最后微调时间与原因、参数、变化、安全项、依据
   *
   * 数据来自 `GET /plans/<id>/optimization`（与基因页共用同一份），
   * 取代了以前两张互相重复的卡片（基因优化 + 训练反馈调整）。
   */
  function renderPlanRationale() {
    const card = document.getElementById('planRationaleCard');
    if (!card) return;

    const optimization = normalizeOptimization();
    if (!optimization) {
      card.style.display = 'none';
      return;
    }

    card.style.display = 'block';
    renderRationaleFineTune(optimization);
    renderRationaleOrigins(optimization);
    renderRationaleSignals(optimization);
    renderRationaleParameters(optimization);
    renderRationaleChanges(optimization);
    renderGeneticAlerts(optimization);
    renderGeneticDetails(optimization);
    renderGeneticMeta(optimization);
  }

  /**
   * 一句话回答"最后一次微调是什么时候、因为什么"
   */
  function renderRationaleFineTune(optimization) {
    const el = document.getElementById('rationaleFineTune');
    if (!el) return;

    const fineTune = optimization.last_fine_tune;
    if (!fineTune) {
      const generated = formatRelativeTime(optimization.generated_at);
      const rules = (optimization.origins.find(o => o.source === 'genetic') || {}).rule_count || 0;
      el.textContent = rules
        ? `当前参数来自 ${generated} 的基因优化（命中 ${rules} 条规则），尚未因练后反馈微调。`
        : `当前参数来自 ${generated} 的计划生成，尚未因练后反馈微调。`;
      return;
    }

    const signals = (fineTune.signals || []).length
      ? `（${fineTune.signals.join('、')}）`
      : '';
    const changes = (fineTune.changes || [])
      .map(item => `${item.label} ${item.from_display}→${item.to_display}`)
      .join('、');

    el.innerHTML = `最后微调：<strong>${escapeHtml(formatRelativeTime(fineTune.at))}</strong>`
      + ` · 原因：<strong>练后反馈</strong>`
      + (fineTune.week_num ? `（第 ${escapeHtml(String(fineTune.week_num))} 周）` : '')
      + `${escapeHtml(signals)}`
      + (changes ? `<br><span style="font-size: 0.875rem;">本次改动：${escapeHtml(changes)}</span>` : '');
  }

  /**
   * 来源标签：基因优化 / 练后反馈（各自命中多少条规则、发生在什么时候）
   */
  function renderRationaleOrigins(optimization) {
    const container = document.getElementById('rationaleOrigins');
    if (!container) return;

    const colors = { genetic: '#667eea', feedback: '#34d399' };
    const chips = (optimization.origins || []).map(origin => {
      const color = colors[origin.source] || 'var(--muted)';
      const when = formatRelativeTime(origin.at);
      const count = origin.rule_count || 0;
      return `<span style="display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.25rem 0.6rem;
                           border-radius: 999px; font-size: 0.8rem; color: ${color};
                           background: ${color}1a; border: 1px solid ${color}55;">
        ${escapeHtml(origin.label || origin.source)} · 命中 ${count} 条 · ${escapeHtml(when)}
      </span>`;
    });

    container.innerHTML = chips.join('');
    container.style.display = chips.length ? 'flex' : 'none';
  }

  /**
   * 调整依据（练后反馈的信号：疲劳/酸痛/疼痛/完成率/睡眠/红旗症状）
   */
  function renderRationaleSignals(optimization) {
    const container = document.getElementById('rationaleSignals');
    if (!container) return;

    const fineTune = optimization.last_fine_tune || {};
    const signals = fineTune.signals || [];
    if (!signals.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'block';
    container.innerHTML = `<strong>调整依据：</strong>${escapeHtml(signals.join(' · '))}`;
  }

  /**
   * 当前参数（与计划实际使用的一致）
   */
  function renderRationaleParameters(optimization) {
    const display = optimization.current_parameters_display || {};
    const params = optimization.current_parameters || {};
    const genetic = (currentPlan && currentPlan.genetic_optimization) || {};

    const aerobic = display.aerobic_ratio || (genetic.aerobic_ratio != null
      ? `${Math.round(genetic.aerobic_ratio * 100)}%` : '—');
    const strength = display.strength_ratio || (genetic.strength_ratio != null
      ? `${Math.round(genetic.strength_ratio * 100)}%` : '—');
    const intensity = display.intensity_modifier || (genetic.intensity_modifier != null
      ? Number(genetic.intensity_modifier).toFixed(2) : '—');
    const volume = display.volume_modifier || (genetic.volume_modifier != null
      ? Number(genetic.volume_modifier).toFixed(2) : '—');
    const rest = display.rest_days_per_week || (genetic.rest_days_per_week != null
      ? `${genetic.rest_days_per_week} 天` : '—');

    const set = (id, text) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    set('aerobicValue', aerobic);
    set('strengthValue', strength);
    set('intensityValue', intensity);
    set('volumeValue', volume);
    set('restDaysValue', rest);

    // 强度低于 1.0 用黄色提示"被下调"
    const intensityEl = document.getElementById('intensityValue');
    if (intensityEl && params.intensity_modifier != null) {
      intensityEl.style.color = params.intensity_modifier < 1.0 ? '#fbbf24' : 'var(--text)';
    }
  }

  /**
   * 本次微调的前后变化
   */
  function renderRationaleChanges(optimization) {
    const container = document.getElementById('rationaleChanges');
    if (!container) return;

    const changes = optimization.changes || [];
    if (!changes.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'block';
    container.innerHTML = `<strong>参数变化：</strong>` + changes.map(item => `
      <div>${escapeHtml(item.label)}：
        <span style="color: var(--muted);">${escapeHtml(item.from_display)}</span>
        <span style="color: var(--muted);">→</span>
        <strong style="color: #34d399;">${escapeHtml(item.to_display)}</strong>
      </div>
    `).join('');
  }

  /**
   * 安全类提示：暂停建议 / 需要医学评估 / 训练限制 / 恢复手段
   *
   * 安全项取"最近一次反馈调整优先，其次基因基线"（后端已合并好）。
   */
  function renderGeneticAlerts(optimization) {
    const container = document.getElementById('geneticAlerts');
    if (!container) return;

    const safety = optimization.safety || {};
    const alerts = [];

    if (safety.halt_recommended) {
      alerts.push({
        color: '#f87171',
        text: '⚠️ 根据当前反馈/基因风险，建议暂停加量并优先恢复'
      });
    }

    if (safety.requires_medical_clearance) {
      const reasons = (safety.medical_notes || [])
        .filter(note => note && note.required)
        .map(note => note.reason)
        .filter(Boolean);
      alerts.push({
        color: '#f87171',
        text: `🩺 需要先完成医学评估再训练${reasons.length ? '：' + reasons.join('；') : ''}`
      });
    } else if ((safety.medical_notes || []).length) {
      alerts.push({
        color: '#fbbf24',
        text: `🩺 ${(safety.medical_notes[0] || {}).reason || '建议进行一次心脏/关节评估'}`
      });
    }

    if (!alerts.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'block';
    container.innerHTML = alerts.map(alert => `
      <p style="margin: 0 0 0.5rem 0; padding: 0.6rem 0.75rem; border-radius: 6px; font-size: 0.875rem; line-height: 1.6;
                color: ${alert.color}; background: ${alert.color}1a; border-left: 3px solid ${alert.color};">
        ${escapeHtml(alert.text)}
      </p>
    `).join('');
  }

  /**
   * 训练限制 / 调整说明 / 恢复手段
   */
  function renderGeneticDetails(optimization) {
    const container = document.getElementById('geneticDetails');
    if (!container) return;

    const safety = optimization.safety || {};
    const blocks = [];

    const restrictions = (safety.restrictions || [])
      .map(item => item.label || item.code || item);
    if (restrictions.length) {
      blocks.push(`<div><strong>训练限制：</strong>${
        restrictions.map(item => escapeHtml(item)).join('、')
      }</div>`);
    }

    if ((safety.notes || []).length) {
      blocks.push(`<div><strong>调整说明：</strong>${
        safety.notes.map(note => escapeHtml(note)).join('；')
      }</div>`);
    }

    const recovery = (safety.recovery_techniques || [])
      .map(item => item.label || item.code || item);
    if (recovery.length) {
      blocks.push(`<div><strong>恢复手段：</strong>${recovery.map(item => escapeHtml(item)).join('、')}</div>`);
    }

    // 命中的规则摘要（完整原因与证据见基因页）
    const science = optimization.science || [];
    if (science.length) {
      const items = science.slice(0, 6).map(item => {
        const where = item.gene
          ? `${escapeHtml(item.gene)}${item.rsid ? ` (${escapeHtml(item.rsid)})` : ''}`
          : '训练反馈';
        const evidence = item.evidence_strength ? `，证据 ${escapeHtml(item.evidence_strength)}` : '';
        const effects = (item.effects || []).map(effect => effect.effect).filter(Boolean).join('、');
        return `<li><strong>${escapeHtml(item.rule_name || item.rule_id)}</strong>`
          + `［${escapeHtml(item.layer_label || '')}］${where}${evidence}`
          + `${effects ? `：${escapeHtml(effects)}` : ''}</li>`;
      });
      blocks.push(`<div><strong>命中的规则：</strong>
        <ul style="margin: 0.25rem 0 0 1rem; padding: 0;">${items.join('')}</ul>
        ${science.length > 6 ? `<div style="font-size: 0.8rem;">（其余 ${science.length - 6} 条见基因页）</div>` : ''}
      </div>`);
    }

    if (!blocks.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    container.style.display = 'block';
    container.innerHTML = blocks.join('');
  }

  /**
   * 可追溯性：规则库版本、被质量门控拦下的位点、占比覆盖冲突、被夹紧的数值
   */
  function renderGeneticMeta(optimization) {
    const container = document.getElementById('geneticMeta');
    if (!container) return;

    const parts = [];
    if (optimization.rules_version) {
      parts.push(`规则库 v${escapeHtml(optimization.rules_version)}`);
    }
    const ruleCount = (optimization.scienceCount
      || (optimization.science || []).length);
    if (ruleCount) {
      parts.push(`命中 ${ruleCount} 条规则`);
    }
    const blocked = ((optimization.quality_gate || {}).blocked || []);
    if (blocked.length) {
      parts.push(`${blocked.length} 个位点因质量/方向问题未参与决策`);
    }
    if ((optimization.conflicts || []).length) {
      parts.push(`${optimization.conflicts.length} 处占比覆盖`);
    }
    if ((optimization.clamps_applied || []).length) {
      parts.push(`${optimization.clamps_applied.length} 项被安全边界夹紧`);
    }

    container.textContent = parts.join(' · ');
  }

  /**
   * HTML 转义（后端文本一律视为不可信）
   */
  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * 应用本周反馈调整（Layer 4 闭环）
   */
  async function applyFeedbackAdjustment() {
    const button = document.getElementById('applyAdjustmentBtn');
    const statusEl = document.getElementById('feedbackAdjustmentStatus');
    if (!button || !currentPlan) return;

    button.disabled = true;
    statusEl.textContent = '正在根据本周反馈调整…';

    try {
      const response = await window.apiClient.request(
        `/training/plans/${currentPlan.id}/apply-adjustment`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      const result = response?.data || response || {};

      if (result.applied === false) {
        statusEl.textContent = result.reason || '本周没有可用的训练反馈';
        return;
      }

      const before = result.previous_parameters?.intensity_modifier;
      const after = result.new_parameters?.intensity_modifier;
      statusEl.textContent = `已应用：强度 ${Number(before).toFixed(2)} → ${Number(after).toFixed(2)}`
        + (result.halt_recommended ? '（建议暂停加量）' : '');

      await loadPlan();
    } catch (error) {
      console.error('Failed to apply adjustment:', error);
      statusEl.textContent = '调整失败，请稍后重试';
    } finally {
      button.disabled = false;
    }
  }

  /**
   * 渲染日历
   */
  function renderCalendar() {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();

    // 更新年份和月份选择器的值
    if (elements.yearSelector) {
      elements.yearSelector.value = year;
    }
    if (elements.monthSelector) {
      elements.monthSelector.value = month;
    }

    // 获取当月信息
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const firstDayOfWeek = firstDay.getDay();
    const daysInMonth = lastDay.getDate();

    // 清空日历
    elements.calendarGrid.innerHTML = '';

    // 添加星期标题
    const weekDays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    weekDays.forEach(day => {
      const dayHeader = document.createElement('div');
      dayHeader.style.cssText = 'padding: 0.5rem; text-align: center; font-weight: 500; color: var(--muted);';
      dayHeader.textContent = t(day);
      elements.calendarGrid.appendChild(dayHeader);
    });

    // 添加空白格子（月初）
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    // 获取上个月的天数
    const prevMonth = month === 0 ? 11 : month - 1;
    const prevMonthYear = month === 0 ? year - 1 : year;
    const daysInPrevMonth = new Date(prevMonthYear, prevMonth + 1, 0).getDate();

    for (let i = 0; i < firstDayOfWeek; i++) {
      const dayNum = daysInPrevMonth - firstDayOfWeek + i + 1;
      const emptyCell = document.createElement('div');
      emptyCell.className = 'calendar-day other-month';
      emptyCell.innerHTML = `<div class="calendar-day-number">${dayNum}</div>`;
      elements.calendarGrid.appendChild(emptyCell);
    }

    // 添加日期格子
    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const daySession = sessions.find(s => s.date === dateStr);
      const isToday = dateStr === todayStr;

      const cell = document.createElement('div');
      cell.className = 'calendar-day';

      // 添加状态类
      if (daySession) {
        cell.classList.add('has-session');
        if (daySession.status === 'completed') {
          cell.classList.add('completed');
        }
      }
      if (isToday) {
        cell.classList.add('today');
      }

      let cellHTML = `<div class="calendar-day-number">${day}</div>`;

      if (daySession) {
        // 显示训练类型图标和名称
        const icon = daySession.status === 'completed' ? '✓' : '●';
        const typeShort = daySession.type.substring(0, 4); // 截取前4个字符
        cellHTML += `
          <div class="calendar-session-badge">
            <span class="session-icon">${icon}</span>
            <span class="session-name">${typeShort}</span>
          </div>
        `;
        cell.addEventListener('click', () => showSessionDetail(daySession.id));
      }

      cell.innerHTML = cellHTML;
      elements.calendarGrid.appendChild(cell);
    }
  }

  /**
   * 渲染进度列表
   */
  function renderProgress() {
    const totalSessions = sessions.length;
    const completedSessions = sessions.filter(s => s.status === 'completed').length;
    const progress = Math.round((completedSessions / totalSessions) * 100);

    elements.progressFill.style.width = `${progress}%`;
    elements.progressText.textContent = `${completedSessions} / ${totalSessions}`;

    // 渲染会话列表
    elements.progressList.innerHTML = sessions.map(s => {
      const statusColor = s.status === 'completed' ? 'var(--accent)' : 'var(--muted)';
      return `
        <div class="panel" style="padding: 1rem; margin-bottom: 0.5rem; cursor: pointer;" onclick="window.showSessionDetail('${s.id}')">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div>
              <strong>${s.type}</strong>
              <p style="color: var(--muted); font-size: 0.875rem; margin: 0.25rem 0 0;">${s.date}</p>
            </div>
            <span style="color: ${statusColor}; font-weight: 500;">${t(s.status)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  /**
   * 渲染训练选择器
   */
  function renderSessionSelector() {
    elements.sessionSelector.innerHTML = `
      <option value="">${t('select_session')}</option>
      ${sessions.map(s => `
        <option value="${s.id}">${s.date} - ${s.type}</option>
      `).join('')}
    `;
  }

  /**
   * 显示训练详情
   */
  function showSessionDetail(sessionId) {
    const session = sessions.find(s => s.id === sessionId);
    if (!session) return;

    // 切换到详细安排tab
    switchTab('details');

    // 更新选择器
    elements.sessionSelector.value = sessionId;

    // 渲染详情
    elements.sessionDetail.innerHTML = `
      <div style="margin-bottom: 1.5rem;">
        <h3>${session.type}</h3>
        <span style="padding: 0.25rem 0.75rem; background: var(--accent-dim); color: var(--accent); border-radius: 4px; font-size: 0.875rem;">${t(session.status)}</span>
      </div>
      <div style="margin-bottom: 1.5rem;">
        <p><strong>日期:</strong> ${session.date}</p>
        <p><strong>时长:</strong> ${session.duration ?? 60}分钟</p>
        <p><strong>目标部位:</strong> ${session.target_muscles.map(m => window.translateMuscle ? window.translateMuscle(m) : m).join(', ')}</p>
      </div>
      <div style="margin-bottom: 1.5rem;">
        <h4>动作列表</h4>
        ${session.exercises.map(ex => `
          <div style="padding: 0.75rem; margin-bottom: 0.5rem; border: 1px solid var(--border); border-radius: 4px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <strong>${ex.name}</strong>
              <div style="color: var(--muted); font-size: 0.875rem;">
                ${ex.sets} 组 × ${ex.reps} 次
                ${ex.weight ? ` · ${ex.weight}kg` : ''}
              </div>
            </div>
          </div>
        `).join('')}
      </div>
      ${session.status === 'pending' ? `
        <a href="training-active.html?session=${sessionId}" class="sketch-btn" style="display: block; text-align: center; text-decoration: none; padding: 1rem; margin-top: 1rem;">开始训练</a>
      ` : ''}
    `;
  }

  // 暴露给全局
  window.showSessionDetail = showSessionDetail;

  /**
   * 切换tab
   */
  function switchTab(tabName) {
    // 更新tab按钮
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // 更新tab面板
    document.getElementById('calendarView').style.display = tabName === 'calendar' ? 'block' : 'none';
    document.getElementById('progressView').style.display = tabName === 'progress' ? 'block' : 'none';
    document.getElementById('detailsView').style.display = tabName === 'details' ? 'block' : 'none';
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    // Tab切换
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        if (tab) {
          switchTab(tab);
        }
      });
    });

    // 日历月份切换
    elements.prevMonth.addEventListener('click', () => {
      currentMonth.setMonth(currentMonth.getMonth() - 1);
      renderCalendar();
    });

    // 训练反馈 → 计划调整（Layer 4）
    const applyBtn = document.getElementById('applyAdjustmentBtn');
    if (applyBtn) {
      applyBtn.addEventListener('click', applyFeedbackAdjustment);
    }

    elements.nextMonth.addEventListener('click', () => {
      currentMonth.setMonth(currentMonth.getMonth() + 1);
      renderCalendar();
    });

    // 年份选择器
    if (elements.yearSelector) {
      elements.yearSelector.addEventListener('change', (e) => {
        const selectedYear = parseInt(e.target.value);
        currentMonth.setFullYear(selectedYear);
        renderCalendar();
      });
    }

    // 月份选择器
    if (elements.monthSelector) {
      elements.monthSelector.addEventListener('change', (e) => {
        const selectedMonth = parseInt(e.target.value);
        currentMonth.setMonth(selectedMonth);
        renderCalendar();
      });
    }

    // 训练选择器
    elements.sessionSelector.addEventListener('change', (e) => {
      if (e.target.value) {
        showSessionDetail(e.target.value);
      }
    });

    // 新增：创建计划按钮
    if (elements.createPlanBtn) {
      elements.createPlanBtn.addEventListener('click', openCreatePlanModal);
    }

    if (elements.emptyStateCreateBtn) {
      elements.emptyStateCreateBtn.addEventListener('click', openCreatePlanModal);
    }

    // 新增：关闭模态框
    if (elements.closeModalBtn) {
      elements.closeModalBtn.addEventListener('click', closeCreatePlanModal);
    }

    if (elements.cancelModalBtn) {
      elements.cancelModalBtn.addEventListener('click', closeCreatePlanModal);
    }

    // 新增：点击模态框背景关闭
    if (elements.createPlanModal) {
      elements.createPlanModal.querySelector('.modal-overlay')?.addEventListener('click', closeCreatePlanModal);
    }

    // 新增：提交创建计划表单
    if (elements.createPlanForm) {
      elements.createPlanForm.addEventListener('submit', handleCreatePlan);
    }

    // 新增：计划选择器
    if (elements.planSelectorBtn) {
      elements.planSelectorBtn.addEventListener('click', togglePlanDropdown);
    }

    // 点击外部关闭下拉菜单
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.plan-selector-wrapper')) {
        if (elements.planDropdown) {
          elements.planDropdown.style.display = 'none';
        }
      }
    });

    // 语言切换
    document.addEventListener('languageChanged', () => {
      renderCalendar();
      renderProgress();
      renderSessionSelector();
    });
  }

  /**
   * Mock数据 - 训练计划
   */
  function getMockPlan() {
    return {
      id: 'plan-001',
      user_id: 'user-001',
      goal: '增肌',
      duration_weeks: 12,
      current_week: 3,
      sessions_per_week: 4,
      status: 'active',
      created_at: '2026-09-01'
    };
  }

  /**
   * Mock数据 - 训练会话
   */
  function getMockSessions() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');

    return [
      {
        id: 'session-001',
        date: `${year}-${month}-05`,
        type: '胸部训练',
        status: 'completed',
        duration: 60,
        target_muscles: ['胸肌', '三头肌'],
        exercises: [
          { name: '卧推', sets: 4, reps: 10, weight: 60 },
          { name: '上斜哑铃推举', sets: 3, reps: 12, weight: 20 },
          { name: '飞鸟', sets: 3, reps: 15, weight: 15 }
        ]
      },
      {
        id: 'session-002',
        date: `${year}-${month}-08`,
        type: '背部训练',
        status: 'pending',
        duration: 60,
        target_muscles: ['背阔肌', '二头肌'],
        exercises: [
          { name: '引体向上', sets: 4, reps: 8 },
          { name: '杠铃划船', sets: 4, reps: 10, weight: 50 },
          { name: '坐姿下拉', sets: 3, reps: 12, weight: 40 }
        ]
      },
      {
        id: 'session-003',
        date: `${year}-${month}-12`,
        type: '腿部训练',
        status: 'pending',
        duration: 60,
        target_muscles: ['股四头肌', '臀肌'],
        exercises: [
          { name: '深蹲', sets: 4, reps: 10, weight: 80 },
          { name: '腿举', sets: 3, reps: 12, weight: 120 },
          { name: '腿弯举', sets: 3, reps: 15, weight: 30 }
        ]
      },
      {
        id: 'session-004',
        date: `${year}-${month}-15`,
        type: '肩部训练',
        status: 'completed',
        duration: 50,
        target_muscles: ['三角肌'],
        exercises: [
          { name: '推肩', sets: 4, reps: 10, weight: 40 },
          { name: '侧平举', sets: 3, reps: 12, weight: 10 }
        ]
      },
      {
        id: 'session-005',
        date: `${year}-${month}-19`,
        type: '手臂训练',
        status: 'pending',
        duration: 45,
        target_muscles: ['二头肌', '三头肌'],
        exercises: [
          { name: '弯举', sets: 4, reps: 12, weight: 15 },
          { name: '臂屈伸', sets: 3, reps: 10 }
        ]
      },
      {
        id: 'session-006',
        date: `${year}-${month}-23`,
        type: '核心训练',
        status: 'pending',
        duration: 30,
        target_muscles: ['腹肌', '核心'],
        exercises: [
          { name: '平板支撑', sets: 3, reps: 60 },
          { name: '卷腹', sets: 3, reps: 20 }
        ]
      }
    ];
  }

  /**
   * 更新计划选择器
   */
  function updatePlanSelector() {
    if (!elements.currentPlanName || !currentPlan) return;

    // 更新当前计划名称
    const planLabel = `${currentPlan.goal} - 第${currentPlan.current_week}周`;
    elements.currentPlanName.textContent = planLabel;

    // 渲染下拉菜单
    if (elements.planDropdown && allPlans.length > 0) {
      elements.planDropdown.innerHTML = allPlans.map(plan => {
        const isCurrentPlan = plan.id === currentPlan.id;

        // 根据状态显示不同的标签和按钮
        let statusText = '进行中';
        let statusClass = 'active';
        let actionButton = '';

        if (plan.status === 'completed') {
          statusText = '已完成';
          statusClass = 'completed';
          actionButton = `<button class="delete-plan-btn" data-plan-id="${plan.id}" title="删除计划">🗑️</button>`;
        } else if (plan.status === 'paused') {
          statusText = '已暂停';
          statusClass = 'paused';
          actionButton = `
            <button class="switch-plan-btn" data-plan-id="${plan.id}" title="切换到此计划">切换计划</button>
            <button class="delete-plan-btn" data-plan-id="${plan.id}" title="删除计划">🗑️</button>
          `;
        } else if (plan.status === 'pending') {
          statusText = '待开始';
          statusClass = 'pending';
          actionButton = `<button class="switch-plan-btn" data-plan-id="${plan.id}" title="切换到此计划">切换计划</button>`;
        } else if (plan.status === 'cancelled') {
          statusText = '已取消';
          statusClass = 'cancelled';
          actionButton = `<button class="delete-plan-btn" data-plan-id="${plan.id}" title="删除计划">🗑️</button>`;
        }

        return `
          <div class="plan-dropdown-item ${isCurrentPlan ? 'active' : ''}" data-plan-id="${plan.id}">
            <div class="plan-dropdown-item-title">
              <span>${plan.goal}</span>
              <span class="plan-status-badge ${statusClass}">${statusText}</span>
              ${isCurrentPlan ? '<span style="color: var(--accent);">✓</span>' : ''}
            </div>
            <div class="plan-dropdown-item-meta">
              <span>第 ${plan.current_week}/${plan.duration_weeks} 周</span>
              ${actionButton}
            </div>
          </div>
        `;
      }).join('');

      // 添加点击事件 - 切换计划
      elements.planDropdown.querySelectorAll('.plan-dropdown-item').forEach(item => {
        item.addEventListener('click', (e) => {
          // 如果点击的是按钮，不要切换计划
          if (e.target.classList.contains('delete-plan-btn') ||
              e.target.classList.contains('switch-plan-btn')) {
            return;
          }
          const planId = item.dataset.planId;
          switchPlan(planId);
        });
      });

      // 添加"切换计划"按钮事件
      elements.planDropdown.querySelectorAll('.switch-plan-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const planId = btn.dataset.planId;
          activatePlan(planId);
        });
      });

      // 添加删除按钮事件
      elements.planDropdown.querySelectorAll('.delete-plan-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation(); // 阻止冒泡到父元素
          const planId = btn.dataset.planId;
          deletePlan(planId);
        });
      });
    }
  }

  /**
   * 切换计划
   */
  async function switchPlan(planId) {
    try {
      const plan = allPlans.find(p => p.id === planId);
      if (!plan) return;

      currentPlan = plan;

      // 关闭下拉菜单
      if (elements.planDropdown) {
        elements.planDropdown.style.display = 'none';
      }

      // 更新选择器显示
      updatePlanSelector();

      // 重新加载训练会话
      const sessionsResponse = await window.apiClient.getTrainingSessions(currentPlan.id);
      sessions = sessionsResponse?.data || sessionsResponse;

      // 重新渲染
      renderPlan();
    } catch (error) {
      console.error('Failed to switch plan:', error);
      alert('切换计划失败，请重试');
    }
  }

  /**
   * 激活计划（调用后端API将计划状态改为active）
   */
  async function activatePlan(planId) {
    try {
      // 调用后端API激活计划
      const response = await window.apiClient.request(`/training/plans/${planId}/activate`, {
        method: 'PATCH'
      });

      if (response.success) {
        // 重新加载当前计划和所有计划列表
        await loadPlan();

        alert('计划已切换');
      } else {
        alert('切换失败：' + (response.error?.message || '未知错误'));
      }
    } catch (error) {
      console.error('Failed to activate plan:', error);
      alert('切换计划失败，请重试');
    }
  }

  /**
   * 删除计划
   */
  async function deletePlan(planId) {
    const plan = allPlans.find(p => p.id === planId);
    if (!plan) return;

    // 确认删除
    if (!confirm(`确定要删除计划"${plan.goal}"吗？此操作无法撤销。`)) {
      return;
    }

    try {
      // 调用删除 API
      await window.apiClient.request(`/training/plans/${planId}`, {
        method: 'DELETE'
      });

      // 从列表中移除
      allPlans = allPlans.filter(p => p.id !== planId);

      // 如果删除的是当前计划，切换到第一个可用计划
      if (currentPlan.id === planId) {
        if (allPlans.length > 0) {
          await switchPlan(allPlans[0].id);
        } else {
          // 没有计划了，显示空状态
          window.location.reload();
        }
      } else {
        // 只更新选择器
        updatePlanSelector();
      }

      alert('计划已删除');
    } catch (error) {
      console.error('Failed to delete plan:', error);
      alert('删除失败，请重试');
    }
  }

  /**
   * 切换计划下拉菜单
   */
  function togglePlanDropdown(e) {
    e.stopPropagation();
    if (elements.planDropdown) {
      const isVisible = elements.planDropdown.style.display === 'block';
      elements.planDropdown.style.display = isVisible ? 'none' : 'block';
    }
  }

  /**
   * 打开创建计划模态框
   */
  function openCreatePlanModal() {
    if (elements.createPlanModal) {
      elements.createPlanModal.style.display = 'flex';
      // 重置表单
      if (elements.createPlanForm) {
        elements.createPlanForm.reset();
      }
    }
  }

  /**
   * 关闭创建计划模态框
   */
  function closeCreatePlanModal() {
    if (elements.createPlanModal) {
      elements.createPlanModal.style.display = 'none';
    }
  }

  /**
   * 处理创建计划表单提交
   */
  async function handleCreatePlan(e) {
    e.preventDefault();

    const goal = document.getElementById('planGoal').value;
    const duration_weeks = parseInt(document.getElementById('planDuration').value);
    const available_days_per_week = parseInt(document.getElementById('planDays').value);
    const fitness_level = document.getElementById('planLevel').value;

    if (!goal) {
      alert('请选择训练目标');
      return;
    }

    try {
      // 显示加载状态
      const submitBtn = document.getElementById('submitPlanBtn');
      const originalText = submitBtn.textContent;
      submitBtn.textContent = '创建中...';
      submitBtn.disabled = true;

      // 调用API创建计划
      const response = await window.apiClient.createTrainingPlan({
        goal,
        duration_weeks,
        available_days_per_week,
        fitness_level
      });

      // 创建成功
      closeCreatePlanModal();

      // 重新加载计划
      await loadPlan();

      alert('训练计划创建成功！');
    } catch (error) {
      console.error('Failed to create plan:', error);
      alert('创建计划失败：' + (error.message || '未知错误'));

      // 恢复按钮状态
      const submitBtn = document.getElementById('submitPlanBtn');
      submitBtn.textContent = '创建计划';
      submitBtn.disabled = false;
    }
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
