/**
 * Genes App - 基因档案主应用
 * 处理 4 种用户状态的视图切换和交互
 */

(function() {
  'use strict';

  const repo = window.geneticRepository;
  const apiClient = window.apiClient;

  // 应用状态
  let appState = {
    userTier: 'free', // free | premium | professional
    files: [],
    currentFile: null,
    currentJob: null,
    currentReport: null,
    //: 当前计划的优化说明（GET /plans/<id>/optimization）；无计划时为 null
    optimization: null,
    view: 'loading' // loading | no_access | empty | uploading | quality_check | consent | analyzing | report
  };

  /**
   * 初始化应用
   */
  async function init() {
    console.log('基因档案应用初始化...');

    // 检查登录状态
    const token = localStorage.getItem('sportif-token');
    if (!token) {
      window.location.href = 'login.html';
      return;
    }

    // 获取用户信息（从 apiClient）
    try {
      await apiClient.getCurrentUser();
      appState.userTier = apiClient.user?.membership?.tier || 'free';
      console.log('用户等级:', appState.userTier);
    } catch (error) {
      console.error('获取用户信息失败:', error);
    }

    // 根据用户等级决定视图
    if (appState.userTier === 'free') {
      renderNoAccess();
      return;
    }

    // Premium/Professional 用户 - 加载数据
    await loadUserData();
  }

  /**
   * 加载用户基因数据
   */
  async function loadUserData() {
    try {
      // 先查报告列表
      const reports = await repo.getReports();

      if (reports && reports.length > 0) {
        // 有报告 - 显示报告视图
        appState.currentReport = reports[0]; // 最新报告
        appState.view = 'report';
        await loadReportDetail(appState.currentReport.report_id);
        await loadPlanOptimization();
        renderReportViewSafely();
      } else {
        // 无报告 - 查文件列表
        const files = await repo.getFileList();
        appState.files = files;

        if (files && files.length > 0) {
          // 有文件 - 检查状态
          const file = files[0];
          appState.currentFile = file;

          if (file.status === 'quality_checked') {
            // 需要用户同意
            appState.view = 'consent';
            renderConsentView();
          } else if (file.status === 'analyzing') {
            // 分析中
            appState.view = 'analyzing';
            renderAnalyzingView();
          }
        } else {
          // 无文件 - 显示上传界面
          appState.view = 'empty';
          renderEmptyView();
        }
      }
    } catch (error) {
      console.error('加载数据失败:', error);
      appState.view = 'empty';
      renderEmptyView();
    }
  }

  /**
   * 渲染报告视图，但把渲染异常与"分析结果"彻底分开
   *
   * 2026-10-11 真实事故：面板里 `references` 字段类型不一致（6 个数组 / 23 个字符串），
   * 渲染时 `.map()` 抛错 → 冒泡到 `checkStatus` 的 catch → 弹出"分析失败"，
   * 但分析其实已经成功、报告也入库了，用户以为数据白跑了。
   * 现在渲染失败只提示"报告已生成但页面渲染出错"，不再谎报分析失败。
   */
  function renderReportViewSafely() {
    try {
      renderReportView();
    } catch (error) {
      console.error('报告渲染失败（分析本身已成功）:', error);
      const main = document.getElementById('genes-main');
      if (main) {
        main.innerHTML = `
          <div class="report-header">
            <h1 class="archive-title">✅ 你的基因档案已生成</h1>
            <p class="archive-desc">分析已完成并入库，但这一页渲染时出错了。</p>
          </div>
          <div class="panel" style="border-left: 4px solid #f87171;">
            <p style="margin: 0 0 0.5rem 0;"><strong>渲染错误：</strong>${escapeHtmlText(error && error.message)}</p>
            <p style="margin: 0; color: var(--muted); font-size: 0.875rem;">
              数据没有丢失：报告与位点结论都已保存在服务器上。刷新页面可重试；
              若持续出现，请把这条错误信息反馈给我们。
            </p>
          </div>
        `;
      }
      alert(`报告已生成，但页面渲染出错：${(error && error.message) || error}`);
    }
  }

  /**
   * 防御性数组：面板/报告里的字段可能是数组、字符串或缺失
   *
   * 面板的 `references` 就是"6 个数组 + 23 个字符串"，直接用 `.map()` 会炸。
   */
  function toArray(value) {
    if (Array.isArray(value)) return value;
    if (value === null || value === undefined || value === '') return [];
    return String(value).split(/\s*\/\s*|；/).map(item => item.trim()).filter(Boolean);
  }

  /**
   * 加载"训练建议"的依据：当前计划的优化说明（基因 + 练后反馈）
   *
   * 与训练计划页共用同一份数据（`GET /training/plans/<id>/optimization`），
   * 因此两页的规则、数值与证据不会各说一套。没有计划时返回 null，
   * 页面回退到"报告级建议"（按位点列出训练相关结论）。
   */
  async function loadPlanOptimization() {
    appState.optimization = null;
    try {
      const plansResponse = await apiClient.getTrainingPlans();
      const plans = plansResponse?.data || plansResponse || [];
      if (!Array.isArray(plans) || plans.length === 0) return;

      const plan = plans.find(item => item.status === 'active') || plans[0];
      const optimizationResponse = await apiClient.getPlanOptimization(plan.id);
      const optimization = optimizationResponse?.data || optimizationResponse;
      if (optimization) {
        appState.optimization = { ...optimization, planId: plan.id, planGoal: plan.primary_goal };
      }
    } catch (error) {
      console.warn('加载计划优化说明失败（回退到报告级建议）:', error);
      appState.optimization = null;
    }
  }

  /**
   * 加载报告详情
   */
  async function loadReportDetail(reportId) {
    try {
      const report = await repo.getCachedReport(reportId);
      appState.currentReport = { ...appState.currentReport, ...report };
    } catch (error) {
      console.error('加载报告详情失败:', error);
    }
  }

  /**
   * 渲染：无权限视图（免费用户）
   */
  function renderNoAccess() {
    const main = document.getElementById('genes-main');
    main.innerHTML = `
      <p class="archive-eyebrow">演示模式</p>
      <h1 class="archive-title">基因档案已锁定</h1>
      <p class="archive-desc">
        免费版仅展示演示内容。升级到 <strong>Premium</strong> 或 <strong>Professional</strong>
        解锁基因分析功能。
      </p>

      <div style="margin: 2rem 0;">
        <a href="my.html" class="btn-primary">升级会员</a>
      </div>

      <h2 style="font-size: 1.25rem; margin: 3rem 0 1.5rem;">功能预览</h2>

      <div class="gene-index-grid">
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>ACTN3</h3>
          <p>快肌纤维 · 爆发力</p>
        </div>
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>ACE</h3>
          <p>心血管适应 · 耐力</p>
        </div>
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>SOD2</h3>
          <p>抗氧化 · 恢复</p>
        </div>
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>IL6</h3>
          <p>炎症反应 · 恢复</p>
        </div>
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>ADRB2</h3>
          <p>脂肪代谢 · 减脂</p>
        </div>
        <div class="gene-card demo-card">
          <span class="slip-tag">DEMO</span>
          <h3>COL1A1</h3>
          <p>结缔组织 · 损伤风险</p>
        </div>
      </div>

      <div style="margin: 3rem 0; padding: 1.5rem; background: rgba(255,255,255,0.03); border-radius: 8px;">
        <h3 style="font-size: 1rem; margin-bottom: 0.75rem;">基因分析可以帮助你：</h3>
        <ul style="margin: 0; padding-left: 1.5rem; line-height: 1.8;">
          <li>了解你的运动天赋倾向（爆发力/耐力）</li>
          <li>优化训练计划和强度</li>
          <li>识别运动损伤风险</li>
          <li>个性化恢复策略</li>
          <li>提升训练效率</li>
        </ul>
      </div>
    `;
  }

  /**
   * 渲染：空状态视图（未上传文件）
   */
  function renderEmptyView() {
    const main = document.getElementById('genes-main');
    main.innerHTML = `
      <h1 class="archive-title">上传你的基因数据</h1>
      <p class="archive-desc">
        支持 <code>.vcf</code> 和 <code>.vcf.gz</code> 格式的基因数据文件
      </p>

      <div class="upload-zone" id="upload-zone">
        <div class="upload-icon">📤</div>
        <p class="upload-text">将 VCF 文件拖到这里</p>
        <p class="upload-subtext">或</p>
        <button class="btn-primary" id="select-file-btn">选择文件</button>
        <input type="file" id="file-input" accept=".vcf,.vcf.gz" style="display: none;">
      </div>

      <div class="info-section">
        <h3>如何获取基因数据？</h3>
        <ul>
          <li>23andMe: 下载原始数据 (Raw Data)</li>
          <li>AncestryDNA: 导出 DNA 数据</li>
          <li>其他基因检测公司提供的 VCF 文件</li>
        </ul>
      </div>

      <div class="privacy-notice">
        <p>🔒 你的数据将被加密存储，仅用于个性化训练建议</p>
      </div>
    `;

    // 绑定上传事件
    setupUploadHandlers();
  }

  /**
   * 设置文件上传处理
   */
  function setupUploadHandlers() {
    const uploadZone = document.getElementById('upload-zone');
    const fileInput = document.getElementById('file-input');
    const selectBtn = document.getElementById('select-file-btn');

    // 点击选择文件
    selectBtn.addEventListener('click', () => {
      fileInput.click();
    });

    // 文件选择
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (file) {
        handleFileUpload(file);
      }
    });

    // 拖拽上传
    uploadZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      uploadZone.classList.add('drag-over');
    });

    uploadZone.addEventListener('dragleave', () => {
      uploadZone.classList.remove('drag-over');
    });

    uploadZone.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadZone.classList.remove('drag-over');

      const file = e.dataTransfer.files[0];
      if (file) {
        handleFileUpload(file);
      }
    });
  }

  /**
   * 处理文件上传
   */
  async function handleFileUpload(file) {
    // 验证文件类型
    if (!file.name.endsWith('.vcf') && !file.name.endsWith('.vcf.gz')) {
      alert('仅支持 .vcf 或 .vcf.gz 格式');
      return;
    }

    // 显示上传中状态
    appState.view = 'uploading';
    renderUploadingView(file.name);

    try {
      const result = await repo.uploadVCF(file);
      console.log('上传成功:', result);

      appState.currentFile = result;
      appState.view = 'quality_check';
      renderQualityCheckView(result);

    } catch (error) {
      console.error('上传失败:', error);
      alert(`上传失败: ${error.message}`);
      renderEmptyView();
    }
  }

  /**
   * 渲染：上传中视图
   */
  function renderUploadingView(filename) {
    const main = document.getElementById('genes-main');
    main.innerHTML = `
      <h1 class="archive-title">正在上传...</h1>
      <p class="archive-desc">${filename}</p>

      <div class="progress-container">
        <div class="progress-bar">
          <div class="progress-fill uploading"></div>
        </div>
        <p class="progress-text">文件上传中，请稍候</p>
      </div>
    `;
  }

  /**
   * 渲染：质量检查视图
   */
  function renderQualityCheckView(fileData) {
    const main = document.getElementById('genes-main');
    const qr = fileData.quality_report;

    main.innerHTML = `
      <h1 class="archive-title">✅ 文件上传成功</h1>
      <p class="archive-desc">质量检查完成</p>

      <div class="quality-report">
        <h3>质量报告</h3>

        <div class="quality-grid">
          <div class="quality-item">
            <span class="quality-label">文件名</span>
            <span class="quality-value">${fileData.original_filename || '未知'}</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">参考基因组</span>
            <span class="quality-value">${qr.genome_version}</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">样本数</span>
            <span class="quality-value">${qr.sample_count}</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">变异位点数</span>
            <span class="quality-value">${qr.variant_count?.toLocaleString() || '未知'}</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">目标 SNP 覆盖</span>
            <span class="quality-value">${
              qr.inferred_hom_ref_snps
                ? `${qr.covered_snps} 直接观测 + ${qr.inferred_hom_ref_snps} 推定参考 / ${qr.total_snps}`
                : `${qr.covered_snps}/${qr.total_snps}`
            }</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">质量评分</span>
            <span class="quality-value">${(qr.quality_score * 100).toFixed(0)}%</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">置信度</span>
            <span class="quality-value confidence-${qr.confidence_level}">${qr.confidence_level}</span>
          </div>
          <div class="quality-item">
            <span class="quality-label">可分析性</span>
            <span class="quality-value">${qr.is_sufficient ? '✅ 充足' : '⚠️ 不足'}</span>
          </div>
        </div>

        ${qr.is_sufficient ? `
          <div style="margin-top: 2rem;">
            <button class="btn-primary" id="proceed-consent-btn">继续 →</button>
          </div>
        ` : `
          <div class="warning-box">
            <p>⚠️ 文件质量不足，可能影响分析准确性</p>
            <button class="btn-secondary" id="upload-another-btn">上传其他文件</button>
          </div>
        `}
      </div>
    `;

    // 绑定按钮
    const proceedBtn = document.getElementById('proceed-consent-btn');
    if (proceedBtn) {
      proceedBtn.addEventListener('click', () => {
        appState.view = 'consent';
        renderConsentView();
      });
    }

    const uploadAnotherBtn = document.getElementById('upload-another-btn');
    if (uploadAnotherBtn) {
      uploadAnotherBtn.addEventListener('click', () => {
        appState.view = 'empty';
        renderEmptyView();
      });
    }
  }

  /**
   * 渲染：同意视图
   */
  function renderConsentView() {
    const main = document.getElementById('genes-main');
    main.innerHTML = `
      <h1 class="archive-title">知情同意</h1>
      <p class="archive-desc">请仔细阅读并同意以下条款</p>

      <div class="consent-form">
        <div class="consent-section">
          <h3>数据使用说明</h3>
          <p>我们将分析你的基因数据中的 <strong>29 个运动相关 SNP 位点</strong>，覆盖 7 大类别：</p>
          <ul>
            <li><strong>爆发力</strong> (3 个位点) - ACTN3, AGT, BDKRB2</li>
            <li><strong>耐力</strong> (7 个位点) - ACE, PPARA, PPARGC1A, VEGFA, HIF1A, NRF1, PPARG</li>
            <li><strong>恢复能力</strong> (5 个位点) - SOD2, IL6, TNF, IL6R, IL10</li>
            <li><strong>代谢</strong> (4 个位点) - ADRB2, FTO, PPARG, FABP2</li>
            <li><strong>损伤风险</strong> (7 个位点) - COL1A1, COL5A1, GDF5, IGF2, MMP3, LMNA, AMPD1</li>
            <li><strong>心脏风险</strong> (2 个位点) - MYBPC3, TNNT2</li>
            <li><strong>运动动机</strong> (1 个位点) - DRD2</li>
          </ul>
          <p style="margin-top: 0.75rem; color: var(--muted); font-size: 0.875rem;">
            基因面板版本: v3.0 | 参考基因组: GRCh38
          </p>
        </div>

        <div class="consent-section">
          <h3>隐私保护</h3>
          <ul>
            <li>你的原始基因文件将被<strong>加密存储</strong></li>
            <li>分析结果仅用于<strong>个性化训练建议</strong></li>
            <li>数据不会被分享给第三方</li>
            <li>你可以随时删除数据</li>
          </ul>
        </div>

        <div class="consent-section">
          <h3>免责声明</h3>
          <ul>
            <li>基因分析结果仅供参考，不构成医疗建议</li>
            <li>结果受限于当前科学证据，可能随研究进展更新</li>
            <li>训练效果受多种因素影响（环境、训练、营养等）</li>
          </ul>
        </div>

        <div class="consent-checkbox">
          <label>
            <input type="checkbox" id="consent-analyze">
            <span>我同意分析我的基因数据用于运动表现分析</span>
          </label>
        </div>

        <div class="consent-checkbox">
          <label>
            <input type="checkbox" id="consent-save">
            <span>我同意保存原始基因文件（用于未来的重新解读）</span>
          </label>
        </div>

        <div style="margin-top: 2rem; display: flex; gap: 1rem;">
          <button class="btn-secondary" id="cancel-consent-btn">取消</button>
          <button class="btn-primary" id="submit-consent-btn" disabled>同意并开始分析</button>
        </div>
      </div>
    `;

    // 绑定复选框
    const analyzeCheckbox = document.getElementById('consent-analyze');
    const saveCheckbox = document.getElementById('consent-save');
    const submitBtn = document.getElementById('submit-consent-btn');

    const updateSubmitBtn = () => {
      submitBtn.disabled = !analyzeCheckbox.checked;
    };

    analyzeCheckbox.addEventListener('change', updateSubmitBtn);
    saveCheckbox.addEventListener('change', updateSubmitBtn);

    // 提交同意
    submitBtn.addEventListener('click', async () => {
      submitBtn.disabled = true;
      submitBtn.textContent = '提交中...';

      try {
        // 统一使用 id 字段
        const fileId = appState.currentFile.id;

        // 提交 analyze 同意
        await repo.submitConsent(fileId, {
          consent_type: 'analyze',
          consent_given: true,
          purpose: '运动表现分析'
        });

        // 提交 save 同意（如果勾选）
        if (saveCheckbox.checked) {
          await repo.submitConsent(fileId, {
            consent_type: 'save',
            consent_given: true,
            storage_duration: '长期'
          });
        }

        // 开始分析
        const job = await repo.startAnalysis(fileId);
        appState.currentJob = job;
        appState.view = 'analyzing';
        renderAnalyzingView();

        // 开始轮询状态
        pollAnalysisStatus(job.job_id);

      } catch (error) {
        console.error('提交同意失败:', error);
        alert(`提交失败: ${error.message}`);
        submitBtn.disabled = false;
        submitBtn.textContent = '同意并开始分析';
      }
    });

    // 取消
    document.getElementById('cancel-consent-btn').addEventListener('click', () => {
      if (confirm('确定要取消吗？你可以稍后再来分析。')) {
        appState.view = 'empty';
        renderEmptyView();
      }
    });
  }

  /**
   * 渲染：分析中视图
   */
  function renderAnalyzingView() {
    const main = document.getElementById('genes-main');
    main.innerHTML = `
      <h1 class="archive-title">⏳ 正在分析你的基因数据...</h1>
      <p class="archive-desc">这通常需要 2-5 分钟</p>

      <div class="progress-container">
        <div class="progress-bar">
          <div class="progress-fill analyzing"></div>
        </div>
        <p class="progress-text" id="analysis-status">正在提取 SNP 位点...</p>
      </div>

      <div class="analysis-steps">
        <div class="step-item" id="step-validate">
          <span class="step-icon">⏳</span>
          <span class="step-label">文件验证</span>
        </div>
        <div class="step-item" id="step-extract">
          <span class="step-icon">⏳</span>
          <span class="step-label">SNP 提取</span>
        </div>
        <div class="step-item" id="step-analyze">
          <span class="step-icon">⏳</span>
          <span class="step-label">表型分析</span>
        </div>
        <div class="step-item" id="step-report">
          <span class="step-icon">⏳</span>
          <span class="step-label">报告生成</span>
        </div>
      </div>
    `;
  }

  /**
   * 轮询分析状态
   */
  async function pollAnalysisStatus(jobId) {
    const statusText = document.getElementById('analysis-status');
    const progressFill = document.querySelector('.progress-fill');

    const checkStatus = async () => {
      try {
        const status = await repo.getAnalysisStatus(jobId);

        // 更新进度条
        if (progressFill) {
          progressFill.style.width = `${status.progress || 0}%`;
        }

        // 更新状态文本
        if (statusText) {
          statusText.textContent = status.current_step || '正在分析...';
        }

        // 更新步骤图标
        const progress = status.progress || 0;
        if (progress >= 20) {
          const step1 = document.getElementById('step-validate');
          if (step1) {
            step1.querySelector('.step-icon').textContent = '✅';
            step1.classList.add('completed');
          }
        }
        if (progress >= 40) {
          const step2 = document.getElementById('step-extract');
          if (step2) {
            step2.querySelector('.step-icon').textContent = '✅';
            step2.classList.add('completed');
          }
        }
        if (progress >= 60) {
          const step3 = document.getElementById('step-analyze');
          if (step3) {
            step3.querySelector('.step-icon').textContent = '✅';
            step3.classList.add('completed');
          }
        }
        if (progress >= 80) {
          const step4 = document.getElementById('step-report');
          if (step4) {
            step4.querySelector('.step-icon').textContent = '✅';
            step4.classList.add('completed');
          }
        }

        // 检查是否完成
        if (status.status === 'completed') {
          console.log('分析完成:', status);

          // 加载报告
          if (status.report_id) {
            await loadReportDetail(status.report_id);
            appState.view = 'report';
            // 渲染失败**不能**被当成"分析失败"：分析已经成功、报告已入库，
            // 只是页面画不出来（以前这里会冒泡到下面的 catch，弹出"分析失败: xxx"）
            renderReportViewSafely();
          }
          return true; // 停止轮询
        } else if (status.status === 'failed') {
          throw new Error(status.error_message || '分析失败');
        }

        return false; // 继续轮询
      } catch (error) {
        console.error('查询状态失败:', error);
        throw error;
      }
    };

    // 开始轮询（每 2 秒查询一次）
    try {
      while (true) {
        const isComplete = await checkStatus();
        if (isComplete) break;
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
    } catch (error) {
      console.error('分析失败:', error);
      alert(`分析失败: ${error.message}`);
      appState.view = 'empty';
      renderEmptyView();
    }
  }

  /**
   * 渲染：报告视图
   */
  function renderReportView() {
    const report = appState.currentReport;
    if (!report) {
      renderEmptyView();
      return;
    }

    const main = document.getElementById('genes-main');

    // 类别得分可视化：多维雷达图（原来是星级，看不出"维度"之间的关系，也无法表达证据量）
    const summary = report.summary || {};
    const categoriesHTML = renderCategoryRadar(summary);

    // 生成 SNP 卡片 HTML
    const findings = report.findings || [];
    const STATUS_HINT = {
      inferred_hom_ref: '纯合参考（推定）',
      not_called: '未检出',
      panel_mismatch: '面板等位基因不一致，未解读',
      error: '无法解读'
    };
    const snpCardsHTML = findings.map(snp => `
      <div class="gene-card snp-card" data-rsid="${snp.rsid}">
        <div class="snp-header">
          <h3>${snp.gene}</h3>
          <span class="snp-rsid">${snp.rsid}</span>
        </div>
        <div class="snp-genotype">${snp.display_genotype || snp.user_genotype || 'N/A'}</div>
        ${snp.status && snp.status !== 'detected' ? `<p class="snp-status">${STATUS_HINT[snp.status] || snp.status}</p>` : ''}
        <p class="snp-conclusion">${snp.phenotype_conclusion || ''}</p>
        <button class="btn-link">查看详情 →</button>
      </div>
    `).join('');

    main.innerHTML = `
      <div class="report-header">
        <h1 class="archive-title">✅ 你的基因档案</h1>
        <p class="archive-desc">
          生成于 ${new Date(report.generated_at).toLocaleDateString('zh-CN')} ·
          ${report.panel_version || 'v1.0'}
        </p>
      </div>

      <div class="report-summary">
        <h2>运动基因概览</h2>
        <div class="categories-grid">
          ${categoriesHTML}
        </div>
      </div>

      <div class="snp-section">
        <h2>基因位点详情 (${findings.length} 个)</h2>
        <div class="gene-index-grid">
          ${snpCardsHTML}
        </div>
      </div>

      <div class="recommendations-section" id="training-advice">
        <h2>训练建议</h2>
        ${generateTrainingAdviceHTML(report, appState.optimization)}
      </div>

      <div class="report-actions">
        <button class="btn-secondary" id="upload-new-btn">上传新文件</button>
        <button class="btn-primary" id="download-pdf-btn">下载 PDF 报告</button>
      </div>
    `;

    // 绑定 SNP 卡片点击
    document.querySelectorAll('.snp-card').forEach(card => {
      card.addEventListener('click', () => {
        const rsid = card.dataset.rsid;
        const snp = findings.find(s => s.rsid === rsid);
        if (snp) {
          showSNPDetail(snp);
        }
      });
    });

    // 绑定按钮
    document.getElementById('upload-new-btn')?.addEventListener('click', () => {
      if (confirm('上传新文件会覆盖当前报告，确定吗？')) {
        appState.view = 'empty';
        renderEmptyView();
      }
    });

    document.getElementById('download-pdf-btn')?.addEventListener('click', () => {
      alert('PDF 导出功能即将上线');
    });
  }

  /**
   * 类别得分可视化：多维雷达图
   *
   * 取代原来的星级（星级看不出"哪一维强、哪一维弱"，也无法交代证据量）。
   * 规则：
   *   · 只画**真正有评分的维度**（`count > 0`）——历史报告里遗留的
   *     `other: {score: 0, count: 0}` 这类空桶会被丢掉，不再出现"🧬 其他 0.0"；
   *   · 轴上只写**短维度名 + 得分**（两行），`count` 与图例项放右侧列表 ——
   *     轴标签曾把"维度名 + 得分 + (N 位点)"全塞一行，7 维时相邻标签互相压字、
   *     还盖住了 5 分/0 分刻度、侵入右侧图例；
   *   · 维度不足 3 个时雷达画不成面，退化成条形列表（不报错、不留空白）。
   */
  function renderCategoryRadar(summary) {
    const dimensions = Object.entries(summary || {})
      .filter(([, data]) => data && Number(data.count) > 0)
      .map(([key, data]) => ({
        key,
        label: getCategoryLabel(key),
        shortLabel: getCategoryShortLabel(key),
        score: Math.max(0, Math.min(5, Number(data.score) || 0)),
        count: Number(data.count) || 0,
      }));

    if (!dimensions.length) {
      return '<p class="radar-empty">本报告还没有可用于评分的位点。</p>';
    }
    if (dimensions.length < 3) {
      return renderCategoryBars(dimensions);
    }

    // 画布留出标签空间：半径 118 + 标签环 1.19 ≈ 140，四周各余 80
    const size = 440;
    const center = size / 2;
    const radius = 118;
    const labelRadius = radius * 1.19;
    const rings = 5;
    const step = (Math.PI * 2) / dimensions.length;

    const pointAt = (index, ratio, base = radius) => {
      const angle = -Math.PI / 2 + index * step;
      return {
        x: center + Math.cos(angle) * base * ratio,
        y: center + Math.sin(angle) * base * ratio,
        angle,
      };
    };

    const ringPolygons = Array.from({ length: rings }, (_, ringIndex) => {
      const ratio = (ringIndex + 1) / rings;
      const points = dimensions
        .map((_, index) => {
          const { x, y } = pointAt(index, ratio);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
      return `<polygon class="radar-ring" points="${points}" />`;
    }).join('');

    const axisLines = dimensions.map((_, index) => {
      const { x, y } = pointAt(index, 1);
      return `<line class="radar-axis" x1="${center}" y1="${center}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" />`;
    }).join('');

    const dataPoints = dimensions.map((dimension, index) =>
      pointAt(index, dimension.score / 5));
    const areaPoints = dataPoints
      .map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
      .join(' ');
    const dots = dataPoints
      .map(point => `<circle class="radar-dot" cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="3.5" />`)
      .join('');

    // 轴标签：第一行短维度名，第二行得分（数值在图外也能读，且不互相压字）
    const labels = dimensions.map((dimension, index) => {
      const { x, y, angle } = pointAt(index, 1, labelRadius);
      const cos = Math.cos(angle);
      const anchor = Math.abs(cos) < 0.25 ? 'middle' : (cos > 0 ? 'start' : 'end');
      // 顶部标签上移、底部标签下移，避免压到最外圈
      const nameY = y + (Math.sin(angle) < -0.6 ? -6 : (Math.sin(angle) > 0.6 ? 12 : 2));
      const scoreDy = Math.sin(angle) < -0.6 ? 13 : 14;
      return `
        <text class="radar-label" x="${x.toFixed(1)}" y="${nameY.toFixed(1)}" text-anchor="${anchor}">
          <tspan class="radar-label-name" x="${x.toFixed(1)}">${escapeHtmlText(dimension.shortLabel)}</tspan>
          <tspan class="radar-label-value" x="${x.toFixed(1)}" dy="${scoreDy}">${dimension.score.toFixed(1)}</tspan>
        </text>
      `;
    }).join('');

    const aria = dimensions
      .map(dimension => `${dimension.label} ${dimension.score.toFixed(1)} 分`)
      .join('，');

    const rows = dimensions.map(dimension => `
      <li>
        <span class="radar-legend-name">${escapeHtmlText(dimension.label)}</span>
        <span class="radar-legend-score">${dimension.score.toFixed(1)}</span>
        <span class="radar-legend-count">${dimension.count} 个位点</span>
      </li>
    `).join('');

    return `
      <div class="category-radar">
        <div class="radar-figure">
          <svg class="radar-chart" viewBox="0 0 ${size} ${size}" role="img"
               aria-label="${escapeHtmlText(aria)}">
            ${ringPolygons}
            ${axisLines}
            <polygon class="radar-area" points="${areaPoints}" />
            <polyline class="radar-outline" points="${areaPoints} ${areaPoints.split(' ')[0]}" />
            ${dots}
            ${labels}
          </svg>
          <p class="radar-scale">图心 0 分 · 最外圈 5 分</p>
        </div>
        <ul class="radar-legend">${rows}</ul>
      </div>
      <p class="radar-explain">
        得分为 <strong>0-5 的启发式"有利度"</strong>：由面板对该基因型的表型/训练影响文案映射而来
        （风险类按基因型类别判定），再按<strong>数据质量 0.6 + 文献证据强度 0.4</strong> 加权；
        右侧「N 个位点」是参与该维度评分的位点数。<strong>它不是临床或统计评分，也不预测运动成绩。</strong>
      </p>
    `;
  }

  /** 维度不足 3 个时的条形退化视图 */
  function renderCategoryBars(dimensions) {
    const rows = dimensions.map(dimension => `
      <div class="category-bar">
        <span class="category-label">${escapeHtmlText(dimension.label)}</span>
        <span class="category-bar-track">
          <span class="category-bar-fill" style="width: ${(dimension.score / 5 * 100).toFixed(1)}%"></span>
        </span>
        <span class="category-value">${dimension.score.toFixed(1)}</span>
        <span class="category-count">${dimension.count} 个位点</span>
      </div>
    `).join('');
    return `<div class="category-bars">${rows}</div>`;
  }

  /**
   * 获取类别标签
   */
  function getCategoryLabel(key) {
    const labels = {
      power: '💪 爆发力',
      endurance: '🏃 耐力',
      recovery: '🔋 恢复',
      metabolism: '🔥 代谢',
      injury_risk: '⚠️ 损伤风险',
      cardiac_risk: '❤️ 心脏风险',
      motivation: '🎯 运动动机',
    };
    return labels[key] || key;
  }

  /**
   * 雷达图轴标签用的短名（不带 emoji）
   *
   * 轴上的字越短越不容易互相压字：emoji 与长文案只放在右侧图例里。
   */
  function getCategoryShortLabel(key) {
    const labels = {
      power: '爆发力',
      endurance: '耐力',
      recovery: '恢复',
      metabolism: '代谢',
      injury_risk: '损伤风险',
      cardiac_risk: '心脏风险',
      motivation: '运动动机',
    };
    return labels[key] || getCategoryLabel(key);
  }

  /**
   * 生成"训练建议"HTML
   *
   * 两种形态：
   *   ① 有计划 → 规则级建议（消费 `/plans/<id>/optimization`）：按来源与层级列出命中的规则、
   *      你的基因型、证据强度、PMID，以及这条规则具体改了什么；安全项置顶。
   *      —— 这就是以前调用 `report.recommendations`（后端根本没这个字段，永远显示"暂无建议"）的位置。
   *   ② 没有计划 → 报告级建议：按位点列出与训练相关的结论，并提示建立计划后可看到规则级建议。
   */
  function generateTrainingAdviceHTML(report, optimization) {
    if (optimization && (optimization.science || []).length) {
      return renderRuleAdvice(optimization);
    }
    return renderReportLevelAdvice(report);
  }

  /** PMID → PubMed 链接（无法解析时原样显示） */
  function pmidLink(reference) {
    const digits = String(reference || '').match(/(\d{6,})/);
    if (!digits) return escapeHtmlText(reference);
    return `<a href="https://pubmed.ncbi.nlm.nih.gov/${digits[1]}/" target="_blank" rel="noopener noreferrer">${escapeHtmlText(reference)}</a>`;
  }

  function escapeHtmlText(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 规则级建议（有计划） */
  function renderRuleAdvice(optimization) {
    const safety = optimization.safety || {};
    const alerts = [];

    if (safety.halt_recommended) {
      alerts.push('⚠️ 当前建议暂停加量并优先恢复（详见训练计划页）');
    }
    if (safety.requires_medical_clearance) {
      const reasons = (safety.medical_notes || [])
        .filter(note => note && note.required)
        .map(note => note.reason)
        .filter(Boolean);
      alerts.push(`🩺 需要先完成医学评估再训练${reasons.length ? '：' + reasons.join('；') : ''}`);
    }
    (safety.restrictions || []).forEach(item => {
      alerts.push(`🚫 ${item.label || item.code}`);
    });

    const layerOrder = ['safety', 'bias', 'recovery', 'feedback'];
    const layerColors = {
      safety: '#f87171',
      bias: '#667eea',
      recovery: '#fbbf24',
      feedback: '#34d399',
    };

    const groups = layerOrder
      .map(layer => ({
        layer,
        items: (optimization.science || []).filter(item => item.layer === layer),
      }))
      .filter(group => group.items.length);

    const rulesHTML = groups.map(group => `
      <div class="rec-box" style="border-left: 3px solid ${layerColors[group.layer] || 'var(--muted)'};">
        <h4>${escapeHtmlText((group.items[0] || {}).layer_label || group.layer)}（${group.items.length} 条）</h4>
        <ul style="list-style: none; padding-left: 0;">
          ${group.items.map(item => {
            // 多基因规则（or_logic）要展示**实际命中**的那个基因，否则会张冠李戴
            const shownGene = item.matched_gene || item.gene;
            const locus = shownGene
              ? `${escapeHtmlText(shownGene)}${item.rsid ? ` · ${escapeHtmlText(item.rsid)}` : ''}`
              : '训练反馈';
            const multiGene = (item.genes || []).length > 1
              ? ` · 该规则含多基因（${(item.genes || []).map(escapeHtmlText).join('/')}）`
              : '';
            const genotype = item.your_genotype
              ? `你的基因型 <strong>${escapeHtmlText(item.your_genotype)}</strong>`
                + (item.genotype_matched ? '（命中）' : '')
              : '';
            const evidence = item.evidence_strength
              ? `证据强度：${escapeHtmlText(item.evidence_strength)}`
              : '';
            // references 可能是数组、字符串或缺失（旧面板 23/29 个位点是字符串）
            const references = toArray(item.references).map(pmidLink).join('、');
            const evidenceNote = item.evidence_note || '';
            const sourceLabel = item.source_label
              ? `来源体系：${escapeHtmlText(item.source_label)}（未提供文献）`
              : '';
            const conditions = toArray(item.feedback_conditions_display)
              .map(condition => (typeof condition === 'string' ? condition : condition.display))
              .filter(Boolean).join('；');
            const effects = toArray(item.effects).map(effect => {
              const text = typeof effect === 'string' ? effect : effect.effect;
              const reason = typeof effect === 'string' ? '' : effect.reason;
              return `
              <li style="margin-left: 1rem;">
                ${escapeHtmlText(text)}
                ${reason ? `<span style="color: var(--muted);">—— ${escapeHtmlText(reason)}</span>` : ''}
              </li>
            `;
            }).join('');

            return `
              <li style="margin-bottom: 0.9rem;">
                <div>
                  <strong>${escapeHtmlText(item.rule_name || item.rule_id)}</strong>
                  <span style="color: var(--muted); font-size: 0.8rem;">
                    ${locus}${item.phenotype ? ` · ${escapeHtmlText(item.phenotype)}` : ''}
                    ${genotype ? ` · ${genotype}` : ''}
                    ${conditions ? ` · 触发条件：${escapeHtmlText(conditions)}` : ''}
                    ${evidence ? ` · ${evidence}` : ''}
                    ${multiGene}
                  </span>
                </div>
                ${item.description ? `<div style="color: var(--muted); font-size: 0.85rem;">${escapeHtmlText(item.description)}</div>` : ''}
                <div style="font-size: 0.85rem; margin-top: 0.2rem;"><strong>对训练的影响：</strong></div>
                <ul style="margin: 0.15rem 0 0 0; padding: 0; font-size: 0.85rem;">${effects}</ul>
                ${references ? `<div style="font-size: 0.75rem; color: var(--muted); margin-top: 0.2rem;">参考：${references}</div>` : ''}
                ${evidenceNote ? `<div style="font-size: 0.75rem; color: var(--muted); margin-top: 0.2rem;">证据说明：${escapeHtmlText(evidenceNote)}</div>` : ''}
                ${sourceLabel ? `<div style="font-size: 0.75rem; color: var(--muted); margin-top: 0.2rem;">${sourceLabel}</div>` : ''}
              </li>
            `;
          }).join('')}
        </ul>
      </div>
    `).join('');

    const fineTune = optimization.last_fine_tune;
    const originNote = (optimization.origins || []).map(origin =>
      `${escapeHtmlText(origin.label || origin.source)} 命中 ${origin.rule_count || 0} 条`
    ).join(' · ');

    return `
      ${alerts.length ? `<div class="rec-box alert-box"><h4>🚨 安全提示</h4><ul>${alerts.map(alert => `<li>${escapeHtmlText(alert)}</li>`).join('')}</ul></div>` : ''}

      <p style="color: var(--muted); font-size: 0.85rem; line-height: 1.7;">
        依据：${originNote || '—'}${optimization.rules_version ? ` · 规则库 v${escapeHtmlText(optimization.rules_version)}` : ''}
        ${fineTune && fineTune.at ? ` · 最后微调 ${escapeHtmlText(new Date(fineTune.at).toLocaleString('zh-CN'))}（${escapeHtmlText(fineTune.reason || '练后反馈')}）` : ' · 尚未因练后反馈微调'}
        ${optimization.planGoal ? ` · 当前计划目标：${escapeHtmlText(optimization.planGoal)}` : ''}
      </p>

      <div class="recommendations-grid">${rulesHTML}</div>

      <p style="color: var(--muted); font-size: 0.8rem;">
        以上每条规则都会直接改变训练计划的参数或动作；完整的前后数值与安全边界见
        <a href="training-plan.html">训练计划页</a>。
      </p>
    `;
  }

  /** 报告级建议（没有训练计划时的回退） */
  function renderReportLevelAdvice(report) {
    const findings = (report && report.findings) || [];
    if (!findings.length) {
      return '<p>暂无建议</p>';
    }

    const trainingCategories = {
      power: '爆发力',
      endurance: '耐力',
      injury: '损伤风险',
      recovery: '恢复能力',
      cardiac_risk: '心脏风险',
      strength: '力量',
      metabolism: '代谢',
      nutrition: '营养',
    };
    const relevant = findings.filter(finding =>
      finding.training_impact || finding.injury_alert
      || trainingCategories[finding.category]
    );

    if (!relevant.length) {
      return '<p>暂无建议</p>';
    }

    return `
      <p style="color: var(--muted); font-size: 0.85rem;">
        你还没有训练计划：下面是按位点整理的训练相关结论。创建计划后，这里会显示
        <strong>命中的规则、证据强度与 PMID</strong>（与训练计划页共用同一份依据）。
      </p>
      <div class="recommendations-grid">
        <div class="rec-box">
          <h4>🎯 与训练相关的位点（${relevant.length} 个）</h4>
          <ul>
            ${relevant.map(finding => `
              <li style="margin-bottom: 0.5rem;">
                <strong>${escapeHtmlText(finding.gene)}</strong>
                ${finding.rsid ? `<span style="color: var(--muted); font-size: 0.75rem;">${escapeHtmlText(finding.rsid)}</span>` : ''}
                ${finding.user_genotype ? ` · 基因型 ${escapeHtmlText(finding.user_genotype)}` : ''}
                ${finding.effect_applies === false ? ' · <span style="color: var(--muted);">该位点影响不适用于此基因型</span>' : ''}
                <div style="font-size: 0.85rem;">
                  ${escapeHtmlText(finding.phenotype_conclusion || finding.training_impact || '')}
                </div>
                ${finding.recommended_actions ? `<div style="font-size: 0.8rem; color: var(--muted);">建议：${
                  escapeHtmlText(Array.isArray(finding.recommended_actions)
                    ? finding.recommended_actions.join('、')
                    : finding.recommended_actions)
                }</div>` : ''}
              </li>
            `).join('')}
          </ul>
        </div>
      </div>
    `;
  }

  /**
   * 显示 SNP 详情（跳转到详情页）
   *
   * 详情页自己按 rsid 从报告 API 取数，这里只把报告 ID 带过去：
   * 之前把整条 SNP 写进 localStorage 再由详情页读取，刷新或直接打开链接都会失败。
   */
  function showSNPDetail(snp) {
    const reportId = appState.currentReport && appState.currentReport.report_id;
    const params = new URLSearchParams({ rsid: snp.rsid });
    if (reportId) {
      params.set('report', reportId);
    }
    window.location.href = `gene-detail.html?${params.toString()}`;
  }

  // 页面加载时初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
