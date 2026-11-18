/**
 * 基因详情页（gene-detail.html + gene-detail-app.js）页面词典。
 *
 * 约定见 i18n/README.md：键名 `<page>_<semantic>`，zh / en 都必须给且非空。
 * 基因符号（ACTN3…）、rsID、GRCh38 坐标、PMID 一律不翻译。
 * ⚠️ gene-detail-app.js 里的取词调用带"内联中文兜底"，它必须与本文件的 zh 一字不差
 *    （page-integrity.test.mjs 守着），改文案时两处一起改。
 *    （注意：这里不要写出取词调用的字面形式，否则会被"未定义键"检查当成真在用那个键。）
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ── 页面骨架 ────────────────────────────────────────────────────────────
  gene_detail_title: { zh: 'sportif | 基因详情', en: 'sportif | Gene detail' },
  gene_detail_subtitle: { zh: '基因详情', en: 'gene detail' },
  gene_detail_back: { zh: '← 返回基因档案', en: '← Back to gene archive' },
  gene_detail_back_plain: { zh: '返回基因档案', en: 'Back to gene archive' },

  // ── 错误态 / 加载态 ────────────────────────────────────────────────────
  gene_detail_error_missing_rsid: { zh: '缺少位点参数（rsid）', en: 'Missing locus parameter (rsid)' },
  gene_detail_error_no_report: { zh: '还没有可用的基因分析报告', en: 'No genetic analysis report is available yet' },
  gene_detail_error_data_layer: { zh: '数据层未加载，请刷新页面', en: 'The data layer did not load, please refresh the page' },
  gene_detail_error_not_found: { zh: '未找到位点 {rsid} 的数据', en: 'No data found for locus {rsid}' },
  gene_detail_error_load_failed: { zh: '加载基因详情失败', en: 'Failed to load gene details' },
  gene_detail_uncategorized: { zh: '未分类', en: 'Uncategorized' },
  gene_detail_chromosome: { zh: '{chromosome} 号染色体', en: 'Chromosome {chromosome}' },

  // ── 类别标签 ────────────────────────────────────────────────────────────
  gene_detail_category_power: { zh: '爆发力', en: 'Power' },
  gene_detail_category_endurance: { zh: '耐力', en: 'Endurance' },
  gene_detail_category_recovery: { zh: '恢复', en: 'Recovery' },
  gene_detail_category_metabolism: { zh: '代谢', en: 'Metabolism' },
  gene_detail_category_injury_risk: { zh: '损伤风险', en: 'Injury risk' },
  gene_detail_category_cardiac_risk: { zh: '心脏风险', en: 'Cardiac risk' },
  gene_detail_category_motivation: { zh: '运动动机', en: 'Motivation' },
  gene_detail_category_other: { zh: '其他', en: 'Other' },

  // ── 判定状态（后端 status）──────────────────────────────────────────────
  gene_detail_status_detected: { zh: '已直接检出', en: 'Directly observed' },
  gene_detail_status_inferred: { zh: '纯合参考（推定，未在文件中直接观测）', en: 'Homozygous reference (inferred, not directly observed)' },
  gene_detail_status_not_called: { zh: '未检出（该文件包含 0/0 记录，此位点缺失）', en: 'Not called (the file contains 0/0 records; this locus is missing)' },
  gene_detail_status_panel_mismatch: { zh: '面板等位基因不一致，已拒绝解读', en: 'Panel allele mismatch, interpretation refused' },
  gene_detail_status_error: { zh: '无法解读', en: 'Not interpretable' },

  // ── 基因型判定（后端 genotype_class 枚举）────────────────────────────────
  gene_detail_class_hom_ref: { zh: '纯合参考：两个等位基因都是参考型', en: 'Homozygous reference: both alleles are the reference allele' },
  gene_detail_class_het: { zh: '杂合：一个参考型 + 一个变异型', en: 'Heterozygous: one reference and one variant allele' },
  gene_detail_class_hom_alt: { zh: '纯合变异：两个等位基因都是变异型', en: 'Homozygous variant: both alleles are the variant allele' },
  gene_detail_class_haploid: { zh: '单倍体：该位点只判读到一条等位基因', en: 'Haploid: only one allele was called at this locus' },
  gene_detail_class_partial_missing: { zh: '部分缺失：等位基因未完全判读', en: 'Partial missing: the alleles were not fully called' },
  gene_detail_class_missing: { zh: '缺失：该位点没有可判读的基因型', en: 'Missing: no genotype could be called at this locus' },

  // ── 结果可信度分级（阈值与 MIN_CONFIDENCE_FOR_RULES 对齐）───────────────
  gene_detail_confidence_high: { zh: '高', en: 'High' },
  gene_detail_confidence_medium: { zh: '中', en: 'Moderate' },
  gene_detail_confidence_low: { zh: '低', en: 'Low' },

  // ── ① 你的结果 ──────────────────────────────────────────────────────────
  gene_detail_your_result: { zh: '你的结果', en: 'Your result' },
  gene_detail_label_detection: { zh: '检测方式', en: 'How it was called' },
  gene_detail_label_confidence: { zh: '结果可信度', en: 'Result confidence' },
  // 结论倾向：与 genes.html 卡片底色同一份数据（面板 classification），
  // 但这一页只作一条元信息，不做色块 —— 分组与色标在列表页看。
  gene_detail_label_classification: { zh: '结论倾向', en: 'Outcome' },
  gene_detail_class_risk: { zh: '风险', en: 'Risk' },
  gene_detail_class_caution: { zh: '需留意', en: 'Caution' },
  gene_detail_class_advantage: { zh: '有优势', en: 'Advantage' },
  gene_detail_class_neutral: { zh: '中性', en: 'Neutral' },
  gene_detail_class_not_tested: { zh: '未得出结果', en: 'No result' },
  gene_detail_not_called: { zh: '未检出', en: 'Not called' },
  gene_detail_inferred_note: {
    zh: '该位点未在文件中出现，按变异型 call set 的规则推定为纯合参考（非直接观测）。',
    en: 'This locus does not appear in the file; per variant-only call set rules it is inferred as homozygous reference (not directly observed).',
  },
  gene_detail_alt_heterozygous_note: {
    zh: '该位点的 ALT 影响仅在纯合时体现；你是杂合携带者，因此不套用该表型。',
    en: 'The ALT effect at this locus applies only in homozygotes; you are a heterozygous carrier, so this phenotype does not apply.',
  },
  gene_detail_no_finding: {
    zh: '这份报告里没有 {rsid} 的判定结果；下面是该位点的面板参考资料。',
    en: 'This report has no call for {rsid}; the panel reference data for the locus is shown below.',
  },
  gene_detail_locus_phenotype: { zh: '该位点的表型：{phenotype}', en: 'Phenotype of this locus: {phenotype}' },

  // ── ② 这说明什么 ────────────────────────────────────────────────────────
  gene_detail_what_it_means: { zh: '这说明什么？', en: 'What does this mean?' },
  gene_detail_no_conclusion: { zh: '该位点当前没有可解读的结论。', en: 'There is no interpretable conclusion for this locus yet.' },
  gene_detail_injury_alert: { zh: '该位点带有损伤风险提示', en: 'This locus carries an injury-risk flag' },
  gene_detail_interpretation: { zh: '解读', en: 'Interpretation' },
  gene_detail_training_impact: { zh: '训练影响', en: 'Training impact' },
  gene_detail_gene_function: { zh: '基因功能', en: 'Gene function' },
  gene_detail_carrier_note: {
    zh: '注意：该位点的遗传影响当前不适用于你的基因型，以上为携带信息。',
    en: 'Note: the genetic effect of this locus does not currently apply to your genotype; the above is carrier information.',
  },

  // ── ③ 对你的训练意味着什么（本位点命中的规则，与计划页同源）─────────────
  gene_detail_training_effect: { zh: '对你的训练意味着什么', en: 'What this means for your training' },
  gene_detail_advice_no_plan: {
    zh: '还没有可读取的训练计划；建立计划后，这里会列出本位点实际触发的调整规则。',
    en: 'No training plan is available yet; once you have one, the rules this locus actually triggered will be listed here.',
  },
  gene_detail_advice_not_triggered: {
    zh: '当前计划中没有由本位点触发的调整规则 —— 也就是说，你的训练计划没有因为这一个位点被修改。',
    en: 'No adjustment rule in the current plan was triggered by this locus — your plan was not modified because of this single locus.',
  },
  gene_detail_advice_genotype: { zh: '你的基因型 {genotype}', en: 'your genotype {genotype}' },
  gene_detail_advice_genotype_matched: { zh: '（命中）', en: ' (matched)' },
  gene_detail_advice_effect_reason: { zh: '—— {reason}', en: '— {reason}' },
  gene_detail_advice_footer: {
    zh: '以上规则会直接改变训练计划的参数或动作；练后反馈带来的调整不在这里，见训练计划页。',
    en: 'These rules directly change your plan parameters or exercises; adjustments coming from post-workout feedback are not listed here — see the training plan page.',
  },

  // ── ④ 科学依据 ──────────────────────────────────────────────────────────
  gene_detail_science: { zh: '科学依据', en: 'Scientific evidence' },
  gene_detail_references: { zh: '参考文献', en: 'References' },
  gene_detail_no_reference: { zh: '该位点面板未提供文献', en: 'The panel provides no paper for this locus' },
  gene_detail_evidence_note: { zh: '证据说明', en: 'Evidence note' },
  gene_detail_source_label_field: { zh: '来源体系', en: 'Source system' },
  gene_detail_source_label_note: { zh: '（数据来源体系名，不是文献）', en: ' (a data-source system name, not a citation)' },

  // ── ④ 人群分布（背景资料，不再是独立一节）──────────────────────────────
  gene_detail_population_full: { zh: '人群分布（等位基因频率）', en: 'Population distribution (allele frequency)' },
  gene_detail_no_frequency: {
    zh: '该位点暂无东亚人群频率数据（面板未提供），因此不做人群对比。',
    en: 'No East Asian frequency data is available for this locus (not provided by the panel), so no population comparison is made.',
  },
  gene_detail_frequency_panel_east_asian: { zh: '东亚人群频率（面板数据）', en: 'East Asian frequency (panel data)' },
  gene_detail_panel_frequency: { zh: '面板人群频率', en: 'Panel population frequency' },
  gene_detail_data_source: { zh: '数据来源：{source}', en: 'Source: {source}' },
  gene_detail_estimated: { zh: '（估计值）', en: ' (estimated)' },
  gene_detail_sample_count: { zh: '· 样本数 {count}', en: '· {count} samples' },
  gene_detail_carried: { zh: '← 你携带', en: '← you carry' },
  gene_detail_panel_line: { zh: '面板：{panel} {version} · 参考基因组 {genome}', en: 'Panel: {panel} {version} · reference genome {genome}' },

  // ── ⑤ 技术细节（默认折叠）──────────────────────────────────────────────
  gene_detail_technical: { zh: '技术细节（数据质量与判定来源）', en: 'Technical details (data quality and how it was called)' },
  gene_detail_label_determination: { zh: '判定', en: 'Call' },
  gene_detail_label_source: { zh: '判定来源', en: 'Call source' },
  gene_detail_label_position: { zh: '位置', en: 'Position' },
  gene_detail_quality_score: { zh: '质量分', en: 'Quality score' },
  gene_detail_quality_dp: { zh: '深度 DP', en: 'Depth DP' },

  // ── 免责声明 ────────────────────────────────────────────────────────────
  gene_detail_disclaimer_title: { zh: '免责声明', en: 'Disclaimer' },
  gene_detail_disclaimer_1: { zh: '基因分析结果仅供参考，不构成医疗建议', en: 'Genetic analysis is for reference only and is not medical advice' },
  gene_detail_disclaimer_2: { zh: '结果受限于当前科学证据，可能随研究进展更新', en: 'Results reflect current scientific evidence and may change as research advances' },
  gene_detail_disclaimer_3: { zh: '运动表现受多种因素影响（环境、训练、营养、心理等）', en: 'Athletic performance depends on many factors (environment, training, nutrition, mindset and more)' },
  gene_detail_disclaimer_4: { zh: '基因仅是影响因素之一，不能完全决定运动能力', en: 'Genes are only one factor and do not fully determine athletic ability' },
  gene_detail_disclaimer_5: {
    zh: '未检出 ≠ 无风险；如有健康问题，请咨询专业医生或运动科学专家',
    en: 'Not detected does not mean no risk; if you have health concerns, consult a doctor or sports science specialist',
  },
});
