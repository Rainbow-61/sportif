/**
 * 首页（index.html）页面词典。
 *
 * 约定见 i18n/README.md：页面层词典优先于 script.js 的公共层，zh / en 都必须齐全。
 * 键名一律 `index_*`；页面在 script.js 之前引入本文件。
 *
 * 首屏（纸面海报）：`index_hero_*`。
 * 两条拉丁文案不翻译、zh / en 同值：
 *   · 品牌释义里的法语词 `sportif`（它是产品名的来源，译掉就没有解释了）；
 *   · 三条文献（`Bouchard et al. / de Geus / Pitsiladis et al.`）—— 引用不能改写。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // 文档标题 / 顶部副标题
  'index_title': { zh: 'sportif | 首页', en: 'sportif | Home' },
  'index_subtitle': { zh: '智能运动训练平台', en: 'Smart sports training platform' },

  // ─── 首屏海报 ───
  'index_hero_statement': {
    zh: '基因组学，让运动健康进入个性化时代',
    en: 'Genomics brings sports health into the personalized era',
  },
  'index_hero_lede': {
    zh: '基于基因组学的个性化运动健康评估产品',
    en: 'A personalized sports-health assessment built on genomics',
  },
  'index_hero_stat_label': {
    zh: '运动能力相关表型的遗传贡献',
    en: 'Genetic contribution to sport-related traits',
  },
  'index_hero_stat_sources': {
    zh: 'Bouchard et al. J Appl Physiol, 1998 · Eco J C de Geus. Exerc Sport Sci Rev, 2023 · Pitsiladis et al. Br J Sports Med, 2016',
    en: 'Bouchard et al. J Appl Physiol, 1998 · Eco J C de Geus. Exerc Sport Sci Rev, 2023 · Pitsiladis et al. Br J Sports Med, 2016',
  },
  'index_hero_name_note': {
    zh: '名称源于法语 sportif（运动的）· Sport + if = 在运动中寻找更多可能性',
    en: 'From the French word “sportif” (of sport) · Sport + if = finding more possibilities in motion',
  },
  'index_hero_stamp': { zh: '你的身体能到什么程度', en: 'How far can your body go' },

  // ─── 平台特色：四张长卡片（顺序与配色固定：01 黄 / 02 蓝 / 03 绿 / 04 红）───
  'index_features_title': { zh: '平台特色', en: 'Platform highlights' },

  'index_feature_1_title': { zh: '个性化训练', en: 'Personalized training' },
  'index_feature_1_desc': {
    zh: '根据你的身体状况、运动目标和时间安排，智能生成专属训练计划',
    en: 'Smart training plans built around your condition, your goals, and your schedule',
  },
  'index_feature_1_tags': {
    zh: '目标导向 · 强度自适应 · 循序渐进',
    en: 'goal-first · adaptive load · progressive',
  },
  'index_feature_1_cta': { zh: '查看训练计划 →', en: 'View training plan →' },

  'index_feature_2_title': { zh: '基因优化', en: 'Genetic optimization' },
  'index_feature_2_desc': {
    zh: '分析运动相关基因，了解你的遗传优势，制定最适合的训练策略',
    en: 'Analyze sport-related genes to understand your genetic strengths and pick the best training strategy',
  },
  'index_feature_2_tags': {
    zh: '多位点 · 规则驱动 · 可追溯',
    en: 'multi-locus · rule-based · traceable',
  },
  'index_feature_2_cta': { zh: '查看基因档案 →', en: 'View gene archive →' },

  'index_feature_3_title': { zh: '数据驱动', en: 'Data driven' },
  'index_feature_3_desc': {
    zh: '记录每次训练数据，可视化进步曲线，科学调整训练强度',
    en: 'Log every session, visualize your progress curve, and adjust training intensity with evidence',
  },
  'index_feature_3_tags': {
    zh: '负荷可视化 · 反馈闭环',
    en: 'load visualization · feedback loop',
  },
  'index_feature_3_cta': { zh: '查看体质画像 →', en: 'View physique profile →' },

  'index_feature_4_title': { zh: '伤病预防', en: 'Injury prevention' },
  'index_feature_4_desc': {
    zh: '基于伤病史和身体状况，自动调整动作选择和强度，降低受伤风险',
    en: 'Automatically adjust exercise selection and intensity based on your injury history and condition to lower the risk of injury',
  },
  'index_feature_4_tags': {
    zh: '安全限制 · 动作替换 · 就医提示',
    en: 'safety limits · exercise swaps · medical flags',
  },
  'index_feature_4_cta': { zh: '查看训练限制 →', en: 'View training limits →' },

  // （已删除、不得复活的键：原「欢迎使用 Sportif」welcome 区与「快速开始」四张入口卡 ——
  //   首屏改由 `index_hero_*` 承担，入口改由四张长卡片承担。无死键守门，留着会失败。）
});
