/**
 * 「训练中」页面词典（training-active.html / training-active-app.js）
 *
 * 约定见 i18n/README.md：页面在 script.js 之前引入本文件。
 *
 * ⚠️ 带运行时数字的文案分两组：
 *   · `*_sample`：只给 HTML 用。初始骨架要有一句可读的中文兜底，但 updateI18n() 是无参调用
 *     t() 的，挂 `{current}` 这种模板会让页面先闪一行 `动作 {current}/{total}`；
 *   · 不带 `_sample` 的模板：只给 JS 用（t(key, fallback, {params})），由 training-active-app.js 渲染。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // 页面标题
  active_title: { zh: 'sportif | 训练中', en: 'sportif | Training session' },

  // 顶部进度（HTML 骨架用 *_sample，JS 用模板）
  active_progress_sample: { zh: '动作 1/8', en: 'Exercise 1/8' },
  active_progress: { zh: '动作 {current}/{total}', en: 'Exercise {current}/{total}' },
  active_set_progress_sample: { zh: '第 1/4 组', en: 'Set 1/4' },
  active_set_progress: { zh: '第 {current}/{total} 组', en: 'Set {current}/{total}' },
  active_block_progress: { zh: '第 {current}/{total} 段', en: 'Block {current}/{total}' },

  // 动作展示（⚠️ 名称/目标/肌群由 JS 按真实会话渲染，HTML 里不放 data-i18n —— 否则切语言
  //    会把静态示例「卧推 / 4组×10次 @60kg」写回去，页面看起来就像 mock 数据）
  active_target_spec: { zh: '目标: {sets}组 × {reps}次', en: 'Target: {sets} sets × {reps} reps' },
  active_target_spec_rpe: {
    zh: '目标: {sets}组 × {reps}次 · RPE {rpe}',
    en: 'Target: {sets} sets × {reps} reps · RPE {rpe}',
  },
  // 有氧/活动度：只有时长与心率区，没有组数、没有重量
  active_target_spec_cardio_zone: {
    zh: '目标: {minutes} 分钟 · 心率区 {zone}',
    en: 'Target: {minutes} min · zone {zone}',
  },
  active_target_spec_cardio: { zh: '目标: {minutes} 分钟', en: 'Target: {minutes} min' },
  active_target_spec_mobility: {
    zh: '目标: {minutes} 分钟活动度',
    en: 'Target: {minutes} min mobility',
  },
  active_modality_cardio: { zh: '有氧', en: 'Cardio' },
  active_modality_mobility: { zh: '活动度', en: 'Mobility' },
  active_zone_hint: { zh: '目标心率区 {zone}', en: 'Target zone {zone}' },
  active_gif_empty: { zh: '暂无示例', en: 'No preview available' },
  active_gif_failed: { zh: '加载失败', en: 'Failed to load' },

  // 组间休息
  active_rest_label: { zh: '组间休息', en: 'Rest between sets' },

  // 数据输入
  active_actual_reps: { zh: '实际次数', en: 'Actual reps' },
  active_unit_reps: { zh: '次', en: 'reps' },
  active_actual_weight: { zh: '实际重量', en: 'Actual weight' },
  active_weight_hint: {
    zh: '不填也可以 —— 系统不会替你估一个重量。',
    en: 'Leave blank if unknown — the system never guesses a weight.',
  },
  active_actual_duration: { zh: '实际时长', en: 'Actual duration' },
  active_unit_minutes: { zh: '分钟', en: 'min' },
  active_actual_distance: { zh: '距离（可选）', en: 'Distance (optional)' },
  active_unit_km: { zh: '公里', en: 'km' },
  active_rpe_label: { zh: 'RPE (主观疲劳度)', en: 'RPE (perceived exertion)' },
  active_rpe_scale: { zh: '轻松 ← → 力竭', en: 'Easy ← → Failure' },
  active_pain_label: { zh: '疼痛等级', en: 'Pain level' },
  active_pain_scale: { zh: '无痛 ← → 剧痛', en: 'No pain ← → Severe pain' },

  // 操作按钮 / 总时长
  active_skip: { zh: '跳过', en: 'Skip' },
  active_complete_set: { zh: '完成本组', en: 'Complete set' },
  active_complete_block: { zh: '完成本次', en: 'Complete block' },
  active_end: { zh: '结束训练', en: 'End session' },
  active_total_duration: { zh: '总训练时长:', en: 'Total training time:' },

  // 阻塞提示（alert / confirm）
  active_session_missing: { zh: '未找到训练会话', en: 'Training session not found' },
  active_session_invalid: { zh: '训练会话数据错误', en: 'Invalid training session data' },
  active_session_load_failed: { zh: '训练数据加载失败，请返回计划页重试', en: 'Could not load your training data. Please go back to the plan and try again.' },
  active_require_duration: {
    zh: '请输入实际训练时长（分钟）',
    en: 'Please enter the actual duration in minutes',
  },
  active_require_reps: { zh: '请输入有效的完成次数', en: 'Please enter a valid rep count' },
  active_skip_confirm: { zh: '确定要跳过这个动作吗？', en: 'Skip this exercise?' },
  active_end_confirm: {
    zh: '确定要结束训练吗？进度将被保存。',
    en: 'End this session? Your progress will be saved.',
  },
  active_save_failed: {
    zh: '训练记录未能保存到服务器（本次已存在本机，稍后可在反馈页重试保存）。\n'
      + '计划页的完成数与时长会因此不更新。',
    en: 'The training record could not be saved to the server (it is kept on this device; '
      + 'you can retry from the feedback page).\nThe completed count and duration on the plan page will not update.',
  },
});
