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
    targetMuscles: document.getElementById('targetMuscles'),
    restTimer: document.getElementById('restTimer'),
    restDisplay: document.getElementById('restDisplay'),
    restProgress: document.getElementById('restProgress'),
    dataInput: document.getElementById('dataInput'),
    actualReps: document.getElementById('actualReps'),
    actualWeight: document.getElementById('actualWeight'),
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
      // 如果API失败，使用mock数据
      currentSession = getMockSession();
      sessionStartTime = new Date();

      if (!currentSession || !currentSession.exercises || currentSession.exercises.length === 0) {
        alert(t('active_session_invalid', '训练会话数据错误'));
        window.location.href = 'training-plan.html';
        return;
      }

      renderCurrentExercise();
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
    // 更新进度
    const totalSets = currentSession.exercises.reduce((sum, ex) => sum + ex.sets, 0);
    const completedSets = currentSession.exercises.slice(0, currentExerciseIndex).reduce((sum, ex) => sum + ex.sets, 0) + currentSet;
    const progress = Math.round((completedSets / totalSets) * 100);

    elements.overallProgress.style.width = `${progress}%`;
    elements.exerciseProgress.textContent = t('active_progress', '动作 {current}/{total}', {
      current: currentExerciseIndex + 1,
      total: currentSession.exercises.length,
    });
    elements.setProgress.textContent = t('active_set_progress', '第 {current}/{total} 组', {
      current: currentSet + 1,
      total: exercise.sets,
    });

    // 更新动作信息
    elements.exerciseName.textContent = exercise.name;
    elements.exerciseSpecs.textContent = exercise.weight
      ? t('active_target_spec_weight', '目标: {sets}组 × {reps}次 @ {weight}kg', {
        sets: exercise.sets,
        reps: exercise.reps,
        weight: exercise.weight,
      })
      : t('active_target_spec', '目标: {sets}组 × {reps}次', {
        sets: exercise.sets,
        reps: exercise.reps,
      });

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

    // 加载动作GIF
    loadExerciseGif(exercise.name);

    // 预填充数据
    elements.actualReps.value = exercise.reps || '';
    elements.actualWeight.value = exercise.weight || '';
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

    // 验证输入
    const reps = parseInt(elements.actualReps.value);
    const weight = parseFloat(elements.actualWeight.value) || 0;
    const rpe = parseInt(elements.rpeSlider.value);
    const pain = parseInt(elements.painLevel.value);

    if (!reps || reps < 0) {
      alert(t('active_require_reps', '请输入有效的完成次数'));
      return;
    }

    // 保存数据
    if (!exercise.completedSets) {
      exercise.completedSets = [];
    }

    exercise.completedSets.push({
      setNumber: currentSet + 1,
      reps: reps,
      weight: weight,
      rpe: rpe,
      pain: pain,
      timestamp: new Date().toISOString()
    });

    console.log('✅ 完成一组:', exercise.completedSets[exercise.completedSets.length - 1]);

    // 进入下一组或下一个动作
    currentSet++;

    if (currentSet >= exercise.sets) {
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
        `⚠️ 训练记录未能保存到服务器（本次已存在本机，稍后可在反馈页重试保存）。\n计划页的完成数与时长会因此不更新。`));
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

  /**
   * Mock数据
   */
  function getMockSession() {
    return {
      id: 'session-001',
      date: '2024-09-23',
      type: '胸部训练',
      exercises: [
        {
          name: '卧推',
          sets: 4,
          reps: 10,
          weight: 60,
          rest_seconds: 120,
          target_muscles: ['胸肌', '三头肌']
        },
        {
          name: '上斜哑铃推举',
          sets: 3,
          reps: 12,
          weight: 20,
          rest_seconds: 90,
          target_muscles: ['胸肌上部', '三角肌前束']
        },
        {
          name: '飞鸟',
          sets: 3,
          reps: 15,
          weight: 15,
          rest_seconds: 60,
          target_muscles: ['胸肌']
        }
      ]
    };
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
      // #exerciseGif 带 data-i18n="loading"，updateI18n() 会把它复位成"加载中…"，得把图找回来
      loadExerciseGif(exercise.name);
    }
  });

})();
