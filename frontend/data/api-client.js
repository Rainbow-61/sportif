/**
 * API Client for Sportif
 * 统一的后端API调用封装
 */

(function() {
  'use strict';

  // Same origin: the Flask backend serves this frontend itself (see
  // backend/app.py static_folder), so a relative base keeps every request on
  // whatever host and port the page was loaded from instead of hardcoding one.
  const API_BASE_URL = '/api/v1';

  class ApiClient {
    constructor() {
      this.token = localStorage.getItem('sportif-token');
      this.user = null;
    }

    /**
     * 通用请求方法
     */
    async request(endpoint, options = {}) {
      const url = `${API_BASE_URL}${endpoint}`;
      const headers = {
        'Content-Type': 'application/json',
        ...options.headers
      };

      if (this.token) {
        headers['Authorization'] = `Bearer ${this.token}`;
      }

      const config = {
        ...options,
        headers
      };

      try {
        const response = await fetch(url, config);

        if (response.status === 401) {
          // Token过期，清除并跳转登录
          this.logout();
          return null;
        }

        if (!response.ok) {
          // 后端统一的错误信封是 `{success:false, error:{code,message,details}}`。
          // 以前只读 `error.detail`（那是 FastAPI 的形状），于是所有校验失败的提示
          // 都变成一句没用的 "Request failed" —— 用户不知道是身高越界还是性别取值无效。
          //
          // ⚠️ 500 返回的是 **HTML 错误页**（Flask debug 的 traceback），`response.json()`
          // 必然失败 —— 所以兜底文案必须带上 HTTP 状态，否则"数据库缺列"这种服务端问题
          // 在界面上永远显示成 "Request failed"，查起来毫无线索。
          const payload = await response.json().catch(() => ({}));
          const message = payload?.error?.message || payload?.message || payload?.detail
            || `Request failed (HTTP ${response.status})`;
          const failure = new Error(message);
          failure.code = payload?.error?.code || null;
          failure.field = payload?.error?.details?.field || null;
          failure.status = response.status;
          throw failure;
        }

        return await response.json();
      } catch (error) {
        console.error('API Error:', error);
        throw error;
      }
    }

    /**
     * 用户认证
     */
    async login(email, password) {
      const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email, password })
      });

      if (!response.ok) {
        throw new Error('Login failed');
      }

      const result = await response.json();
      if (result.success && result.data) {
        this.token = result.data.access_token;
        localStorage.setItem('sportif-token', this.token);

        await this.getCurrentUser();
        return this.user;
      }
      throw new Error('Login failed');
    }

    /**
     * 用户注册
     */
    async register(email, password, name) {
      const response = await fetch(`${API_BASE_URL}/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        // ⚠️ 昵称必须一起发：后端 register 只在请求体里找 `nickname`，
        // 以前这里只发了 email/password，用户填的名字等于白填（表单读到了、请求丢了）。
        body: JSON.stringify({ email, password, nickname: name })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || 'Registration failed');
      }

      const result = await response.json();
      if (result.success && result.data) {
        return result.data;
      }
      throw new Error('Registration failed');
    }

    /**
     * 登出
     */
    logout() {
      this.token = null;
      this.user = null;
      localStorage.removeItem('sportif-token');
      window.location.href = 'login.html';
    }

    /**
     * 发一个"需要把后端原因显示给用户"的请求。
     *
     * 不走 request()：它在 401 时直接跳登录页，而且只保留 error.detail、
     * 丢掉后端的 error.message —— 而找回密码 / 改密码 / 注销必须能把
     * PASSWORD_TOO_SHORT、INVALID_TOKEN、INVALID_CREDENTIALS 这些原因说清楚。
     * 返回 { ok, status, data, code, message }，不抛异常，由调用方决定提示。
     */
    async _postJson(endpoint, body, method = 'POST') {
      const headers = { 'Content-Type': 'application/json' };
      if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

      const response = await fetch(`${API_BASE_URL}${endpoint}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      let payload = null;
      try {
        payload = await response.json();
      } catch (error) {
        payload = null; // 非 JSON 响应（如网关错误页）
      }

      const apiError = payload && payload.error;
      return {
        ok: response.ok && !!payload && payload.success === true,
        status: response.status,
        data: (payload && payload.data) || null,
        code: (apiError && apiError.code) || null,
        message: (apiError && apiError.message) || null,
      };
    }

    /** 申请密码重置链接（无论邮箱是否存在，后端响应都一样）。 */
    requestPasswordReset(email) {
      return this._postJson('/auth/password-reset', { email });
    }

    /** 用邮件里的 token 设置新密码。 */
    confirmPasswordReset(token, newPassword) {
      return this._postJson('/auth/password-reset/confirm', {
        token,
        new_password: newPassword,
      });
    }

    /** 修改密码（需要当前密码；成功后其他设备的登录会失效）。 */
    changePassword(currentPassword, newPassword) {
      return this._postJson('/auth/password', {
        current_password: currentPassword,
        new_password: newPassword,
      });
    }

    /** 重新发送邮箱验证邮件。 */
    requestEmailVerification() {
      return this._postJson('/auth/email-verification', {});
    }

    /** 用邮件里的 token 完成邮箱验证。 */
    confirmEmailVerification(token) {
      return this._postJson('/auth/email-verification/confirm', { token });
    }

    /** 注销账号：需要当前密码，后端还会要求 confirm=DELETE 这个显式确认。 */
    deleteAccount(password) {
      return this._postJson('/auth/account', { password, confirm: 'DELETE' }, 'DELETE');
    }

    /**
     * 获取当前用户
     */
    async getCurrentUser() {
      if (!this.token) return null;

      try {
        const result = await this.request('/auth/me');
        if (result && result.success && result.data) {
          this.user = result.data;
          // 广播：任何依赖用户资料的展示（profile-pill 等）都能在这一刻刷新。
          // ⚠️ 不能只靠"自己也监听 DOMContentLoaded 然后 await"（旧实现）：那依赖
          //   「api-client 的监听器一定先注册、且 getCurrentUser 一定先跑完」这两个巧合，
          //   实测在 sports.html / exercise-library.html 上就会漏更新，页头一直停在
          //   占位名字（"Alex"）。事件是确定的，时序是巧合。
          try {
            document.dispatchEvent(new CustomEvent('sportif:user'));
          } catch (error) {
            /* CustomEvent 在极老的浏览器上可能不存在：静默降级，不影响取用户 */
          }
          return this.user;
        }
        return null;
      } catch (error) {
        console.error('Failed to get current user:', error);
        return null;
      }
    }

    /**
     * 更新当前用户的可编辑资料（昵称）。
     *
     * 走 `_postJson` 而不是 `request()`：昵称被后端拒绝时需要把原因说清楚
     * （空 / 超长），而不是被 401 跳转逻辑或 `error.detail` 吞掉。
     */
    updateNickname(nickname) {
      return this._postJson('/auth/me', { nickname }, 'PATCH');
    }

    /**
     * 「我的」页四个数据卡（训练天数 / 完成训练 / 累计时长 / 连续天数）。
     *
     * 全部由后端从**已完成**会话聚合，前端不再有任何写死的数字。
     */
    async getTrainingStats() {
      const result = await this.request('/training/stats');
      return result && result.success && result.data ? result.data : null;
    }

    /**
     * 训练计划 API
     */
    async getTrainingPlans() {
      return await this.request('/training/plans');
    }

    async getTrainingPlan(planId) {
      return await this.request(`/training/plans/${planId}`);
    }

    async createTrainingPlan(planData) {
      return await this.request('/training/plans', {
        method: 'POST',
        body: JSON.stringify(planData)
      });
    }

    /**
     * 训练会话 API
     */
    async getTrainingSessions(planId = null) {
      const query = planId ? `?plan_id=${planId}` : '';
      return await this.request(`/training/sessions${query}`);
    }

    async getTrainingSession(sessionId) {
      return await this.request(`/training/sessions/${sessionId}`);
    }

    /**
     * 获取"当前计划为什么长这样"：来源（基因/练后反馈）、最后微调时间与原因、
     * 参数前后变化、安全项、以及每条规则的证据强度与 PMID。
     *
     * 训练计划页与基因页共用这一份数据（`GET /training/plans/<id>/optimization`）。
     */
    async getPlanOptimization(planId) {
      return await this.request(`/training/plans/${planId}/optimization`);
    }

    async createTrainingSession(sessionData) {
      return await this.request('/training/sessions', {
        method: 'POST',
        body: JSON.stringify(sessionData)
      });
    }

    async updateTrainingSession(sessionId, sessionData) {
      return await this.request(`/training/sessions/${sessionId}`, {
        method: 'PATCH',
        body: JSON.stringify(sessionData)
      });
    }

    /**
     * 结束训练：写入完成状态与训练时长
     *
     * 2026-10-10 之前这个方法**只被调用、从未定义**（`training-active-app.js` 调它，
     * api-client 里没有），TypeError 又被调用方的 try/catch 吞掉，导致训练记录永远
     * 写不进库（计划页完成数/时长/进度一直是 0）。现在补上，后端
     * `PATCH /training/sessions/<id>` 同时接受 PATCH 与 PUT。
     *
     * @param {string} sessionId 训练会话 ID
     * @param {object} sessionData `{ completed, duration_minutes, exercises?, notes? }`
     */
    async completeTrainingSession(sessionId, sessionData) {
      return await this.request(`/training/sessions/${sessionId}`, {
        method: 'PATCH',
        body: JSON.stringify(sessionData)
      });
    }

    /**
     * 提交训练反馈（量表：fatigue/soreness/pain 0-10，completion_rate 0-100）
     */
    async submitSessionFeedback(sessionId, feedbackData) {
      return await this.request(`/training/sessions/${sessionId}/feedback`, {
        method: 'POST',
        body: JSON.stringify(feedbackData)
      });
    }

    /**
     * 训练历史 API
     */
    async getTrainingHistory(limit = 20) {
      return await this.request(`/training/history?limit=${limit}`);
    }

    /**
     * 用户档案 API
     */
    async getUserProfile() {
      const result = await this.request('/profiles/');
      return result && result.data ? result.data : null;
    }

    async updateUserProfile(profileData) {
      return await this.request('/profiles/', {
        method: 'POST',
        body: JSON.stringify(profileData)
      });
    }

    // NOTE: the backend has no API for the exercise library, physique data or
    // raw gene data yet, so no client methods exist for them. The exercise
    // library reads bundled local JSON (data/exercise-dataset-client.js) and
    // the gene workflow uses data/genetic-repository.js -> /genetic/*.
    // Do not add methods here for endpoints that do not exist.

    /**
     * 检查认证状态
     */
    isAuthenticated() {
      return !!this.token;
    }

    /**
     * 保护页面（需要登录）
     */
    requireAuth() {
      if (!this.isAuthenticated()) {
        window.location.href = 'login.html';
        return false;
      }
      return true;
    }
  }

  // 创建全局实例
  window.apiClient = new ApiClient();

  /** 后端认可的三个等级（其它值一律按 free 处理，避免拼错就"变成付费用户"）。 */
  const MEMBERSHIP_TIERS = ['free', 'premium', 'professional'];

  /**
   * 从 `/auth/me` 的响应里取**当前生效**的会员等级。
   *
   * 三处容易踩空，所以集中成一个函数、两个页面共用：
   *  · 字段在 `data.membership.tier`（`data.tier` 是不存在的写法）；
   *  · 会员等级分大小写（`Premium`），不归一化会掉进 `MEMBERSHIP_LABELS[...] || 'FREE'` 兜底；
   *  · 没有会员记录 / 等级名认不出时**必须回 free**，不能让页面显示一个并不存在的权益。
   *
   * @param {object|null} user `/auth/me` 的 `data`
   * @returns {'free'|'premium'|'professional'}
   */
  function getMembershipTier(user) {
    if (!user) return 'free';
    const raw = user.membership && user.membership.tier;
    if (typeof raw !== 'string') return 'free';
    const tier = raw.trim().toLowerCase();
    return MEMBERSHIP_TIERS.includes(tier) ? tier : 'free';
  }

  window.SportifAccount = window.SportifAccount || {};
  window.SportifAccount.MEMBERSHIP_TIERS = MEMBERSHIP_TIERS;
  window.SportifAccount.getMembershipTier = getMembershipTier;

  /**
   * 页面上该显示的昵称：用户选过就用昵称，没选过（NULL）才回退到邮箱前缀。
   *
   * 这个回退**只发生在渲染时**，不会被写回数据库 —— 否则一个从未确认过的猜测
   * 就变成了用户资料，之后连"他到底设没设过昵称"都查不出来。
   */
  function getDisplayNickname(user) {
    if (!user) return '';
    const nickname = typeof user.nickname === 'string' ? user.nickname.trim() : '';
    if (nickname) return nickname;
    const email = typeof user.email === 'string' ? user.email : '';
    return email.split('@')[0] || '';
  }

  window.SportifAccount.getDisplayNickname = getDisplayNickname;

  // 更新页面中的用户信息显示
  function updateUserDisplay() {
    if (!window.apiClient.user) return;

    const user = window.apiClient.user;
    // 昵称优先后端字段，没设过才回退邮箱前缀。
    const nickname = getDisplayNickname(user);
    const avatarLetter = (nickname.charAt(0) || '?').toUpperCase();

    // 更新所有 profile-pill
    document.querySelectorAll('.profile-pill').forEach(pill => {
      const avatar = pill.querySelector('.avatar');
      if (avatar) {
        avatar.textContent = avatarLetter;
      }

      // 名字用**带标记的类名**取，不用 `querySelectorAll('span')[1]`：
      // 后者依赖"pill 里恰好只有两个 span"，任何一处加图标/分隔符都会静默取错节点
      // （而且标签选择器在测试桩里根本选不中，等于这条路径永远没被测过）。
      const name = pill.querySelector('.profile-pill__name');
      if (name) {
        name.textContent = nickname;
      }
    });
  }

  // 用户资料一到就刷新页头（见 getCurrentUser 里的广播说明）
  document.addEventListener('sportif:user', updateUserDisplay);

  // 页面加载时检查认证状态
  document.addEventListener('DOMContentLoaded', async () => {
    // 找回密码 / 重置密码 / 验证邮箱必须能在**未登录**时访问：忘记密码的人本来
    // 就没有有效会话，若把它们当受保护页面，用户会被立刻弹回登录页 —— 整个流程
    // 从第一步就断了。
    const publicPages = [
      'login.html',
      'register.html',
      'forgot-password.html',
      'reset-password.html',
      'verify-email.html',
    ];
    const currentPage = window.location.pathname.split('/').pop();

    if (!publicPages.includes(currentPage)) {
      if (window.apiClient.isAuthenticated()) {
        await window.apiClient.getCurrentUser();
        updateUserDisplay(); // 更新用户显示
      } else {
        window.location.href = 'login.html';
      }
    }
  });

})();
