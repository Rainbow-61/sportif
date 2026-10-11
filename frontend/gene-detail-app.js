/**
 * Gene Detail App - 单个基因位点详情页
 *
 * 数据来源（全部来自后端，页面内不再保存任何位点数据副本）：
 *   - GET /api/v1/genetic/reports[/<report_id>]  -> 用户自己的位点结论
 *   - GET /api/v1/genetic/panel/<rsid>           -> 面板参考数据（基因型定义/证据/人群频率）
 *
 * URL: gene-detail.html?rsid=<rsid>[&report=<report_id>]
 * 缺少 report 参数时回退到"最新一份报告"，因此直接分享链接或刷新页面都能正常渲染。
 */

(function () {
  'use strict';

  const CATEGORY_LABELS = {
    power: '💪 爆发力',
    endurance: '🏃 耐力',
    recovery: '🔋 恢复',
    metabolism: '🔥 代谢',
    injury_risk: '⚠️ 损伤风险',
    cardiac_risk: '❤️ 心脏风险',
    motivation: '🎯 运动动机',
    other: '🧬 其他'
  };

  const STATUS_LABELS = {
    detected: '已直接检出',
    inferred_hom_ref: '纯合参考（推定，未在文件中直接观测）',
    not_called: '未检出（该文件包含 0/0 记录，此位点缺失）',
    panel_mismatch: '面板等位基因不一致，已拒绝解读',
    error: '无法解读'
  };

  const state = {
    rsid: null,
    reportId: null,
    report: null,
    finding: null,
    locus: null
  };

  // ------------------------------------------------------------------ helpers

  /** HTML 转义：报告内容源自用户上传的 VCF，一律视为不可信文本。 */
  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 后端 JSON 列在历史数据中存在被双重编码的情况，这里做一次兜底解析。 */
  function parseMaybeJson(value) {
    let current = value;
    for (let i = 0; i < 3 && typeof current === 'string'; i += 1) {
      try {
        current = JSON.parse(current);
      } catch (error) {
        return value;
      }
    }
    return current;
  }

  /** "G/C" / "GC" / "cg" -> "CG"（排序后比较，避免等位基因书写顺序差异）。 */
  function normalizeGenotype(value) {
    if (!value) return '';
    return String(value)
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .split('')
      .sort()
      .join('');
  }

  function categoryLabel(category) {
    return CATEGORY_LABELS[category] || esc(category || '未分类');
  }

  function statusLabel(status) {
    return STATUS_LABELS[status] || esc(status || '');
  }

  /** evidence.relevant_studies 可能是数组，也可能是说明文字。 */
  function studiesOf(evidence) {
    const studies = evidence && evidence.relevant_studies;
    if (!studies) return { pmids: [], note: '' };
    if (Array.isArray(studies)) {
      return {
        pmids: studies.filter((item) => /^PMID:\s*\d+/i.test(String(item))),
        note: ''
      };
    }
    return { pmids: [], note: String(studies) };
  }

  function pmidLink(entry) {
    const match = String(entry).match(/(\d+)/);
    if (!match) return esc(entry);
    return `<a href="https://pubmed.ncbi.nlm.nih.gov/${match[1]}/" target="_blank" rel="noopener" class="pmid-link">PMID: ${match[1]}</a>`;
  }

  function stars(score) {
    const value = Number(score) || 0;
    const full = Math.round(value * 5);
    return '⭐'.repeat(Math.max(0, Math.min(5, full))) + '☆'.repeat(Math.max(0, 5 - full));
  }

  function list(items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    return `<ul class="recommendations-list">${items
      .map((item) => `<li>${esc(item)}</li>`)
      .join('')}</ul>`;
  }

  // ------------------------------------------------------------- data loading

  async function loadReport() {
    const repo = window.geneticRepository;
    let reportId = state.reportId;

    if (!reportId) {
      const reports = await repo.getReports();
      if (!reports || reports.length === 0) {
        throw new Error('还没有可用的基因分析报告');
      }
      reportId = reports[0].report_id;
      state.reportId = reportId;
    }

    const report = await repo.getCachedReport(reportId);
    state.report = report;
    return report;
  }

  async function loadLocus() {
    const token = localStorage.getItem('sportif-token');
    if (!token) return null;

    const response = await fetch(
      `/api/v1/genetic/panel/${encodeURIComponent(state.rsid)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (response.status === 404) return null;   // 位点不在面板中不算致命错误
    if (!response.ok) return null;

    const payload = await response.json();
    return payload && payload.success ? payload.data : null;
  }

  // ------------------------------------------------------------------ render

  function renderLoading() {
    document.getElementById('gene-detail-main').innerHTML = `
      <div class="loading-state"><p>加载中...</p></div>
    `;
  }

  function render() {
    const finding = state.finding || {};
    const locus = state.locus || {};
    const gene = finding.gene || locus.gene || state.rsid;
    const chromosome = finding.chromosome || locus.chromosome || '';
    const category = finding.category || locus.category;
    const genotype = finding.display_genotype || finding.user_genotype || '未检出';
    const applies = finding.effect_applies !== false;

    document.getElementById('gene-detail-main').innerHTML = `
      <div class="gene-detail-header">
        <div class="gene-detail-eyebrow">${categoryLabel(category)}</div>
        <h1 class="gene-detail-title">🧬 ${esc(gene)}</h1>
        <div class="gene-detail-meta">
          <span>${esc(state.rsid)}</span>
          ${chromosome ? `<span>•</span><span>${esc(chromosome)} 号染色体</span>` : ''}
          ${finding.position ? `<span>•</span><span>GRCh38:${esc(finding.position)}</span>` : ''}
        </div>
      </div>

      <div class="gene-detail-body">
        ${renderResult(finding, genotype, applies)}
        ${renderInterpretation(finding, applies)}
        ${renderPopulation(finding)}
        ${renderQuality(finding)}
        ${renderPanelReference(locus, finding)}
        ${renderDisclaimer()}
      </div>

      <div class="gene-detail-footer">
        <a href="genes.html" class="btn-primary">返回基因档案</a>
      </div>
    `;
  }

  function renderResult(finding, genotype, applies) {
    const confidence = Number(finding.confidence_score);
    const hasConfidence = !Number.isNaN(confidence);
    const status = finding.status || 'detected';

    return `
      <section class="gene-section result-section">
        <h2>📊 你的结果</h2>
        <div class="result-box">
          <div class="result-item">
            <span class="result-label">基因型</span>
            <span class="result-value genotype">${esc(genotype)}</span>
          </div>
          <div class="result-item">
            <span class="result-label">判定</span>
            <span class="result-value">${esc(finding.genotype_class || '-')}</span>
          </div>
          <div class="result-item">
            <span class="result-label">来源</span>
            <span class="result-value">
              ${statusLabel(status)}
              ${finding.genotype_source ? `<span class="confidence-percent">(${esc(finding.genotype_source)})</span>` : ''}
            </span>
          </div>
          ${hasConfidence ? `
          <div class="result-item">
            <span class="result-label">置信度</span>
            <span class="result-value">
              ${stars(confidence)}
              <span class="confidence-percent">(${(confidence * 100).toFixed(0)}%)</span>
            </span>
          </div>` : ''}
        </div>
        ${status === 'inferred_hom_ref' ? `
          <p class="snp-status">该位点未在文件中出现，按变异型 call set 的规则推定为纯合参考（非直接观测）。</p>
        ` : ''}
        ${finding.alt_requires_homozygous && !applies ? `
          <p class="snp-status">该位点的 ALT 影响仅在纯合时体现；你是杂合携带者，因此不套用该表型。</p>
        ` : ''}
      </section>
    `;
  }

  function renderInterpretation(finding, applies) {
    const actions = list(finding.recommended_actions);
    const hasContent = finding.interpretation || finding.phenotype_conclusion ||
      finding.training_impact || actions;

    if (!hasContent) {
      return `
        <section class="gene-section">
          <h2>💡 这意味着什么？</h2>
          <div class="explanation-box"><p>该位点当前没有可解读的结论。</p></div>
        </section>
      `;
    }

    return `
      <section class="gene-section">
        <h2>💡 这意味着什么？</h2>
        <div class="explanation-box">
          ${finding.injury_alert ? '<p class="injury-alert">⚠️ 该位点带有损伤风险提示</p>' : ''}
          ${finding.interpretation ? `<p><strong>解读：</strong>${esc(finding.interpretation)}</p>` : ''}
          ${finding.phenotype_conclusion ? `<p><strong>表型：</strong>${esc(finding.phenotype_conclusion)}</p>` : ''}
          ${finding.training_impact ? `<p class="training-impact"><strong>训练影响：</strong>${esc(finding.training_impact)}</p>` : ''}
          ${!applies ? '<p class="snp-status">注意：该位点的遗传影响当前不适用于你的基因型，以上为携带信息。</p>' : ''}
        </div>
        ${actions ? `<h3>🎯 训练建议</h3>${actions}` : ''}
      </section>
    `;
  }

  function renderPopulation(finding) {
    const reference = finding.population_reference || {};
    const frequencies = reference.allele_frequency;

    if (!frequencies || Object.keys(frequencies).length === 0) {
      return `
        <section class="gene-section">
          <h2>📈 人群分布</h2>
          <div class="explanation-box">
            <p>${esc(reference.note || '该位点暂无东亚人群频率数据（面板未提供），因此不做人群对比。')}</p>
          </div>
        </section>
      `;
    }

    const userAlleles = normalizeGenotype(finding.user_genotype);
    const rows = Object.entries(frequencies).map(([allele, freq]) => {
      const percent = (Number(freq) * 100).toFixed(1);
      const isYours = userAlleles.includes(String(allele).toUpperCase());
      return `
        <div class="frequency-bar">
          <span class="freq-label">${esc(allele)}</span>
          <div class="freq-bar-bg">
            <div class="freq-bar-fill" style="width: ${percent}%"></div>
          </div>
          <span class="freq-value">${percent}%</span>
          ${isYours ? '<span class="freq-marker">← 你携带</span>' : ''}
        </div>
      `;
    }).join('');

    return `
      <section class="gene-section">
        <h2>📈 人群分布（等位基因频率）</h2>
        <div class="frequency-chart">${rows}</div>
        <p class="snp-status">
          数据来源：${esc(reference.database || '面板人群频率')}
          ${reference.is_estimated ? '（估计值）' : ''}
          ${Number.isFinite(Number(reference.sample_count)) ? `· 样本数 ${esc(reference.sample_count)}` : ''}
        </p>
      </section>
    `;
  }

  function renderQuality(finding) {
    const quality = finding.data_quality || {};
    const notes = Array.isArray(finding.notes) ? finding.notes : [];
    const rows = [
      ['质量分', quality.quality_score],
      ['GQ', quality.genotype_quality],
      ['深度 DP', quality.depth],
      ['FILTER', quality.filter_status]
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');

    if (rows.length === 0 && notes.length === 0) return '';

    return `
      <section class="gene-section">
        <h2>🔎 数据质量</h2>
        <div class="evidence-box">
          ${rows.map(([label, value]) => `
            <div class="evidence-item">
              <span class="evidence-label">${esc(label)}</span>
              <span class="evidence-value">${esc(value)}</span>
            </div>
          `).join('')}
        </div>
        ${notes.length ? `<div class="explanation-box">${notes.map((note) => `<p>${esc(note)}</p>`).join('')}</div>` : ''}
      </section>
    `;
  }

  function renderPanelReference(locus, finding) {
    if (!locus || Object.keys(locus).length === 0) return '';

    const effects = locus.genotype_effects || {};
    const userGenotype = normalizeGenotype(finding.user_genotype);
    const effectsHTML = Object.entries(effects).map(([genotype, effect]) => {
      const isYours = userGenotype && normalizeGenotype(genotype) === userGenotype;
      return `
        <div class="genotype-card ${isYours ? 'is-yours' : ''}">
          <div class="genotype-name">${esc(genotype)}</div>
          <div class="genotype-desc">${esc(effect.interpretation || effect.phenotype || '')}</div>
          ${isYours ? '<div class="yours-badge">你的基因型</div>' : ''}
        </div>
      `;
    }).join('');

    const evidence = finding.evidence || {};
    const { pmids, note } = studiesOf(evidence);
    const panelRefs = Array.isArray(locus.references) ? locus.references : [];

    return `
      ${locus.description ? `
      <section class="gene-section">
        <h2>🔬 基因功能</h2>
        <div class="function-box"><p>${esc(locus.description)}</p></div>
      </section>` : ''}

      ${effectsHTML ? `
      <section class="gene-section">
        <h2>📋 所有可能的基因型（面板定义）</h2>
        <div class="genotypes-grid">${effectsHTML}</div>
      </section>` : ''}

      <section class="gene-section">
        <h2>📚 科学依据</h2>
        <div class="evidence-box">
          <div class="evidence-item">
            <span class="evidence-label">证据强度</span>
            <span class="evidence-value">${esc(evidence.strength || locus.evidence_strength || '未标注')}</span>
          </div>
          ${pmids.length || panelRefs.length ? `
          <div class="evidence-item">
            <span class="evidence-label">参考文献</span>
            <div class="pmid-links">
              ${(pmids.length ? pmids : panelRefs).map((entry) => pmidLink(entry)).join('')}
            </div>
          </div>` : ''}
          ${note ? `
          <div class="evidence-item">
            <span class="evidence-label">证据说明</span>
            <span class="evidence-value">${esc(note)}</span>
          </div>` : ''}
        </div>
        <p class="snp-status">
          面板：${esc(locus.panel_name || '')} ${esc(locus.panel_version || '')}
          · 参考基因组 ${esc(locus.reference_genome || 'GRCh38/hg38')}
        </p>
      </section>
    `;
  }

  function renderDisclaimer() {
    return `
      <section class="gene-section disclaimer-section">
        <h2>⚠️ 免责声明</h2>
        <div class="disclaimer-box">
          <ul>
            <li>基因分析结果仅供参考，不构成医疗建议</li>
            <li>结果受限于当前科学证据，可能随研究进展更新</li>
            <li>运动表现受多种因素影响（环境、训练、营养、心理等）</li>
            <li>基因仅是影响因素之一，不能完全决定运动能力</li>
            <li>未检出 ≠ 无风险；如有健康问题，请咨询专业医生或运动科学专家</li>
          </ul>
        </div>
      </section>
    `;
  }

  function showError(message) {
    document.getElementById('gene-detail-main').innerHTML = `
      <div class="error-state">
        <h2>❌ ${esc(message)}</h2>
        <p><a href="genes.html" class="btn-primary">返回基因档案</a></p>
      </div>
    `;
  }

  async function init() {
    const params = new URLSearchParams(window.location.search);
    state.rsid = params.get('rsid');
    state.reportId = params.get('report');

    if (!state.rsid) {
      showError('缺少位点参数（rsid）');
      return;
    }

    if (!window.geneticRepository || !window.apiClient) {
      showError('数据层未加载，请刷新页面');
      return;
    }

    if (!window.apiClient.isAuthenticated()) {
      window.location.href = 'login.html';
      return;
    }

    renderLoading();

    try {
      const report = await loadReport();
      const findings = parseMaybeJson(report.findings) || [];
      state.finding = Array.isArray(findings)
        ? findings.find((item) => String(item.rsid) === state.rsid) || null
        : null;
      state.locus = await loadLocus();

      if (!state.finding && !state.locus) {
        showError(`未找到位点 ${state.rsid} 的数据`);
        return;
      }

      render();
    } catch (error) {
      console.error('Failed to render gene detail:', error);
      showError(error.message || '加载基因详情失败');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
