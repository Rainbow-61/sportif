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
          const error = await response.json();
          throw new Error(error.detail || 'Request failed');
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
        body: JSON.stringify({ email, password })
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
     * 获取当前用户
     */
    async getCurrentUser() {
      if (!this.token) return null;

      try {
        const result = await this.request('/auth/me');
        if (result && result.success && result.data) {
          this.user = result.data;
          return this.user;
        }
        return null;
      } catch (error) {
        console.error('Failed to get current user:', error);
        return null;
      }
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

  // 更新页面中的用户信息显示
  function updateUserDisplay() {
    if (!window.apiClient.user) return;

    const user = window.apiClient.user;
    const nickname = user.email.split('@')[0]; // 从邮箱提取昵称
    const avatarLetter = nickname.charAt(0).toUpperCase();

    // 更新所有 profile-pill
    document.querySelectorAll('.profile-pill').forEach(pill => {
      const avatar = pill.querySelector('.avatar');
      if (avatar) {
        avatar.textContent = avatarLetter;
      }

      // 更新名字（profile-pill 下的第二个 span）
      const spans = pill.querySelectorAll('span');
      if (spans.length > 1) {
        spans[1].textContent = nickname;
      }
    });
  }

  // 页面加载时检查认证状态
  document.addEventListener('DOMContentLoaded', async () => {
    const publicPages = ['login.html', 'register.html'];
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
