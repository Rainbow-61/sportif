// ─── Splash screen ───

// 默认语言：页面正文以中文撰写（<html lang="zh-CN">），因此默认 zh；
// 点 EN 会切换并记在 localStorage，下次进站沿用。
const DEFAULT_LANG = 'zh';

/**
 * 转场时 "if" 随机取一个主题色（**排除棕色** —— 产品要求）。
 *
 * ⚠️ 池子里只能放**文字档** token，不能放块面色：
 *    黄/蓝/绿作为文字压在 splash 的浅底上只有 1.33 / 2.77 / 3.15:1
 *    （历史上用 --accent-ink 黄色当字，等于半个 logo 看不见）。
 *    下面四个是各自色相下"能当文字用"的那一档，浅底上都 ≥4.5:1；
 *    色相依旧在红 / 蓝 / 绿 / 琥珀之间跳，视觉上是"换颜色"而不是"变淡"。
 */
const SPLASH_IF_COLORS = [
  '--brand-red',
  '--accent-2-text',
  '--success-text',
  '--accent-text',
];

/**
 * 把 "sport" / "if" 拆成单字，每个字给一点随机旋转与升降
 * （"手摆上去"的随意感；不改字体族，只能靠摆放差异）。
 * 幅度再大就不像随手摆、像排版事故：旋转 ±2.6°、升降 ±0.04em。
 */
function jitterWordmark(root) {
  root.querySelectorAll('.splash-screen__sport, .splash-screen__if').forEach((part) => {
    const text = part.textContent;
    if (!text) return;
    part.textContent = '';
    for (const ch of text) {
      const span = document.createElement('span');
      span.className = 'splash-screen__letter';
      span.style.setProperty('--rot', `${(Math.random() * 5.2 - 2.6).toFixed(2)}deg`);
      span.style.setProperty('--dy', `${(Math.random() * 0.08 - 0.04).toFixed(3)}em`);
      span.textContent = ch;
      part.appendChild(span);
    }
  });
}

/**
 * 登录成功后只播一次转场动画的标记（`login-app.js` 写入，`initSplashScreen()` 消费）。
 *
 * 产品 2026-10-17：转场动画只在**两个**场合出现 ——
 *   ① 登录成功后的第一跳（`index.html` 的 `data-splash="after-login"`）；
 *   ② 每次进入「我的」（`my.html` 的 `data-splash="always"`）。
 * 其余页面的 splash 标记已整块删除：每个页面切换都盖一层 2.9 秒的遮罩，
 * 在"翻页"这种高频动作上就是纯粹的拖慢（产品原话：有点冗杂）。
 */
const SPLASH_AFTER_LOGIN_KEY = 'sportif-splash-after-login';

/** 读一次就清掉：刷新页面不该重播。sessionStorage 不可用（隐私模式）时按"不该播"处理。 */
function consumeSplashAfterLogin() {
  try {
    const pending = window.sessionStorage.getItem(SPLASH_AFTER_LOGIN_KEY) === '1';
    window.sessionStorage.removeItem(SPLASH_AFTER_LOGIN_KEY);
    return pending;
  } catch (error) {
    return false;
  }
}

function initSplashScreen() {
  const splash = document.getElementById('splashScreen');
  if (!splash) return;

  // data-splash 缺省 = always（我的页），after-login = 只有登录后首跳才播。
  // ⚠️ after-login 的块在 CSS 里默认 `display: none`：万一本脚本没跑（出错/被拦），
  //    页面照常可读，不会停在一块永远不消失的遮罩上。
  if (splash.dataset.splash === 'after-login' && !consumeSplashAfterLogin()) {
    splash.remove();
    return;
  }

  // 每次转场随机一次："if" 的颜色 + 每个字的位置（都在动手效之前准备好）
  const ifPart = splash.querySelector('.splash-screen__if');
  if (ifPart) {
    const pick = SPLASH_IF_COLORS[Math.floor(Math.random() * SPLASH_IF_COLORS.length)];
    ifPart.style.setProperty('--if-color', `var(${pick})`);
  }
  jitterWordmark(splash);

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReducedMotion) {
    splash.remove();
    document.body.classList.remove('splash-active');
    return;
  }

  document.body.classList.add('splash-active');

  requestAnimationFrame(() => {
    splash.classList.add('is-visible');
  });

  window.setTimeout(() => {
    splash.classList.add('is-revealed');
  }, 780);

  window.setTimeout(() => {
    splash.classList.add('is-exiting');
  }, 2150);

  window.setTimeout(() => {
    splash.remove();
    document.body.classList.remove('splash-active');
  }, 2900);
}

