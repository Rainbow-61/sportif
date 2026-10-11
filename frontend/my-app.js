/**
 * My Account App
 * 个人中心页面逻辑
 */

(function() {
  'use strict';

  // 使用全局的 t() 函数
  const t = window.t || ((key) => key);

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
    deleteAccountBtn: document.getElementById('deleteAccountBtn')
  };

  /**
   * 初始化
   */
  async function init() {
    console.log('👤 My Account App initialized');

    await loadUserData();
    loadUserStats();
    renderUserInfo();
    renderStats();
    setupEventListeners();
  }

  /**
   * 加载用户数据
   */
  async function loadUserData() {
    try {
      // 确保 apiClient 已经加载了用户信息
      if (!window.apiClient.user && window.apiClient.isAuthenticated()) {
        await window.apiClient.getCurrentUser();
      }

      if (window.apiClient && window.apiClient.user) {
        // 使用已登录的用户信息
        const membershipTier = window.apiClient.user.membership?.tier || 'free';

        currentUser = {
          id: window.apiClient.user.user_id,
          nickname: window.apiClient.user.email.split('@')[0], // 暂时用邮箱前缀作为昵称
          email: window.apiClient.user.email,
          membership: membershipTier,
          membershipData: window.apiClient.user.membership, // 保存完整会员数据
          preferences: {
            notifications: true,
            weeklyReport: true,
            units: 'metric'
          },
          privacy: {
            profilePublic: false,
            showStats: true
          },
          created_at: window.apiClient.user.created_at || new Date().toISOString()
        };

        console.log('✅ 用户会员等级:', membershipTier, window.apiClient.user.membership);
      } else {
        // 如果没有登录信息，使用 mock 数据
        currentUser = getMockUser();
      }
    } catch (error) {
      console.error('加载用户数据失败:', error);
      currentUser = getMockUser();
    }
  }

  /**
   * 加载用户统计
   */
  function loadUserStats() {
    // TODO: 从API加载，现在使用mock数据
    userStats = getMockUserStats();
  }

  /**
   * 渲染用户信息
   */
  function renderUserInfo() {
    if (!currentUser) return;

    elements.userName.textContent = currentUser.nickname;
    elements.userEmail.textContent = currentUser.email;
    elements.avatarText.textContent = currentUser.nickname.charAt(0).toUpperCase();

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

    // 填充表单
    if (elements.nicknameInput) {
      elements.nicknameInput.value = currentUser.nickname;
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
   * 2026-10-10 修复：`my.html` 里 Free 卡片的"当前"是**写死的静态标记**，而本函数只清理
   * `.current-tier-marker`（静态那个没有该类）→ 用户升级到 Premium 后，Free 卡片上仍然
   * 显示"当前"，同时 Premium 卡片又出现一个"✓ 当前"，出现两个"当前"。
   *
   * 现在改为：三张卡片各自有一个 `#<tier>TierMarker` 标记 + `#<tier>UpgradeBtn` 按钮，
   * 本函数**按 tier 幂等地**显示/隐藏它们（不嗅探文本、不插入节点），所以
   * · free → 只有 Free 显示"当前"；
   * · premium → Free 的标记隐藏、Premium 显示"当前"且升级按钮禁用；
   * · professional → 只有 Professional 显示"当前"。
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
        parts.button.disabled = isCurrent;
        parts.button.style.cursor = isCurrent ? 'not-allowed' : '';
        parts.button.style.background = isCurrent ? '#10b981' : '';
        parts.button.style.color = isCurrent ? 'white' : '';
        // i18n：当前等级显示"当前"，其余恢复"升级"
        parts.button.dataset.i18n = isCurrent ? 'my_current' : 'my_upgrade';
        parts.button.textContent = t(isCurrent ? 'my_current' : 'my_upgrade');
      }
    });
  }

  /**
   * 渲染统计数据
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
    document.getElementById('membershipTab').style.display = tabName === 'membership' ? 'block' : 'none';
    document.getElementById('settingsTab').style.display = tabName === 'settings' ? 'block' : 'none';
    document.getElementById('privacyTab').style.display = tabName === 'privacy' ? 'block' : 'none';
  }

  /**
   * 保存账户信息
   */
  function saveAccountInfo() {
    const nickname = elements.nicknameInput.value.trim();

    if (!nickname) {
      alert(t('my_alert_nickname_empty'));
      return;
    }

    // TODO: 发送到API
    currentUser.nickname = nickname;

    alert(t('my_alert_account_saved'));
    renderUserInfo();
  }

  /**
   * 修改密码
   */
  function changePassword() {
    const current = elements.currentPassword.value;
    const newPass = elements.newPassword.value;
    const confirm = elements.confirmPassword.value;

    if (!current || !newPass || !confirm) {
      alert(t('my_alert_password_fields_required'));
      return;
    }

    if (newPass !== confirm) {
      alert(t('my_alert_password_mismatch'));
      return;
    }

    if (newPass.length < 8) {
      alert(t('my_alert_password_too_short'));
      return;
    }

    // TODO: 发送到API
    console.log('修改密码:', { current, newPass });

    alert(t('my_alert_password_changed'));

    // 清空表单
    elements.currentPassword.value = '';
    elements.newPassword.value = '';
    elements.confirmPassword.value = '';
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

    alert(t('my_alert_preferences_saved'));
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

    alert(t('my_alert_export_success'));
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

    alert(t('my_alert_privacy_saved'));
  }

  /**
   * 删除账户
   */
  function deleteAccount() {
    const confirmed = confirm(t('my_confirm_delete_account'));

    if (!confirmed) return;

    const doubleCheck = prompt(t('my_prompt_delete_confirm'));

    if (doubleCheck !== 'DELETE') {
      alert(t('my_alert_delete_cancelled'));
      return;
    }

    // TODO: 发送到API
    console.log('删除账户');

    alert(t('my_alert_account_deleted'));
    window.location.href = 'index.html';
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

    // 退出登录
    if (elements.logoutBtn) {
      elements.logoutBtn.addEventListener('click', () => {
        if (confirm(t('my_confirm_logout'))) {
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
    });
  }

  /**
   * Mock数据 - 用户信息
   */
  function getMockUser() {
    return {
      id: 'user-001',
      nickname: 'Alex',
      email: 'alex@example.com',
      membership: 'free', // free, premium, professional
      preferences: {
        notifications: true,
        weeklyReport: true,
        units: 'metric'
      },
      privacy: {
        profilePublic: false,
        showStats: true
      },
      created_at: '2024-01-01'
    };
  }

  /**
   * Mock数据 - 用户统计
   */
  function getMockUserStats() {
    return {
      totalDays: 45,
      totalSessions: 68,
      totalHours: 82,
      currentStreak: 7
    };
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
