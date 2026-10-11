/**
 * 首页（index.html）页面词典。
 *
 * 约定见 i18n/README.md：页面层词典优先于 script.js 的公共层，zh / en 都必须齐全。
 * 键名一律 `index_*`；页面在 script.js 之前引入本文件。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // 文档标题 / 顶部副标题
  'index_title': { zh: 'sportif | 首页', en: 'sportif | Home' },
  'index_subtitle': { zh: '智能运动训练平台', en: 'Smart sports training platform' },

  // 欢迎区域
  'index_welcome_title': { zh: '欢迎使用 Sportif', en: 'Welcome to Sportif' },
  'index_welcome_desc': {
    zh: '基于基因数据的个性化运动训练平台，为你量身定制最适合的训练方案',
    en: 'A personalized training platform built on genetic data, tailored to the plan that suits you best',
  },

  // 快速开始 + 四张卡片
  'index_quick_start': { zh: '快速开始', en: 'Quick start' },
  'index_card_plan_title': { zh: '训练计划', en: 'Training plan' },
  'index_card_plan_desc': {
    zh: '查看和开始你的个性化训练计划，记录每次训练表现',
    en: 'View and start your personalized plan, and log how every session goes',
  },
  'index_card_exercise_title': { zh: '动作教学库', en: 'Exercise library' },
  'index_card_exercise_desc': {
    zh: '学习正确的动作技巧，避免运动损伤，提升训练效果',
    en: 'Learn correct technique to avoid injury and train more effectively',
  },
  'index_card_physique_title': { zh: '体质画像', en: 'Physique profile' },
  'index_card_physique_desc': {
    zh: '分析你的身体素质和运动能力，了解优势与改进空间',
    en: 'Analyze your fitness and athletic ability to see your strengths and what to improve',
  },
  'index_card_genes_title': { zh: '基因档案', en: 'Gene archive' },
  'index_card_genes_desc': {
    zh: '上传基因数据，获取基于遗传特征的运动建议（Professional 会员）',
    en: 'Upload your genetic data for training advice based on your genetics (Professional members)',
  },

  // 平台特色
  'index_features_title': { zh: '平台特色', en: 'Platform highlights' },
  'index_feature_1_title': { zh: '🎯 个性化训练', en: '🎯 Personalized training' },
  'index_feature_1_desc': {
    zh: '根据你的身体状况、运动目标和时间安排，智能生成专属训练计划',
    en: 'Smart training plans built around your condition, your goals, and your schedule',
  },
  'index_feature_2_title': { zh: '🧬 基因优化', en: '🧬 Genetic optimization' },
  'index_feature_2_desc': {
    zh: '分析运动相关基因，了解你的遗传优势，制定最适合的训练策略',
    en: 'Analyze sport-related genes to understand your genetic strengths and pick the best training strategy',
  },
  'index_feature_3_title': { zh: '📈 数据驱动', en: '📈 Data driven' },
  'index_feature_3_desc': {
    zh: '记录每次训练数据，可视化进步曲线，科学调整训练强度',
    en: 'Log every session, visualize your progress curve, and adjust training intensity with evidence',
  },
  'index_feature_4_title': { zh: '🛡️ 伤病预防', en: '🛡️ Injury prevention' },
  'index_feature_4_desc': {
    zh: '基于伤病史和身体状况，自动调整动作选择和强度，降低受伤风险',
    en: 'Automatically adjust exercise selection and intensity based on your injury history and condition to lower the risk of injury',
  },

  // 最近活动（空态）
  'index_recent_title': { zh: '最近活动', en: 'Recent activity' },
  'index_recent_empty': { zh: '还没有训练记录，', en: 'No training records yet.' },
  'index_recent_empty_cta': { zh: '开始第一次训练', en: 'Start your first session' },
});
