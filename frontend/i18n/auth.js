/**
 * 登录 / 注册（login.html、register.html、login-app.js）页面词典。
 *
 * 表单标签、placeholder、按钮、错误提示与"没有账号？注册"等文案，
 * 公共词典（script.js）里早有 login_* / register_* 键，**一律复用**，这里不重复定义。
 * 本文件只补公共词典缺失的那几条校验收尾文案。
 *
 * 写法见 i18n/README.md：键名 <page>_<semantic>，zh / en 都要给。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  'auth_missing_credentials': {
    zh: '请输入邮箱和密码',
    en: 'Please enter your email and password',
  },
});