// ─── Init ───

document.addEventListener('DOMContentLoaded', () => {
  initSplashScreen();
});

// ─── Internationalization (i18n) ───

const translations = {
  en: {
    nav_home: 'Home',
    nav_plan: 'Training plan',
    nav_exercises: 'Exercise search',
    nav_sports: 'Sports',
    nav_physique: 'Physique',
    nav_genes: 'Gene archive',
    nav_me: 'Me',
    fatigue_level: 'Fatigue level',
    none: 'None',
    sessions: 'sessions',
    brand_tagline: 'gene-guided athletic insight',
    genes_subtitle: 'gene archive',
    training_eyebrow: 'training',
    title_genes: 'sportif | Gene archive',
    title_me: 'sportif | Me',
    exercise_library_eyebrow: 'exercise search',
    physique_eyebrow: 'physique',
    exercise_library_title: 'Exercise Library',
    exercise_library_desc: 'Browse 1,324 training exercises with GIF demonstrations and detailed instructions',
    search_exercise_placeholder: 'Search exercise name, press Enter...',
    search_button: 'Search',
    clear_filters: 'Clear filters',
    filter_body_part: 'Body Part',
    filter_equipment: 'Equipment',
    filter_target: 'Target Muscle',
    showing_results: 'Showing',
    exercises: 'Exercises',
    loading: 'Loading...',
    loading_exercises: 'Loading exercise library',
    no_results: 'No exercises found',
    try_different_filters: 'Try adjusting your search or filters',
    body_part: 'Body Part',
    target_muscle: 'Target Muscle',
    equipment_needed: 'Equipment',
    instructions: 'Instructions',
    training_title: 'My training plan',
    training_desc: 'View the training calendar, track progress, and start today\'s session.',
    training_feedback: 'Today\'s execution',
    my_subtitle: 'My Account',
    my_title: 'My Account',
    my_desc: 'Account settings and data management',
    my_total_days: 'Training Days',
    my_total_sessions: 'Completed Sessions',
    my_total_hours: 'Total Hours',
    my_current_streak: 'Current Streak',
    my_tab_membership: 'Membership',
    my_tab_settings: 'Settings',
    my_tab_privacy: 'Privacy & Security',
    my_free_desc: 'Basic training features',
    my_current: 'Current',
    my_current_badge: '✓ Current',
    my_free_feature_1: 'Basic training plans',
    my_free_feature_2: 'Exercise library',
    my_free_feature_3: 'Training records',
    my_premium_desc: 'Personalized training',
    my_per_month: '/month',
    my_premium_feature_1: 'Smart plan adjustments',
    my_premium_feature_2: 'Physique analysis',
    my_premium_feature_3: 'Data visualization',
    my_premium_feature_4: 'Unlimited records',
    my_professional_desc: 'Gene-optimized training',
    my_recommended: 'Recommended',
    my_professional_feature_1: '<strong>Genetic analysis</strong>',
    my_professional_feature_2: '<strong>Personalized gene insights</strong>',
    my_professional_feature_3: 'All Premium features',
    my_professional_feature_4: 'Priority support',
    my_professional_feature_5: 'Data export',
    my_upgrade: 'Upgrade',
    my_account_info: 'Account Information',
    my_nickname: 'Nickname',
    my_nickname_placeholder: 'Enter a nickname',
    my_nickname_note: 'Falls back to the email prefix when left empty.',
    my_email_label: 'Email',
    my_email_note: 'Email cannot be changed',
    my_stats_error: 'Training statistics are temporarily unavailable. Please refresh.',
    my_save: 'Save',
    my_change_password: 'Change Password',
    my_current_password: 'Current Password',
    my_new_password: 'New Password',
    my_confirm_password: 'Confirm Password',
    my_change: 'Change',
    my_preferences: 'Preferences',
    my_enable_notifications: 'Enable training reminders',
    my_weekly_report: 'Receive weekly reports',
    my_units: 'Unit System',
    my_metric: 'Metric (kg, cm)',
    my_imperial: 'Imperial (lb, in)',
    my_data_export: 'Data Export',
    my_data_export_desc: 'Export all your training data and personal information.',
    my_export: 'Export Data',
    my_privacy_settings: 'Privacy Settings',
    my_profile_public: 'Public profile',
    my_show_stats: 'Show training stats',
    my_danger_zone: 'Danger Zone',
    my_delete_account_desc: 'Deleting your account will permanently erase all your data. This cannot be undone.',
    my_delete_account: 'Delete Account',
    title_login: 'sportif | Login',
    login_subtitle: 'Personalized training system',
    login_email: 'Email',
    login_password: 'Password',
    login_submit: 'Login',
    login_loading: 'Logging in...',
    login_error: 'Login failed, please check your email and password',
    login_no_account: 'Don\'t have an account?',
    login_register: 'Sign up',
    title_register: 'sportif | Register',
    register_subtitle: 'Start your training journey',
    register_name: 'Name',
    register_email: 'Email',
    register_password: 'Password',
    register_confirm_password: 'Confirm Password',
    register_submit: 'Register',
    register_loading: 'Registering...',
    register_error: 'Registration failed, please try again',
    register_password_mismatch: 'Passwords do not match',
    register_has_account: 'Already have an account?',
    register_login: 'Log in',
    cardiovascular: 'Cardiovascular',
    running: 'Running',
    gym: 'Gym / Strength',
    cycling: 'Cycling',
    recommendations: 'Recommendations',
    my_logout: 'Log out',
    select_session: 'Select a session…',
    current_week: 'Current week',
    completed_sessions: 'Completed',
    total_duration: 'Total duration',
    plan_progress: 'Plan progress',
    tab_calendar: 'Calendar',
    tab_progress: 'Progress',
    tab_details: 'Details',
    progress_summary: 'Progress overview',
    // 数据层（data/genetic-repository.js）抛出的错误文案：这些 message 会被 alert 直接展示，
    // 所以在仓库层就用 t() 取词，英文界面不会中英混排。
    err_upload_failed: 'Upload failed',
    err_file_list_failed: 'Could not load the file list',
    err_file_detail_failed: 'Could not load file details',
    err_consent_failed: 'Could not submit consent',
    err_analysis_start_failed: 'Could not start the analysis',
    err_analysis_status_failed: 'Could not fetch analysis status',
    err_analysis_failed: 'Analysis failed',
    err_report_list_failed: 'Could not load reports',
    err_report_detail_failed: 'Could not load the report',
    err_file_delete_failed: 'Could not delete the file',
  },
  zh: {
    nav_home: '首页',
    nav_plan: '训练计划',
    nav_exercises: '动作检索',
    nav_sports: '运动库',
    nav_physique: '体质画像',
    nav_genes: '基因档案',
    nav_me: '我的',
    fatigue_level: '疲劳程度',
    none: '无',
    sessions: '次训练',
    brand_tagline: '基因辅助运动洞察',
    genes_subtitle: '基因档案',
    training_eyebrow: '训练',
    title_genes: 'sportif | 基因档案',
    title_me: 'sportif | 我的',
    exercise_library_eyebrow: '动作检索',
    physique_eyebrow: '体质',
    exercise_library_title: '动作教学库',
    exercise_library_desc: '浏览1324个训练动作，查看GIF演示和详细说明',
    search_exercise_placeholder: '搜索动作名称，按回车搜索...',
    search_button: '搜索',
    clear_filters: '清除筛选',
    filter_body_part: '部位',
    filter_equipment: '器械',
    filter_target: '目标肌群',
    showing_results: '显示',
    exercises: '锻炼方式',
    loading: '加载中...',
    loading_exercises: '正在加载动作库',
    no_results: '未找到动作',
    try_different_filters: '尝试调整搜索词或筛选条件',
    body_part: '部位',
    target_muscle: '目标肌群',
    equipment_needed: '所需器械',
    instructions: '动作说明',
    training_title: '我的训练计划',
    training_desc: '查看训练日历、跟踪进度、开始今日训练',
    training_feedback: '今日执行',
    my_subtitle: '我的账户',
    my_title: '我的',
    my_desc: '账户设置和数据管理',
    my_total_days: '训练天数',
    my_total_sessions: '完成训练',
    my_total_hours: '累计时长',
    my_current_streak: '连续天数',
    my_tab_membership: '权益管理',
    my_tab_settings: '账户设置',
    my_tab_privacy: '隐私安全',
    my_free_desc: '基础训练功能',
    my_current: '当前',
    my_current_badge: '✓ 当前',
    my_free_feature_1: '基础训练计划',
    my_free_feature_2: '动作教学库',
    my_free_feature_3: '训练记录',
    my_premium_desc: '个性化训练',
    my_per_month: '/月',
    my_premium_feature_1: '智能训练计划调整',
    my_premium_feature_2: '体质画像分析',
    my_premium_feature_3: '训练数据可视化',
    my_premium_feature_4: '无限训练记录',
    my_professional_desc: '基因优化训练',
    my_recommended: '推荐',
    my_professional_feature_1: '<strong>基因数据分析</strong>',
    my_professional_feature_2: '<strong>个性化基因建议</strong>',
    my_professional_feature_3: 'Premium 所有功能',
    my_professional_feature_4: '优先客服支持',
    my_professional_feature_5: '数据导出功能',
    my_upgrade: '升级',
    my_account_info: '账户信息',
    my_nickname: '昵称',
    my_nickname_placeholder: '输入昵称',
    my_nickname_note: '不填写时显示邮箱前缀。',
    my_email_label: '邮箱',
    my_email_note: '邮箱地址无法修改',
    my_stats_error: '暂时读不到训练统计，请刷新重试。',
    my_save: '保存',
    my_change_password: '修改密码',
    my_current_password: '当前密码',
    my_new_password: '新密码',
    my_confirm_password: '确认密码',
    my_change: '修改',
    my_preferences: '偏好设置',
    my_enable_notifications: '启用训练提醒',
    my_weekly_report: '接收周报',
    my_units: '单位系统',
    my_metric: '公制 (kg, cm)',
    my_imperial: '英制 (lb, in)',
    my_data_export: '数据导出',
    my_data_export_desc: '导出您的所有训练数据和个人信息。',
    my_export: '导出数据',
    my_privacy_settings: '隐私设置',
    my_profile_public: '公开个人资料',
    my_show_stats: '显示训练统计',
    my_danger_zone: '危险区域',
    my_delete_account_desc: '删除账户将永久删除您的所有数据，此操作无法撤销。',
    my_delete_account: '删除账户',
    title_login: 'sportif | 登录',
    login_subtitle: '个性化训练系统',
    login_email: '邮箱',
    login_password: '密码',
    login_submit: '登录',
    login_loading: '登录中...',
    login_error: '登录失败，请检查邮箱和密码',
    login_no_account: '还没有账号？',
    login_register: '注册新账号',
    title_register: 'sportif | 注册',
    register_subtitle: '开始您的训练之旅',
    register_name: '姓名',
    register_email: '邮箱',
    register_password: '密码',
    register_confirm_password: '确认密码',
    register_submit: '注册',
    register_loading: '注册中...',
    register_error: '注册失败,请重试',
    register_password_mismatch: '两次输入的密码不一致',
    register_has_account: '已有账号？',
    register_login: '立即登录',
    cardiovascular: '心血管能力',
    running: '跑步',
    gym: '健身房 / 力量训练',
    cycling: '骑行',
    recommendations: '推荐建议',
    my_logout: '退出登录',
    select_session: '选择训练...',
    current_week: '当前周',
    completed_sessions: '已完成',
    total_duration: '总时长',
    plan_progress: '计划进度',
    tab_calendar: '日历视图',
    tab_progress: '训练进度',
    tab_details: '详细安排',
    progress_summary: '进度总览',
    err_upload_failed: '上传失败',
    err_file_list_failed: '获取文件列表失败',
    err_file_detail_failed: '获取文件详情失败',
    err_consent_failed: '提交同意失败',
    err_analysis_start_failed: '开始分析失败',
    err_analysis_status_failed: '获取分析状态失败',
    err_analysis_failed: '分析失败',
    err_report_list_failed: '获取报告列表失败',
    err_report_detail_failed: '获取报告详情失败',
    err_file_delete_failed: '删除文件失败',
  }
};

