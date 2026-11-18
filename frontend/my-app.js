/**
 * My Account App
 * 个人中心页面逻辑
 */

(function() {
  'use strict';

  //: 与后端 `routes/auth.py::NICKNAME_MAX_LENGTH` / `models.User.nickname` 的 VARCHAR(40)
  //: 保持一致；前端先拦一次只是为了少一次多余的请求，判定仍以后端为准。
  const NICKNAME_MAX_LENGTH = 40;

  /**
   * 页面文案：优先走 script.js 的全局 t()（页面词典 i18n/my.js → 公共词典）。
   *
   * 第二个参数是**内联中文兜底**（i18n/README.md 要求保留中文原文）：本文件会被
   * Node 测试直接加载、此时没有 script.js，没有兜底就会把 `my_alert_...` 这种裸 key
   * 写进 alert()。
   */
  function t(key, fallback, params) {
    const values = params || {};
    if (typeof window !== 'undefined' && typeof window.t === 'function') {
      return window.t(key, values);
    }
    return String(fallback).replace(/\{(\w+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
    );
  }

  // 状态
  let currentUser = null;
  let userStats = null;

  // DOM元素
  const elements = {
    userAvatar: document.getElementById('userAvatar'),
    avatarText: document.getElementById('avatarText'),
    userName: document.getElementById('userName'),
    membershipBadge: document.getElementById('membershipBadge'),
    userEmail: document.getElementById('userEmail'),
    logoutBtn: document.getElementById('logoutBtn'),
    totalDays: document.getElementById('totalDays'),
    totalSessions: document.getElementById('totalSessions'),
    totalHours: document.getElementById('totalHours'),
    currentStreak: document.getElementById('currentStreak'),
    nicknameInput: document.getElementById('nicknameInput'),
    emailInput: document.getElementById('emailInput'),
    saveAccountBtn: document.getElementById('saveAccountBtn'),
    // 个人资料（身体信息 + 伤病史）
    profileTab: document.getElementById('profileTab'),
    profileHeight: document.getElementById('profileHeight'),
    profileWeight: document.getElementById('profileWeight'),
    profileBmi: document.getElementById('profileBmi'),
    profileAge: document.getElementById('profileAge'),
    profileGender: document.getElementById('profileGender'),
    profileLevel: document.getElementById('profileLevel'),
    profileGoals: document.getElementById('profileGoals'),
    profileExperience: document.getElementById('profileExperience'),
    profileRiskBanner: document.getElementById('profileRiskBanner'),
    injuryList: document.getElementById('injuryList'),
    addInjuryBtn: document.getElementById('addInjuryBtn'),
    medCardioDiagnosed: document.getElementById('medCardioDiagnosed'),
    medCardioFamily: document.getElementById('medCardioFamily'),
    medCardioRestricted: document.getElementById('medCardioRestricted'),
    medAsthma: document.getElementById('medAsthma'),
    medExerciseInduced: document.getElementById('medExerciseInduced'),
    medClearance: document.getElementById('medClearance'),
    medNote: document.getElementById('medNote'),
    saveProfileBtn: document.getElementById('saveProfileBtn'),
    profileStatus: document.getElementById('profileStatus'),
    currentPassword: document.getElementById('currentPassword'),
    newPassword: document.getElementById('newPassword'),
    confirmPassword: document.getElementById('confirmPassword'),
    changePasswordBtn: document.getElementById('changePasswordBtn'),
    notificationsEnabled: document.getElementById('notificationsEnabled'),
    weeklyReportEnabled: document.getElementById('weeklyReportEnabled'),
    unitsSelect: document.getElementById('unitsSelect'),
    savePreferencesBtn: document.getElementById('savePreferencesBtn'),
    exportDataBtn: document.getElementById('exportDataBtn'),
    profilePublic: document.getElementById('profilePublic'),
    showStats: document.getElementById('showStats'),
    savePrivacyBtn: document.getElementById('savePrivacyBtn'),
    deleteAccountBtn: document.getElementById('deleteAccountBtn'),
    deleteAccountPassword: document.getElementById('deleteAccountPassword')
  };

  /**
   * 初始化
   */
  async function init() {
    console.log('👤 My Account App initialized');

    const loaded = await loadUserData();
    if (!loaded) return;

    renderUserInfo();
    renderStats();     // 先把统计卡清零，避免上一次渲染的旧数字留在页面上
    setupEventListeners();
    loadUserStats();   // 不阻塞渲染：真实数字到了再写进去
    loadProfile();     // 个人资料（默认落地 tab）：不阻塞，读不到就显示提示
    switchTab('profile'); // 默认 tab（产品 2026-10-17：点「我的」先看到身体档案）
  }

  /**
   * 从后端加载当前用户。
   *
   * ⚠️ **不允许 mock 兜底**（这条以前是 bug 的根源）：拿不到登录态时
   * `getMockUser()` 会返回 `Alex / alex@example.com / free`，页面于是显示一个
   * **看起来完全正常**的账户 —— 而一个已升级到 Premium 的用户看到的正是"Free 卡片上的当前"。
   * 现在失败就回登录页。
   *
   * @returns {Promise<boolean>} 是否拿到了真实用户
   */
  async function loadUserData() {
    try {
      if (!window.apiClient || !window.apiClient.isAuthenticated()) {
        window.location.href = 'login.html';
        return false;
      }

      let user = window.apiClient.user;
      if (!user) {
        user = await window.apiClient.getCurrentUser();
      }

      if (!user) {
        window.location.href = 'login.html';
        return false;
      }

      currentUser = {
        id: user.user_id,
        // nickname 可能是 null（用户还没设过）——显示层再回退邮箱前缀，不在这里编造。
        nickname: user.nickname || '',
        email: user.email,
        membership: getMembershipTier(user),
        membershipData: user.membership,
        preferences: {
          notifications: true,
          weeklyReport: true,
          units: 'metric'
        },
        privacy: {
          profilePublic: false,
          showStats: true
        },
        created_at: user.created_at || null
      };

      console.log('✅ 用户会员等级:', currentUser.membership, user.membership);
      return true;
    } catch (error) {
      console.error('加载用户数据失败:', error);
      window.location.href = 'login.html';
      return false;
    }
  }

  /**
   * 取当前生效的会员等级（`data.membership.tier`）。
   *
   * 优先用 api-client 暴露的实现，保证两个页面口径一致；这里保留一份等价的兜底，
   * 以防页面在 api-client 未加载/旧版本下运行（Node 测试直接 import 本文件时也会走到）。
   */
  function getMembershipTier(user) {
    if (window.SportifAccount && typeof window.SportifAccount.getMembershipTier === 'function') {
      return window.SportifAccount.getMembershipTier(user);
    }
    const raw = user && user.membership && user.membership.tier;
    const tier = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return ['free', 'premium', 'professional'].includes(tier) ? tier : 'free';
  }

  /** 页面上显示的昵称：没设过昵称时回退邮箱前缀（只影响显示，不写库）。 */
  function displayNickname() {
    if (currentUser && currentUser.nickname) return currentUser.nickname;
    const email = (currentUser && currentUser.email) || '';
    return email.split('@')[0] || '';
  }

  /**
   * 加载用户统计：`GET /training/stats`。
   *
   * 以前这里是 `getMockUserStats()`，恒返回 45 天 / 68 次 / 82 小时 / 7 天连击，
   * 与用户是否有训练记录完全无关。现在四个数字全部来自后端对已完成会话的聚合；
   * 请求失败**不伪造数字**（保持 0），并让用户看到"暂时读不到"。
   */
  async function loadUserStats() {
    try {
      const stats = await window.apiClient.getTrainingStats();
      if (!stats) {
        showStatsError();
        return;
      }
      userStats = {
        totalDays: Number(stats.total_days) || 0,
        totalSessions: Number(stats.total_sessions) || 0,
        totalHours: Number(stats.total_hours) || 0,
        currentStreak: Number(stats.current_streak) || 0
      };
      renderStats();
    } catch (error) {
      console.error('加载训练统计失败:', error);
      showStatsError();
    }
  }

  /** 统计读取失败：四张卡保持 0，并明确提示这不是"你确实没练过"。 */
  function showStatsError() {
    userStats = { totalDays: 0, totalSessions: 0, totalHours: 0, currentStreak: 0 };
    renderStats();
    const note = document.getElementById('statsError');
    if (note) note.style.display = '';
  }

  /**
   * 渲染用户信息
   */
  function renderUserInfo() {
    if (!currentUser) return;

    const nickname = displayNickname();
    elements.userName.textContent = nickname;
    elements.userEmail.textContent = currentUser.email;
    elements.avatarText.textContent = (nickname.charAt(0) || 'S').toUpperCase();

    // 会员等级标签和颜色
    const membershipLabels = {
      free: 'FREE',
      premium: 'PREMIUM',
      professional: 'PROFESSIONAL'
    };

    const membershipColors = {
      free: '#94a3b8',
      premium: '#f59e0b',
      professional: '#8b5cf6'
    };

    const tierLabel = membershipLabels[currentUser.membership] || 'FREE';
    const tierColor = membershipColors[currentUser.membership] || '#94a3b8';

    elements.membershipBadge.textContent = tierLabel;
    elements.membershipBadge.style.background = tierColor;
    elements.membershipBadge.style.color = 'white';
    elements.membershipBadge.style.padding = '0.25rem 0.75rem';
    elements.membershipBadge.style.borderRadius = '4px';
    elements.membershipBadge.style.fontSize = '0.875rem';
    elements.membershipBadge.style.fontWeight = '500';

    // 更新会员信息展示区域
    updateMembershipDisplay();

    // 填充表单（昵称没设过时留空，让用户看见"还没设置"，而不是看到一个假昵称）
    if (elements.nicknameInput) {
      elements.nicknameInput.value = currentUser.nickname || '';
    }
    if (elements.emailInput) {
      elements.emailInput.value = currentUser.email;
    }

    // 加载偏好设置
    if (currentUser.preferences) {
      if (elements.notificationsEnabled) {
        elements.notificationsEnabled.checked = currentUser.preferences.notifications;
      }
      if (elements.weeklyReportEnabled) {
        elements.weeklyReportEnabled.checked = currentUser.preferences.weeklyReport;
      }
      if (elements.unitsSelect) {
        elements.unitsSelect.value = currentUser.preferences.units;
      }
      if (elements.profilePublic) {
        elements.profilePublic.checked = currentUser.privacy.profilePublic;
      }
      if (elements.showStats) {
        elements.showStats.checked = currentUser.privacy.showStats;
      }
    }
  }

  /**
   * 更新会员信息展示区域（权益管理 Tab）
   *
   * 2026-10-10 修复（第一次）：`my.html` 里 Free 卡片的"当前"是**写死的静态标记**，
   * 而本函数只清理 `.current-tier-marker`（静态那个没有该类）→ 用户升级到 Premium 后，
   * Free 卡片上仍然显示"当前"，同时 Premium 卡片又出现一个"✓ 当前"，出现两个"当前"。
   *
   * 2026-10-15 修复（第二次，用户截图）：改成 `#<tier>TierMarker` 之后，**同一张卡上**
   * 又出现了两个"当前" —— 当前等级的升级按钮被改成"当前"文案，而它右边的标记也写着"✓ 当前"。
   *
   * 现在的契约：**每张卡片上"当前"只出现一次**
   * · 唯一标记 = `#<tier>TierMarker`（当前等级显示，其余隐藏）；
   * · 当前等级的 `#<tier>UpgradeBtn` **整体收起**（没有可升级的目标，按钮本身就不该在），
   *   其余等级的按钮恢复文案/样式/可点状态。
   *
   * 全部按 tier **幂等地**显隐（不嗅探文本、不插入节点、不追加节点）。
   */
  function updateMembershipDisplay() {
    const membershipTab = document.getElementById('membershipTab');
    if (!membershipTab) return;

    const currentTier = (currentUser && currentUser.membership) || 'free';

    const tiers = {
      free: {
        marker: document.getElementById('freeTierMarker'),
        button: null,
      },
      premium: {
        marker: document.getElementById('premiumTierMarker'),
        button: document.getElementById('premiumUpgradeBtn'),
      },
      professional: {
        marker: document.getElementById('professionalTierMarker'),
        button: document.getElementById('professionalUpgradeBtn'),
      },
    };

    Object.entries(tiers).forEach(([tier, parts]) => {
      const isCurrent = tier === currentTier;

      if (parts.marker) {
        parts.marker.style.display = isCurrent ? '' : 'none';
      }
      if (parts.button) {
        // 已是当前等级：按钮收起（它就是第二个"当前"的来源）。
        parts.button.style.display = isCurrent ? 'none' : '';
        parts.button.disabled = isCurrent;
        // 恢复"升级"态（切语言时 updateI18n() 会按 data-i18n 重写文案，
        // 所以 dataset 必须和 textContent 一起改，否则会被改回去）。
        parts.button.dataset.i18n = 'my_upgrade';
        parts.button.textContent = t('my_upgrade', '升级');
      }
    });
  }

  /**
   * 渲染统计数据（数字全部来自 /training/stats）
   */
  function renderStats() {
    if (!userStats) return;

    elements.totalDays.textContent = userStats.totalDays;
    elements.totalSessions.textContent = userStats.totalSessions;
    elements.totalHours.textContent = `${userStats.totalHours}h`;
    elements.currentStreak.textContent = userStats.currentStreak;
  }

  /**
   * Tab切换
   */
  function switchTab(tabName) {
    // 更新按钮状态
    document.querySelectorAll('.mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // 显示对应的tab面板
    document.getElementById('profileTab').style.display = tabName === 'profile' ? 'block' : 'none';
    document.getElementById('membershipTab').style.display = tabName === 'membership' ? 'block' : 'none';
    document.getElementById('settingsTab').style.display = tabName === 'settings' ? 'block' : 'none';
    document.getElementById('privacyTab').style.display = tabName === 'privacy' ? 'block' : 'none';
  }

  // ── 个人资料（身体基本信息 + 伤病史）────────────────────────────────────
  //
  // 数据源：`GET/POST /api/v1/profiles/`（**带尾斜杠** —— 走 308 重定向会丢
  // Authorization 头，401）。服务端算 BMI / risk_flags / requires_medical_clearance，
  // 前端只展示与提交；本地也有一份 BMI 预览（输入时即时反馈），口径与服务端相同。
  //
  // 以前这块数据**前端一次都没读过**：身高体重无处可填，"训练水平"每次生成计划都重填一遍。
  // 病史里"心血管 / 近 12 个月手术"会让 `POST /plans` 返回 409（见 profile_service）。

  const INJURY_MAX = 10;

  /** 本地 BMI 预览（与服务端 `compute_bmi` 同口径，四舍五入 1 位）。 */
  function previewBmi() {
    const height = parseFloat(elements.profileHeight?.value || '');
    const weight = parseFloat(elements.profileWeight?.value || '');
    if (!height || !weight || height <= 0) return null;
    const meters = height / 100;
    return Math.round((weight / (meters * meters)) * 10) / 10;
  }

  function bmiLabel(bmi) {
    if (bmi === null) return '';
    if (bmi < 18.5) return t('my_bmi_underweight', '偏瘦');
    if (bmi < 24) return t('my_bmi_normal', '正常');
    if (bmi < 28) return t('my_bmi_overweight', '超重');
    return t('my_bmi_obese', '肥胖');
  }

  function renderBmiPreview() {
    if (!elements.profileBmi) return;
    const bmi = previewBmi();
    elements.profileBmi.value = bmi === null ? '' : `${bmi} · ${bmiLabel(bmi)}`;
  }

  function setProfileStatus(text) {
    if (elements.profileStatus) elements.profileStatus.textContent = text || '';
  }

  /** 一条伤病史 = 部位 + 时间（YYYY 或 YYYY-MM）+ 手术 + 已恢复 + 删除。 */
  function createInjuryRow(item = {}) {
    const row = document.createElement('div');
    row.className = 'injury-row';

    const area = document.createElement('input');
    area.type = 'text';
    area.className = 'sketch-input';
    area.dataset.field = 'area';
    area.maxLength = 60;
    area.placeholder = t('my_profile_injury_area', '部位');
    area.value = item.area || '';

    const when = document.createElement('input');
    when.type = 'text';
    when.className = 'sketch-input';
    when.dataset.field = 'date';
    when.maxLength = 7;
    when.placeholder = t('my_profile_injury_date_hint', 'YYYY-MM');
    when.value = item.date || '';

    const surgery = document.createElement('label');
    const surgeryBox = document.createElement('input');
    surgeryBox.type = 'checkbox';
    surgeryBox.dataset.field = 'surgery';
    surgeryBox.checked = Boolean(item.surgery);
    surgery.append(surgeryBox, document.createTextNode(t('my_profile_injury_surgery', '手术')));

    const recovered = document.createElement('label');
    const recoveredBox = document.createElement('input');
    recoveredBox.type = 'checkbox';
    recoveredBox.dataset.field = 'recovered';
    recoveredBox.checked = Boolean(item.recovered);
    recovered.append(recoveredBox, document.createTextNode(t('my_profile_injury_recovered', '已恢复')));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'injury-remove';
    remove.setAttribute('aria-label', t('my_profile_injury_remove', '删除这一条'));
    remove.textContent = '×';
    remove.addEventListener('click', () => {
      row.remove();
      if (!elements.injuryList.children.length) addInjuryRow();
    });

    row.append(area, when, surgery, recovered, remove);
    return row;
  }

  function addInjuryRow(item = {}) {
    if (!elements.injuryList) return;
    if (elements.injuryList.children.length >= INJURY_MAX) {
      setProfileStatus(t('my_profile_injury_limit', '最多 {max} 条', { max: INJURY_MAX }));
      return;
    }
    elements.injuryList.appendChild(createInjuryRow(item));
  }

  /** 把服务端契约回填到表单（`exists:false` 时就是一张空表单）。 */
  function applyProfileToForm(profile) {
    const data = profile || {};
    const history = data.medical_history || {};

    if (elements.profileHeight) elements.profileHeight.value = data.height_cm ?? '';
    if (elements.profileWeight) elements.profileWeight.value = data.weight_kg ?? '';
    if (elements.profileAge) elements.profileAge.value = data.age ?? '';
    if (elements.profileGender) elements.profileGender.value = data.gender || '';
    if (elements.profileLevel) elements.profileLevel.value = data.fitness_level || '';
    if (elements.profileExperience) elements.profileExperience.value = data.sports_experience || '';

    const goals = new Set(data.current_goals || []);
    elements.profileGoals?.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      input.checked = goals.has(input.value);
    });

    if (elements.injuryList) {
      elements.injuryList.innerHTML = '';
      const injuries = history.injuries || [];
      injuries.forEach((item) => addInjuryRow(item));
      if (!injuries.length) addInjuryRow(); // 空列表也给一行空输入，别让用户先点"添加"
    }

    const cardio = history.cardiovascular || {};
    const respiratory = history.respiratory || {};
    if (elements.medCardioDiagnosed) elements.medCardioDiagnosed.checked = Boolean(cardio.diagnosed);
    if (elements.medCardioFamily) elements.medCardioFamily.checked = Boolean(cardio.family_history);
    if (elements.medCardioRestricted) elements.medCardioRestricted.checked = Boolean(cardio.doctor_restricted);
    if (elements.medAsthma) elements.medAsthma.checked = Boolean(respiratory.asthma);
    if (elements.medExerciseInduced) elements.medExerciseInduced.checked = Boolean(respiratory.exercise_induced);
    if (elements.medClearance) elements.medClearance.checked = Boolean(history.clearance_confirmed);
    if (elements.medNote) elements.medNote.value = history.note || '';

    renderBmiPreview();
    updateProfileRiskBanner(data.requires_medical_clearance || false);
  }

  /**
   * 需要就医确认时显示横幅。
   *
   * ⚠️ 只用服务端给的 `requires_medical_clearance`，**不在这里重算** —— 判据
   * （心血管确诊 / 医生限制 / 12 个月内手术）只在 `profile_service` 一处，
   * 两处实现必然漂移。
   */
  function updateProfileRiskBanner(required) {
    if (elements.profileRiskBanner) elements.profileRiskBanner.hidden = !required;
  }

  async function loadProfile() {
    try {
      const response = await window.apiClient.request('/profiles/');
      applyProfileToForm(response?.data || response || {});
      setProfileStatus('');
    } catch (error) {
      console.error('加载个人资料失败:', error);
      setProfileStatus(t('my_profile_load_failed', '资料加载失败，请刷新重试'));
    }
  }

  /** 收集表单 → 提交契约。**空值发 null**，不让服务端把空串当成"填了空内容"。 */
  function collectProfilePayload() {
    const numberOrNull = (input) => {
      const raw = input?.value?.trim() || '';
      if (!raw) return null;
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? parsed : null;
    };

    const injuries = [...(elements.injuryList?.querySelectorAll('.injury-row') || [])]
      .map((row) => ({
        area: row.querySelector('[data-field="area"]')?.value.trim() || '',
        date: row.querySelector('[data-field="date"]')?.value.trim() || null,
        surgery: Boolean(row.querySelector('[data-field="surgery"]')?.checked),
        recovered: Boolean(row.querySelector('[data-field="recovered"]')?.checked),
      }))
      .filter((item) => item.area); // 用户点开一行却没填部位 → 当作没这一条，不让它拦住保存

    return {
      height_cm: numberOrNull(elements.profileHeight),
      weight_kg: numberOrNull(elements.profileWeight),
      age: numberOrNull(elements.profileAge),
      gender: elements.profileGender?.value || null,
      fitness_level: elements.profileLevel?.value || null,
      current_goals: [...(elements.profileGoals?.querySelectorAll('input:checked') || [])]
        .map((input) => input.value),
      sports_experience: elements.profileExperience?.value.trim() || null,
      medical_history: {
        injuries,
        cardiovascular: {
          diagnosed: Boolean(elements.medCardioDiagnosed?.checked),
          family_history: Boolean(elements.medCardioFamily?.checked),
          doctor_restricted: Boolean(elements.medCardioRestricted?.checked),
        },
        respiratory: {
          asthma: Boolean(elements.medAsthma?.checked),
          exercise_induced: Boolean(elements.medExerciseInduced?.checked),
        },
        clearance_confirmed: Boolean(elements.medClearance?.checked),
        note: elements.medNote?.value.trim() || null,
      },
    };
  }

  async function saveProfile() {
    if (!elements.saveProfileBtn) return;

    elements.saveProfileBtn.disabled = true;
    setProfileStatus(t('my_profile_saving', '保存中…'));

    try {
      const response = await window.apiClient.request('/profiles/', {
        method: 'POST',
        body: JSON.stringify(collectProfilePayload()),
      });
      const saved = response?.data || response || {};
      applyProfileToForm(saved);
      setProfileStatus(t('my_profile_saved', '已保存'));
    } catch (error) {
      console.error('保存个人资料失败:', error);
      const field = error?.field;
      const message = error?.message || t('my_profile_save_failed', '保存失败，请稍后重试');
      setProfileStatus(field ? `${message}（${field}）` : message);
      // 把焦点送到出错的输入框（能对上的话），用户不用自己找
      const target = field ? document.getElementById(`profile${field.replace(/(^|_)(\w)/g, (m, p, c) => c.toUpperCase())}`) : null;
      if (target) target.focus();
    } finally {
      elements.saveProfileBtn.disabled = false;
    }
  }

  /**
   * 保存账户信息（目前只有昵称可改：邮箱是账号标识、密码走"修改密码"）。
   *
   * 以前这里只写内存变量（`// TODO: 发送到API`），刷新即丢 —— 昵称输入框看起来能改，
   * 实际上 `users` 表里根本没有这个字段。
   */
  function saveAccountInfo() {
    const nickname = elements.nicknameInput.value.trim();

    if (!nickname) {
      alert(t('my_alert_nickname_empty', '昵称不能为空'));
      return;
    }

    if (nickname.length > NICKNAME_MAX_LENGTH) {
      alert(t('my_alert_nickname_too_long', '昵称最多 {max} 个字符', { max: NICKNAME_MAX_LENGTH }));
      return;
    }

    saveNicknameOnServer(nickname);
  }

  /** 提交昵称；成功后用后端返回的 `/auth/me` 刷新本地用户与页面。 */
  async function saveNicknameOnServer(nickname) {
    try {
      const result = await window.apiClient.updateNickname(nickname);

      if (result && result.ok && result.data) {
        window.apiClient.user = result.data;
        currentUser.nickname = result.data.nickname || nickname;
        currentUser.email = result.data.email || currentUser.email;
        currentUser.membership = getMembershipTier(result.data);
        currentUser.membershipData = result.data.membership;

        renderUserInfo();
        alert(t('my_alert_account_saved', '账户信息已保存'));
        return;
      }

      if (result && result.code === 'MISSING_FIELD') {
        alert(t('my_alert_nickname_empty', '昵称不能为空'));
      } else if (result && result.code === 'INVALID_REQUEST') {
        alert(t('my_alert_nickname_too_long', '昵称最多 {max} 个字符', { max: NICKNAME_MAX_LENGTH }));
      } else {
        alert(t('my_alert_account_save_failed', '保存失败，请稍后重试'));
      }
    } catch (error) {
      console.error('保存昵称失败:', error);
      alert(t('my_alert_account_save_failed', '保存失败，请稍后重试'));
    }
  }

  /**
   * 修改密码
   */
  function changePassword() {
    const current = elements.currentPassword.value;
    const newPass = elements.newPassword.value;
    const confirm = elements.confirmPassword.value;

    if (!current || !newPass || !confirm) {
      alert(t('my_alert_password_fields_required', '请填写所有密码字段'));
      return;
    }

    if (newPass !== confirm) {
      alert(t('my_alert_password_mismatch', '新密码和确认密码不一致'));
      return;
    }

    if (newPass.length < 8) {
      alert(t('my_alert_password_too_short', '密码至少需要8个字符'));
      return;
    }

    changePasswordOnServer(current, newPass);
  }

  /**
   * 提交改密码请求。
   *
   * 后端会比对 password_changed_at，成功后**所有已签发的令牌立刻失效**，
   * 所以这里明确告诉用户其他设备已被登出。
   */
  async function changePasswordOnServer(current, newPass) {
    try {
      const result = await window.apiClient.changePassword(current, newPass);

      if (result && result.ok) {
        alert(t('my_alert_password_changed', '密码修改成功'));
        elements.currentPassword.value = '';
        elements.newPassword.value = '';
        elements.confirmPassword.value = '';
        return;
      }

      if (result && result.code === 'INVALID_CREDENTIALS') {
        alert(t('my_alert_password_wrong', '当前密码不正确'));
      } else if (result && result.code === 'PASSWORD_TOO_SHORT') {
        alert(t('my_alert_password_too_short', '密码至少需要8个字符'));
      } else if (result && result.code === 'PASSWORD_UNCHANGED') {
        alert(t('my_alert_password_unchanged', '新密码不能与当前密码相同'));
      } else {
        alert(t('my_alert_password_change_failed', '修改密码失败，请稍后重试'));
      }
    } catch (error) {
      alert(t('my_alert_password_change_failed', '修改密码失败，请稍后重试'));
    }
  }

  /**
   * 保存偏好设置
   */
  function savePreferences() {
    currentUser.preferences = {
      notifications: elements.notificationsEnabled.checked,
      weeklyReport: elements.weeklyReportEnabled.checked,
      units: elements.unitsSelect.value
    };

    // TODO: 发送到API
    console.log('保存偏好设置:', currentUser.preferences);

    alert(t('my_alert_preferences_saved', '偏好设置已保存'));
  }

  /**
   * 导出数据
   */
  function exportData() {
    // TODO: 实现真实的数据导出
    const data = {
      user: currentUser,
      stats: userStats,
      exportDate: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sportif-data-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);

    alert(t('my_alert_export_success', '数据导出成功'));
  }

  /**
   * 保存隐私设置
   */
  function savePrivacy() {
    currentUser.privacy = {
      profilePublic: elements.profilePublic.checked,
      showStats: elements.showStats.checked
    };

    // TODO: 发送到API
    console.log('保存隐私设置:', currentUser.privacy);

    alert(t('my_alert_privacy_saved', '隐私设置已保存'));
  }

  /**
   * 删除账户
   */
  function deleteAccount() {
    const confirmed = confirm(t('my_confirm_delete_account', '确定要删除账户吗？此操作无法撤销，您的所有数据将被永久删除。'));

    if (!confirmed) return;

    const doubleCheck = prompt(t('my_prompt_delete_confirm', '请输入 "DELETE" 以确认删除账户:'));

    if (doubleCheck !== 'DELETE') {
      alert(t('my_alert_delete_cancelled', '取消删除'));
      return;
    }

    // 密码是必须的：只有被窃取的令牌不足以销毁别人的基因组数据。
    const password = elements.deleteAccountPassword
      ? elements.deleteAccountPassword.value
      : '';

    if (!password) {
      alert(t('my_alert_delete_password_required', '请输入当前密码以确认注销'));
      return;
    }

    deleteAccountOnServer(password);
  }

  /**
   * 提交注销请求。后端在删除用户行的同时会清掉磁盘上的加密 VCF。
   */
  async function deleteAccountOnServer(password) {
    try {
      const result = await window.apiClient.deleteAccount(password);

      if (result && result.ok) {
        // 账号已不存在：本地 token 也要清掉，否则后续页面只会一直 401。
        localStorage.removeItem('sportif-token');
        alert(t('my_alert_account_deleted', '账户已删除'));
        window.location.href = 'login.html';
        return;
      }

      if (result && result.code === 'INVALID_CREDENTIALS') {
        alert(t('my_alert_password_wrong', '当前密码不正确'));
      } else {
        alert(t('my_alert_delete_failed', '注销失败，请稍后重试'));
      }
    } catch (error) {
      alert(t('my_alert_delete_failed', '注销失败，请稍后重试'));
    }
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    // 个人资料：保存 / 加一条伤病史 / 身高体重联动 BMI / 勾了许可就收起横幅
    if (elements.saveProfileBtn) {
      elements.saveProfileBtn.addEventListener('click', saveProfile);
    }
    if (elements.addInjuryBtn) {
      elements.addInjuryBtn.addEventListener('click', () => addInjuryRow());
    }
    [elements.profileHeight, elements.profileWeight].forEach((input) => {
      if (input) input.addEventListener('input', renderBmiPreview);
    });
    if (elements.medClearance) {
      elements.medClearance.addEventListener('change', () => {
        // 勾上"已获医生许可"立刻收起横幅：否则用户勾了却看不到反馈
        if (elements.medClearance.checked) updateProfileRiskBanner(false);
      });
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

    // 退出登录
    if (elements.logoutBtn) {
      elements.logoutBtn.addEventListener('click', () => {
        if (confirm(t('my_confirm_logout', '确定要退出登录吗？'))) {
          window.apiClient.logout();
        }
      });
    }

    // 保存账户信息
    if (elements.saveAccountBtn) {
      elements.saveAccountBtn.addEventListener('click', saveAccountInfo);
    }

    // 修改密码
    if (elements.changePasswordBtn) {
      elements.changePasswordBtn.addEventListener('click', changePassword);
    }

    // 保存偏好设置
    if (elements.savePreferencesBtn) {
      elements.savePreferencesBtn.addEventListener('click', savePreferences);
    }

    // 导出数据
    if (elements.exportDataBtn) {
      elements.exportDataBtn.addEventListener('click', exportData);
    }

    // 保存隐私设置
    if (elements.savePrivacyBtn) {
      elements.savePrivacyBtn.addEventListener('click', savePrivacy);
    }

    // 删除账户
    if (elements.deleteAccountBtn) {
      elements.deleteAccountBtn.addEventListener('click', deleteAccount);
    }

    // 语言切换
    document.addEventListener('languageChanged', () => {
      renderUserInfo();
      // 伤病史那几行是 JS 建的（含 placeholder/按钮 aria-label），挨个重画才跟得上语言
      if (elements.injuryList) {
        const rows = [...elements.injuryList.querySelectorAll('.injury-row')].map((row) => ({
          area: row.querySelector('[data-field="area"]')?.value || '',
          date: row.querySelector('[data-field="date"]')?.value || '',
          surgery: Boolean(row.querySelector('[data-field="surgery"]')?.checked),
          recovered: Boolean(row.querySelector('[data-field="recovered"]')?.checked),
        }));
        elements.injuryList.innerHTML = '';
        (rows.length ? rows : [{}]).forEach((item) => addInjuryRow(item));
        renderBmiPreview();
      }
    });
  }

  /**
   * Mock 数据已全部移除。
   *
   * 这里以前有 `getMockUser()`（`Alex / alex@example.com / free`）与
   * `getMockUserStats()`（`45 / 68 / 82 / 7`）。它们的危害不在"是假的"，而在
   * **看起来完全正常**：接口一失败，页面上就出现一个像是真账户的 Free 用户和四个
   * 具体数字，于是"升级没生效""数据没同步"这类问题全被掩盖。现在读不到就回登录页
   * 或保持 0，宁可空着也不编。
   */

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
