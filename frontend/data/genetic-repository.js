/**
 * Genetic Repository
 * 基因分析数据仓库 - API 调用封装
 */

(function() {
  'use strict';

  // Same origin as the page: the Flask backend serves both this frontend and
  // the API, so a relative base avoids pinning a port here.
  const API_BASE_URL = '/api/v1';

  /**
   * 错误文案取当前语言。
   *
   * 这些 message 会被页面 `alert(error.message)` 直接展示，所以不能写死中文 ——
   * 否则英文界面会出现「Upload failed: 上传失败」。词条在 script.js 公共词典的 `err_*`。
   * 本文件被 genes.html / gene-detail.html 引入，两页都会加载 script.js；
   * 万一 `t` 不可用（脚本被单独引用），回落中文原文，界面仍是可读的。
   */
  const message = (key, fallback) => (typeof t === 'function' ? t(key) : fallback);

  class GeneticRepository {
    constructor() {
      this.apiClient = window.apiClient;
    }

    /**
     * 获取认证 token
     */
    _getToken() {
      return localStorage.getItem('sportif-token');
    }

    /**
     * 通用请求头
     */
    _getHeaders(isFormData = false) {
      const headers = {};
      const token = this._getToken();

      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      if (!isFormData) {
        headers['Content-Type'] = 'application/json';
      }

      return headers;
    }

    /**
     * 上传 VCF 文件
     * @param {File} file - VCF 文件对象
     * @returns {Promise<Object>} 上传结果
     */
    async uploadVCF(file) {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch(`${API_BASE_URL}/genetic/files/upload`, {
        method: 'POST',
        headers: this._getHeaders(true),
        body: formData
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || message('err_upload_failed', '上传失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_upload_failed', '上传失败'));
    }

    /**
     * 获取文件列表
     * @returns {Promise<Array>} 文件列表
     */
    async getFileList() {
      const response = await fetch(`${API_BASE_URL}/genetic/files`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_file_list_failed', '获取文件列表失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data.files || [];
      }
      return [];
    }

    /**
     * 获取文件详情
     * @param {string} fileId - 文件 ID
     * @returns {Promise<Object>} 文件详情
     */
    async getFileDetail(fileId) {
      const response = await fetch(`${API_BASE_URL}/genetic/files/${fileId}`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_file_detail_failed', '获取文件详情失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_file_detail_failed', '获取文件详情失败'));
    }

    /**
     * 提交用户同意
     * @param {string} fileId - 文件 ID
     * @param {Object} consentData - 同意数据
     * @returns {Promise<Object>} 同意结果
     */
    async submitConsent(fileId, consentData) {
      const response = await fetch(`${API_BASE_URL}/genetic/files/${fileId}/consent`, {
        method: 'POST',
        headers: this._getHeaders(),
        body: JSON.stringify(consentData)
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || message('err_consent_failed', '提交同意失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_consent_failed', '提交同意失败'));
    }

    /**
     * 开始分析
     * @param {string} fileId - 文件 ID
     * @param {string} analysisType - 分析类型（默认 sports_performance）
     * @returns {Promise<Object>} 分析任务信息
     */
    async startAnalysis(fileId, analysisType = 'sports_performance') {
      const response = await fetch(`${API_BASE_URL}/genetic/files/${fileId}/analyze`, {
        method: 'POST',
        headers: this._getHeaders(),
        body: JSON.stringify({ analysis_type: analysisType })
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error?.message || message('err_analysis_start_failed', '开始分析失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_analysis_start_failed', '开始分析失败'));
    }

    /**
     * 查询分析状态
     * @param {string} jobId - 任务 ID
     * @returns {Promise<Object>} 任务状态
     */
    async getAnalysisStatus(jobId) {
      const response = await fetch(`${API_BASE_URL}/genetic/jobs/${jobId}`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_analysis_status_failed', '获取分析状态失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_analysis_status_failed', '获取分析状态失败'));
    }

    /**
     * 轮询分析状态（直到完成或失败）
     * @param {string} jobId - 任务 ID
     * @param {Function} onProgress - 进度回调函数
     * @param {number} interval - 轮询间隔（毫秒，默认 2000）
     * @returns {Promise<Object>} 最终任务状态
     */
    async pollAnalysisStatus(jobId, onProgress = null, interval = 2000) {
      return new Promise((resolve, reject) => {
        const poll = async () => {
          try {
            const status = await this.getAnalysisStatus(jobId);

            if (onProgress) {
              onProgress(status);
            }

            if (status.status === 'completed') {
              resolve(status);
            } else if (status.status === 'failed') {
              reject(new Error(status.error_message || message('err_analysis_failed', '分析失败')));
            } else {
              // 继续轮询
              setTimeout(poll, interval);
            }
          } catch (error) {
            reject(error);
          }
        };

        poll();
      });
    }

    /**
     * 获取报告列表
     * @returns {Promise<Array>} 报告列表
     */
    async getReports() {
      const response = await fetch(`${API_BASE_URL}/genetic/reports`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_report_list_failed', '获取报告列表失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data.reports || [];
      }
      return [];
    }

    /**
     * 获取报告详情
     * @param {string} reportId - 报告 ID
     * @returns {Promise<Object>} 报告详情
     */
    async getReportDetail(reportId) {
      const response = await fetch(`${API_BASE_URL}/genetic/reports/${reportId}`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_report_detail_failed', '获取报告详情失败'));
      }

      const result = await response.json();
      if (result.success) {
        return result.data;
      }
      throw new Error(message('err_report_detail_failed', '获取报告详情失败'));
    }

    /**
     * 删除基因文件
     * @param {string} fileId - 文件 ID
     * @returns {Promise<boolean>} 删除成功
     */
    async deleteFile(fileId) {
      const response = await fetch(`${API_BASE_URL}/genetic/files/${fileId}`, {
        method: 'DELETE',
        headers: this._getHeaders()
      });

      if (!response.ok) {
        throw new Error(message('err_file_delete_failed', '删除文件失败'));
      }

      const result = await response.json();
      return result.success;
    }

    /**
     * 获取缓存的报告（减少 API 调用）
     * @param {string} reportId - 报告 ID
     * @param {number} maxAge - 最大缓存时间（毫秒，默认 30 天）
     * @returns {Promise<Object>} 报告详情
     */
    async getCachedReport(reportId, maxAge = 30 * 24 * 60 * 60 * 1000) {
      const cacheKey = `genetic-report-${reportId}`;
      const cached = localStorage.getItem(cacheKey);

      if (cached) {
        try {
          const data = JSON.parse(cached);
          const age = Date.now() - data.timestamp;

          if (age < maxAge) {
            return data.report;
          }
        } catch (e) {
          // 缓存损坏，清除
          localStorage.removeItem(cacheKey);
        }
      }

      // 获取新数据
      const report = await this.getReportDetail(reportId);

      // 缓存
      localStorage.setItem(cacheKey, JSON.stringify({
        timestamp: Date.now(),
        report: report
      }));

      return report;
    }

    /**
     * 清除所有缓存的报告
     */
    clearReportCache() {
      const keys = Object.keys(localStorage);
      keys.forEach(key => {
        if (key.startsWith('genetic-report-')) {
          localStorage.removeItem(key);
        }
      });
    }
  }

  // 全局暴露
  window.GeneticRepository = GeneticRepository;
  window.geneticRepository = new GeneticRepository();

})();