// ─── Language ───
//
// 词条分两层：
//   ① 公共层：下面的 `translations`（导航、登录、通用词）；
//   ② 页面层：`i18n/<page>.js` 在加载时挂到 `window.SPORTIF_I18N_PAGE`，结构 { key: { zh, en } }。
// 页面层优先，命中不了再回落公共层，最后原样返回 key（漏配会直接显示出来，便于发现）。
//
// ⚠️ initLanguage() 是 DOMContentLoaded 里第一个被调用的函数，也是 setLanguage() 的唯一入口。
// 它曾经被"清理死代码"的脚本连带删掉（当时它恰好夹在 translations 对象和 function t 之间），
// 结果整个 DOMContentLoaded 处理函数在这一行抛 ReferenceError 中断：
// 语言按钮全部失效、data-i18n 从不生效、translateMuscle/translateLevel 也没挂上 —— 全站 i18n 瘫痪。
// tests/i18n-smoke.test.mjs 守住这条链路。
function initLanguage() {
  setLanguage(localStorage.getItem('sportif-lang') || DEFAULT_LANG);
}

/** 当前语言（zh / en）。 */
function currentLang() {
  return localStorage.getItem('sportif-lang') || DEFAULT_LANG;
}

/** 查词：页面词典 → 公共词典（当前语言）→ 公共词典（en）→ null。 */
function lookupText(key, lang) {
  const page = (window.SPORTIF_I18N_PAGE || {})[key];
  if (page && (page.zh || page.en)) {
    return page[lang] || page.zh || page.en;
  }
  return translations[lang]?.[key] ?? translations.en?.[key] ?? null;
}

