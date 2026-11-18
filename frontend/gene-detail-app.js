/**
 * Gene Detail App - 单个基因位点详情页
 *
 * 数据来源（全部来自后端，页面内不再保存任何位点数据副本）：
 *   - GET /api/v1/genetic/reports[/<report_id>]  -> 用户自己的位点结论
 *   - GET /api/v1/genetic/panel/<rsid>           -> 面板参考数据（基因型定义、文献、证据说明、人群频率）
 *   - GET /api/v1/training/plans[/<id>/optimization] -> 本位点实际触发的规则（与计划页同源）
 *
 * URL: gene-detail.html?rsid=<rsid>[&report=<report_id>]
 * 缺少 report 参数时回退到"最新一份报告"，因此直接分享链接或刷新页面都能正常渲染。
 *
 * ── 页面结构（一页只回答三个问题，别再按"报告字段"平铺） ──────────────────
 *   ① 你的结果      —— 我的基因型是什么、可不可信
 *   ② 这说明什么    —— 只讲**你这一种**基因型的解读与训练影响
 *   ③ 对你的训练    —— **本位点命中**的规则（只取 safety/bias/recovery），与计划页同源
 *   ④ 科学依据      —— 文献、证据说明、来源体系、人群频率
 *   ⑤ 技术细节      —— 折叠；GQ/DP/FILTER/质量分/判定枚举/坐标
 *
 * ⚠️ 不要把这些"降级"回去：GQ/DP/FILTER 是分析过程中的质检量，不是给用户的结论；
 *    判定枚举（HOM_REF…）与 genotype_source 是内部标识，展示必须走映射表；
 *    面板静态 recommendations（"力量训练/短距离冲刺"）**不是建议**、没有任何消费者，
 *    已删除 —— 训练影响一律来自规则引擎，练后反馈不属于本页。
 * ⚠️ 已按产品决定删除的还有：**证据强度分档**（面板自定的文献支持程度标注，不是临床分级、
 *    也不代表效应大小；直接出示文献即可）、**「面板定义的其他基因型」整节**、
 *    **等位基因构成解释**（"一个参考等位基因 G + 一个变异等位基因 A" → 直接看基因型字符串即可）。
 *    等位基因构成删掉后，面板 API 的 `ref_allele`/`alt_allele` 已无消费者并随之回滚 ——
 *    不要再加回来，除非同时想清楚"哪个是变异型"这句话要在哪展示。
 * ⚠️ ②「这说明什么」**目前保留**：`解读` 这一行暂时与 ① 的一句话结论（`phenotype_conclusion`）
 *    高度重叠（如 COL12A1 GG 两者一字不差）。产品决定先不删，等给每个基因补上"机制"文案后
 *    在这里展示。补机制时应把机制写进面板（新增字段）而不是就地改写 `interpretation`，
 *    否则规则引擎的说明文本会跟着漂移。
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
    power: ['gene_detail_category_power', '爆发力'],
    endurance: ['gene_detail_category_endurance', '耐力'],
    recovery: ['gene_detail_category_recovery', '恢复'],
    metabolism: ['gene_detail_category_metabolism', '代谢'],
    injury_risk: ['gene_detail_category_injury_risk', '损伤风险'],
    cardiac_risk: ['gene_detail_category_cardiac_risk', '心脏风险'],
    motivation: ['gene_detail_category_motivation', '运动动机'],
    other: ['gene_detail_category_other', '其他']
  };

  /** 判定状态标签：[i18n 键, 中文原文兜底]。 */
  const STATUS_LABELS = {
    detected: ['gene_detail_status_detected', '已直接检出'],
    inferred_hom_ref: ['gene_detail_status_inferred', '纯合参考（推定，未在文件中直接观测）'],
    not_called: ['gene_detail_status_not_called', '未检出（该文件包含 0/0 记录，此位点缺失）'],
    panel_mismatch: ['gene_detail_status_panel_mismatch', '面板等位基因不一致，已拒绝解读'],
    error: ['gene_detail_status_error', '无法解读']
  };

  /**
   * 基因型判定（后端枚举）→ 人话。
   *
   * 常量的权威定义在 `backend/genotype_classifier.py`；这里只做展示映射，
   * 认不出的取值原样显示（不猜）。
   */
  const GENOTYPE_CLASS_LABELS = {
    HOM_REF: ['gene_detail_class_hom_ref', '纯合参考：两个等位基因都是参考型'],
    HET: ['gene_detail_class_het', '杂合：一个参考型 + 一个变异型'],
    HOM_ALT: ['gene_detail_class_hom_alt', '纯合变异：两个等位基因都是变异型'],
    HAPLOID: ['gene_detail_class_haploid', '单倍体：该位点只判读到一条等位基因'],
    PARTIAL_MISSING: ['gene_detail_class_partial_missing', '部分缺失：等位基因未完全判读'],
    MISSING: ['gene_detail_class_missing', '缺失：该位点没有可判读的基因型']
  };

  /**
   * 结果可信度分级。
   *
   * 0.6 这一档不是随手定的：`training_recommendation/config.py` 的
   * `MIN_CONFIDENCE_FOR_RULES = 0.6` 就是"低于此值不得影响训练计划"的门槛，
   * 因此"低"对用户有确切含义 —— 它不足以驱动计划调整。
   */
  const CONFIDENCE_LEVELS = [
    { min: 0.8, tone: 'high', key: ['gene_detail_confidence_high', '高'] },
    { min: 0.6, tone: 'medium', key: ['gene_detail_confidence_medium', '中'] },
    { min: 0, tone: 'low', key: ['gene_detail_confidence_low', '低'] }
  ];

  /** 只有这三层属于"基因依据"；feedback 层是练后反馈，不属于本页（见文件头注释）。 */
  const LOCUS_LAYERS = ['safety', 'bias', 'recovery'];

  /**
   * 结论倾向（与 genes.html 卡片底色同源：面板 `genotype_effects[X].classification`）。
   *
   * 与 `genes-app.js` 的 `classificationOf()` 保持同一口径，别在这里另行判断：
   *   · 没有得出基因型（not_called / panel_mismatch / error）→ 未得出结果，
   *     **不是**"中性"（"没测到"与"测了没事"是两件事）；
   *   · `effect_applies === false`（杂合携带、ALT 只在纯合时表现）→ 中性；
   *   · 老报告没有这个字段 → 不显示（不让猜测冒充结论）。
   *
   * 这一页只把它当一条元信息（"结论倾向：风险"），不做色块：
   * 分组与色标在列表页负责"一眼扫出分类"，详情页负责解释这一个位点。
   */
  const CLASSIFICATION_LABELS = {
    risk: ['gene_detail_class_risk', '风险'],
    caution: ['gene_detail_class_caution', '需留意'],
    advantage: ['gene_detail_class_advantage', '有优势'],
    neutral: ['gene_detail_class_neutral', '中性'],
    not_tested: ['gene_detail_class_not_tested', '未得出结果']
  };

  function classificationOf(finding) {
    if (!finding) return null;
    const status = finding.status || 'detected';
    if (status !== 'detected' && status !== 'inferred_hom_ref') return 'not_tested';
    if (finding.effect_applies === false) return 'neutral';
    return Object.prototype.hasOwnProperty.call(CLASSIFICATION_LABELS, finding.classification)
      ? finding.classification
      : null;
  }

  const state = {
    rsid: null,
    reportId: null,
    report: null,
    finding: null,
    locus: null,
    optimization: null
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

  /** 数组兜底：后端 JSON 列可能是字符串/对象/缺失（历史数据）。 */
  function toArray(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') return [value];
    return [value];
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

  function genotypeClassLabel(genotypeClass) {
    const entry = GENOTYPE_CLASS_LABELS[genotypeClass];
    return entry ? t(entry[0], entry[1]) : esc(genotypeClass || '');
  }

  function confidenceLevel(score) {
    const level = CONFIDENCE_LEVELS.find((item) => score >= item.min);
    return level
      ? { tone: level.tone, label: t(level.key[0], level.key[1]) }
      : null;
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

  /**
   * 文献条目：引用文本 + PubMed 链接。
   *
   * 面板里的引用有两种形态，都要支持：
   *   · 裸 `PMID: 12345`（尚未补元数据）→ 只出 PubMed 链接；
   *   · 标准引用 `作者. 标题[J]. 期刊, 年;卷(期):页. PMID: 12345` → 引用文本 + 链接。
   *
   * ⚠️ **只有 `PMID:` 字段（且位于末尾）才生成链接**。旧实现用 `/(\d+)/` 抓第一个数字，
   *    把 `J Sci Med Sport 2025;28(9)（无PMID）` 里的 `2025` 链到了 `pubmed/2025` —— 一个不存在的条目。
   *    认不出就按纯文本输出（fail closed），宁可没有链接也不给错链接。
   */
  function referenceItem(entry) {
    const text = String(entry === null || entry === undefined ? '' : entry).trim();
    const match = text.match(/PMID:\s*(\d+)\s*$/i);
    if (!match) {
      return `<span class="reference-entry"><span class="reference-text">${esc(text)}</span></span>`;
    }

    const pmid = match[1];
    const link = `<a href="https://pubmed.ncbi.nlm.nih.gov/${pmid}/" target="_blank" rel="noopener" class="pmid-link">PubMed: ${pmid}</a>`;
    const label = text.slice(0, match.index).trim();
    if (!label) return `<span class="reference-entry">${link}</span>`;

    const punctuated = /[.。]$/.test(label) ? label : `${label}.`;
    return `<span class="reference-entry"><span class="reference-text">${esc(punctuated)}</span>${link}</span>`;
  }

  /** 后端的频率来源是 `panel:population_frequency_east_asian` 这种技术标识。 */
  function databaseLabel(database) {
    const value = String(database || '');
    if (value.startsWith('panel:population_frequency_')) {
      return t('gene_detail_frequency_panel_east_asian', '东亚人群频率（面板数据）');
    }
    return esc(value || t('gene_detail_panel_frequency', '面板人群频率'));
  }

  /** 质量分是 0-1 的小数，展示成两位小数（否则 1.0 会显示成一个孤零零的 "1"）。 */
  function formatQualityScore(value) {
    if (value === null || value === undefined || value === '') return '';
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(2) : esc(value);
  }

  /**
   * 样本数：只有真正的正数才展示。
   *
   * ⚠️ 这里曾经用 `Number.isFinite(Number(sample_count))` 判空，而 `Number(null) === 0`
   * 是有限数 —— 于是 sample_count 为 null 时照样拼出"· 样本数 "这个空尾巴。
   */
  function formatSampleCount(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? String(number) : null;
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

  /**
   * 加载"本位点触发了哪些计划调整"。
   *
   * 与训练计划页/基因档案页共用 `GET /plans/<id>/optimization`，因此三页不会各说一套。
   * 失败、没有计划、或没有该端点时一律降级成提示语 —— 本页的核心（位点解读）不依赖它。
   */
  async function loadOptimization() {
    state.optimization = null;
    if (!window.apiClient || typeof window.apiClient.getTrainingPlans !== 'function') return;

    try {
      const plansResponse = await window.apiClient.getTrainingPlans();
      const plans = (plansResponse && plansResponse.data) || plansResponse || [];
      if (!Array.isArray(plans) || plans.length === 0) return;

      const plan = plans.find((item) => item.status === 'active') || plans[0];
      if (!plan || !plan.id) return;

      const response = await window.apiClient.getPlanOptimization(plan.id);
      const optimization = (response && response.data) || response;
      if (optimization) state.optimization = optimization;
    } catch (error) {
      console.warn('加载计划优化说明失败（"对你的训练意味着什么"将回退为提示）:', error);
      state.optimization = null;
    }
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
    const hasFinding = Boolean(state.finding);

    document.getElementById('gene-detail-main').innerHTML = `
      <div class="gene-detail-header">
        <div class="gene-detail-eyebrow">${categoryLabel(category)}</div>
        <h1 class="gene-detail-title">${esc(gene)}</h1>
        <div class="gene-detail-meta">
          <span>${esc(state.rsid)}</span>
          ${chromosome ? `<span>•</span><span>${esc(t('gene_detail_chromosome', '{chromosome} 号染色体', { chromosome }))}</span>` : ''}
        </div>
      </div>

      <div class="gene-detail-body">
        ${hasFinding ? renderResult(finding) : renderNoFinding(locus)}
        ${hasFinding ? renderMeaning(finding, locus, finding.effect_applies !== false) : ''}
        ${renderTrainingEffect()}
        ${renderScience(finding, locus)}
        ${hasFinding ? renderTechnical(finding, locus) : ''}
        ${renderDisclaimer()}
      </div>

      <div class="gene-detail-footer">
        <a href="genes.html" class="btn-primary">${t('gene_detail_back_plain', '返回基因档案')}</a>
      </div>
    `;
  }

  /** ① 你的结果：基因型 + 一句话结论 + 检测方式 + 可信度。 */
  function renderResult(finding) {
    const genotype = finding.display_genotype || finding.user_genotype ||
      t('gene_detail_not_called', '未检出');
    const status = finding.status || 'detected';
    const confidence = Number(finding.confidence_score);
    const hasConfidence = finding.confidence_score !== null &&
      finding.confidence_score !== undefined && !Number.isNaN(confidence);
    const level = hasConfidence ? confidenceLevel(confidence) : null;
    const classification = classificationOf(finding);
    const classificationEntry = classification ? CLASSIFICATION_LABELS[classification] : null;

    return `
      <section class="gene-section result-section">
        <h2>${t('gene_detail_your_result', '你的结果')}</h2>

        <div class="result-headline">
          <span class="result-genotype">${esc(genotype)}</span>
          <p class="result-conclusion">${esc(finding.phenotype_conclusion || '')}</p>
          ${finding.injury_alert ? `<p class="injury-alert">${t('gene_detail_injury_alert', '该位点带有损伤风险提示')}</p>` : ''}
        </div>

        <div class="result-box">
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_detection', '检测方式')}</span>
            <span class="result-value">${statusLabel(status)}</span>
          </div>
          ${level ? `
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_confidence', '结果可信度')}</span>
            <span class="result-value">
              <span class="confidence-level confidence-level--${level.tone}">${level.label}</span>
            </span>
          </div>` : ''}
          ${classificationEntry ? `
          <div class="result-item">
            <span class="result-label">${t('gene_detail_label_classification', '结论倾向')}</span>
            <span class="result-value">
              <span class="valence-text valence-text--${classification}">${t(classificationEntry[0], classificationEntry[1])}</span>
            </span>
          </div>` : ''}
        </div>

        ${status === 'inferred_hom_ref' ? `
          <p class="snp-status">${t('gene_detail_inferred_note', '该位点未在文件中出现，按变异型 call set 的规则推定为纯合参考（非直接观测）。')}</p>
        ` : ''}
        ${finding.alt_requires_homozygous && finding.effect_applies === false ? `
          <p class="snp-status">${t('gene_detail_alt_heterozygous_note', '该位点的 ALT 影响仅在纯合时体现；你是杂合携带者，因此不套用该表型。')}</p>
        ` : ''}
      </section>
    `;
  }

  /** 报告里没有这个位点、但面板里有（老报告 / 手工链接）时的兜底。 */
  function renderNoFinding(locus) {
    return `
      <section class="gene-section result-section">
        <h2>${t('gene_detail_your_result', '你的结果')}</h2>
        <div class="explanation-box">
          <p>${t('gene_detail_no_finding', '这份报告里没有 {rsid} 的判定结果；下面是该位点的面板参考资料。', { rsid: esc(state.rsid || '') })}</p>
        </div>
        ${locus.phenotype ? `<p class="snp-status">${t('gene_detail_locus_phenotype', '该位点的表型：{phenotype}', { phenotype: esc(locus.phenotype) })}</p>` : ''}
      </section>
    `;
  }

  /** ② 这说明什么：只讲你这一种基因型的解读与训练影响（不再重复面板全员文本）。 */
  function renderMeaning(finding, locus, applies) {
    const rows = [];
    if (finding.interpretation) {
      rows.push(`
        <div class="meaning-item">
          <span class="meaning-label">${t('gene_detail_interpretation', '解读')}</span>
          <p class="meaning-text">${esc(finding.interpretation)}</p>
        </div>
      `);
    }
    if (finding.training_impact) {
      rows.push(`
        <div class="meaning-item meaning-item--impact">
          <span class="meaning-label">${t('gene_detail_training_impact', '训练影响')}</span>
          <p class="meaning-text">${esc(finding.training_impact)}</p>
        </div>
      `);
    }
    if (locus.description) {
      rows.push(`
        <div class="meaning-item">
          <span class="meaning-label">${t('gene_detail_gene_function', '基因功能')}</span>
          <p class="meaning-text">${esc(locus.description)}</p>
        </div>
      `);
    }

    return `
      <section class="gene-section">
        <h2>${t('gene_detail_what_it_means', '这说明什么？')}</h2>
        ${rows.length ? `<div class="meaning-grid">${rows.join('')}</div>`
          : `<div class="explanation-box"><p>${t('gene_detail_no_conclusion', '该位点当前没有可解读的结论。')}</p></div>`}
        ${!applies ? `<p class="snp-status">${t('gene_detail_carrier_note', '注意：该位点的遗传影响当前不适用于你的基因型，以上为携带信息。')}</p>` : ''}
      </section>
    `;
  }

  /** ③ 对你的训练意味着什么：**本位点命中**的规则（与计划页同源）。 */
  function renderTrainingEffect() {
    const optimization = state.optimization;
    const matched = optimization
      ? toArray(optimization.science).filter(
          (item) => item && item.rsid === state.rsid && LOCUS_LAYERS.indexOf(item.layer) >= 0
        )
      : [];

    let body;
    if (!optimization) {
      body = `<p class="snp-status">${t('gene_detail_advice_no_plan', '还没有可读取的训练计划；建立计划后，这里会列出本位点实际触发的调整规则。')}</p>`;
    } else if (matched.length === 0) {
      body = `<p class="snp-status">${t('gene_detail_advice_not_triggered', '当前计划中没有由本位点触发的调整规则 —— 也就是说，你的训练计划没有因为这一个位点被修改。')}</p>`;
    } else {
      body = `<div class="advice-rules">${matched.map(renderAdviceRule).join('')}</div>`;
    }

    return `
      <section class="gene-section" id="gene-training-effect">
        <h2>${t('gene_detail_training_effect', '对你的训练意味着什么')}</h2>
        ${body}
        <p class="snp-status">${t('gene_detail_advice_footer', '以上规则会直接改变训练计划的参数或动作；练后反馈带来的调整不在这里，见训练计划页。')}</p>
      </section>
    `;
  }

  function renderAdviceRule(item) {
    const effects = toArray(item.effects).map((effect) => {
      const text = typeof effect === 'string' ? effect : effect.effect;
      const reason = typeof effect === 'string' ? '' : effect.reason;
      return `
        <li>
          ${esc(text)}
          ${reason ? `<span class="advice-reason">${t('gene_detail_advice_effect_reason', '—— {reason}', { reason: esc(reason) })}</span>` : ''}
        </li>
      `;
    }).join('');

    const genotype = item.your_genotype
      ? t('gene_detail_advice_genotype', '你的基因型 {genotype}', { genotype: esc(item.your_genotype) })
      : '';
    const matched = item.genotype_matched
      ? t('gene_detail_advice_genotype_matched', '（命中）')
      : '';

    return `
      <div class="advice-rule advice-rule--${esc(item.layer || 'other')}">
        <div class="advice-rule-head">
          <strong>${esc(item.rule_name || item.rule_id)}</strong>
          <span class="advice-rule-meta">
            ${esc(item.layer_label || item.layer || '')}
            ${genotype ? ` · ${genotype}${matched}` : ''}
          </span>
        </div>
        ${effects ? `<ul class="advice-effects">${effects}</ul>` : ''}
      </div>
    `;
  }

  /**
   * ④ 科学依据：文献 + 证据说明 + 来源体系 + 人群频率。
   *
   * ⚠️ **不展示"证据强度"**（面板的 强/中等/较弱）。那个三档分值是面板自定的文献支持程度标注，
   * 既不是临床分级、也不代表效应大小，展示出来只会被当成置信度读数；直接出示文献即可。
   * 面板里没有文献的位点必须**明说没有**，否则读者会以为漏了。
   */
  function renderScience(finding, locus) {
    const evidence = finding.evidence || {};
    const { pmids, note } = studiesOf(evidence);
    // 面板的 references 已经归一化（PMID 与期刊引用混排），优先用它；
    // 回退到 finding.evidence 时才可能丢条目（引擎侧只挑了 PMID）。
    const panelRefs = toArray(locus.references);
    const references = panelRefs.length ? panelRefs : pmids;
    const evidenceNote = note || locus.evidence_note || '';
    const sourceLabel = locus.source_label || '';

    return `
      <section class="gene-section">
        <h2>${t('gene_detail_science', '科学依据')}</h2>

        <div class="evidence-box">
          ${references.length ? `
          <div class="evidence-item evidence-item--references">
            <span class="evidence-label">${t('gene_detail_references', '参考文献')}</span>
            <div class="pmid-links">
              ${references.map((entry) => referenceItem(entry)).join('')}
            </div>
          </div>` : `
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_references', '参考文献')}</span>
            <span class="evidence-value">${t('gene_detail_no_reference', '该位点面板未提供文献')}</span>
          </div>`}
          ${evidenceNote ? `
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_evidence_note', '证据说明')}</span>
            <span class="evidence-value">${esc(evidenceNote)}</span>
          </div>` : ''}
          ${sourceLabel ? `
          <div class="evidence-item">
            <span class="evidence-label">${t('gene_detail_source_label_field', '来源体系')}</span>
            <span class="evidence-value">${esc(sourceLabel)}${t('gene_detail_source_label_note', '（数据来源体系名，不是文献）')}</span>
          </div>` : ''}
        </div>

        ${renderPopulation(finding)}

        ${locus.panel_name || locus.panel_version ? `
        <p class="snp-status">
          ${t('gene_detail_panel_line', '面板：{panel} {version} · 参考基因组 {genome}', {
            panel: esc(locus.panel_name || ''),
            version: esc(locus.panel_version || ''),
            genome: esc(locus.reference_genome || 'GRCh38/hg38')
          })}
        </p>` : ''}
      </section>
    `;
  }

  /** 人群频率是"背景资料"，不再是独立一节（曾经与"你的结果"抢层级）。 */
  function renderPopulation(finding) {
    const reference = finding.population_reference || {};
    const frequencies = reference.allele_frequency;

    if (!frequencies || Object.keys(frequencies).length === 0) {
      return `
        <div class="population-block">
          <h3>${t('gene_detail_population_full', '人群分布（等位基因频率）')}</h3>
          <p class="snp-status">${esc(reference.note || t('gene_detail_no_frequency', '该位点暂无东亚人群频率数据（面板未提供），因此不做人群对比。'))}</p>
        </div>
      `;
    }

    const userAlleles = normalizeGenotype(finding.user_genotype);
    const sampleCount = formatSampleCount(reference.sample_count);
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
      <div class="population-block">
        <h3>${t('gene_detail_population_full', '人群分布（等位基因频率）')}</h3>
        <div class="frequency-chart">${rows}</div>
        <p class="snp-status">
          ${t('gene_detail_data_source', '数据来源：{source}', { source: databaseLabel(reference.database) })}
          ${reference.is_estimated ? t('gene_detail_estimated', '（估计值）') : ''}
          ${sampleCount ? t('gene_detail_sample_count', '· 样本数 {count}', { count: esc(sampleCount) }) : ''}
        </p>
      </div>
    `;
  }

  /**
   * ⑤ 技术细节（默认折叠）。
   *
   * GQ/DP/FILTER 是分析过程中的质检量，不该和结论抢位置；但它们是"我能不能复核这个结果"
   * 的唯一依据，所以**降级而不是删除**。
   */
  function renderTechnical(finding, locus) {
    const quality = finding.data_quality || {};
    const notes = toArray(finding.notes).filter(Boolean);
    const qualityRows = [
      [t('gene_detail_quality_score', '质量分'), formatQualityScore(quality.quality_score)],
      ['GQ', quality.genotype_quality],
      [t('gene_detail_quality_dp', '深度 DP'), quality.depth],
      ['FILTER', quality.filter_status]
    ].filter(([, value]) => value !== null && value !== undefined && value !== '');

    const confidence = Number(finding.confidence_score);
    const hasConfidence = finding.confidence_score !== null &&
      finding.confidence_score !== undefined && !Number.isNaN(confidence);
    const genotypeClass = genotypeClassLabel(finding.genotype_class);
    const position = finding.position || locus.position_grch38;
    const chromosome = finding.chromosome || locus.chromosome;

    const hasAny = qualityRows.length || notes.length || hasConfidence ||
      genotypeClass || finding.genotype_source || position;
    if (!hasAny) return '';

    return `
      <section class="gene-section">
        <details class="gene-detail-fold">
          <summary>${t('gene_detail_technical', '技术细节（数据质量与判定来源）')}</summary>

          <div class="evidence-box">
            ${hasConfidence ? `
            <div class="evidence-item">
              <span class="evidence-label">${t('gene_detail_label_confidence', '结果可信度')}</span>
              <span class="evidence-value">${(confidence * 100).toFixed(0)}%</span>
            </div>` : ''}
            ${genotypeClass ? `
            <div class="evidence-item">
              <span class="evidence-label">${t('gene_detail_label_determination', '判定')}</span>
              <span class="evidence-value">${genotypeClass}</span>
            </div>` : ''}
            ${finding.genotype_source ? `
            <div class="evidence-item">
              <span class="evidence-label">${t('gene_detail_label_source', '判定来源')}</span>
              <span class="evidence-value">${esc(finding.genotype_source)}</span>
            </div>` : ''}
            ${position ? `
            <div class="evidence-item">
              <span class="evidence-label">${t('gene_detail_label_position', '位置')}</span>
              <span class="evidence-value">GRCh38 ${esc(chromosome || '')}:${esc(position)}</span>
            </div>` : ''}
            ${qualityRows.map(([label, value]) => `
            <div class="evidence-item">
              <span class="evidence-label">${esc(label)}</span>
              <span class="evidence-value">${esc(value)}</span>
            </div>`).join('')}
          </div>

          ${notes.length ? `<div class="explanation-box">${notes.map((item) => `<p>${esc(item)}</p>`).join('')}</div>` : ''}
        </details>
      </section>
    `;
  }

  function renderDisclaimer() {
    return `
      <section class="gene-section disclaimer-section">
        <h2>${t('gene_detail_disclaimer_title', '免责声明')}</h2>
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
        <h2>${esc(message)}</h2>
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

      await loadOptimization();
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
