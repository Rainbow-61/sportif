/**
 * 运动库页（sports.html + js/sports.js）页面词典。
 *
 * 约定见 i18n/README.md：挂在 window.SPORTIF_I18N_PAGE 上，键名 sports_<语义>，
 * zh / en 两份都必须给。查找顺序：页面词典 → script.js 公共词典 → 原样返回 key。
 *
 * ⚠️ 运动名不走这里：一律用 data/sport-repository.js 的 names.zh / names.en
 * （页面渲染时按当前语言取），避免"运动名两套词表"漂移。
 * 器材名不翻译成文案：它们是图形（js/sports-art.js 按 gear 键画）。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ── 页面骨架（sports.html 的 data-i18n） ──────────────────
  sports_page_title: { zh: 'sportif | 运动库', en: 'sportif | Sports' },
  sports_eyebrow: { zh: '运动', en: 'sports' },
  sports_title: { zh: '运动库', en: 'Sports library' },
  sports_desc: {
    zh: '每个运动项目的器材都挂在洞洞板上；已上线的可以直接进入训练计划',
    en: 'Each sport hangs on the pegboard with its gear; available sports link straight into your training plan',
  },

  // ── 卡片状态（js/sports.js 渲染）────────────────────────
  sports_status_active: { zh: '已上线', en: 'Available' },
  sports_status_reserved: { zh: '待上线', en: 'Coming soon' },
});
