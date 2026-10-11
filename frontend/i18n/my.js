/**
 * 「我的」页（my.html）页面词典。
 *
 * 只放**页面专属**文案：my-app.js 里的 alert / confirm / prompt 提示语。
 * 静态文案（会员卡片、账户设置、隐私安全等）已由 script.js 公共词典的 `my_*` 词条承担，
 * 这里不重复定义（README：能复用公共层就不要在页面层重建）。
 *
 * 约定：每个键 zh / en 都必须给且非空；键名 `<page>_<semantic>`。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // 账户设置
  'my_alert_nickname_empty': { zh: '昵称不能为空', en: 'Nickname cannot be empty' },
  'my_alert_account_saved': { zh: '账户信息已保存', en: 'Account information saved' },

  // 修改密码
  'my_alert_password_fields_required': {
    zh: '请填写所有密码字段',
    en: 'Please fill in all password fields',
  },
  'my_alert_password_mismatch': {
    zh: '新密码和确认密码不一致',
    en: 'The new password and confirmation do not match',
  },
  'my_alert_password_too_short': {
    zh: '密码至少需要8个字符',
    en: 'Password must be at least 8 characters',
  },
  'my_alert_password_changed': { zh: '密码修改成功', en: 'Password changed successfully' },

  // 偏好设置
  'my_alert_preferences_saved': { zh: '偏好设置已保存', en: 'Preferences saved' },

  // 数据导出
  'my_alert_export_success': { zh: '数据导出成功', en: 'Data exported successfully' },

  // 隐私设置
  'my_alert_privacy_saved': { zh: '隐私设置已保存', en: 'Privacy settings saved' },

  // 危险区域：删除账户（二次确认 + 输入 DELETE）
  'my_confirm_delete_account': {
    zh: '确定要删除账户吗？此操作无法撤销，您的所有数据将被永久删除。',
    en: 'Delete your account? This cannot be undone and all your data will be permanently erased.',
  },
  'my_prompt_delete_confirm': {
    zh: '请输入 "DELETE" 以确认删除账户:',
    en: 'Type "DELETE" to confirm account deletion:',
  },
  'my_alert_delete_cancelled': { zh: '取消删除', en: 'Deletion cancelled' },
  'my_alert_account_deleted': { zh: '账户已删除', en: 'Account deleted' },

  // 退出登录
  'my_confirm_logout': { zh: '确定要退出登录吗？', en: 'Are you sure you want to log out?' },
});