function t(key, params = {}) {
  const lang = currentLang();
  const template = lookupText(key, lang) ?? key;
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    template
  );
}

/**
 * 把异常渲染成一句可直接展示的文案。
 *
 * 优先用 `error.message`：数据层（如 `data/genetic-repository.js`）抛错时已经用 `t()` 取了当前语言，
 * 网络/浏览器抛出的则是原生英文消息。都拿不到时才回落 `t(key)` / 内联文案。
 * 这样调用方不必再拼 `前缀: {message}` —— 那会让"上传失败: 上传失败"这种重复出现在界面上。
 */
function describeError(error, key, inlineText) {
  const message = error && error.message ? String(error.message) : '';
  if (message) return message;
  if (key) {
    const text = t(key);
    // t() 查不到时会原样返回 key —— 那种情况宁可回落到内联文案
    if (text && text !== key) return text;
  }
  return inlineText || '';
}

// Set language and update UI
function setLanguage(lang) {
  if (!translations[lang]) lang = DEFAULT_LANG;
  localStorage.setItem('sportif-lang', lang);
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  applyPageI18nBindings();

  // Update active language button
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-lang') === lang);
  });

  // Update all i18n elements
  updateI18n();

  // Dispatch event for pages that need to update
  document.dispatchEvent(new CustomEvent('languageChanged', { detail: { lang } }));
}

