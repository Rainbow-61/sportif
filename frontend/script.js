// ─── Splash screen ───

// 默认语言：页面正文以中文撰写（<html lang="zh-CN">），因此默认 zh；
// 点 EN 会切换并记在 localStorage，下次进站沿用。
const DEFAULT_LANG = 'zh';

function initSplashScreen() {
  const splash = document.getElementById('splashScreen');
  if (!splash) return;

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
    nav_today: 'Today',
    nav_training: 'Training',
    nav_exercises: 'Exercise Library',
    nav_body: 'Body',
    nav_genes: 'Genes',
    nav_me: 'Me',
    fatigue_level: 'Fatigue level',
    none: 'None',
    sessions: 'sessions',
    brand_tagline: 'gene-guided athletic insight',
    genes_subtitle: 'gene archive',
    me_subtitle: 'account & preferences',
    me_eyebrow: 'personal settings',
    me_profile_value: 'Alex · Basic profile',
    me_open_profile: 'Open personal profile',
    me_data_desc: 'Device connections and training records are reserved here.',
    me_privacy_desc: 'Genetic, health, and account data are managed separately.',
    training_eyebrow: 'training workspace',
    title_genes: 'sportif | Gene archive',
    title_me: 'sportif | Me',
    exercise_library_eyebrow: 'exercise library',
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
    training_title: 'Training',
    training_desc: 'Record today\'s work and let your plan adapt to feedback.',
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
    my_membership_title: 'Current Membership',
    my_free_desc: 'Basic training features',
    my_current: 'Current',
    my_current_badge: '✓ Current',
    my_free_feature_1: 'Basic training plans',
    my_free_feature_2: 'Exercise library',
    my_free_feature_3: 'Training records',
    my_upgrade_title: 'Upgrade Benefits',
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
    my_email_label: 'Email',
    my_email_note: 'Email cannot be changed',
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
    swimming: 'Swimming',
    basketball: 'Basketball',
    football: 'Football',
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
  },
  zh: {
    nav_today: '今日',
    nav_training: '训练',
    nav_exercises: '动作教学库',
    nav_body: '身体画像',
    nav_genes: '基因档案',
    nav_me: '我的',
    fatigue_level: '疲劳程度',
    none: '无',
    sessions: '次训练',
    brand_tagline: '基因辅助运动洞察',
    genes_subtitle: '基因档案',
    me_subtitle: '账户与偏好',
    me_eyebrow: '个人设置',
    me_profile_value: 'Alex · 基础档案',
    me_open_profile: '打开个人档案',
    me_data_desc: '设备连接和训练记录入口已预留。',
    me_privacy_desc: '基因、健康信息和账户资料分离管理。',
    training_eyebrow: '训练空间',
    title_genes: 'sportif | 基因档案',
    title_me: 'sportif | 我的',
    exercise_library_eyebrow: '动作库',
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
    training_title: '训练',
    training_desc: '从今天开始，记录训练并让计划逐步适应你的反馈。',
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
    my_membership_title: '当前权益',
    my_free_desc: '基础训练功能',
    my_current: '当前',
    my_current_badge: '✓ 当前',
    my_free_feature_1: '基础训练计划',
    my_free_feature_2: '动作教学库',
    my_free_feature_3: '训练记录',
    my_upgrade_title: '升级权益',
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
    my_email_label: '邮箱',
    my_email_note: '邮箱地址无法修改',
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
    swimming: '游泳',
    basketball: '篮球',
    football: '足球',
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
  }
};

// ─── Language ───
//
// ⚠️ initLanguage() 是 DOMContentLoaded 里第一个被调用的函数，也是 setLanguage() 的唯一入口。
// 它曾经被"清理死代码"的脚本连带删掉（当时它恰好夹在 translations 对象和 function t 之间），
// 结果整个 DOMContentLoaded 处理函数在这一行抛 ReferenceError 中断：
// 语言按钮全部失效、data-i18n 从不生效、translateMuscle/translateLevel 也没挂上 —— 全站 i18n 瘫痪。
// tests/i18n-smoke.test.mjs 守住这条链路。
function initLanguage() {
  setLanguage(localStorage.getItem('sportif-lang') || DEFAULT_LANG);
}

function t(key, params = {}) {
  const lang = localStorage.getItem('sportif-lang') || DEFAULT_LANG;
  const template = translations[lang]?.[key] ?? translations.en?.[key] ?? key;
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    template
  );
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
    const key = el.getAttribute('data-i18n');
    el.textContent = t(key);
  });

  ['title', 'aria-label', 'placeholder'].forEach((attribute) => {
    document.querySelectorAll(`[data-i18n-${attribute}]`).forEach((el) => {
      el.setAttribute(attribute, t(el.getAttribute(`data-i18n-${attribute}`)));
    });
  });
}

const pageI18nBindings = {
  'genes.html': {
    title: 'title_genes', '.brand-subtitle': 'genes_subtitle'
  },
  'my.html': {
    title: 'title_me', '.brand-subtitle': 'me_subtitle', '.archive-eyebrow': 'me_eyebrow',
    '.skeleton-card:nth-child(1) p': 'me_profile_value', '.skeleton-card:nth-child(1) a': 'me_open_profile',
    '.skeleton-card:nth-child(2) p': 'me_data_desc', '.skeleton-card:nth-child(3) p': 'me_privacy_desc'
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
