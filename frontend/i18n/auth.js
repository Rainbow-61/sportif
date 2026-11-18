/**
 * 登录 / 注册 / 找回密码 / 重置密码 / 邮箱验证 的页面词典。
 *
 * 这几个页面（login.html、register.html、forgot-password.html、
 * reset-password.html、verify-email.html）都引入本文件。
 *
 * 公共词典（script.js）里已有 login_* / register_* 键，**一律复用**，不重复定义；
 * 这里只放找回密码 / 重置 / 验证这三条流程独有的文案。
 *
 * 写法见 i18n/README.md：键名 <page>_<semantic>，zh / en 都要给，且每个键都必须
 * 真的被某个页面或脚本用到（page-integrity 会拦死键）。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // login-app.js 用到的校验收尾文案
  'auth_missing_credentials': {
    zh: '请输入邮箱和密码',
    en: 'Please enter your email and password',
  },

  // ── 登录页新增入口 ───────────────────────────────────────────────────────
  'auth_forgot_link': { zh: '忘记密码？', en: 'Forgot your password?' },

  // ── 忘记密码（forgot-password.html）─────────────────────────────────────
  'auth_forgot_title': { zh: '找回密码', en: 'Reset your password' },
  'auth_forgot_subtitle': {
    zh: '输入注册邮箱，我们会发送一条重置链接',
    en: 'Enter your email and we will send you a reset link',
  },
  'auth_forgot_submit': { zh: '发送重置链接', en: 'Send reset link' },
  'auth_forgot_sending': { zh: '发送中…', en: 'Sending…' },
  'auth_forgot_sent': {
    zh: '如果该邮箱已注册，重置链接已发送，请查收（也看一眼垃圾邮件箱）。',
    en: 'If that email is registered, a reset link is on its way (check spam too).',
  },
  'auth_forgot_mail_disabled': {
    zh: '注意：服务器尚未配置邮件通道，链接不会真的发出。',
    en: 'Note: this server has no mail channel configured, so no message was actually sent.',
  },
  'auth_missing_email': { zh: '请输入邮箱', en: 'Please enter your email' },
  'auth_back_to_login': { zh: '返回登录', en: 'Back to sign in' },

  // ── 重置密码（reset-password.html）─────────────────────────────────────
  'auth_reset_title': { zh: '设置新密码', en: 'Choose a new password' },
  'auth_reset_subtitle': {
    zh: '设置后，其他设备上已登录的会话会失效。',
    en: 'Once set, sessions signed in on other devices will be signed out.',
  },
  'auth_new_password': { zh: '新密码', en: 'New password' },
  'auth_confirm_password': { zh: '确认新密码', en: 'Confirm new password' },
  'auth_reset_submit': { zh: '重置密码', en: 'Reset password' },
  'auth_reset_submitting': { zh: '提交中…', en: 'Submitting…' },
  'auth_reset_done': {
    zh: '密码已重置，正在跳转到登录页…',
    en: 'Password reset. Taking you to the sign-in page…',
  },
  'auth_reset_bad_token': {
    zh: '链接无效或已过期，请重新申请。',
    en: 'That link is invalid or has expired. Please request a new one.',
  },
  'auth_password_mismatch': { zh: '两次输入的密码不一致', en: 'The two passwords do not match' },
  'auth_password_too_short': {
    zh: '密码长度至少为 8 位',
    en: 'Password must be at least 8 characters',
  },

  // ── 邮箱验证（verify-email.html）───────────────────────────────────────
  'auth_verify_title': { zh: '邮箱验证', en: 'Email verification' },
  'auth_verify_pending': { zh: '正在验证…', en: 'Verifying…' },
  'auth_verify_done': {
    zh: '邮箱已验证，现在可以关闭此页面。',
    en: 'Your email is verified. You can close this page now.',
  },
  'auth_verify_failed': {
    zh: '验证链接无效或已过期。',
    en: 'That verification link is invalid or has expired.',
  },
  'auth_verify_bad_token': {
    zh: '链接无效：缺少验证令牌。',
    en: 'Invalid link: the verification token is missing.',
  },
  'auth_go_home': { zh: '前往首页', en: 'Go to home' },
});
