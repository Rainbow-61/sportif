/**
 * Training Plan App
 * 训练计划页面逻辑
 */

(function() {
  'use strict';

  // ─── i18n ───
  //
  // 页面文案一律走 t()。第二个参数是**内联中文兜底**：正常页面里拿得到 script.js 的
  // 全局 t()（页面词典 i18n/training-plan.js → 公共词典）；当它不存在时——无浏览器的
  // DOM 单测、脚本加载失败——退回兜底文案并按 {占位符} 自行插值，
  // 界面仍然可读而不是裸 key（与 HTML 里 data-i18n 元素保留内联中文同一套约定）。
  //
  // ⚠️ 兜底必须与 i18n/training-plan.js 的 zh 完全一致（page-integrity 测试守住）。
  function t(key, fallback, params) {
    const values = params || {};
    if (typeof window.t === 'function') {
      return window.t(key, values);
    }
    return String(fallback).replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
    );
  }

  // 状态 → i18n 键（后端枚举值展示前必须映射成文案；键值本身不翻译）
  const STATUS_LABELS = {
    active: { key: 'plan_status_active', zh: '进行中' },
    completed: { key: 'plan_status_completed', zh: '已完成' },
    paused: { key: 'plan_status_paused', zh: '已暂停' },
    pending: { key: 'plan_status_pending', zh: '待开始' },
    cancelled: { key: 'plan_status_cancelled', zh: '已取消' },
  };

  function statusLabel(status) {
    const entry = STATUS_LABELS[status];
    return entry ? t(entry.key, entry.zh) : status;
  }

  // 训练目标（后端枚举值：增肌 / 减脂 / 力量，提交时仍用原值）
  const GOAL_LABELS = {
    '增肌': { key: 'plan_goal_muscle', zh: '增肌' },
    '减脂': { key: 'plan_goal_fat_loss', zh: '减脂' },
    '力量': { key: 'plan_goal_strength', zh: '力量' },
  };

  function goalLabel(goal) {
    const entry = GOAL_LABELS[goal];
    return entry ? t(entry.key, entry.zh) : goal;
  }

  // 优化来源 → i18n 键（后端返回的 label 是中文，英文界面按 source 枚举值映射；
  // 未知 source 才退回后端 label，保证以后新增来源不会显示空白）
  const ORIGIN_LABEL_KEYS = {
    genetic: 'plan_origin_genetic',
    feedback: 'plan_origin_feedback',
  };

  function originLabel(origin) {
    const key = ORIGIN_LABEL_KEYS[origin.source];
    return key ? t(key, origin.label || origin.source) : (origin.label || origin.source);
  }

  // 列表 / 句子分隔符（中文用「、」「；」，英文用「,」「;」）
  function joinList(items) {
    return items.join(t('plan_list_separator', '、'));
  }

  function joinSentences(items) {
    return items.join(t('plan_sentence_separator', '；'));
  }

  // ─── 目标部位：动作名 → 肌群 ───
  //
  // ⚠️ `training_sessions.target_muscle_groups`（接口里叫 `target_muscles`）里存的是
  //    **动作名**，不是肌群 —— backend/training_plan_service.py 的 `_extract_muscle_groups()`
  //    直接抄 `exercises_data[].name`。早期这里把它当肌群渲染，于是「目标部位」显示成
  //    「卧推 / 高位下拉 / 侧平举」，与下面「动作列表」完全重复：字段名说的是部位，
  //    看到的是动作。
  //
  //    翻译表是 `data/muscle-map-mapping.js` 的 `EXERCISE_MUSCLE_MAP`（与体质画像页共用一份，
  //    不再复制一套词表）。那张表是 ESM，本页是经典脚本，所以由 training-plan.html 里的
  //    module 脚本挂到 `window.SportifMuscleMap`；取不到就**不猜**（显示"—"），
  //    绝不把动作名当部位再显示一遍。
  function currentLang() {
    try {
      return localStorage.getItem('sportif-lang') === 'en' ? 'en' : 'zh';
    } catch (error) {
      return 'zh'; // 隐私模式等 localStorage 不可用的场景
    }
  }

  /**
   * 一个会话的目标部位（按当前语言返回肌群名）。
   *
   * 顺序：`target_muscles` → 没有就退回 `exercises[].name`（老数据两者一致，
   * 这样即使某条会话缺 `target_muscles` 也能显示部位）。
   * 每个动作取**主发力肌群**（主力练哪儿）；主肌群为空才退回辅助肌群；
   * 动作名本身也认不出时再按"肌群名"翻译一次（`target_muscle_groups` 历史上混过肌群名）。
   * 全部认不出 → 空数组（调用方显示"—"），不把动作名当部位。
   *
   * @param {object} session 会话（来自 GET /training/sessions）
   * @returns {string[]} 去重后的肌群名（已按当前语言翻译）
   */
  function targetMuscleLabels(session) {
    const mapping = window.SportifMuscleMap;
    if (!mapping || !session) return [];

    const targets = Array.isArray(session.target_muscles) && session.target_muscles.length
      ? session.target_muscles
      : (Array.isArray(session.exercises)
        ? session.exercises.map((exercise) => exercise && (exercise.name || exercise.exercise_name))
        : []);

    const lang = currentLang();
    const labels = [];

    targets.forEach((name) => {
      if (!name) return;
      const asExercise = mapping.muscleGroupsForExercise(name);
      const groups = asExercise.primary.length
        ? asExercise.primary
        : (asExercise.secondary.length
          ? asExercise.secondary
          : mapping.muscleGroupsForSportifMuscle(name));

      groups.forEach((group) => {
        const label = (mapping.MUSCLE_LABELS[group] || {})[lang] || group;
        if (label && !labels.includes(label)) labels.push(label);
      });
    });

    return labels;
  }

  /** 会话详情里的「目标部位」文本：肌群名列表，认不出时给"—"。 */
  function targetMuscleText(session) {
    const labels = targetMuscleLabels(session);
    return labels.length ? joinList(labels) : '—';
  }

  // 状态
  let currentPlan = null;
  let allPlans = []; // 新增：存储所有计划
  let currentMonth = new Date();
  let sessions = [];
  //: 训练安排面板上一次回填的"每周训练日"（ISO 星期，已排序）。
  //: 保存时拿它和用户勾的比：只有真的改了才发 `weekdays` —— 否则"只改开始日期"
  //: 会走到"按星期几重排"分支，把课换到别的日子。
  let lastRenderedWeekdays = [];
  //: 当前详情区展示的会话 id（语言切换时按它重渲染详情，不抢走已选中的 tab）
  let activeSessionId = null;
  //: 当前计划的"优化说明"（GET /training/plans/<id>/optimization）：
  //: 来源（基因/练后反馈）、最后微调时间与原因、参数变化、安全项、科学依据
  let currentOptimization = null;

  // DOM元素
  const elements = {
    emptyState: document.getElementById('emptyState'),
    emptyStateCreateBtn: document.getElementById('emptyStateCreateBtn'),
    loadErrorState: document.getElementById('loadErrorState'),
    loadErrorRetryBtn: document.getElementById('loadErrorRetryBtn'),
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
    cancelModalBtn: document.getElementById('cancelModalBtn'),
    // 训练安排（改期）
    schedulePanel: document.getElementById('schedulePanel'),
    planStartDate: document.getElementById('planStartDate'),
    weekdayPicker: document.getElementById('weekdayPicker'),
    saveScheduleBtn: document.getElementById('saveScheduleBtn'),
    scheduleStatus: document.getElementById('scheduleStatus')
  };

  /**
   * 初始化
   */
  function init() {
    console.log('🚀 Training Plan App initialized');
    initYearSelector();
    initMonthSelector();
    initRationaleToggle();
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
      option.textContent = t('plan_year_option', '{year} 年', { year });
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
    const monthKeys = [
      'plan_month_1', 'plan_month_2', 'plan_month_3', 'plan_month_4',
      'plan_month_5', 'plan_month_6', 'plan_month_7', 'plan_month_8',
      'plan_month_9', 'plan_month_10', 'plan_month_11', 'plan_month_12',
    ];
    const monthFallbacks = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

    monthKeys.forEach((key, index) => {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = t(key, monthFallbacks[index]);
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
      // ⚠️ 接口失败时**绝不**回退到 mock 计划。
      // 那会让用户看到一份并不存在的训练计划（含假的完成进度与动作处方），
      // 甚至照着它训练、把反馈写回真实计划。宁可显式报错。
      showLoadError();
    }
  }

  /**
   * 显示"加载失败"（与"还没有计划"严格区分：接口挂了不等于没有计划）
   */
  function showLoadError() {
    elements.loadErrorState.style.display = 'block';
    elements.emptyState.style.display = 'none';
    elements.statusCards.style.display = 'none';
    document.querySelector('.mode-toggle').style.display = 'none';
    document.querySelector('.training-content').style.display = 'none';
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
    renderScheduleSettings(); // 开始日期 / 每周训练日（改期的入口）
  }

  /**
   * 渲染「训练安排」面板：把计划当前的起点与训练日回填到控件上。
   *
   * 训练日不是计划里存的字段（`generate_plan` 只按"每周几练"顺排），所以这里从
   * **未完成且今天及以后**的会话反推 —— 用户看到的就是"我接下来是周几练"。
   */
  function renderScheduleSettings() {
    if (!elements.schedulePanel || !currentPlan) return;

    const startDate = (currentPlan.started_at || currentPlan.created_at || '').slice(0, 10);
    if (elements.planStartDate) {
      elements.planStartDate.value = startDate || '';
      // 起点也不能早于今天：往回挪只会把未来的课拖进过去
      elements.planStartDate.min = new Date().toISOString().slice(0, 10);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const upcoming = sessions.filter((s) => {
      if (s.status === 'completed' || !s.date) return false;
      const day = new Date(`${s.date}T00:00:00`);
      return !Number.isNaN(day.getTime()) && day >= today;
    });

    const weekdays = new Set(upcoming.map((s) => isoWeekday(s.date)));
    lastRenderedWeekdays = [...weekdays].sort();
    elements.weekdayPicker?.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      input.checked = weekdays.has(Number(input.value));
    });

    if (elements.scheduleStatus) elements.scheduleStatus.textContent = '';
    elements.schedulePanel.hidden = upcoming.length === 0;
  }

  /** `YYYY-MM-DD` → ISO 星期（周一=1 … 周日=7，与后端 `weekdays` 一致）。 */
  function isoWeekday(dateText) {
    const day = new Date(`${dateText}T00:00:00`).getDay(); // 0=周日
    return day === 0 ? 7 : day;
  }

  /**
   * 保存「训练安排」：`POST /training/plans/<id>/reschedule`。
   *
   * ⚠️ **只发用户真的改过的那部分**，因为后端两种模式的语义不同：
   *   · 只发 `start_date` → **整体平移**（保持原来的星期几，往后挪几天）；
   *   · 发 `weekdays`   → **按这些星期几重排**（从起点往后铺）。
   * 如果不管有没有改都把当前勾选的训练日一起发过去，"只改开始日期"就会变成
   * "重排到这些星期几" —— 常常是把课换到别的日子，而不是整体后移。
   */
  async function saveSchedule() {
    if (!currentPlan || !elements.saveScheduleBtn) return;

    const startDate = elements.planStartDate?.value || '';
    const weekdays = [...(elements.weekdayPicker?.querySelectorAll('input:checked') || [])]
      .map((input) => Number(input.value))
      .sort((a, b) => a - b);

    const originalStart = (currentPlan.started_at || currentPlan.created_at || '').slice(0, 10);
    const payload = {};
    if (startDate && startDate !== originalStart) payload.start_date = startDate;
    if (weekdays.length && weekdays.join(',') !== lastRenderedWeekdays.join(',')) {
      payload.weekdays = weekdays;
    }

    if (!payload.start_date && !payload.weekdays) {
      elements.scheduleStatus.textContent = t('plan_schedule_nothing', '没有需要改的地方');
      return;
    }

    elements.saveScheduleBtn.disabled = true;
    elements.scheduleStatus.textContent = t('plan_schedule_saving', '保存中…');

    try {
      const response = await window.apiClient.request(
        `/training/plans/${currentPlan.id}/reschedule`,
        { method: 'POST', body: JSON.stringify(payload) },
      );
      const result = response?.data || response || {};

      // 重新取会话：日期变了，日历/进度/详情都得跟着重画
      const sessionsResponse = await window.apiClient.getTrainingSessions(currentPlan.id);
      sessions = sessionsResponse?.data || sessionsResponse || [];

      const detailResponse = await window.apiClient.getTrainingPlan(currentPlan.id).catch(() => null);
      const planDetail = detailResponse?.data?.plan || detailResponse?.plan;
      if (planDetail) currentPlan = { ...currentPlan, ...planDetail };

      renderPlan();
      elements.scheduleStatus.textContent = (result.moved || 0) > 0
        ? t('plan_schedule_saved', '已改好 {count} 次训练', { count: result.moved })
        : t('plan_schedule_none', '没有可调整的训练（都已完成或已过期）');
    } catch (error) {
      console.error('Failed to reschedule plan:', error);
      elements.scheduleStatus.textContent = error?.message
        || t('plan_schedule_failed', '改期失败，请稍后重试');
    } finally {
      elements.saveScheduleBtn.disabled = false;
    }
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
    elements.totalDuration.textContent = t('plan_minutes', '{count} 分钟', { count: totalDuration });
    elements.planProgress.textContent = `${progress}%`;
  }

  /**
   * 相对时间（"刚刚 / 12 分钟前 / 3 小时前 / 2 天前"）
   *
   * 后端时间一律带 Z（UTC），否则 new Date() 会按本地时区解析，"多久之前"会差一个时区。
   */
  function formatRelativeTime(iso) {
    if (!iso) return t('plan_time_unknown', '未知时间');
    const then = new Date(iso);
    if (Number.isNaN(then.getTime())) return String(iso);

    const seconds = Math.max(0, Math.floor((Date.now() - then.getTime()) / 1000));
    if (seconds < 60) return t('plan_time_just_now', '刚刚');
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return t('plan_time_minutes_ago', '{count} 分钟前', { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('plan_time_hours_ago', '{count} 小时前', { count: hours });
    const days = Math.floor(hours / 24);
    if (days < 30) return t('plan_time_days_ago', '{count} 天前', { count: days });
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
        label: t('plan_origin_genetic', '基因优化'),
        at: currentPlan.created_at || null,
        rule_count: (genetic.triggered_rules || []).length,
        rules: genetic.triggered_rules || [],
        summary: (genetic.explanation || {}).summary,
      });
    }
    if (last) {
      origins.push({
        source: 'feedback',
        label: t('plan_origin_feedback', '练后反馈'),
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
        reason: t('plan_fine_tune_feedback_reason', '练后反馈微调'),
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
   * "当前计划为何是这样"卡片的折叠状态。
   *
   * 折叠的是 #rationaleBody（来源/信号/前后变化/安全项/命中规则/可追溯行/操作按钮）；
   * 头部（标题 + 最后微调一行 + 参数）**始终可见** —— 卡片的作用是"一屏看懂现状与决策"，
   * 整个收起来会让这页丢掉它唯一的结论面。
   *
   * 状态记在 localStorage：用户收起后，换页/刷新回来仍是收起的。
   */
  const RATIONALE_COLLAPSED_KEY = 'sportif-rationale-collapsed';

  function readRationaleCollapsed() {
    try {
      return localStorage.getItem(RATIONALE_COLLAPSED_KEY) === '1';
    } catch (error) {
      // 隐私模式/禁用存储：只是记不住偏好，不影响折叠本身
      return false;
    }
  }

  function writeRationaleCollapsed(collapsed) {
    try {
      localStorage.setItem(RATIONALE_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch (error) {
      /* 忽略 */
    }
  }

  /** 应用折叠状态：只改 aria / hidden / class 与一个按钮文案。 */
  function applyRationaleState(collapsed) {
    const card = document.getElementById('planRationaleCard');
    const body = document.getElementById('rationaleBody');
    const toggle = document.getElementById('rationaleToggle');
    const label = document.getElementById('rationaleToggleLabel');
    if (!card || !body || !toggle) return;

    body.hidden = collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    card.classList.toggle('is-collapsed', collapsed);

    if (label) {
      // 同时改 data-i18n：否则切语言时 updateI18n() 会把标签改回相反的那一个
      const key = collapsed ? 'plan_rationale_expand' : 'plan_rationale_collapse';
      label.setAttribute('data-i18n', key);
      label.textContent = t(key, collapsed ? '展开' : '收起');
    }
  }

  function initRationaleToggle() {
    const toggle = document.getElementById('rationaleToggle');
    if (!toggle) return;

    applyRationaleState(readRationaleCollapsed());

    toggle.addEventListener('click', () => {
      const body = document.getElementById('rationaleBody');
      const next = !(body && body.hidden);
      applyRationaleState(next);
      writeRationaleCollapsed(next);
    });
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
        ? t('plan_rationale_from_genetic',
            '当前参数来自 {time} 的基因优化（命中 {count} 条规则），尚未因练后反馈微调。',
            { time: generated, count: rules })
        : t('plan_rationale_from_generated',
            '当前参数来自 {time} 的计划生成，尚未因练后反馈微调。',
            { time: generated });
      return;
    }

    const signals = (fineTune.signals || []).length
      ? t('plan_signals_paren', '（{signals}）', { signals: joinList(fineTune.signals) })
      : '';
    const changes = joinList((fineTune.changes || [])
      .map(item => `${item.label} ${item.from_display}→${item.to_display}`));

    el.innerHTML = `${t('plan_fine_tune_label', '最后微调：')}<strong>${escapeHtml(formatRelativeTime(fineTune.at))}</strong>`
      + t('plan_fine_tune_reason_label', ' · 原因：')
      + `<strong>${t('plan_origin_feedback', '练后反馈')}</strong>`
      + (fineTune.week_num
          ? t('plan_week_paren', '（第 {week} 周）', { week: escapeHtml(String(fineTune.week_num)) })
          : '')
      + escapeHtml(signals)
      + (changes
          ? `<br><span style="font-size: 0.875rem;">${t('plan_changes_inline', '本次改动：')}${escapeHtml(changes)}</span>`
          : '');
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
        ${escapeHtml(originLabel(origin))} · ${t('plan_rules_hit', '命中 {count} 条', { count })} · ${escapeHtml(when)}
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
    container.innerHTML = `<strong>${t('plan_signals_title', '调整依据：')}</strong>${escapeHtml(signals.join(' · '))}`;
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
      ? t('plan_days_value', '{count} 天', { count: genetic.rest_days_per_week }) : '—');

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
    container.innerHTML = `<strong>${t('plan_changes_title', '参数变化：')}</strong>` + changes.map(item => `
      <div>${escapeHtml(item.label)}${t('plan_colon', '：')}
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
        text: `${t('plan_alert_halt', '根据当前反馈/基因风险，建议暂停加量并优先恢复')}`
      });
    }

    if (safety.requires_medical_clearance) {
      const reasons = (safety.medical_notes || [])
        .filter(note => note && note.required)
        .map(note => note.reason)
        .filter(Boolean);
      alerts.push({
        color: '#f87171',
        text: `${t('plan_alert_medical_required', '需要先完成医学评估再训练')}`
          + (reasons.length ? `${t('plan_colon', '：')}${joinSentences(reasons)}` : '')
      });
    } else if ((safety.medical_notes || []).length) {
      const note = safety.medical_notes[0] || {};
      alerts.push({
        color: '#fbbf24',
        text: `${note.reason || t('plan_alert_medical_optional', '建议进行一次心脏/关节评估')}`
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
      blocks.push(`<div><strong>${t('plan_restrictions_label', '训练限制：')}</strong>${
        joinList(restrictions.map(item => escapeHtml(item)))
      }</div>`);
    }

    if ((safety.notes || []).length) {
      blocks.push(`<div><strong>${t('plan_notes_label', '调整说明：')}</strong>${
        joinSentences(safety.notes.map(note => escapeHtml(note)))
      }</div>`);
    }

    const recovery = (safety.recovery_techniques || [])
      .map(item => item.label || item.code || item);
    if (recovery.length) {
      blocks.push(`<div><strong>${t('plan_recovery_label', '恢复手段：')}</strong>${joinList(recovery.map(item => escapeHtml(item)))}</div>`);
    }

    // 命中的规则摘要（完整原因与证据见基因页）
    const science = optimization.science || [];
    if (science.length) {
      const items = science.slice(0, 6).map(item => {
        const where = item.gene
          ? `${escapeHtml(item.gene)}${item.rsid ? ` (${escapeHtml(item.rsid)})` : ''}`
          : t('plan_where_feedback', '训练反馈');
        const evidence = item.evidence_strength
          ? t('plan_evidence_suffix', '，证据 {strength}', { strength: escapeHtml(item.evidence_strength) })
          : '';
        const effects = joinList((item.effects || []).map(effect => effect.effect).filter(Boolean));
        return `<li><strong>${escapeHtml(item.rule_name || item.rule_id)}</strong>`
          + `［${escapeHtml(item.layer_label || '')}］${where}${evidence}`
          + `${effects ? `${t('plan_colon', '：')}${escapeHtml(effects)}` : ''}</li>`;
      });
      blocks.push(`<div><strong>${t('plan_rules_title', '命中的规则：')}</strong>
        <ul style="margin: 0.25rem 0 0 1rem; padding: 0;">${items.join('')}</ul>
        ${science.length > 6 ? `<div style="font-size: 0.8rem;">${t('plan_rules_more', '（其余 {count} 条见基因页）', { count: science.length - 6 })}</div>` : ''}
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
      parts.push(t('plan_meta_rules_version', '规则库 v{version}', { version: escapeHtml(optimization.rules_version) }));
    }
    const ruleCount = (optimization.scienceCount
      || (optimization.science || []).length);
    if (ruleCount) {
      parts.push(t('plan_meta_rules_hit', '命中 {count} 条规则', { count: ruleCount }));
    }
    const blocked = ((optimization.quality_gate || {}).blocked || []);
    if (blocked.length) {
      parts.push(t('plan_meta_blocked', '{count} 个位点因质量/方向问题未参与决策', { count: blocked.length }));
    }
    if ((optimization.conflicts || []).length) {
      parts.push(t('plan_meta_conflicts', '{count} 处占比覆盖', { count: optimization.conflicts.length }));
    }
    if ((optimization.clamps_applied || []).length) {
      parts.push(t('plan_meta_clamps', '{count} 项被安全边界夹紧', { count: optimization.clamps_applied.length }));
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
    statusEl.textContent = t('plan_adjusting', '正在根据本周反馈调整…');

    try {
      const response = await window.apiClient.request(
        `/training/plans/${currentPlan.id}/apply-adjustment`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      const result = response?.data || response || {};

      if (result.applied === false) {
        statusEl.textContent = result.reason || t('plan_no_feedback', '本周没有可用的训练反馈');
        return;
      }

      const before = result.previous_parameters?.intensity_modifier;
      const after = result.new_parameters?.intensity_modifier;
      statusEl.textContent = t(
        'plan_applied',
        '已应用：强度 {before} → {after}',
        { before: Number(before).toFixed(2), after: Number(after).toFixed(2) }
      ) + (result.halt_recommended ? t('plan_halt_suffix', '（建议暂停加量）') : '');

      await loadPlan();
    } catch (error) {
      console.error('Failed to apply adjustment:', error);
      statusEl.textContent = t('plan_adjust_failed', '调整失败，请稍后重试');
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
    const weekDayKeys = [
      'plan_weekday_sun', 'plan_weekday_mon', 'plan_weekday_tue', 'plan_weekday_wed',
      'plan_weekday_thu', 'plan_weekday_fri', 'plan_weekday_sat',
    ];
    const weekDayFallbacks = ['日', '一', '二', '三', '四', '五', '六'];
    weekDayKeys.forEach((key, index) => {
      const dayHeader = document.createElement('div');
      dayHeader.style.cssText = 'padding: 0.5rem; text-align: center; font-weight: 500; color: var(--muted);';
      dayHeader.textContent = t(key, weekDayFallbacks[index]);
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
            <span style="color: ${statusColor}; font-weight: 500;">${statusLabel(s.status)}</span>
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
      <option value="">${t('select_session', '选择训练...')}</option>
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

    activeSessionId = sessionId;

    // 切换到详细安排tab
    switchTab('details');

    // 更新选择器
    elements.sessionSelector.value = sessionId;

    // 渲染详情
    renderSessionDetail(session);
  }

  /**
   * 渲染训练详情
   *
   * 单独抽出来是为了让语言切换能就地重渲染（不抢走用户当前所在的 tab）。
   */
  function renderSessionDetail(session) {
    if (!session) return;

    elements.sessionDetail.innerHTML = `
      <div style="margin-bottom: 1.5rem;">
        <h3>${session.type}</h3>
        <span style="padding: 0.25rem 0.75rem; background: var(--accent-dim); color: var(--accent); border-radius: 4px; font-size: 0.875rem;">${statusLabel(session.status)}</span>
      </div>
      <div style="margin-bottom: 1.5rem;">
        <p class="session-date-row">
          <strong>${t('plan_field_date', '日期:')}</strong>
          ${session.status === 'pending'
            ? `<input type="date" id="sessionDateInput" class="schedule-date" value="${session.date}">
               <button type="button" id="rescheduleSessionBtn" class="sketch-btn">${t('plan_reschedule_btn', '改期')}</button>
               <span id="sessionDateStatus" class="schedule-panel__status" role="status"></span>`
            : `<span>${session.date}</span>`}
        </p>
        <p><strong>${t('plan_field_duration', '时长:')}</strong> ${t('plan_minutes', '{count} 分钟', { count: session.duration ?? 60 })}</p>
        <p><strong>${t('plan_field_targets', '目标部位:')}</strong> ${targetMuscleText(session)}</p>
      </div>
      <div style="margin-bottom: 1.5rem;">
        <h4>${t('plan_exercise_list', '动作列表')}</h4>
        ${session.exercises.map(ex => `
          <div style="padding: 0.75rem; margin-bottom: 0.5rem; border: 1px solid var(--border); border-radius: 4px;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <strong>${ex.name}</strong>
              <div style="color: var(--muted); font-size: 0.875rem;">
                ${t('plan_sets_reps', '{sets} 组 × {reps} 次', { sets: ex.sets, reps: ex.reps })}
                ${ex.weight ? ` · ${ex.weight}kg` : ''}
              </div>
            </div>
          </div>
        `).join('')}
      </div>
      ${session.status === 'pending' ? `
        <a href="training-active.html?session=${session.id}" class="sketch-btn" style="display: block; text-align: center; text-decoration: none; padding: 1rem; margin-top: 1rem;">${t('plan_start_session', '开始训练')}</a>
      ` : ''}
    `;

    // 未完成的训练可以改期（已完成的由后端拒绝：那是历史记录）
    const rescheduleBtn = elements.sessionDetail.querySelector('#rescheduleSessionBtn');
    if (rescheduleBtn) {
      rescheduleBtn.addEventListener('click', () => rescheduleSession(session));
    }
  }

  /**
   * 单次改期：`PATCH /training/sessions/<id>`，只发 `session_date`。
   *
   * 改成功后重新拉一遍会话列表（日历、进度、下拉框都按日期排序，不能只改内存里的
   * 那一条就完事），失败则把后端的话原样显示 —— "已完成的训练不能改期"这类提示
   * 必须让用户看见，否则会以为按钮坏了。
   */
  async function rescheduleSession(session) {
    const input = elements.sessionDetail.querySelector('#sessionDateInput');
    const status = elements.sessionDetail.querySelector('#sessionDateStatus');
    if (!input || !session) return;

    const newDate = input.value;
    if (!newDate || newDate === session.date) {
      if (status) status.textContent = t('plan_schedule_nothing', '没有需要改的地方');
      return;
    }

    if (status) status.textContent = t('plan_schedule_saving', '保存中…');
    try {
      await window.apiClient.request(`/training/sessions/${session.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ session_date: newDate }),
      });

      const sessionsResponse = await window.apiClient.getTrainingSessions(currentPlan.id);
      sessions = sessionsResponse?.data || sessionsResponse || [];
      renderPlan();

      // renderPlan 会重画详情区，重新选中刚改的那一次
      const updated = sessions.find((row) => row.id === session.id);
      if (updated) {
        elements.sessionSelector.value = updated.id;
        renderSessionDetail(updated);
      }
      const freshStatus = elements.sessionDetail.querySelector('#sessionDateStatus');
      if (freshStatus) freshStatus.textContent = t('plan_reschedule_done', '已改期');
    } catch (error) {
      console.error('Failed to reschedule session:', error);
      if (status) {
        status.textContent = error?.message || t('plan_reschedule_failed', '改期失败，请稍后重试');
      }
    }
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
    // 训练安排（改期）：开始日期 / 每周训练日
    if (elements.saveScheduleBtn) {
      elements.saveScheduleBtn.addEventListener('click', saveSchedule);
    }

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

    if (elements.loadErrorRetryBtn) {
      elements.loadErrorRetryBtn.addEventListener('click', () => window.location.reload());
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

    // 语言切换：计划选择器 / 状态卡 / 日历 / 进度 / 优化卡片 / 训练详情 全部重渲染
    // （已加载的数据不变，只重画文案）
    // ⚠️ 必须在计划加载完之后才能 renderPlan()：script.js 的 setLanguage() 在 DOMContentLoaded
    // 阶段就会派发 languageChanged，那时 loadPlan() 还没返回（currentPlan 仍是 null）。
    document.addEventListener('languageChanged', () => {
      updatePlanSelector();
      if (currentPlan) renderPlan();
      // 折叠按钮的文案（收起/展开）也要跟着语言走
      applyRationaleState(readRationaleCollapsed());
      const session = activeSessionId ? sessions.find(s => s.id === activeSessionId) : null;
      if (session) {
        elements.sessionSelector.value = session.id;
        renderSessionDetail(session);
      }
    });
  }

  /**
   * 更新计划选择器
   */
  function updatePlanSelector() {
    if (!elements.currentPlanName || !currentPlan) return;

    // 更新当前计划名称
    const planLabel = t(
      'plan_current_label',
      '{goal} - 第{week}周',
      { goal: goalLabel(currentPlan.goal), week: currentPlan.current_week }
    );
    elements.currentPlanName.textContent = planLabel;

    // 渲染下拉菜单
    if (elements.planDropdown && allPlans.length > 0) {
      elements.planDropdown.innerHTML = allPlans.map(plan => {
        const isCurrentPlan = plan.id === currentPlan.id;

        // 根据状态显示不同的标签和按钮
        let statusText = statusLabel('active');
        let statusClass = 'active';
        let actionButton = '';

        if (plan.status === 'completed') {
          statusText = statusLabel('completed');
          statusClass = 'completed';
          actionButton = `<button class="delete-plan-btn" data-plan-id="${plan.id}" title="${t('plan_delete', '删除计划')}"></button>`;
        } else if (plan.status === 'paused') {
          statusText = statusLabel('paused');
          statusClass = 'paused';
          actionButton = `
            <button class="switch-plan-btn" data-plan-id="${plan.id}" title="${t('plan_switch_hint', '切换到此计划')}">${t('plan_switch', '切换计划')}</button>
            <button class="delete-plan-btn" data-plan-id="${plan.id}" title="${t('plan_delete', '删除计划')}"></button>
          `;
        } else if (plan.status === 'pending') {
          statusText = statusLabel('pending');
          statusClass = 'pending';
          actionButton = `<button class="switch-plan-btn" data-plan-id="${plan.id}" title="${t('plan_switch_hint', '切换到此计划')}">${t('plan_switch', '切换计划')}</button>`;
        } else if (plan.status === 'cancelled') {
          statusText = statusLabel('cancelled');
          statusClass = 'cancelled';
          actionButton = `<button class="delete-plan-btn" data-plan-id="${plan.id}" title="${t('plan_delete', '删除计划')}"></button>`;
        }

        return `
          <div class="plan-dropdown-item ${isCurrentPlan ? 'active' : ''}" data-plan-id="${plan.id}">
            <div class="plan-dropdown-item-title">
              <span>${goalLabel(plan.goal)}</span>
              <span class="plan-status-badge ${statusClass}">${statusText}</span>
              ${isCurrentPlan ? '<span style="color: var(--accent);">✓</span>' : ''}
            </div>
            <div class="plan-dropdown-item-meta">
              <span>${t('plan_week_label', '第 {week}/{total} 周', { week: plan.current_week, total: plan.duration_weeks })}</span>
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
      alert(t('plan_switch_failed', '切换计划失败，请重试'));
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

        alert(t('plan_switched', '计划已切换'));
      } else {
        alert(t('plan_switch_failed_reason', '切换失败：{reason}', {
          reason: response.error?.message || t('plan_unknown_error', '未知错误'),
        }));
      }
    } catch (error) {
      console.error('Failed to activate plan:', error);
      alert(t('plan_switch_failed', '切换计划失败，请重试'));
    }
  }

  /**
   * 删除计划
   */
  async function deletePlan(planId) {
    const plan = allPlans.find(p => p.id === planId);
    if (!plan) return;

    // 确认删除
    if (!confirm(t('plan_delete_confirm', '确定要删除计划"{goal}"吗？此操作无法撤销。', { goal: goalLabel(plan.goal) }))) {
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

      alert(t('plan_deleted', '计划已删除'));
    } catch (error) {
      console.error('Failed to delete plan:', error);
      alert(t('plan_delete_failed', '删除失败，请重试'));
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
      // reset() 会回到 HTML 里写死的默认值（中级/3 天）→ 再用资料覆盖一次
      prefillPlanFormFromProfile();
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
   * 用「我的 → 个人资料」里的水平/目标**预填**创建计划弹窗。
   *
   * 这是"资料必须影响计划"的最小落地：以前训练水平每次都要在弹窗里重选，
   * 用户填过的资料对生成没有任何作用。⚠️ 只预填、不锁定 —— 用户仍可针对
   * 这一份计划改选（比如这次只想练减脂），所以是"默认值"而不是"强制值"。
   */
  const PROFILE_LEVEL_TO_PLAN = { beginner: '初级', intermediate: '中级', advanced: '高级' };
  const PLAN_GOALS = new Set(['增肌', '减脂', '力量']);

  async function prefillPlanFormFromProfile() {
    try {
      const response = await window.apiClient.request('/profiles/');
      const profile = response?.data || response;
      if (!profile || !profile.exists) return;

      const level = PROFILE_LEVEL_TO_PLAN[profile.fitness_level];
      const levelSelect = document.getElementById('planLevel');
      if (level && levelSelect) levelSelect.value = level;

      const goal = (profile.current_goals || []).find((item) => PLAN_GOALS.has(item));
      const goalSelect = document.getElementById('planGoal');
      if (goal && goalSelect) goalSelect.value = goal;
    } catch (error) {
      // 资料读不到不能挡住创建计划：这只是个便利默认值
      console.warn('读取个人资料失败（跳过预填）:', error);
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
      alert(t('plan_goal_required', '请选择训练目标'));
      return;
    }

    try {
      // 显示加载状态
      const submitBtn = document.getElementById('submitPlanBtn');
      const originalText = submitBtn.textContent;
      submitBtn.textContent = t('plan_creating', '创建中...');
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

      alert(t('plan_created', '训练计划创建成功！'));
    } catch (error) {
      console.error('Failed to create plan:', error);
      alert(t('plan_create_failed', '创建计划失败：{reason}', {
        reason: error.message || t('plan_unknown_error', '未知错误'),
      }));

      // 恢复按钮状态
      const submitBtn = document.getElementById('submitPlanBtn');
      submitBtn.textContent = t('plan_create', '创建计划');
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
