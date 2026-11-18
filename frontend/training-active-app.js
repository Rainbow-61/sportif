/**
 * Training Active App
 * 训练执行页面逻辑
 */

(function() {
  'use strict';

  /**
   * 页面文案：优先走 script.js 的全局 t()（页面词典 i18n/training-active.js → 公共词典）。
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

  // 状态
  let currentSession = null;
  let currentExerciseIndex = 0;
  let currentSet = 0;
  let sessionStartTime = null;
  let restTimer = null;
  let restStartTime = null;
  let restDuration = 90; // 默认90秒
  let sessionTimerInterval = null;

  // ── 处方类型（strength / cardio / mobility）────────────────────────────────
  //
  // 后端从 `ExerciseLibrary.category` 算 `modality` 写进会话的每个动作（2026-10-17）。
  // 老计划的会话里**没有**这个字段，所以还要按动作名兜底 —— 否则一条"跑步 4组×10次"
  // 会继续被渲染成力量动作。判据只影响"怎么记成绩"，不影响任何训练数值。
  const CARDIO_EXERCISE_NAMES = new Set([
    '跑步', '快走', '骑行', '跳绳', '游泳', '椭圆机', '动感单车', '划船机', '爬楼机', '开合跳',
  ]);

  function modalityOf(exercise) {
    const declared = exercise && exercise.modality;
    if (declared === 'cardio' || declared === 'mobility' || declared === 'strength') {
      return declared;
    }
    // 兼容老数据：`sets/reps` 都没有 + 名字在名单里 → 有氧
    if (exercise && !exercise.sets && !exercise.reps) {
      return CARDIO_EXERCISE_NAMES.has(exercise.name) ? 'cardio' : 'strength';
    }
    return CARDIO_EXERCISE_NAMES.has(exercise && exercise.name) ? 'cardio' : 'strength';
  }

  /** 有氧 / 活动度都是"一段"，没有组数。 */
  function isDurationBased(exercise) {
    const modality = modalityOf(exercise);
    return modality === 'cardio' || modality === 'mobility';
  }

  /** 这个动作算几"段"：力量 = 组数，有氧/活动度 = 1。进度条与完成判断都靠它。 */
  function plannedBlocks(exercise) {
    if (!exercise) return 1;
    if (isDurationBased(exercise)) return 1;
    return Number(exercise.sets) > 0 ? Number(exercise.sets) : 1;
  }

  /** 把处方类型写到容器上：CSS 用它切换"显示组×次还是显示时长/距离"。 */
  function applyModality(exercise) {
    if (elements.container) elements.container.dataset.modality = modalityOf(exercise);

    // 按钮文案跟着处方走：有氧做完一次就是做完了，没有"本组"可谈
    if (elements.completeBtn) {
      elements.completeBtn.textContent = isDurationBased(exercise)
        ? t('active_complete_block', '完成本次')
        : t('active_complete_set', '完成本组');
    }
  }

  // DOM元素
  const elements = {
    overallProgress: document.getElementById('overallProgress'),
    exerciseProgress: document.getElementById('exerciseProgress'),
    setProgress: document.getElementById('setProgress'),
    sessionTimer: document.getElementById('sessionTimer'),
    totalTimer: document.getElementById('totalTimer'),
    exerciseGif: document.getElementById('exerciseGif'),
    exerciseName: document.getElementById('exerciseName'),
    exerciseSpecs: document.getElementById('exerciseSpecs'),
    exerciseModality: document.getElementById('exerciseModality'),
    targetMuscles: document.getElementById('targetMuscles'),
    container: document.querySelector('.training-container'),
    restTimer: document.getElementById('restTimer'),
    restDisplay: document.getElementById('restDisplay'),
    restProgress: document.getElementById('restProgress'),
    dataInput: document.getElementById('dataInput'),
    actualReps: document.getElementById('actualReps'),
    actualWeight: document.getElementById('actualWeight'),
    actualDuration: document.getElementById('actualDuration'),
    actualDistance: document.getElementById('actualDistance'),
    zoneHint: document.getElementById('zoneHint'),
    rpeSlider: document.getElementById('rpeSlider'),
    rpeValue: document.getElementById('rpeValue'),
    painLevel: document.getElementById('painLevel'),
    painValue: document.getElementById('painValue'),
    skipBtn: document.getElementById('skipBtn'),
    completeBtn: document.getElementById('completeBtn'),
    endBtn: document.getElementById('endBtn')
  };

  /**
   * 初始化
   */
  function init() {
    console.log('🏋️ Training Active App initialized');

    // 从URL获取session ID
    const urlParams = new URLSearchParams(window.location.search);
    const sessionId = urlParams.get('session');

    if (!sessionId) {
      alert(t('active_session_missing', '未找到训练会话'));
      window.location.href = 'training-plan.html';
      return;
    }

    loadSession(sessionId);
    setupEventListeners();
    startSessionTimer();
  }

  /**
   * 加载训练会话
   */
  async function loadSession(sessionId) {
    try {
      // 从API加载训练会话
      const response = await window.apiClient.getTrainingSession(sessionId);
      currentSession = response.data || response; // 兼容两种格式
      sessionStartTime = new Date();

      console.log('Loaded session:', currentSession); // 调试日志

      if (!currentSession || !currentSession.exercises || currentSession.exercises.length === 0) {
        console.error('Invalid session data:', currentSession);
        alert(t('active_session_invalid', '训练会话数据错误'));
        window.location.href = 'training-plan.html';
        return;
      }

      renderCurrentExercise();
    } catch (error) {
      console.error('Failed to load session:', error);
      // ⚠️ 绝不回退到 mock 会话：那会让用户照着假处方训练，
      // 而练后反馈会真实写回计划参数（training_adjustment_logs + 重排未来会话）。
      alert(t('active_session_load_failed', '训练数据加载失败，请返回计划页重试'));
      window.location.href = 'training-plan.html';
    }
  }

  /**
   * 渲染"进度 + 动作信息 + 目标肌群"（全部由 JS 拼出的文案）。
   *
   * 单独抽出来是为了语言切换：这些文案带运行时数字/数据，HTML 里的 data-i18n 只负责
   * 首屏骨架（`*_sample` 静态兜底），真实值只能在这里渲染，切语言时必须重跑一遍。
   * 这里不碰实际次数/重量/RPE/疼痛输入框，避免把用户已填的值重置掉。
   */
  function renderExerciseTexts(exercise) {
    const modality = modalityOf(exercise);
    const blocks = plannedBlocks(exercise);

    // 更新进度
    const totalSets = currentSession.exercises.reduce((sum, ex) => sum + plannedBlocks(ex), 0);
    const completedSets = currentSession.exercises
      .slice(0, currentExerciseIndex)
      .reduce((sum, ex) => sum + plannedBlocks(ex), 0) + currentSet;
    const progress = Math.round((completedSets / totalSets) * 100);

    elements.overallProgress.style.width = `${progress}%`;
    elements.exerciseProgress.textContent = t('active_progress', '动作 {current}/{total}', {
      current: currentExerciseIndex + 1,
      total: currentSession.exercises.length,
    });
    // 有氧没有"组"，说"段"才不会让人以为还要做几组
    elements.setProgress.textContent = isDurationBased(exercise)
      ? t('active_block_progress', '第 {current}/{total} 段', { current: currentSet + 1, total: blocks })
      : t('active_set_progress', '第 {current}/{total} 组', { current: currentSet + 1, total: blocks });

    // 更新动作信息
    elements.exerciseName.textContent = exercise.name;

    if (modality === 'cardio') {
      elements.exerciseSpecs.textContent = exercise.target_zone
        ? t('active_target_spec_cardio_zone', '目标: {minutes} 分钟 · 心率区 {zone}', {
          minutes: exercise.duration_minutes, zone: exercise.target_zone,
        })
        : t('active_target_spec_cardio', '目标: {minutes} 分钟', { minutes: exercise.duration_minutes });
    } else if (modality === 'mobility') {
      elements.exerciseSpecs.textContent = t('active_target_spec_mobility', '目标: {minutes} 分钟活动度', {
        minutes: exercise.duration_minutes,
      });
    } else {
      // ⚠️ 力量动作的目标里**不带重量**：重量要 1RM / 体重 / 器械，系统没有这些数据，
      // 以前那句 "@ 60kg" 纯粹是示例值，用户会照着练。
      elements.exerciseSpecs.textContent = exercise.rpe
        ? t('active_target_spec_rpe', '目标: {sets}组 × {reps}次 · RPE {rpe}', {
          sets: exercise.sets, reps: exercise.reps, rpe: exercise.rpe,
        })
        : t('active_target_spec', '目标: {sets}组 × {reps}次', {
          sets: exercise.sets, reps: exercise.reps,
        });
    }

    // 处方类型角标（力量不显示：CSS 里 [data-modality="strength"] 会隐藏它）
    if (elements.exerciseModality) {
      elements.exerciseModality.textContent = modality === 'cardio'
        ? t('active_modality_cardio', '有氧')
        : (modality === 'mobility' ? t('active_modality_mobility', '活动度') : '');
    }

    // 更新目标肌群（translateMuscle 按当前语言返回，切换语言后同样需要重跑）
    if (exercise.target_muscles && exercise.target_muscles.length > 0) {
      elements.targetMuscles.innerHTML = exercise.target_muscles.map(m =>
        `<span class="muscle-tag">${window.translateMuscle ? window.translateMuscle(m) : m}</span>`
      ).join('');
    }
  }

  /**
   * 渲染当前动作
   */
  function renderCurrentExercise() {
    const exercise = currentSession.exercises[currentExerciseIndex];
    if (!exercise) {
      finishSession();
      return;
    }

    renderExerciseTexts(exercise);
    applyModality(exercise);

    // 加载动作GIF
    loadExerciseGif(exercise.name);

    // 预填充数据
    if (isDurationBased(exercise)) {
      // 有氧/活动度：时长预填处方值（用户按实际改），距离留空由用户填
      elements.actualDuration.value = exercise.duration_minutes || '';
      elements.actualDistance.value = '';
      if (elements.zoneHint) {
        elements.zoneHint.textContent = exercise.target_zone
          ? t('active_zone_hint', '目标心率区 {zone}', { zone: exercise.target_zone })
          : '';
      }
    } else {
      elements.actualReps.value = exercise.reps || '';
      // ⚠️ 重量**不预填**：`exercise.weight` 只有"基因建议补的辅助动作"才是 0，
      // 其余动作根本没有建议重量。以前这里会填一个 60 的占位值，看起来像系统建议。
      elements.actualWeight.value = '';
    }
    elements.rpeSlider.value = 7;
    elements.rpeValue.textContent = 7;
    elements.painLevel.value = 0;
    elements.painValue.textContent = 0;

    // 显示数据输入区
    elements.dataInput.style.display = 'block';
    elements.restTimer.classList.add('hidden');
  }

  /**
   * 加载动作GIF
   */
  async function loadExerciseGif(exerciseName) {
    elements.exerciseGif.innerHTML = t('loading', '加载中...');
    elements.exerciseGif.classList.add('loading');

    try {
      // 确保 exercise dataset 已加载
      if (!window.exerciseDataset || !window.exerciseDataset.loaded) {
        await window.exerciseDataset.load();
      }

      // 将中文名称转换为英文（如果有映射的话）
      let searchName = exerciseName;
      if (window.translateExerciseName) {
        searchName = window.translateExerciseName(exerciseName);
      }

      // 搜索动作（使用英文名称搜索）
      const results = window.exerciseDataset.searchByName(searchName, 'en');

      if (results && results.length > 0) {
        const exercise = results[0];
        const gifUrl = window.exerciseDataset.getGifUrl(exercise);

        if (gifUrl) {
          elements.exerciseGif.innerHTML = `<img src="${gifUrl}" alt="${exerciseName}">`;
          elements.exerciseGif.classList.remove('loading');
        } else {
          elements.exerciseGif.innerHTML = t('active_gif_empty', '暂无示例');
          elements.exerciseGif.classList.remove('loading');
        }
      } else {
        console.warn(`未找到动作: ${exerciseName} (${searchName})`);
        elements.exerciseGif.innerHTML = t('active_gif_empty', '暂无示例');
        elements.exerciseGif.classList.remove('loading');
      }
    } catch (error) {
      console.error('加载GIF失败:', error);
      elements.exerciseGif.innerHTML = t('active_gif_failed', '加载失败');
      elements.exerciseGif.classList.remove('loading');
    }
  }

  /**
   * 完成当前组
   */
  function completeSet() {
    const exercise = currentSession.exercises[currentExerciseIndex];
    const rpe = parseInt(elements.rpeSlider.value);
    const pain = parseInt(elements.painLevel.value);
    const blocks = plannedBlocks(exercise);

    // 保存数据
    if (!exercise.completedSets) {
      exercise.completedSets = [];
    }

    if (isDurationBased(exercise)) {
      // 有氧 / 活动度：记录时长（+ 可选距离），**不记次数与重量**
      const duration = parseFloat(elements.actualDuration.value);
      const distance = parseFloat(elements.actualDistance.value);

      if (!duration || duration <= 0) {
        alert(t('active_require_duration', '请输入实际训练时长（分钟）'));
        return;
      }

      exercise.completedSets.push({
        blockNumber: currentSet + 1,
        duration_minutes: Math.round(duration),
        distance_km: Number.isFinite(distance) && distance > 0 ? Number(distance.toFixed(2)) : null,
        target_zone: exercise.target_zone || null,
        modality: modalityOf(exercise),
        rpe: rpe,
        pain: pain,
        timestamp: new Date().toISOString(),
      });
    } else {
      // 力量：组数 × 次数，重量可留空（空 = 自重 / 没记录，不写成 0 冒充数据）
      const reps = parseInt(elements.actualReps.value);
      const weight = parseFloat(elements.actualWeight.value);

      if (!reps || reps <= 0) {
        alert(t('active_require_reps', '请输入有效的完成次数'));
        return;
      }

      exercise.completedSets.push({
        setNumber: currentSet + 1,
        reps: reps,
        weight: Number.isFinite(weight) && weight > 0 ? weight : null,
        rpe: rpe,
        pain: pain,
        timestamp: new Date().toISOString()
      });
    }

    console.log('✅ 完成一组:', exercise.completedSets[exercise.completedSets.length - 1]);

    // 进入下一组或下一个动作
    currentSet++;

    if (currentSet >= blocks) {
      // 完成当前动作，进入下一个
      currentExerciseIndex++;
      currentSet = 0;

      if (currentExerciseIndex >= currentSession.exercises.length) {
        // 完成所有动作
        finishSession();
      } else {
        // 显示休息计时器
        startRestTimer();
      }
    } else {
      // 继续下一组
      startRestTimer();
    }
  }

  /**
   * 开始休息计时
   */
  function startRestTimer() {
    const exercise = currentSession.exercises[currentExerciseIndex];
    restDuration = exercise.rest_seconds || 90;
    restStartTime = new Date();

    elements.dataInput.style.display = 'none';
    elements.restTimer.classList.remove('hidden');

    updateRestDisplay();

    // 清除旧计时器
    if (restTimer) {
      clearInterval(restTimer);
    }

    // 启动计时器
    restTimer = setInterval(() => {
      const elapsed = Math.floor((new Date() - restStartTime) / 1000);
      const remaining = restDuration - elapsed;

      if (remaining <= 0) {
        endRestTimer();
      } else {
        updateRestDisplay();
      }
    }, 100);
  }

  /**
   * 更新休息显示
   */
  function updateRestDisplay() {
    const elapsed = Math.floor((new Date() - restStartTime) / 1000);
    const remaining = Math.max(0, restDuration - elapsed);
    const progress = ((restDuration - remaining) / restDuration) * 100;

    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    elements.restDisplay.textContent = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    elements.restProgress.style.width = `${100 - progress}%`;
  }

  /**
   * 结束休息
   */
  function endRestTimer() {
    if (restTimer) {
      clearInterval(restTimer);
      restTimer = null;
    }

    // 播放提示音（可选）
    // playSound();

    renderCurrentExercise();
  }

  /**
   * 跳过当前动作
   */
  function skipExercise() {
    if (confirm(t('active_skip_confirm', '确定要跳过这个动作吗？'))) {
      currentExerciseIndex++;
      currentSet = 0;

      if (currentExerciseIndex >= currentSession.exercises.length) {
        finishSession();
      } else {
        renderCurrentExercise();
      }
    }
  }

  /**
   * 结束训练
   */
  function endSession() {
    if (confirm(t('active_end_confirm', '确定要结束训练吗？进度将被保存。'))) {
      finishSession();
    }
  }

  /**
   * 完成训练会话
   */
  async function finishSession() {
    // 停止计时器
    if (sessionTimerInterval) {
      clearInterval(sessionTimerInterval);
    }
    if (restTimer) {
      clearInterval(restTimer);
    }

    const durationMinutes = Math.max(
      1,
      Math.round((new Date() - sessionStartTime) / 1000 / 60)
    );

    // 保存训练数据（字段名与后端/计划页一致：duration_minutes、status/completed）
    const sessionData = {
      sessionId: currentSession.id,
      startTime: sessionStartTime,
      endTime: new Date(),
      duration: durationMinutes,
      duration_minutes: durationMinutes,
      exercises: currentSession.exercises,
      completed: true,
    };

    console.log('💾 保存训练数据:', sessionData);

    let saved = false;
    try {
      // 写入后端：PATCH /training/sessions/<id>
      await window.apiClient.completeTrainingSession(currentSession.id, {
        completed: sessionData.completed,
        duration_minutes: durationMinutes,
        exercises: sessionData.exercises,
      });
      saved = true;
      console.log('✅ 训练数据已保存到后端');
    } catch (error) {
      console.error('保存训练数据失败:', error);
    }

    // 本地备份：即使后端失败也要保证反馈页能拿到这次训练的数据
    localStorage.setItem('lastTrainingSession', JSON.stringify({
      ...sessionData,
      savedToServer: saved,
    }));

    if (!saved) {
      // 以前这里静默失败，用户完全不知道记录没落库
      // 兜底文案用模板字符串：里面的 \n 是真换行，与词典 zh 一致
      // （单引号写法会被 page-integrity 的"内联兜底 vs 词典 zh"断言按字面 \n 比对而误报）
      alert(t('active_save_failed',
        `训练记录未能保存到服务器（本次已存在本机，稍后可在反馈页重试保存）。\n计划页的完成数与时长会因此不更新。`));
    }

    // 跳转到反馈页面
    window.location.href = `training-feedback.html?session=${currentSession.id}`;
  }

  /**
   * 启动会话计时器
   */
  function startSessionTimer() {
    sessionTimerInterval = setInterval(() => {
      const elapsed = Math.floor((new Date() - sessionStartTime) / 1000);
      const minutes = Math.floor(elapsed / 60);
      const seconds = elapsed % 60;

      const timeStr = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
      elements.sessionTimer.textContent = timeStr;
      elements.totalTimer.textContent = timeStr;
    }, 1000);
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    // RPE滑块
    elements.rpeSlider.addEventListener('input', (e) => {
      elements.rpeValue.textContent = e.target.value;
    });

    // 疼痛滑块
    elements.painLevel.addEventListener('input', (e) => {
      elements.painValue.textContent = e.target.value;
    });

    // 完成本组
    elements.completeBtn.addEventListener('click', completeSet);

    // 跳过
    elements.skipBtn.addEventListener('click', skipExercise);

    // 结束训练
    elements.endBtn.addEventListener('click', endSession);

    // 防止意外关闭
    window.addEventListener('beforeunload', (e) => {
      if (currentExerciseIndex < currentSession.exercises.length) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 监听语言切换事件：进度/目标/肌群/GIF 这些由 JS 渲染的内容需要重跑
  // （以前这里调的是不存在的 renderExercise()，切语言会抛 ReferenceError，文案永远不变）
  document.addEventListener('languageChanged', () => {
    const exercise = currentSession && currentSession.exercises[currentExerciseIndex];
    if (exercise) {
      renderExerciseTexts(exercise);
      applyModality(exercise); // 按钮文案（完成本组 / 完成本次）也是 JS 写的，得重跑
      // #exerciseGif 带 data-i18n="loading"，updateI18n() 会把它复位成"加载中…"，得把图找回来
      loadExerciseGif(exercise.name);
    }
  });

})();
