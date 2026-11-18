/**
 * 基因档案页（genes.html + genes-app.js）页面词典。
 *
 * 约定见 i18n/README.md：键名 `<page>_<semantic>`，zh / en 都必须给且非空。
 * 基因符号（ACTN3、MYBPC3…）不翻译，斜体由 script.js 的 emphasizeGeneNames() 统一处理。
 * 个别词条带轻量标记（<strong> / <code> / <a>），与 my_professional_feature_* 同例，由渲染方直接拼进 innerHTML。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ── 无权限视图（免费用户） ────────────────────────────────────────────────
  genes_demo_eyebrow: { zh: '演示模式', en: 'Demo mode' },
  genes_locked_title: { zh: '基因档案已锁定', en: 'Gene archive locked' },
  genes_locked_desc: {
    zh: '免费版仅展示演示内容。升级到 <strong>Premium</strong> 或 <strong>Professional</strong> 解锁基因分析功能。',
    en: 'The free plan only shows a preview. Upgrade to <strong>Premium</strong> or <strong>Professional</strong> to unlock genetic analysis.',
  },
  genes_upgrade_membership: { zh: '升级会员', en: 'Upgrade membership' },
  genes_feature_preview: { zh: '功能预览', en: 'Feature preview' },
  genes_demo_actn3_desc: { zh: '快肌纤维 · 爆发力', en: 'Fast-twitch fibers · Power' },
  genes_demo_vegfa_desc: { zh: '血管生成 · 耐力', en: 'Angiogenesis · Endurance' },
  genes_demo_sod2_desc: { zh: '抗氧化 · 恢复', en: 'Antioxidant · Recovery' },
  genes_demo_il6_desc: { zh: '炎症反应 · 恢复', en: 'Inflammation · Recovery' },
  genes_demo_adrb2_desc: { zh: '脂肪代谢 · 减脂', en: 'Fat metabolism · Fat loss' },
  genes_demo_col1a1_desc: { zh: '结缔组织 · 损伤风险', en: 'Connective tissue · Injury risk' },
  genes_helps_title: { zh: '基因分析可以帮助你：', en: 'Genetic analysis can help you:' },
  genes_helps_1: { zh: '了解你的运动天赋倾向（爆发力/耐力）', en: 'Understand your athletic tendencies (power / endurance)' },
  genes_helps_2: { zh: '优化训练计划和强度', en: 'Optimize your training plan and intensity' },
  genes_helps_3: { zh: '识别运动损伤风险', en: 'Identify injury risks' },
  genes_helps_4: { zh: '个性化恢复策略', en: 'Personalize your recovery strategies' },
  genes_helps_5: { zh: '提升训练效率', en: 'Improve training efficiency' },

  // ── 空态 / 上传 ──────────────────────────────────────────────────────────
  genes_upload_title: { zh: '上传你的基因数据', en: 'Upload your genetic data' },
  genes_upload_formats: {
    zh: '支持 <code>.vcf</code> 和 <code>.vcf.gz</code> 格式的基因数据文件',
    en: 'Supports <code>.vcf</code> and <code>.vcf.gz</code> genetic data files',
  },
  genes_upload_drop: { zh: '将 VCF 文件拖到这里', en: 'Drag your VCF file here' },
  genes_upload_or: { zh: '或', en: 'or' },
  genes_upload_select: { zh: '选择文件', en: 'Choose file' },
  genes_upload_how_title: { zh: '如何获取基因数据？', en: 'How do I get my genetic data?' },
  genes_upload_how_23andme: { zh: '23andMe: 下载原始数据 (Raw Data)', en: '23andMe: download your raw data' },
  genes_upload_how_ancestry: { zh: 'AncestryDNA: 导出 DNA 数据', en: 'AncestryDNA: export your DNA data' },
  genes_upload_how_other: { zh: '其他基因检测公司提供的 VCF 文件', en: 'VCF files from other genetic testing providers' },
  genes_upload_privacy: {
    zh: '你的数据将被加密存储，仅用于个性化训练建议',
    en: 'Your data is stored encrypted and used only for personalized training advice',
  },
  genes_upload_invalid_type: { zh: '仅支持 .vcf 或 .vcf.gz 格式', en: 'Only .vcf or .vcf.gz files are supported' },
  genes_upload_failed: { zh: '上传失败', en: 'Upload failed' },
  genes_uploading_title: { zh: '正在上传...', en: 'Uploading...' },
  genes_uploading_hint: { zh: '文件上传中，请稍候', en: 'Uploading your file, please wait' },

  // ── 质量检查 ────────────────────────────────────────────────────────────
  genes_quality_success_title: { zh: '文件上传成功', en: 'File uploaded' },
  genes_quality_done: { zh: '质量检查完成', en: 'Quality check complete' },
  genes_quality_report: { zh: '质量报告', en: 'Quality report' },
  genes_quality_filename: { zh: '文件名', en: 'File name' },
  genes_quality_unknown: { zh: '未知', en: 'Unknown' },
  genes_quality_genome: { zh: '参考基因组', en: 'Reference genome' },
  genes_quality_samples: { zh: '样本数', en: 'Samples' },
  genes_quality_variants: { zh: '变异位点数', en: 'Variant sites' },
  genes_quality_coverage: { zh: '目标 SNP 覆盖', en: 'Target SNP coverage' },
  genes_quality_coverage_full: {
    zh: '{covered} 直接观测 + {inferred} 推定参考 / {total}',
    en: '{covered} directly observed + {inferred} inferred reference / {total}',
  },
  genes_quality_score: { zh: '质量评分', en: 'Quality score' },
  genes_quality_confidence: { zh: '置信度', en: 'Confidence' },
  genes_quality_analyzable: { zh: '可分析性', en: 'Analyzability' },
  genes_quality_sufficient: { zh: '充足', en: 'Sufficient' },
  genes_quality_insufficient: { zh: '不足', en: 'Insufficient' },
  genes_quality_continue: { zh: '继续 →', en: 'Continue →' },
  genes_quality_warning: {
    zh: '文件质量不足，可能影响分析准确性',
    en: 'File quality is insufficient and may affect analysis accuracy',
  },
  genes_quality_upload_another: { zh: '上传其他文件', en: 'Upload another file' },

  // ── 知情同意 ────────────────────────────────────────────────────────────
  genes_consent_title: { zh: '知情同意', en: 'Informed consent' },
  genes_consent_intro: { zh: '请仔细阅读并同意以下条款', en: 'Please read and accept the terms below' },
  genes_consent_data_title: { zh: '数据使用说明', en: 'How your data is used' },
  genes_consent_data_desc: {
    zh: '我们将分析你的基因数据中的 <strong>28 个运动相关 SNP 位点</strong>，覆盖 7 大类别：',
    en: 'We analyze <strong>28 sport-related SNPs</strong> in your genetic data, across 7 categories:',
  },
  genes_consent_cat_power: { zh: '<strong>爆发力</strong> (3 个位点) - ACTN3, HIF1A, NAT2', en: '<strong>Power</strong> (3 loci) - ACTN3, HIF1A, NAT2' },
  genes_consent_cat_endurance: {
    zh: '<strong>耐力</strong> (6 个位点) - AMPD1, MYBPC3, PPARA, PPARD, PPARGC1A, VEGFA',
    en: '<strong>Endurance</strong> (6 loci) - AMPD1, MYBPC3, PPARA, PPARD, PPARGC1A, VEGFA',
  },
  genes_consent_cat_recovery: {
    zh: '<strong>恢复能力</strong> (5 个位点) - CRP, IGF1, IL6, SOD2, TNF',
    en: '<strong>Recovery</strong> (5 loci) - CRP, IGF1, IL6, SOD2, TNF',
  },
  genes_consent_cat_metabolism: {
    zh: '<strong>代谢</strong> (4 个位点) - ADRB2, ADRB3, FTO, PPARG',
    en: '<strong>Metabolism</strong> (4 loci) - ADRB2, ADRB3, FTO, PPARG',
  },
  genes_consent_cat_injury: {
    zh: '<strong>损伤风险</strong> (7 个位点) - CHST3, COL12A1, COL1A1, COL5A1, GDF5, MMP3, SMOC1',
    en: '<strong>Injury risk</strong> (7 loci) - CHST3, COL12A1, COL1A1, COL5A1, GDF5, MMP3, SMOC1',
  },
  genes_consent_cat_cardiac: {
    zh: '<strong>心脏风险</strong> (2 个位点) - KCNQ1, LMNA',
    en: '<strong>Cardiac risk</strong> (2 loci) - KCNQ1, LMNA',
  },
  genes_consent_cat_motivation: {
    zh: '<strong>运动动机</strong> (1 个位点) - PAPSS2',
    en: '<strong>Motivation</strong> (1 locus) - PAPSS2',
  },
  genes_consent_panel_version: {
    zh: '基因面板版本: v3.1.0 | 参考基因组: GRCh38',
    en: 'Panel version: v3.1.0 | Reference genome: GRCh38',
  },
  genes_consent_privacy_title: { zh: '隐私保护', en: 'Privacy' },
  genes_consent_privacy_1: { zh: '你的原始基因文件将被<strong>加密存储</strong>', en: 'Your raw genetic file is <strong>stored encrypted</strong>' },
  genes_consent_privacy_2: { zh: '分析结果仅用于<strong>个性化训练建议</strong>', en: 'Results are used only for <strong>personalized training advice</strong>' },
  genes_consent_privacy_3: { zh: '数据不会被分享给第三方', en: 'Your data is never shared with third parties' },
  genes_consent_privacy_4: { zh: '你可以随时删除数据', en: 'You can delete your data at any time' },
  genes_consent_disclaimer_title: { zh: '免责声明', en: 'Disclaimer' },
  genes_consent_disclaimer_1: { zh: '基因分析结果仅供参考，不构成医疗建议', en: 'Genetic analysis is for reference only and is not medical advice' },
  genes_consent_disclaimer_2: { zh: '结果受限于当前科学证据，可能随研究进展更新', en: 'Results reflect current scientific evidence and may change as research advances' },
  genes_consent_disclaimer_3: { zh: '训练效果受多种因素影响（环境、训练、营养等）', en: 'Training outcomes depend on many factors (environment, training, nutrition and more)' },
  genes_consent_agree_analyze: { zh: '我同意分析我的基因数据用于运动表现分析', en: 'I agree to analysis of my genetic data for athletic performance' },
  genes_consent_agree_save: { zh: '我同意保存原始基因文件（用于未来的重新解读）', en: 'I agree to storage of my raw genetic file (for future re-interpretation)' },
  genes_consent_cancel: { zh: '取消', en: 'Cancel' },
  genes_consent_submit: { zh: '同意并开始分析', en: 'Agree and start analysis' },
  genes_consent_submitting: { zh: '提交中...', en: 'Submitting...' },
  genes_consent_failed: { zh: '提交失败', en: 'Submission failed' },
  genes_consent_cancel_confirm: { zh: '确定要取消吗？你可以稍后再来分析。', en: 'Cancel now? You can come back and analyze later.' },

  // ── 分析中 ──────────────────────────────────────────────────────────────
  genes_analyzing_title: { zh: '正在分析你的基因数据...', en: 'Analyzing your genetic data...' },
  genes_analyzing_eta: { zh: '这通常需要 2-5 分钟', en: 'This usually takes 2-5 minutes' },
  genes_analyzing_extracting: { zh: '正在提取 SNP 位点...', en: 'Extracting SNP loci...' },
  genes_analyzing_step_validate: { zh: '文件验证', en: 'File validation' },
  genes_analyzing_step_extract: { zh: 'SNP 提取', en: 'SNP extraction' },
  genes_analyzing_step_analyze: { zh: '表型分析', en: 'Phenotype analysis' },
  genes_analyzing_step_report: { zh: '报告生成', en: 'Report generation' },
  genes_analyzing_status: { zh: '正在分析...', en: 'Analyzing...' },
  genes_analyzing_failed: { zh: '分析失败', en: 'Analysis failed' },
  genes_analyzing_failed_message: { zh: '分析失败', en: 'Analysis failed' },

  // ── 报告视图 ────────────────────────────────────────────────────────────
  genes_report_render_error_title: { zh: '你的基因档案已生成', en: 'Your gene archive is ready' },
  genes_report_render_error_desc: { zh: '分析已完成并入库，但这一页渲染时出错了。', en: 'The analysis finished and was saved, but this page failed to render.' },
  genes_report_render_error_label: { zh: '渲染错误：', en: 'Render error: ' },
  genes_report_render_error_note: {
    zh: '数据没有丢失：报告与位点结论都已保存在服务器上。刷新页面可重试；若持续出现，请把这条错误信息反馈给我们。',
    en: 'No data was lost: the report and locus results are saved on the server. Refresh to retry; if it keeps happening, please send us this error message.',
  },
  genes_report_render_error_alert: { zh: '报告已生成，但页面渲染出错：{message}', en: 'The report was generated, but rendering failed: {message}' },
  genes_report_title: { zh: '你的基因档案', en: 'Your gene archive' },
  genes_report_generated_at: { zh: '生成于 {date} · {version}', en: 'Generated {date} · {version}' },
  genes_report_overview: { zh: '运动基因概览', en: 'Athletic gene overview' },
  // 档案袋外皮上的标签（写明这份档案的面板版本，像档案袋侧脊上的标注）
  genes_folder_cover_label: { zh: '档案 · {version}', en: 'Archive · {version}' },
  // 封面右下角的档案标签（像真档案袋上贴的标签）
  genes_archive_no: { zh: '档案编号', en: 'Archive no.' },
  genes_archive_date: { zh: '生成日期', en: 'Generated' },
  genes_archive_owner: { zh: '使用者', en: 'Owner' },
  genes_archive_loci: { zh: '位点', en: 'Loci' },
  genes_archive_loci_value: { zh: '{count} 个 · 面板 {version}', en: '{count} · panel {version}' },
  genes_report_loci_title: { zh: '基因位点详情 ({count} 个)', en: 'Gene loci ({count})' },
  genes_report_advice_title: { zh: '训练建议', en: 'Training advice' },
  genes_report_upload_new: { zh: '上传新文件', en: 'Upload a new file' },
  genes_report_download_pdf: { zh: '下载 PDF 报告', en: 'Download PDF report' },
  genes_report_upload_confirm: { zh: '上传新文件会覆盖当前报告，确定吗？', en: 'Uploading a new file replaces the current report. Continue?' },
  genes_report_pdf_soon: { zh: 'PDF 导出功能即将上线', en: 'PDF export is coming soon' },
  genes_report_status_inferred: { zh: '纯合参考（推定）', en: 'Homozygous reference (inferred)' },
  genes_report_status_not_called: { zh: '未检出', en: 'Not called' },
  genes_report_status_panel_mismatch: { zh: '面板等位基因不一致，未解读', en: 'Panel allele mismatch, not interpreted' },
  genes_report_status_error: { zh: '无法解读', en: 'Not interpretable' },

  // ── 位点分组 / 结论倾向（卡片底色 + 角标） ────────────────────────────────
  // 口径：risk 只指有证据支持的健康/安全风险；"某方面不突出"是 neutral。
  genes_loci_legend_lead: {
    zh: '位点按类别分组，卡片标记是这个结果对你的结论：',
    en: 'Loci are grouped by category; the card marker shows what the result means for you:',
  },
  genes_loci_legend_risk: { zh: '有证据支持的健康/安全风险', en: 'Supported health or safety risk' },
  genes_loci_legend_caution: { zh: '不利，但轻度或不属于安全问题', en: 'Unfavourable but mild, or not a safety issue' },
  genes_loci_legend_advantage: { zh: '在这一维度上有优势', en: 'An advantage in this dimension' },
  genes_loci_legend_neutral: { zh: '常规、平衡，或不适用', en: 'Typical, balanced, or not applicable' },
  genes_loci_legend_not_tested: { zh: '没有得出结果，不等于没事', en: 'No result — not the same as an all-clear' },
  genes_loci_legend_note: {
    zh: '风险只指有证据支持的健康与安全风险（损伤、心脏、骨与关节、代谢疾病）；某一方面不突出（例如不是爆发力型）算中性，不算风险。',
    en: 'Risk here means a supported health or safety risk only (injury, cardiac, bone and joint, metabolic disease). Not standing out in one dimension (for example, not being a power type) is neutral, not a risk.',
  },
  genes_loci_coverage: {
    zh: '共 {total} 个位点：直接观测 {detected} · 推定参考 {inferred} · 未检出或无法解读 {missing}',
    en: '{total} loci: {detected} directly observed · {inferred} inferred reference · {missing} not called or unreadable',
  },
  genes_loci_empty: { zh: '这份报告还没有位点结果。', en: 'This report has no locus results yet.' },
  genes_locus_class_risk: { zh: '风险', en: 'Risk' },
  genes_locus_class_caution: { zh: '需留意', en: 'Caution' },
  genes_locus_class_advantage: { zh: '有优势', en: 'Advantage' },
  genes_locus_class_neutral: { zh: '中性', en: 'Neutral' },
  genes_locus_class_not_tested: { zh: '未检出', en: 'Not tested' },
  genes_locus_class_unknown: { zh: '未分类', en: 'Unclassified' },
  genes_locus_group_tally: { zh: '{label} {count}', en: '{label} {count}' },
  genes_locus_group_tally_sep: { zh: ' · ', en: ' · ' },

  // ── 类别雷达图 / 条形退化视图 ────────────────────────────────────────────
  genes_category_power: { zh: '爆发力', en: 'Power' },
  genes_category_endurance: { zh: '耐力', en: 'Endurance' },
  genes_category_recovery: { zh: '恢复', en: 'Recovery' },
  genes_category_metabolism: { zh: '代谢', en: 'Metabolism' },
  genes_category_injury_risk: { zh: '损伤风险', en: 'Injury risk' },
  genes_category_cardiac_risk: { zh: '心脏风险', en: 'Cardiac risk' },
  genes_category_motivation: { zh: '运动动机', en: 'Motivation' },
  // 面板里保留但当前没有位点的类别：老报告 / 未来新增类别落到这里时不要漏出英文 key
  genes_category_other: { zh: '其他', en: 'Other' },
  genes_category_power_short: { zh: '爆发力', en: 'Power' },
  genes_category_endurance_short: { zh: '耐力', en: 'Endurance' },
  genes_category_recovery_short: { zh: '恢复', en: 'Recovery' },
  genes_category_metabolism_short: { zh: '代谢', en: 'Metabolism' },
  genes_category_injury_risk_short: { zh: '损伤风险', en: 'Injury risk' },
  genes_category_cardiac_risk_short: { zh: '心脏风险', en: 'Cardiac risk' },
  genes_category_motivation_short: { zh: '运动动机', en: 'Motivation' },
  genes_radar_empty: { zh: '本报告还没有可用于评分的位点。', en: 'This report has no scorable loci yet.' },
  genes_radar_aria_item: { zh: '{label} {score} 分', en: '{label} {score} points' },
  genes_radar_aria_sep: { zh: '，', en: ', ' },
  genes_radar_locus_count: { zh: '{count} 个位点', en: '{count} loci' },
  genes_radar_scale: { zh: '图心 0 分 · 最外圈 5 分', en: 'Centre 0 · outer ring 5' },
  genes_radar_explain: {
    zh: '得分为 <strong>0-5 的启发式"有利度"</strong>：由面板对该基因型的表型/训练影响文案映射而来（风险类按基因型类别判定），再按<strong>数据质量 0.6 + 文献证据强度 0.4</strong> 加权；右侧「N 个位点」是参与该维度评分的位点数。<strong>它不是临床或统计评分，也不预测运动成绩。</strong>',
    en: 'Scores are a <strong>heuristic 0-5 favourability</strong> mapped from the panel text for that genotype (risk categories use the genotype class), then weighted by <strong>data quality 0.6 + literature evidence strength 0.4</strong>; the "N loci" on the right is how many loci feed that dimension. <strong>This is not a clinical or statistical score and does not predict athletic performance.</strong>',
  },

  // ── 训练建议：列表分隔符 ────────────────────────────────────────────────
  genes_list_sep: { zh: '、', en: ', ' },

  // ── 训练建议：规则级（有计划） ──────────────────────────────────────────
  genes_advice_halt: { zh: '当前建议暂停加量并优先恢复（详见训练计划页）', en: 'We recommend pausing load increases and prioritising recovery (see the training plan)' },
  genes_advice_medical: { zh: '需要先完成医学评估再训练', en: 'Complete a medical evaluation before training' },
  genes_advice_medical_reasons: { zh: '需要先完成医学评估再训练：{reasons}', en: 'Complete a medical evaluation before training: {reasons}' },
  genes_advice_reason_sep: { zh: '；', en: '; ' },
  genes_advice_restriction: { zh: '{label}', en: '{label}' },
  genes_advice_safety_title: { zh: '安全提示', en: 'Safety alerts' },
  genes_advice_layer_group: { zh: '{label}（{count} 条）', en: '{label} ({count} rules)' },
  genes_advice_training_feedback: { zh: '训练反馈', en: 'Training feedback' },
  // 多基因规则要标出覆盖了哪几个基因（不是文献也不是机理，保留）
  genes_advice_multi_gene: { zh: ' · 该规则含多基因（{genes}）', en: ' · multi-gene rule ({genes})' },
  genes_advice_your_genotype: { zh: '你的基因型 <strong>{genotype}</strong>', en: 'Your genotype <strong>{genotype}</strong>' },
  genes_advice_genotype_matched: { zh: '（命中）', en: ' (matched)' },
  genes_advice_evidence: { zh: '证据强度：{strength}', en: 'Evidence strength: {strength}' },
  genes_advice_conditions: { zh: ' · 触发条件：{conditions}', en: ' · Triggered by: {conditions}' },
  // 产品决定（2026-10）：训练建议只保留「证据 → 改变」，不再展示参考文献与机理。
  // 随之删掉的键（有"无死键"守门测试，留着会失败）：
  //   genes_advice_multi_gene / genes_advice_source_label /
  //   genes_advice_training_impact / genes_advice_effect_reason /
  //   genes_advice_references / genes_advice_evidence_note
  genes_advice_origin_count: { zh: '{label} 命中 {count} 条', en: '{label}: {count} rules' },
  genes_advice_basis: { zh: '依据：{origins}', en: 'Based on: {origins}' },
  genes_advice_rules_version: { zh: ' · 规则库 v{version}', en: ' · rule set v{version}' },
  genes_advice_last_fine_tune: { zh: ' · 最后微调 {time}（{reason}）', en: ' · last fine-tuned {time} ({reason})' },
  genes_advice_not_fine_tuned: { zh: ' · 尚未因练后反馈微调', en: ' · not yet fine-tuned by post-session feedback' },
  genes_advice_feedback_reason: { zh: '练后反馈', en: 'post-session feedback' },
  genes_advice_plan_goal: { zh: ' · 当前计划目标：{goal}', en: ' · current plan goal: {goal}' },
  genes_advice_footer: {
    zh: '以上每条规则都会直接改变训练计划的参数或动作；完整的前后数值与安全边界见 <a href="training-plan.html">训练计划页</a>。',
    en: 'Every rule above directly changes your plan parameters or exercises; see the <a href="training-plan.html">training plan</a> for full before/after values and safety limits.',
  },

  // ── 训练建议：报告级（没有计划时的回退） ────────────────────────────────
  genes_advice_empty: { zh: '暂无建议', en: 'No advice yet' },
  genes_advice_no_plan_intro: {
    zh: '你还没有训练计划：下面是按位点整理的训练相关结论。创建计划后，这里会显示 <strong>命中的规则、证据强度与 PMID</strong>（与训练计划页共用同一份依据）。',
    en: 'You do not have a training plan yet: below are training-related conclusions grouped by locus. Once you create a plan, this section shows the <strong>matched rules, evidence strength and PMIDs</strong> (the same source as the training plan page).',
  },
  genes_advice_relevant_loci: { zh: '与训练相关的位点（{count} 个）', en: 'Training-related loci ({count})' },
  genes_advice_genotype_prefix: { zh: ' · 基因型 {genotype}', en: ' · genotype {genotype}' },
  genes_advice_not_applicable: { zh: '该位点影响不适用于此基因型', en: 'This locus does not affect your genotype' },
  genes_advice_recommended_actions: { zh: '建议：{actions}', en: 'Suggested: {actions}' },
});