// Update all i18n text on page
function updateI18n() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n'));
  });

  // 少数词条本身带标记（如 my_professional_feature_1 里的 <strong>）。
  // 只有显式写了 data-i18n-html 的元素走 innerHTML，普通文案一律 textContent（不引入注入面）。
  document.querySelectorAll('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.getAttribute('data-i18n-html'));
  });

  ['title', 'aria-label', 'placeholder'].forEach((attribute) => {
    document.querySelectorAll(`[data-i18n-${attribute}]`).forEach((el) => {
      el.setAttribute(attribute, t(el.getAttribute(`data-i18n-${attribute}`)));
    });
  });

  if (typeof emphasizeGeneNames === 'function') emphasizeGeneNames(document.body);
}

/**
 * 少数"页面上没有 data-i18n、只能按选择器补"的绑定。
 *
 * ⚠️ 这里的绑定会给元素**覆盖式**写入 data-i18n（不是补空缺），所以选择器必须精确 ——
 * 曾经有一条把「我的」页顶部副标题的键覆盖成了另一个键的文案。
 * 能写进 HTML 的 data-i18n 就不要放这里：页面首屏会先显示一遍内联中文再被改写，容易闪。
 */
const pageI18nBindings = {
  'genes.html': {
    title: 'title_genes', '.brand-subtitle': 'genes_subtitle'
  },
  'my.html': {
    title: 'title_me'
  }
};

