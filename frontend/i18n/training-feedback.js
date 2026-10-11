/**
 * 「训练反馈」页面词典（training-feedback.html / training-feedback-app.js）
 *
 * 约定见 i18n/README.md：页面在 script.js 之前引入本文件。
 * 量表刻度（0-10 / 0-100）与提交字段名不受翻译影响，只翻文案。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // 标题 / 副标题
  feedback_page_title: { zh: 'sportif | 训练反馈', en: 'sportif | Training feedback' },
  feedback_title: { zh: '训练完成！', en: 'Training complete!' },
  feedback_subtitle: { zh: '请花一分钟反馈今天的训练感受', en: 'Take a minute to rate today\'s session' },

  // 训练总结
  feedback_summary_type: { zh: '训练类型', en: 'Session type' },
  feedback_summary_duration: { zh: '训练时长', en: 'Duration' },
  feedback_summary_exercises: { zh: '完成动作', en: 'Exercises completed' },
  feedback_duration_minutes: { zh: '{minutes} 分钟', en: '{minutes} min' },

  // 疲劳度
  feedback_fatigue_title: { zh: '💪 疲劳度', en: '💪 Fatigue' },
  feedback_fatigue_label: { zh: '整体疲劳感', en: 'Overall fatigue' },
  feedback_fatigue_scale: { zh: '0=完全不累 → 10=精疲力尽', en: '0 = not tired at all → 10 = completely exhausted' },

  // 肌肉酸痛
  feedback_soreness_title: { zh: '🔥 肌肉酸痛', en: '🔥 Muscle soreness' },
  feedback_soreness_label: { zh: '肌肉酸痛程度', en: 'Muscle soreness' },
  feedback_soreness_scale: { zh: '0=无酸痛 → 10=严重酸痛', en: '0 = no soreness → 10 = severe soreness' },

  // 完成率
  feedback_completion_title: { zh: '✅ 完成率', en: '✅ Completion rate' },
  feedback_completion_label: { zh: '本次训练完成比例（0-100%）', en: 'Share of this session completed (0-100%)' },
  feedback_completion_hint_auto: {
    zh: '按已完成组数自动估算（{completed}/{total} 组）',
    en: 'Auto-estimated from completed sets ({completed}/{total} sets)',
  },
  feedback_completion_hint_manual: { zh: '按实际完成情况填写', en: 'Enter what you actually completed' },

  // 疼痛 / 不适
  feedback_pain_title: { zh: '⚠️ 疼痛或不适', en: '⚠️ Pain or discomfort' },
  feedback_pain_question: { zh: '是否有疼痛或不适感？', en: 'Any pain or discomfort?' },
  feedback_pain_no: { zh: '无疼痛', en: 'No pain' },
  feedback_pain_yes: { zh: '有疼痛', en: 'Yes, pain' },
  feedback_pain_level_label: { zh: '疼痛程度', en: 'Pain level' },
  feedback_pain_scale: { zh: '1=轻微不适 → 10=剧烈疼痛', en: '1 = mild discomfort → 10 = severe pain' },
  feedback_pain_regions_label: { zh: '疼痛部位（点击添加）', en: 'Pain location (click to add)' },
  feedback_front: { zh: '正面', en: 'Front' },
  feedback_back: { zh: '背面', en: 'Back' },
  feedback_pick_region: { zh: '点击标记', en: 'Click to mark' },
  feedback_prompt_region: {
    zh: '请输入疼痛部位（{side}）：\n例如：左肩、右膝、下背部',
    en: 'Enter the painful area ({side}):\ne.g. left shoulder, right knee, lower back',
  },

  // 备注
  feedback_notes_title: { zh: '📝 其他备注', en: '📝 Other notes' },
  feedback_notes_ph: {
    zh: '记录今天的训练感受、遇到的问题或任何想法...（可选）',
    en: 'Note how the session felt, any issues or ideas... (optional)',
  },

  // 提交 / 跳过
  feedback_skip: { zh: '跳过反馈', en: 'Skip feedback' },
  feedback_submit: { zh: '提交反馈', en: 'Submit feedback' },
  feedback_submitting: { zh: '提交中…', en: 'Submitting…' },
  feedback_processing: { zh: '处理中…', en: 'Processing…' },
  feedback_skip_confirm: {
    zh: '确定跳过反馈吗？反馈有助于优化你的训练计划。',
    en: 'Skip feedback? Your feedback helps refine the training plan.',
  },
  feedback_submitted: {
    zh: '反馈已提交，计划会在你点击"根据本周反馈调整计划"后更新。',
    en: 'Feedback submitted. The plan updates after you click "Apply this week\'s feedback".',
  },
  feedback_submitted_warning: { zh: '已提交。\n\n⚠️ {warnings}', en: 'Submitted.\n\n⚠️ {warnings}' },
  feedback_submit_failed: {
    zh: '反馈提交失败：{message}\n已保留在本地，可稍后重试。',
    en: 'Feedback submission failed: {message}\nIt is kept locally, please retry later.',
  },
  feedback_unknown_error: { zh: '未知错误', en: 'Unknown error' },

  // 阻塞提示（alert）
  feedback_session_missing: { zh: '未找到训练会话，返回训练计划页', en: 'Training session not found, returning to the plan page' },
  feedback_require_fatigue: { zh: '请选择疲劳度（0-10）', en: 'Please rate your fatigue (0-10)' },
  feedback_require_soreness: { zh: '请选择肌肉酸痛程度（0-10）', en: 'Please rate your muscle soreness (0-10)' },
  feedback_require_pain_level: { zh: '请选择疼痛程度', en: 'Please select a pain level' },
  feedback_require_completion: {
    zh: '完成率请填写 0-100 之间的数字',
    en: 'Completion rate must be a number between 0 and 100',
  },
});
