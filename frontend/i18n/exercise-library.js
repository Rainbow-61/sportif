/**
 * 动作教学库（exercise-library.html）页面词典。
 *
 * 只放"公共词典里没有"的页面专属文案；标题/说明/搜索/筛选/空态等通用词
 * 一律复用 script.js 公共词典的 exercise_library_* / search_* / filter_* 键。
 *
 * 分类（部位 / 器械 / 目标肌群）的英文名**不在这里**：它们是"取值 → 中英文名"的映射，
 * 已经存在于 `data/exercise-categories.js` 的 `{ zh, en }` 字段里，展示层直接取 en，
 * 筛选/排序仍然用原始 value（见 exercise-library-app.js 的 getDisplayName）。
 *
 * 写法见 i18n/README.md：键名 <page>_<semantic>，zh / en 都要给。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  'library_page_title': { zh: 'sportif | 教学库', en: 'sportif | Exercise Library' },
  'library_load_failed_title': { zh: '加载失败', en: 'Failed to load' },
  'library_load_failed_desc': {
    zh: '无法加载动作库数据',
    en: 'Unable to load the exercise library data',
  },
  'library_recommended_title': { zh: '💪 推荐动作', en: '💪 Recommended exercises' },
  'library_recommended_desc': {
    zh: '基于常见训练部位为你推荐',
    en: 'Selected for you based on commonly trained body parts',
  },
});
