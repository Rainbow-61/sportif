/**
 * Training Feedback App
 * 训练反馈页面逻辑（2026-10-10 接线到后端）
 *
 * 修复前的状态：本文件只把反馈写进 localStorage（代码里写着 TODO），从不调用后端 →
 *   · `training_feedback` 永远 0 行；
 *   · 而 `submit_feedback()` 是当时唯一会把 session.completed 置 1 的地方，于是会话永远"未完成"；
 *   · 周度反馈聚合永远为空，基因→计划的反馈层（Layer 4）拿不到任何输入。
 *
 * 现在的契约：
 *   · 量表统一 0-10（fatigue/soreness/pain），completion_rate 0-100 —— 与
 *     `safety_check_service.validate_feedback_data()` 一致；
 *   · 提交 → `POST /training/sessions/<id>/feedback`（顺带带 duration_minutes）；
 *   · 跳过 → 也要保证"训练完成"（调用 PATCH 写 completed + 时长），因为用户明确要求
 *     "跳过反馈也算训练完成"；
 *   · 提交失败不静默：保留草稿并给出可见错误，不再 alert 成功。
 */

(function() {
  'use strict';

  /**
   * 页面文案：优先走 script.js 的全局 t()（页面词典 i18n/training-feedback.js → 公共词典）。
   *
   * 本文件在脚本单测里加载时没有 script.js，所以第二个参数是**内联中文兜底**
   * （与词典 zh 一字不差，tests/page-integrity.test.mjs 守住），拿不到全局 t() 时
   * 按 {占位符} 自行插值，界面仍是可读中文而不是裸 key。
   */
  function t(key, fallback, params) {
    const values = params || {};
    if (typeof window.t === 'function') {
      return window.t(key, values);
    }
    return String(fallback == null ? key : fallback).replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match);
  }

  // 量表：与后端 validate_feedback_data 一致（0-10）
  const SCALE_MIN = 0;
  const SCALE_MAX = 10;

  // 状态
  let sessionData = null;
  let sessionId = null;
  let feedbackData = {
    fatigue: null,
    soreness: null,
    painPresence: false,
    painLevel: null,
    painLocations: [],
    completionRate: null,
    notes: ''
  };

  // DOM元素
  const elements = {
    sessionType: document.getElementById('sessionType'),
    sessionDuration: document.getElementById('sessionDuration'),
    sessionExercises: document.getElementById('sessionExercises'),
    fatigueRating: document.getElementById('fatigueRating'),
    sorenessRating: document.getElementById('sorenessRating'),
    painPresence: document.getElementById('painPresence'),
    painDetails: document.getElementById('painDetails'),
    painLevel: document.getElementById('painLevel'),
    painLocations: document.getElementById('painLocations'),
    completionRate: document.getElementById('completionRate'),
    completionRateHint: document.getElementById('completionRateHint'),
    notesTextarea: document.getElementById('notesTextarea'),
    skipBtn: document.getElementById('skipBtn'),
    submitBtn: document.getElementById('submitBtn')
  };

  /**
   * 渲染 0-10 量表按钮（HTML 里不再手写按钮，避免与后端量表漂移）
   */
  function renderRatingScale(container, { min = SCALE_MIN, max = SCALE_MAX } = {}) {
    if (!container) return;
    const buttons = [];
    for (let value = min; value <= max; value += 1) {
      buttons.push(`<button class="rating-btn" type="button" data-value="${value}">${value}</button>`);
    }
    container.innerHTML = buttons.join('');
  }

  /**
   * 初始化
   */
  function init() {
    console.log('📝 Training Feedback App initialized');

    renderRatingScale(elements.fatigueRating);
    renderRatingScale(elements.sorenessRating);

    // 会话 ID：优先 URL（?session=...），回退 localStorage
    const params = new URLSearchParams(window.location.search);
    sessionId = params.get('session');

    const savedData = localStorage.getItem('lastTrainingSession');
    if (savedData) {
      try {
        sessionData = JSON.parse(savedData);
      } catch (error) {
        console.warn('训练数据解析失败:', error);
      }
    }

    if (!sessionId && sessionData && sessionData.sessionId) {
      sessionId = sessionData.sessionId;
    }

    if (!sessionId) {
      alert(t('feedback_session_missing', '未找到训练会话，返回训练计划页'));
      window.location.href = 'training-plan.html';
      return;
    }

    renderSessionSummary();
    prefillCompletionRate();
    setupEventListeners();
  }

  /**
   * 渲染训练总结
   */
  function renderSessionSummary() {
    if (!sessionData) {
      elements.sessionType.textContent = t('training_title', '训练');
      elements.sessionDuration.textContent = '-';
      elements.sessionExercises.textContent = '-';
      return;
    }

    const exercises = sessionData.exercises || [];
    elements.sessionType.textContent = exercises[0]?.target_muscles?.[0] || t('training_title', '训练');
    elements.sessionDuration.textContent = t('feedback_duration_minutes', '{minutes} 分钟', {
      minutes: sessionData.duration_minutes || sessionData.duration || 0,
    });

    const completedExercises = exercises.filter(ex =>
      ex.completedSets && ex.completedSets.length > 0
    ).length;
    elements.sessionExercises.textContent = `${completedExercises} / ${exercises.length}`;
  }

  /**
   * 统计"已完成组数 / 总组数"
   */
  function completionCounts() {
    const exercises = (sessionData && sessionData.exercises) || [];
    let totalSets = 0;
    let completedSets = 0;
    exercises.forEach(ex => {
      totalSets += Number(ex.sets) || 0;
      completedSets += (ex.completedSets || []).length;
    });
    return { totalSets, completedSets };
  }

  /**
   * 渲染完成率下方的说明（只改文案，不动用户填的数值；语言切换时也重跑）
   */
  function renderCompletionHint() {
    if (!elements.completionRateHint) return;
    const { totalSets, completedSets } = completionCounts();
    elements.completionRateHint.textContent = totalSets > 0
      ? t('feedback_completion_hint_auto', '按已完成组数自动估算（{completed}/{total} 组）', {
        completed: completedSets,
        total: totalSets,
      })
      : t('feedback_completion_hint_manual', '按实际完成情况填写');
  }

  /**
   * 按"已完成组数 / 总组数"预估完成率并预填（用户可改）
   */
  function prefillCompletionRate() {
    if (!elements.completionRate) return;

    const { totalSets, completedSets } = completionCounts();

    if (totalSets > 0) {
      const rate = Math.max(0, Math.min(100, Math.round((completedSets / totalSets) * 100)));
      elements.completionRate.value = String(rate);
    }
    renderCompletionHint();

    feedbackData.completionRate = Number(elements.completionRate.value);
  }

  /**
   * 设置评分按钮
   */
  function setupRatingButtons(container, callback) {
    if (!container) return;
    const buttons = container.querySelectorAll('.rating-btn');
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        buttons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        if (callback) {
          callback(btn.dataset.value);
        }
      });
    });
  }

  /**
   * 添加疼痛部位
   */
  function addPainLocation(location) {
    if (feedbackData.painLocations.includes(location)) {
      return;
    }

    feedbackData.painLocations.push(location);
    renderPainLocations();
  }

  /**
   * 移除疼痛部位
   */
  function removePainLocation(location) {
    feedbackData.painLocations = feedbackData.painLocations.filter(l => l !== location);
    renderPainLocations();
  }

  /**
   * 渲染疼痛部位
   */
  function renderPainLocations() {
    elements.painLocations.innerHTML = feedbackData.painLocations.map(loc => `
      <div class="pain-chip">
        <span>${loc}</span>
        <span class="pain-chip-remove" onclick="window.removePainLocation('${loc}')">×</span>
      </div>
    `).join('');
  }

  // 暴露给全局
  window.removePainLocation = removePainLocation;

  /**
   * 验证反馈数据
   */
  function validateFeedback() {
    if (feedbackData.fatigue === null) {
      alert(t('feedback_require_fatigue', '请选择疲劳度（0-10）'));
      return false;
    }

    if (feedbackData.soreness === null) {
      alert(t('feedback_require_soreness', '请选择肌肉酸痛程度（0-10）'));
      return false;
    }

    if (feedbackData.painPresence && feedbackData.painLevel === null) {
      alert(t('feedback_require_pain_level', '请选择疼痛程度'));
      return false;
    }

    const rate = Number(elements.completionRate && elements.completionRate.value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      alert(t('feedback_require_completion', '完成率请填写 0-100 之间的数字'));
      return false;
    }
    feedbackData.completionRate = rate;

    return true;
  }

  /**
   * 组装提交给后端的反馈（字段与 validate_feedback_data 对齐）
   */
  function buildFeedbackPayload() {
    return {
      fatigue_level: feedbackData.fatigue,
      soreness_level: feedbackData.soreness,
      pain_presence: Boolean(feedbackData.painPresence),
      pain_level: feedbackData.painPresence ? feedbackData.painLevel : 0,
      pain_location: feedbackData.painLocations.join('、') || null,
      completion_rate: feedbackData.completionRate,
      subjective_feedback: feedbackData.notes || null,
      duration_minutes: (sessionData && (sessionData.duration_minutes || sessionData.duration)) || null,
      feedback_regions: feedbackData.painLocations,
    };
  }

  /**
   * 提交反馈
   */
  async function submitFeedback() {
    if (!validateFeedback()) {
      return;
    }

    feedbackData.notes = elements.notesTextarea.value.trim();
    const payload = buildFeedbackPayload();

    elements.submitBtn.disabled = true;
    elements.submitBtn.textContent = t('feedback_submitting', '提交中…');

    try {
      const response = await window.apiClient.submitSessionFeedback(sessionId, payload);
      const data = (response && response.data) || {};

      // 保留草稿一份（便于排查），主数据以服务端为准
      localStorage.setItem('lastTrainingFeedback', JSON.stringify({
        sessionId,
        feedback: payload,
        submittedAt: new Date().toISOString(),
      }));
      localStorage.removeItem('lastTrainingSession');

      // 带 {message} 的兜底用模板字符串：里面的 \n 必须是真换行才能与词典 zh 一致
      if (data.warnings) {
        alert(t('feedback_submitted_warning', `已提交。\n\n⚠️ {warnings}`, { warnings: data.warnings }));
      } else {
        alert(t('feedback_submitted', '反馈已提交，计划会在你点击"根据本周反馈调整计划"后更新。'));
      }

      window.location.href = 'training-plan.html';
    } catch (error) {
      console.error('反馈提交失败:', error);
      // 不静默、不跳转：保留草稿，用户可以重试
      const reason = error.message || t('feedback_unknown_error', '未知错误');
      alert(t('feedback_submit_failed', `反馈提交失败：{message}\n已保留在本地，可稍后重试。`, { message: reason }));
    } finally {
      elements.submitBtn.disabled = false;
      elements.submitBtn.textContent = t('feedback_submit', '提交反馈');
    }
  }

  /**
   * 跳过反馈：用户要求"跳过也算训练完成"
   *
   * 结束训练时 `training-active.html` 已经写过一次完成状态；这里再幂等地补一次，
   * 覆盖两种情况：① 那次写入失败；② 用户直接打开反馈页。
   */
  async function markSessionCompleted() {
    if (!sessionId) return;
    const duration = (sessionData && (sessionData.duration_minutes || sessionData.duration)) || null;
    try {
      await window.apiClient.completeTrainingSession(sessionId, {
        completed: true,
        duration_minutes: duration,
        exercises: sessionData ? sessionData.exercises : undefined,
      });
    } catch (error) {
      console.error('补写训练完成状态失败:', error);
    }
  }

  async function skipFeedback() {
    if (!confirm(t('feedback_skip_confirm', '确定跳过反馈吗？反馈有助于优化你的训练计划。'))) {
      return;
    }

    elements.skipBtn.disabled = true;
    elements.skipBtn.textContent = t('feedback_processing', '处理中…');
    await markSessionCompleted();
    localStorage.removeItem('lastTrainingSession');
    window.location.href = 'training-plan.html';
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    // 疲劳度评分（0-10）
    setupRatingButtons(elements.fatigueRating, (value) => {
      feedbackData.fatigue = parseInt(value, 10);
    });

    // 酸痛度评分（0-10）
    setupRatingButtons(elements.sorenessRating, (value) => {
      feedbackData.soreness = parseInt(value, 10);
    });

    // 疼痛存在
    setupRatingButtons(elements.painPresence, (value) => {
      feedbackData.painPresence = value === 'yes';
      elements.painDetails.style.display = value === 'yes' ? 'block' : 'none';

      if (value === 'no') {
        feedbackData.painLevel = null;
        feedbackData.painLocations = [];
        renderPainLocations();
      }
    });

    // 疼痛程度（1-10，HTML 已内置 10 个按钮）
    setupRatingButtons(elements.painLevel, (value) => {
      feedbackData.painLevel = parseInt(value, 10);
    });

    if (elements.completionRate) {
      elements.completionRate.addEventListener('input', () => {
        feedbackData.completionRate = Number(elements.completionRate.value);
      });
    }

    // 身体地图点击
    document.querySelectorAll('.body-silhouette').forEach(silhouette => {
      silhouette.addEventListener('click', () => {
        const side = silhouette.dataset.side;
        const sideName = side === 'front'
          ? t('feedback_front', '正面')
          : t('feedback_back', '背面');
        // 兜底用模板字符串：\n 必须是真换行才能与词典 zh 一致
        const location = prompt(t('feedback_prompt_region',
          `请输入疼痛部位（{side}）：\n例如：左肩、右膝、下背部`, { side: sideName }));

        if (location && location.trim()) {
          addPainLocation(location.trim());
        }
      });
    });

    // 提交按钮
    if (elements.submitBtn) {
      elements.submitBtn.addEventListener('click', submitFeedback);
    }

    // 跳过按钮
    if (elements.skipBtn) {
      elements.skipBtn.addEventListener('click', skipFeedback);
    }
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 语言切换：训练总结与完成率说明是由 JS 拼的，需要重渲染
  // （只更新文案，不覆盖用户已经改过的完成率数值）
  document.addEventListener('languageChanged', () => {
    renderSessionSummary();
    renderCompletionHint();
  });

})();
