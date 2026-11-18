/**
 * Login App
 * 登录页面逻辑
 */

(function() {
  'use strict';

  const elements = {
    loginForm: document.getElementById('loginForm'),
    emailInput: document.getElementById('email'),
    passwordInput: document.getElementById('password'),
    errorMessage: document.getElementById('errorMessage'),
    submitBtn: document.querySelector('.login-btn')
  };

  /**
   * 初始化
   */
  function init() {
    console.log('🔐 Login App initialized');

    // 如果已登录，直接跳转
    if (window.apiClient.isAuthenticated()) {
      window.location.href = 'index.html';
      return;
    }

    setupEventListeners();
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    elements.loginForm.addEventListener('submit', handleLogin);
  }

  /**
   * 处理登录
   */
  async function handleLogin(e) {
    e.preventDefault();

    const email = elements.emailInput.value.trim();
    const password = elements.passwordInput.value;

    if (!email || !password) {
      showError(window.t ? window.t('auth_missing_credentials') : '请输入邮箱和密码');
      return;
    }

    // 禁用按钮
    elements.submitBtn.disabled = true;
    elements.submitBtn.textContent = window.t ? window.t('login_loading') : '登录中...';

    try {
      await window.apiClient.login(email, password);

      // 登录成功：交出"可以播一次转场动画"的标记，再跳首页（index.html 的
      // data-splash="after-login" 只在看到这个标记时播放，见 script.js）。
      try {
        window.sessionStorage.setItem('sportif-splash-after-login', '1');
      } catch (storageError) {
        // 隐私模式下 sessionStorage 可能不可用：动画不播，登录不受影响
      }
      window.location.href = 'index.html';
    } catch (error) {
      console.error('Login error:', error);
      showError(window.t ? window.t('login_error') : '登录失败，请检查邮箱和密码');

      // 恢复按钮
      elements.submitBtn.disabled = false;
      elements.submitBtn.textContent = window.t ? window.t('login_submit') : '登录';
    }
  }

  /**
   * 显示错误信息
   */
  function showError(message) {
    elements.errorMessage.textContent = message;
    elements.errorMessage.style.display = 'block';

    // 3秒后自动隐藏
    setTimeout(() => {
      elements.errorMessage.style.display = 'none';
    }, 3000);
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