function applyPageI18nBindings() {
  const page = window.location.pathname.split('/').pop() || 'index.html';
  const bindings = pageI18nBindings[page];
  if (!bindings) return;
  Object.entries(bindings).forEach(([selector, key]) => {
    if (selector === 'title') {
      document.title = t(key);
      return;
    }
    document.querySelectorAll(selector).forEach((element) => element.setAttribute('data-i18n', key));
  });
}

// ─── Event Listeners for Language Selector ───
document.addEventListener('DOMContentLoaded', () => {
  // Initialize language
  applyPageI18nBindings();
  initLanguage();

  // Language selector buttons
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lang = btn.getAttribute('data-lang');
      setLanguage(lang);
    });
  });

  // ─── Global muscle group translation helper ───
  window.translateMuscle = function(muscleName) {
    const lang = localStorage.getItem('sportif-lang') || 'zh';

    // Muscle mapping
    const muscleMap = {
      '胸肌': { zh: '胸肌', en: 'Chest' },
      'Chest': { zh: '胸肌', en: 'Chest' },
      '背部': { zh: '背部', en: 'Back' },
      'Back': { zh: '背部', en: 'Back' },
      '腿部': { zh: '腿部', en: 'Legs' },
      'Legs': { zh: '腿部', en: 'Legs' },
      '肩部': { zh: '肩部', en: 'Shoulders' },
      'Shoulders': { zh: '肩部', en: 'Shoulders' },
      '手臂': { zh: '手臂', en: 'Arms' },
      'Arms': { zh: '手臂', en: 'Arms' },
      '核心': { zh: '核心', en: 'Core' },
      'Core': { zh: '核心', en: 'Core' },
      '三头肌': { zh: '三头肌', en: 'Triceps' },
      'Triceps': { zh: '三头肌', en: 'Triceps' },
      '二头肌': { zh: '二头肌', en: 'Biceps' },
      'Biceps': { zh: '二头肌', en: 'Biceps' },
      '背阔肌': { zh: '背阔肌', en: 'Lats' },
      'Lats': { zh: '背阔肌', en: 'Lats' },
      '股四头肌': { zh: '股四头肌', en: 'Quads' },
      'Quads': { zh: '股四头肌', en: 'Quads' },
      '臀肌': { zh: '臀肌', en: 'Glutes' },
      'Glutes': { zh: '臀肌', en: 'Glutes' },
      '三角肌': { zh: '三角肌', en: 'Delts' },
      'Delts': { zh: '三角肌', en: 'Delts' },
      '腹肌': { zh: '腹肌', en: 'Abs' },
      'Abs': { zh: '腹肌', en: 'Abs' },
      '胸肌上部': { zh: '胸肌上部', en: 'Upper Chest' },
      'Upper Chest': { zh: '胸肌上部', en: 'Upper Chest' },
      '三角肌前束': { zh: '三角肌前束', en: 'Anterior Delts' },
      'Anterior Delts': { zh: '三角肌前束', en: 'Anterior Delts' }
    };

    const entry = muscleMap[muscleName];
    return entry ? entry[lang] : muscleName;
  };

  // Level translation helper
  window.translateLevel = function(levelName) {
    const lang = localStorage.getItem('sportif-lang') || 'zh';

    const levelMap = {
      '优秀': { zh: '优秀', en: 'Excellent' },
      'Excellent': { zh: '优秀', en: 'Excellent' },
      '良好': { zh: '良好', en: 'Good' },
      'Good': { zh: '良好', en: 'Good' },
      '中等': { zh: '中等', en: 'Moderate' },
      'Moderate': { zh: '中等', en: 'Moderate' }
    };

    const entry = levelMap[levelName];
    return entry ? entry[lang] : levelName;
  };
});

