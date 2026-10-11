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

  /**
   * 取词：优先走 script.js 的全局 t()（页面词典 i18n/gene-detail.js → 公共词典）。
   *
   * 只加载应用脚本时（node 测试沙箱不带 script.js）拿不到全局 t()，第二个参数是
   * **内联中文兜底**（i18n/README.md 要求保留中文原文）：此时按 {占位符} 自行插值，
   * 界面仍然是可读中文而不是裸 key。
   */
  function t(key, fallback, params) {
    const values = params || {};
    if (typeof window.t === 'function') return window.t(key, values);
    return String(fallback === undefined ? key : fallback)
      .replace(/\{(\w+)\}/g, (match, name) =>
        (Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match));
  }

  /** 类别标签：[i18n 键, 中文原文兜底]（渲染时取词，切语言后重渲染即生效）。 */
  const CATEGORY_LABELS = {
    power: ['gene_detail_category_power', '💪 爆发力'],
    endurance: ['gene_detail_category_endurance', '🏃 耐力'],
    recovery: ['gene_detail_category_recovery', '🔋 恢复'],
    metabolism: ['gene_detail_category_metabolism', '🔥 代谢'],
    injury_risk: ['gene_detail_category_injury_risk', '⚠️ 损伤风险'],
    cardiac_risk: ['gene_detail_category_cardiac_risk', '❤️ 心脏风险'],
    motivation: ['gene_detail_category_motivation', '🎯 运动动机'],
    other: ['gene_detail_category_other', '🧬 其他']
  };

  /** 判定状态标签：[i18n 键, 中文原文兜底]。 */
  const STATUS_LABELS = {
    detected: ['gene_detail_status_detected', '已直接检出'],
    inferred_hom_ref: ['gene_detail_status_inferred', '纯合参考（推定，未在文件中直接观测）'],
    not_called: ['gene_detail_status_not_called', '未检出（该文件包含 0/0 记录，此位点缺失）'],
    panel_mismatch: ['gene_detail_status_panel_mismatch', '面板等位基因不一致，已拒绝解读'],
    error: ['gene_detail_status_error', '无法解读']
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
    const entry = CATEGORY_LABELS[category];
    if (entry) return t(entry[0], entry[1]);
    return esc(category || t('gene_detail_uncategorized', '未分类'));
  }

  function statusLabel(status) {
    const entry = STATUS_LABELS[status];
    return entry ? t(entry[0], entry[1]) : esc(status || '');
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
        throw new Error(t('gene_detail_error_no_report', '还没有可用的基因分析报告'));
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
      <div class="loading-state"><p>${t('loading', '加载中...')}</p></div>
    `;
  }

  function render() {
    const finding = state.finding || {};
    const locus = state.locus || {};
    const gene = finding.gene || locus.gene || state.rsid;
    const chromosome = finding.chromosome || locus.chromosome || '';
    const category = finding.category || locus.category;
    const genotype = finding.display_genotype || finding.user_genotype || t('gene_detail_not_called', '未检出');
    const applies = finding.effect_applies !== false;

    document.getElementById('gene-detail-main').innerHTML = `
      <div class="gene-detail-header">
        <div class="gene-detail-eyebrow">${categoryLabel(category)}</div>
        <h1 class="gene-detail-title">🧬 ${esc(gene)}</h1>
        <div class="gene-detail-meta">
          <span>${esc(state.rsid)}</span>
          ${chromosome ? `<span>•</span><span>${esc(t('gene_detail_chromosome', '{chromosome} 号染色体', { chromosome }))}</span>` : ''}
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
        <a href="genes.html" class="btn-primary">${t('gene_detail_back_plain', '返回基因档案')}</a>
      </div>
    `;
  }

  function renderResult(finding, genotype, applies) {
    const confidence = Number(finding.confidence_score);
    const hasConfidence = !Number.isNaN(confidence);
    const status = finding.status || 'detected';

    return `
      <section class="gene-section result-section">
        <h2>${t('gene_detail_your_result', '📊 你的结果')}</h2>
        <div class="result-box">
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_genotype', '基因型')}</span>
            <span class="result-value genotype">${esc(genotype)}</span>
          </div>
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_determination', '判定')}</span>
            <span class="result-value">${esc(finding.genotype_class || '-')}</span>
          </div>
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_source', '来源')}</span>
            <span class="result-value">
              ${statusLabel(status)}
              ${finding.genotype_source ? `<span class="confidence-percent">(${esc(finding.genotype_source)})</span>` : ''}
            </span>
          </div>
          ${hasConfidence ? `
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_confidence', '置信度')}</span>
            <span class="result-value">
              ${stars(confidence)}
              <span class="confidence-percent">(${(confidence * 100).toFixed(0)}%)</span>
            </span>
          </div>` : ''}
        </div>
        ${status === 'inferred_hom_ref' ? `
          <p class="snp-status">${t('gene_detail_inferred_note', '该位点未在文件中出现，按变异型 call set 的规则推定为纯合参考（非直接观测）。')}</p>
        ` : ''}
        ${finding.alt_requires_homozygous && !applies ? `
          <p class="snp-status">${t('gene_detail_alt_heterozygous_note', '该位点的 ALT 影响仅在纯合时体现；你是杂合携带者，因此不套用该表型。')}</p>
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
          <h2>${t('gene_detail_what_it_means', '💡 这意味着什么？')}</h2>
          <div class="explanation-box"><p>${t('gene_detail_no_conclusion', '该位点当前没有可解读的结论。')}</p></div>
        </section>
      `;
    }

    return `
      <section class="gene-section">
        <h2>${t('gene_detail_what_it_means', '💡 这意味着什么？')}</h2>
        <div class="explanation-box">
          ${finding.injury_alert ? `<p class="injury-alert">${t('gene_detail_injury_alert', '⚠️ 该位点带有损伤风险提示')}</p>` : ''}
          ${finding.interpretation ? `<p><strong>${t('gene_detail_interpretation', '解读：')}</strong>${esc(finding.interpretation)}</p>` : ''}
          ${finding.phenotype_conclusion ? `<p><strong>${t('gene_detail_phenotype', '表型：')}</strong>${esc(finding.phenotype_conclusion)}</p>` : ''}
          ${finding.training_impact ? `<p class="training-impact"><strong>${t('gene_detail_training_impact', '训练影响：')}</strong>${esc(finding.training_impact)}</p>` : ''}
          ${!applies ? `<p class="snp-status">${t('gene_detail_carrier_note', '注意：该位点的遗传影响当前不适用于你的基因型，以上为携带信息。')}</p>` : ''}
        </div>
        ${actions ? `<h3>${t('gene_detail_training_advice', '🎯 训练建议')}</h3>${actions}` : ''}
      </section>
    `;
  }

  function renderPopulation(finding) {
    const reference = finding.population_reference || {};
    const frequencies = reference.allele_frequency;

    if (!frequencies || Object.keys(frequencies).length === 0) {
      return `
        <section class="gene-section">
          <h2>${t('gene_detail_population', '📈 人群分布')}</h2>
          <div class="explanation-box">
            <p>${esc(reference.note || t('gene_detail_no_frequency', '该位点暂无东亚人群频率数据（面板未提供），因此不做人群对比。'))}</p>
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
          ${isYours ? `<span class="freq-marker">${t('gene_detail_carried', '← 你携带')}</span>` : ''}
        </div>
      `;
    }).join('');

    return `
      <section class="gene-section">
        <h2>${t('gene_detail_population_full', '📈 人群分布（等位基因频率）')}</h2>
        <div class="frequency-chart">${rows}</div>
        <p class="snp-status">
          ${t('gene_detail_data_source', '数据来源：{source}', {
            source: esc(reference.database || t('gene_detail_panel_frequency', '面板人群频率'))
          })}
          ${reference.is_estimated ? t('gene_detail_estimated', '（估计值）') : ''}
          ${Number.isFinite(Number(reference.sample_count)) ? t('gene_detail_sample_count', '· 样本数 {count}', { count: esc(reference.sample_count) }) : ''}
        </p>
      </section>
    `;
  }

  function renderQuality(finding) {
    const quality = finding.data_quality || {};
    const notes = Array.isArray(finding.notes) ? finding.notes : [];
    const rows = [
      [t('gene_detail_quality_score', '质量分'), quality.quality_score],
      ['GQ', quality.genotype_quality],
      [t('gene_detail_quality_dp', '深度 DP'), quality.depth],
      ['FILTER', quality.filter_status]
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');

    if (rows.length === 0 && notes.length === 0) return '';

    return `
      <section class="gene-section">
        <h2>${t('gene_detail_quality_title', '🔎 数据质量')}</h2>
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
          ${isYours ? `<div class="yours-badge">${t('gene_detail_your_genotype', '你的基因型')}</div>` : ''}
        </div>
      `;
    }).join('');

    const evidence = finding.evidence || {};
    const { pmids, note } = studiesOf(evidence);
    const panelRefs = Array.isArray(locus.references) ? locus.references : [];

    return `
      ${locus.description ? `
      <section class="gene-section">
        <h2>${t('gene_detail_gene_function', '🔬 基因功能')}</h2>
        <div class="function-box"><p>${esc(locus.description)}</p></div>
      </section>` : ''}

      ${effectsHTML ? `
      <section class="gene-section">
        <h2>${t('gene_detail_all_genotypes', '📋 所有可能的基因型（面板定义）')}</h2>
        <div class="genotypes-grid">${effectsHTML}</div>
      </section>` : ''}

      <section class="gene-section">
        <h2>${t('gene_detail_science', '📚 科学依据')}</h2>
        <div class="evidence-box">
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_evidence_strength', '证据强度')}</span>
            <span class="evidence-value">${esc(evidence.strength || locus.evidence_strength || t('gene_detail_evidence_missing', '未标注'))}</span>
          </div>
          ${pmids.length || panelRefs.length ? `
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_references', '参考文献')}</span>
            <div class="pmid-links">
              ${(pmids.length ? pmids : panelRefs).map((entry) => pmidLink(entry)).join('')}
            </div>
          </div>` : ''}
          ${note ? `
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_evidence_note', '证据说明')}</span>
            <span class="evidence-value">${esc(note)}</span>
          </div>` : ''}
        </div>
        <p class="snp-status">
          ${t('gene_detail_panel_line', '面板：{panel} {version} · 参考基因组 {genome}', {
            panel: esc(locus.panel_name || ''),
            version: esc(locus.panel_version || ''),
            genome: esc(locus.reference_genome || 'GRCh38/hg38')
          })}
        </p>
      </section>
    `;
  }

  function renderDisclaimer() {
    return `
      <section class="gene-section disclaimer-section">
        <h2>${t('gene_detail_disclaimer_title', '⚠️ 免责声明')}</h2>
        <div class="disclaimer-box">
          <ul>
            <li>${t('gene_detail_disclaimer_1', '基因分析结果仅供参考，不构成医疗建议')}</li>
            <li>${t('gene_detail_disclaimer_2', '结果受限于当前科学证据，可能随研究进展更新')}</li>
            <li>${t('gene_detail_disclaimer_3', '运动表现受多种因素影响（环境、训练、营养、心理等）')}</li>
            <li>${t('gene_detail_disclaimer_4', '基因仅是影响因素之一，不能完全决定运动能力')}</li>
            <li>${t('gene_detail_disclaimer_5', '未检出 ≠ 无风险；如有健康问题，请咨询专业医生或运动科学专家')}</li>
          </ul>
        </div>
      </section>
    `;
  }

  function showError(message) {
    document.getElementById('gene-detail-main').innerHTML = `
      <div class="error-state">
        <h2>❌ ${esc(message)}</h2>
        <p><a href="genes.html" class="btn-primary">${t('gene_detail_back_plain', '返回基因档案')}</a></p>
      </div>
    `;
  }

  async function init() {
    const params = new URLSearchParams(window.location.search);
    state.rsid = params.get('rsid');
    state.reportId = params.get('report');

    if (!state.rsid) {
      showError(t('gene_detail_error_missing_rsid', '缺少位点参数（rsid）'));
      return;
    }

    if (!window.geneticRepository || !window.apiClient) {
      showError(t('gene_detail_error_data_layer', '数据层未加载，请刷新页面'));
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
        showError(t('gene_detail_error_not_found', '未找到位点 {rsid} 的数据', { rsid: state.rsid }));
        return;
      }

      render();
    } catch (error) {
      console.error('Failed to render gene detail:', error);
      showError(error.message || t('gene_detail_error_load_failed', '加载基因详情失败'));
    }
  }

  // 语言切换后重渲染已渲染的详情（复用同一个 render()，最小改动）
  document.addEventListener('languageChanged', () => {
    if (state.finding || state.locus) render();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
