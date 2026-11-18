/**
 * 训练计划页（training-plan.html + training-plan-app.js）页面词典。
 *
 * 约定见 i18n/README.md：
 *   · 页面层词典优先于 script.js 的公共层，zh / en 都必须齐全且非空；
 *   · 键名一律 `plan_*`（公共层已有 `training_*` / `tab_*` / `current_week` /
 *     `total_duration` / `plan_progress` 等词条，这里**不重复定义**，页面直接复用）；
 *   · 页面在 script.js 之前引入本文件。
 *
 * ⚠️ training-plan-app.js 里每条 `t('plan_…')` 都带一个**内联中文兜底**（第三个参数）：
 *    无浏览器单测（不加载 script.js）与词典加载失败时仍能显示中文，与 HTML 里
 *    data-i18n 元素保留内联中文是同一套约定，两处中文必须保持一致。
 *
 * ⚠️ 基因符号（LMNA、KCNQ1…）不在这里翻译：它们由后端返回、原样展示，
 *    斜体由 script.js 的 emphasizeGeneNames() 统一处理。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ─── 文档标题 / 计划选择器 ───
  'plan_page_title': { zh: 'sportif | 训练计划', en: 'sportif | Training plan' },
  'plan_select_plan': { zh: '选择计划', en: 'Select plan' },
  'plan_create_new': { zh: '制定新计划', en: 'Create a plan' },
  'plan_current_label': { zh: '{goal} - 第{week}周', en: '{goal} - week {week}' },
  'plan_week_label': { zh: '第 {week}/{total} 周', en: 'Week {week} of {total}' },

  // ─── 训练目标（后端枚举值：增肌 / 减脂 / 力量，展示前映射，值本身不翻译）───
  'plan_goal_muscle': { zh: '增肌', en: 'Muscle gain' },
  'plan_goal_fat_loss': { zh: '减脂', en: 'Fat loss' },
  'plan_goal_strength': { zh: '力量', en: 'Strength' },

  // ─── 计划状态（active / completed / paused / pending / cancelled）───
  'plan_status_active': { zh: '进行中', en: 'Active' },
  'plan_status_completed': { zh: '已完成', en: 'Completed' },
  'plan_status_paused': { zh: '已暂停', en: 'Paused' },
  'plan_status_pending': { zh: '待开始', en: 'Pending' },
  'plan_status_cancelled': { zh: '已取消', en: 'Cancelled' },

  // ─── 状态卡 / 单位 ───
  'plan_duration_zero': { zh: '0 分钟', en: '0 min' },
  'plan_minutes': { zh: '{count} 分钟', en: '{count} min' },
  'plan_days_value': { zh: '{count} 天', en: '{count} days' },

  // ─── 日历 / 年份月份选择器 ───
  'plan_views_label': { zh: '训练视图', en: 'Training views' },
  'plan_year_select': { zh: '选择年份', en: 'Select year' },
  'plan_month_select': { zh: '选择月份', en: 'Select month' },
  'plan_year_option': { zh: '{year} 年', en: '{year}' },
  'plan_month_1': { zh: '1月', en: 'January' },
  'plan_month_2': { zh: '2月', en: 'February' },
  'plan_month_3': { zh: '3月', en: 'March' },
  'plan_month_4': { zh: '4月', en: 'April' },
  'plan_month_5': { zh: '5月', en: 'May' },
  'plan_month_6': { zh: '6月', en: 'June' },
  'plan_month_7': { zh: '7月', en: 'July' },
  'plan_month_8': { zh: '8月', en: 'August' },
  'plan_month_9': { zh: '9月', en: 'September' },
  'plan_month_10': { zh: '10月', en: 'October' },
  'plan_month_11': { zh: '11月', en: 'November' },
  'plan_month_12': { zh: '12月', en: 'December' },
  'plan_weekday_sun': { zh: '日', en: 'Sun' },
  'plan_weekday_mon': { zh: '一', en: 'Mon' },
  'plan_weekday_tue': { zh: '二', en: 'Tue' },
  'plan_weekday_wed': { zh: '三', en: 'Wed' },
  'plan_weekday_thu': { zh: '四', en: 'Thu' },
  'plan_weekday_fri': { zh: '五', en: 'Fri' },
  'plan_weekday_sat': { zh: '六', en: 'Sat' },

  // ─── 相对时间（后端时间一律带 Z，见 training-plan-app.js formatRelativeTime）───
  'plan_time_unknown': { zh: '未知时间', en: 'Unknown time' },
  'plan_time_just_now': { zh: '刚刚', en: 'Just now' },
  'plan_time_minutes_ago': { zh: '{count} 分钟前', en: '{count} min ago' },
  'plan_time_hours_ago': { zh: '{count} 小时前', en: '{count} h ago' },
  'plan_time_days_ago': { zh: '{count} 天前', en: '{count} d ago' },

  // ─── "当前计划为何是这样"卡片 ───
  'plan_rationale_title': { zh: '当前计划为何是这样', en: 'Why this plan looks the way it does' },
  // 折叠按钮：内联兜底在 training-plan-app.js 的 applyRationaleState()
  'plan_rationale_collapse': { zh: '收起', en: 'Collapse' },
  'plan_rationale_expand': { zh: '展开', en: 'Expand' },
  'plan_origin_genetic': { zh: '基因优化', en: 'Genetic optimization' },
  'plan_origin_feedback': { zh: '练后反馈', en: 'Post-session feedback' },
  'plan_where_feedback': { zh: '训练反馈', en: 'Training feedback' },
  'plan_param_aerobic': { zh: '有氧', en: 'Aerobic' },
  'plan_param_strength': { zh: '力量', en: 'Strength' },
  'plan_param_intensity': { zh: '强度', en: 'Intensity' },
  'plan_param_volume': { zh: '训练量', en: 'Training volume' },
  'plan_param_rest': { zh: '休息', en: 'Rest' },
  'plan_fine_tune_feedback_reason': {
    zh: '练后反馈微调',
    en: 'Adjusted from post-session feedback',
  },
  'plan_rationale_from_genetic': {
    zh: '当前参数来自 {time} 的基因优化（命中 {count} 条规则），尚未因练后反馈微调。',
    en: 'Current parameters come from the genetic optimization on {time} ({count} rules matched); no post-session feedback adjustment yet.',
  },
  'plan_rationale_from_generated': {
    zh: '当前参数来自 {time} 的计划生成，尚未因练后反馈微调。',
    en: 'Current parameters come from the plan generated on {time}; no post-session feedback adjustment yet.',
  },
  'plan_fine_tune_label': { zh: '最后微调：', en: 'Last fine-tune: ' },
  'plan_fine_tune_reason_label': { zh: ' · 原因：', en: ' · Reason: ' },
  'plan_week_paren': { zh: '（第 {week} 周）', en: ' (week {week})' },
  'plan_signals_paren': { zh: '（{signals}）', en: ' ({signals})' },
  'plan_changes_inline': { zh: '本次改动：', en: 'Changes this time: ' },
  'plan_rules_hit': { zh: '命中 {count} 条', en: '{count} rules matched' },
  'plan_signals_title': { zh: '调整依据：', en: 'Based on: ' },
  'plan_changes_title': { zh: '参数变化：', en: 'Parameter changes: ' },
  'plan_colon': { zh: '：', en: ': ' },
  'plan_list_separator': { zh: '、', en: ', ' },
  'plan_sentence_separator': { zh: '；', en: '; ' },
  'plan_apply_adjustment': {
    zh: '根据本周反馈调整计划',
    en: "Adjust the plan from this week's feedback",
  },
  'plan_adjusting': { zh: '正在根据本周反馈调整…', en: "Adjusting from this week's feedback…" },
  'plan_no_feedback': { zh: '本周没有可用的训练反馈', en: 'No usable training feedback for this week' },
  'plan_applied': { zh: '已应用：强度 {before} → {after}', en: 'Applied: intensity {before} → {after}' },
  'plan_halt_suffix': { zh: '（建议暂停加量）', en: ' (pause load increases)' },
  'plan_adjust_failed': { zh: '调整失败，请稍后重试', en: 'Adjustment failed, please try again later' },
  'plan_science_link': {
    zh: '查看完整优化原因与科学依据',
    en: 'See the full rationale and the science',
  },

  // ─── 安全提示 / 训练限制 / 命中的规则 ───
  'plan_alert_halt': {
    zh: '根据当前反馈/基因风险，建议暂停加量并优先恢复',
    en: 'Based on the current feedback and genetic risk, pause load increases and prioritize recovery',
  },
  'plan_alert_medical_required': {
    zh: '需要先完成医学评估再训练',
    en: 'Complete a medical evaluation before training',
  },
  'plan_alert_medical_optional': {
    zh: '建议进行一次心脏/关节评估',
    en: 'A cardiac or joint evaluation is recommended',
  },
  'plan_restrictions_label': { zh: '训练限制：', en: 'Training restrictions: ' },
  'plan_notes_label': { zh: '调整说明：', en: 'Adjustment notes: ' },
  'plan_recovery_label': { zh: '恢复手段：', en: 'Recovery methods: ' },
  'plan_rules_title': { zh: '命中的规则：', en: 'Triggered rules: ' },
  'plan_evidence_suffix': { zh: '，证据 {strength}', en: ', evidence {strength}' },
  'plan_rules_more': { zh: '（其余 {count} 条见基因页）', en: '({count} more on the gene page)' },
  'plan_meta_rules_version': { zh: '规则库 v{version}', en: 'Rule set v{version}' },
  'plan_meta_rules_hit': { zh: '命中 {count} 条规则', en: '{count} rules matched' },
  'plan_meta_blocked': {
    zh: '{count} 个位点因质量/方向问题未参与决策',
    en: '{count} loci skipped over quality or orientation issues',
  },
  'plan_meta_conflicts': { zh: '{count} 处占比覆盖', en: '{count} ratio overrides' },
  'plan_meta_clamps': { zh: '{count} 项被安全边界夹紧', en: '{count} values clamped to safety limits' },

  // ─── 计划选择下拉菜单 ───
  'plan_delete': { zh: '删除计划', en: 'Delete plan' },
  'plan_switch': { zh: '切换计划', en: 'Switch plan' },
  'plan_switch_hint': { zh: '切换到此计划', en: 'Switch to this plan' },
  'plan_switch_failed': { zh: '切换计划失败，请重试', en: 'Failed to switch the plan, please try again' },
  'plan_switch_failed_reason': { zh: '切换失败：{reason}', en: 'Switch failed: {reason}' },
  'plan_switched': { zh: '计划已切换', en: 'Plan switched' },
  'plan_delete_confirm': {
    zh: '确定要删除计划"{goal}"吗？此操作无法撤销。',
    en: 'Delete the plan "{goal}"? This cannot be undone.',
  },
  'plan_deleted': { zh: '计划已删除', en: 'Plan deleted' },
  'plan_delete_failed': { zh: '删除失败，请重试', en: 'Delete failed, please try again' },
  'plan_unknown_error': { zh: '未知错误', en: 'Unknown error' },

  // ─── 训练进度 / 训练详情 ───
  'plan_session_label': { zh: '选择训练', en: 'Select a session' },
  'plan_detail_empty': {
    zh: '请从下拉菜单选择一个训练查看详情',
    en: 'Pick a session from the dropdown to see the details',
  },
  'plan_field_date': { zh: '日期:', en: 'Date:' },
  'plan_field_duration': { zh: '时长:', en: 'Duration:' },
  'plan_field_targets': { zh: '目标部位:', en: 'Target muscles:' },
  'plan_exercise_list': { zh: '动作列表', en: 'Exercise list' },
  'plan_sets_reps': { zh: '{sets} 组 × {reps} 次', en: '{sets} sets × {reps} reps' },
  'plan_start_session': { zh: '开始训练', en: 'Start session' },

  // ─── 训练安排（改期）─────────────────────────────────────────────────
  'plan_schedule_title': { zh: '训练安排', en: 'Schedule' },
  'plan_schedule_hint': {
    zh: '只调整未完成、今天及以后的训练；已完成的记录不会动。',
    en: 'Only unfinished sessions from today onward are adjusted; completed records stay put.',
  },
  'plan_start_date': { zh: '开始日期', en: 'Start date' },
  'plan_weekdays': { zh: '每周训练日', en: 'Training days' },
  'plan_schedule_save': { zh: '保存安排', en: 'Save schedule' },
  'plan_schedule_saving': { zh: '保存中…', en: 'Saving…' },
  'plan_schedule_saved': {
    zh: '已改好 {count} 次训练',
    en: 'Rescheduled {count} sessions',
  },
  'plan_schedule_none': {
    zh: '没有可调整的训练（都已完成或已过期）',
    en: 'Nothing to adjust — every session is finished or already past',
  },
  'plan_schedule_nothing': { zh: '没有需要改的地方', en: 'Nothing changed' },
  'plan_schedule_failed': { zh: '改期失败，请稍后重试', en: 'Could not reschedule, please retry' },
  'plan_reschedule_btn': { zh: '改期', en: 'Reschedule' },
  'plan_reschedule_done': { zh: '已改期', en: 'Rescheduled' },
  'plan_reschedule_failed': { zh: '改期失败，请稍后重试', en: 'Could not reschedule, please retry' },
  'weekday_mon': { zh: '一', en: 'Mo' },
  'weekday_tue': { zh: '二', en: 'Tu' },
  'weekday_wed': { zh: '三', en: 'We' },
  'weekday_thu': { zh: '四', en: 'Th' },
  'weekday_fri': { zh: '五', en: 'Fr' },
  'weekday_sat': { zh: '六', en: 'Sa' },
  'weekday_sun': { zh: '日', en: 'Su' },

  // ─── 空态 ───
  'plan_empty_title': { zh: '还没有训练计划', en: 'No training plan yet' },
  'plan_empty_desc': {
    zh: '创建您的第一个训练计划，开始智能训练之旅',
    en: 'Create your first training plan and start training smart',
  },
  'plan_empty_cta': { zh: '创建我的第一个计划', en: 'Create my first plan' },

  // ─── 新建计划表单 ───
  'plan_modal_title': { zh: '制定新训练计划', en: 'Create a new training plan' },
  'plan_goal_label': { zh: '训练目标 *', en: 'Training goal *' },
  'plan_goal_placeholder': { zh: '请选择', en: 'Please choose' },
  'plan_goal_muscle_option': { zh: '增肌 - 增加肌肉质量', en: 'Muscle gain — build muscle mass' },
  'plan_goal_fat_loss_option': { zh: '减脂 - 降低体脂率', en: 'Fat loss — lower body fat' },
  'plan_goal_strength_option': { zh: '力量 - 提升最大力量', en: 'Strength — raise maximal strength' },
  'plan_duration_label': { zh: '计划周期（周）*', en: 'Plan length (weeks) *' },
  'plan_duration_hint': { zh: '建议：8-16周', en: 'Suggested: 8–16 weeks' },
  'plan_days_label': { zh: '每周训练天数 *', en: 'Training days per week *' },
  'plan_days_2': { zh: '2天/周 - 适合初学者', en: '2 days/week — for beginners' },
  'plan_days_3': { zh: '3天/周 - 推荐', en: '3 days/week — recommended' },
  'plan_days_4': { zh: '4天/周 - 进阶', en: '4 days/week — intermediate' },
  'plan_days_5': { zh: '5天/周 - 高级', en: '5 days/week — advanced' },
  'plan_days_6': { zh: '6天/周 - 专业', en: '6 days/week — professional' },
  'plan_level_label': { zh: '健身水平 *', en: 'Fitness level *' },
  'plan_level_beginner_option': { zh: '初级 - 训练经验 < 6个月', en: 'Beginner — under 6 months of training' },
  'plan_level_intermediate_option': { zh: '中级 - 训练经验 6个月-2年', en: 'Intermediate — 6 months to 2 years' },
  'plan_level_advanced_option': { zh: '高级 - 训练经验 > 2年', en: 'Advanced — over 2 years' },
  'plan_cancel': { zh: '取消', en: 'Cancel' },
  'plan_create': { zh: '创建计划', en: 'Create plan' },
  'plan_goal_required': { zh: '请选择训练目标', en: 'Please choose a training goal' },
  'plan_creating': { zh: '创建中...', en: 'Creating…' },
  'plan_created': { zh: '训练计划创建成功！', en: 'Training plan created!' },
  'plan_create_failed': { zh: '创建计划失败：{reason}', en: 'Failed to create the plan: {reason}' },

  // ─── 加载失败态 ───
  // 接口失败时**显式报错**，绝不回退到示例计划（用户会以为那是自己的计划，
  // 甚至照着训练、把反馈写回真实计划）。
  'plan_load_error_title': { zh: '训练计划加载失败', en: 'Could not load your plan' },
  'plan_load_error_desc': { zh: '我们没能取到你的计划数据，所以这里不显示任何内容。', en: 'We could not fetch your plan data, so nothing is shown here.' },
  'plan_load_error_hint': { zh: '请检查网络后重试；如果一直失败，稍后再来。', en: 'Check your connection and try again; if it keeps failing, come back later.' },
  'plan_load_error_retry': { zh: '重试', en: 'Retry' },
});