// ─── 基因名称斜体 ───
//
// 产品要求：**所有**基因名称（MYBPC3、ACTN3…）一律斜体显示。
// 基因名会出现在很多地方：基因页/详情页的卡片、体质画像悬停卡片、计划页"科学依据"，
// 还有后端返回的规则解释与证据文本（`explanation` / `evidence_note` / `training_impact`），
// 靠"在每个模板里手写 <em>"必然漏。所以做成**渲染后统一处理**：
//   · 词表来自现役面板的 28 个基因符号（+/backend/gene_panel_v3.json 对齐）；
//   · 只改文本节点，且绝不进入 <script>/<style>/<textarea>、也不重复包裹已处理过的节点；
//   · MutationObserver 监听后续动态渲染（防抖，且不会自激）。
// tests/gene-name-italic.test.mjs 守住这条链路。
const GENE_SYMBOLS = [
  'ACTN3', 'ADRB2', 'ADRB3', 'AMPD1', 'CHST3', 'COL12A1', 'COL1A1', 'COL5A1',
  'CRP', 'FTO', 'GDF5', 'HIF1A', 'IGF1', 'IL6', 'KCNQ1', 'LMNA', 'MMP3', 'MYBPC3',
  'NAT2', 'PAPSS2', 'PPARA', 'PPARD', 'PPARG', 'PPARGC1A', 'SMOC1', 'SOD2', 'TNF', 'VEGFA',
];
const GENE_NAME_CLASS = 'gene-name';
// 词表里没有的基因符号（例如报告里出现的面板外基因）也可以显式标注
const GENE_NAME_SELECTOR = `.${GENE_NAME_CLASS}`;

function geneSymbolPattern(flags = '') {
  return new RegExp(`\\b(?:${GENE_SYMBOLS.join('|')})\\b`, flags);
}

/** split() 需要捕获组才会把匹配项留在结果里。 */
function geneSymbolSplitPattern() {
  return new RegExp(`\\b(${GENE_SYMBOLS.join('|')})\\b`, 'g');
}

function shouldSkipTextNode(node) {
  const parent = node.parentNode;
  if (!parent) return true;
  const tag = (parent.nodeName || '').toUpperCase();
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'TITLE') return true;
  return !!(parent.closest && parent.closest(GENE_NAME_SELECTOR));
}

/** 把 root 子树里出现的基因符号包成 <em class="gene-name">，返回包裹数量。 */
function emphasizeGeneNames(root) {
  if (!root) return 0;
  if (typeof document.createTreeWalker !== 'function' || typeof NodeFilter === 'undefined') return 0;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
  const targets = [];
  let node = walker.nextNode();
  while (node) {
    const text = node.nodeValue || '';
    if (geneSymbolPattern().test(text) && !shouldSkipTextNode(node)) targets.push(node);
    node = walker.nextNode();
  }

  let wrapped = 0;
  for (const target of targets) {
    const parts = target.nodeValue.split(geneSymbolSplitPattern());
    if (parts.length < 2) continue;
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (geneSymbolPattern().test(part)) {
        const em = document.createElement('em');
        em.className = GENE_NAME_CLASS;
        em.textContent = part;
        fragment.appendChild(em);
        wrapped += 1;
      } else {
        fragment.appendChild(document.createTextNode(part));
      }
    }
    target.parentNode.replaceChild(fragment, target);
  }
  return wrapped;
}

let geneEmphasisQueued = false;
function queueGeneEmphasis() {
  if (geneEmphasisQueued) return;
  geneEmphasisQueued = true;
  const run = () => {
    geneEmphasisQueued = false;
    emphasizeGeneNames(document.body);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}

window.emphasizeGeneNames = emphasizeGeneNames;
window.splitGeneSymbols = (text) => String(text).split(geneSymbolSplitPattern());

if (typeof document.addEventListener === 'function') {
  document.addEventListener('DOMContentLoaded', () => emphasizeGeneNames(document.body));
  window.addEventListener('languageChanged', () => queueGeneEmphasis());
}

if (typeof MutationObserver === 'function') {
  // 动态渲染（基因页、计划页、悬停卡片…）之后自动补上斜体；自己的包裹不会再触发新的包裹。
  new MutationObserver(() => queueGeneEmphasis()).observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}
