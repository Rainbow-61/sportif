/**
 * 体质画像页（physique.html + physique-app.js + body-map-musclemap.js）页面词典。
 *
 * 约定见 i18n/README.md：挂在 window.SPORTIF_I18N_PAGE 上，键名 physique_<语义>，
 * zh / en 两份都必须给。查找顺序：页面词典 → script.js 公共词典 → 原样返回 key。
 *
 * ⚠️ 肌群名不走这里：一律用 data/muscle-map-mapping.js 的 MUSCLE_LABELS
 * （渲染器 groupLabel()）与 script.js 的 window.translateMuscle()，避免两套词表漂移。
 * 基因符号、rsID、数值与单位（/ 100、10 分制）也保持原样。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ── 页面骨架（physique.html 的 data-i18n） ──────────────────
  physique_doc_title: { zh: 'sportif | 体质画像', en: 'sportif | Physique profile' },
  physique_brand_subtitle: { zh: '体质画像', en: 'Physique' },
  physique_title: { zh: '体质画像', en: 'Physique profile' },
  physique_subtitle: {
    zh: '基于训练数据的身体素质综合分析',
    en: 'A composite read on physical qualities, built from your training data',
  },
  physique_map_title: { zh: '肌肉地形图', en: 'Muscle terrain map' },
  physique_map_meta: {
    zh: '28 天窗口 · 主力动作 ×1 · 辅助 ×0.5 · 半衰期 14 天',
    en: '28-day window · primary lifts ×1 · accessory ×0.5 · 14-day half-life',
  },
  physique_legend_title: { zh: '近期负荷', en: 'Recent load' },
  physique_view_front: { zh: '正面', en: 'Front' },
  physique_view_back: { zh: '背面', en: 'Back' },
  physique_hatch_note: {
    zh: '斜纹填充：该部位近期有不适反馈 ·',
    en: 'Hatched fill: discomfort reported for this area recently ·',
  },
  physique_view_genes: { zh: '查看基因档案', en: 'View gene archive' },
  physique_hint: {
    zh: '悬停肌肉查看近期负荷与相关基因，点击可固定/取消选中。',
    en: 'Hover a muscle to see its recent load and related genes; click to pin or unpin it.',
  },

  // ── 悬停卡片 ───────────────────────────────────────────────
  physique_card_eyebrow_muscle: { zh: '肌肉部位', en: 'Muscle group' },
  physique_card_eyebrow_selected: { zh: '已选中', en: 'Pinned' },
  physique_card_close: { zh: '关闭', en: 'Close' },
  physique_card_score: { zh: '近 {days} 天负荷分', en: 'Load score, last {days} days' },
  physique_card_sessions: { zh: '近 {days} 天训练', en: 'Sessions, last {days} days' },
  physique_card_sessions_value: { zh: '{count} 次', en: '{count} sessions' },
  physique_card_sessions_value_one: { zh: '{count} 次', en: '{count} session' },
  physique_card_last_trained: { zh: '最近训练', en: 'Last trained' },
  physique_card_trend: { zh: '负荷趋势', en: 'Load trend' },
  physique_card_focus: { zh: '训练焦点', en: 'Training focus' },
  physique_card_yes: { zh: '是', en: 'Yes' },
  physique_card_discomfort: { zh: '不适反馈', en: 'Discomfort reports' },
  physique_card_discomfort_value: {
    zh: '{score} / 10（{count} 次）',
    en: '{score} / 10 ({count} reports)',
  },
  physique_card_discomfort_value_one: {
    zh: '{score} / 10（{count} 次）',
    en: '{score} / 10 ({count} report)',
  },
  physique_card_score_note: {
    zh: '负荷分按训练量加权（主力动作 ×1、辅助 ×0.5，越近权重越高），约 5 次主力训练记满分；地图颜色用的就是它。',
    en: 'The load score is volume-weighted (primary lifts ×1, accessory lifts ×0.5; more recent work counts more); about five primary sessions reach a full score, and the map is coloured by it.',
  },
  physique_trend_up: { zh: '↑ 上升', en: '↑ Rising' },
  physique_trend_down: { zh: '↓ 下降', en: '↓ Falling' },
  physique_trend_stable: { zh: '→ 持平', en: '→ Steady' },

  // ── 卡片里的相关基因 ───────────────────────────────────────
  physique_card_genes_title: { zh: '相关基因', en: 'Related genes' },
  physique_card_no_genes: { zh: '暂无关联基因', en: 'No related genes yet' },
  physique_card_gene_no_data: { zh: '未检测 / 数据不可用', en: 'Not tested / unavailable' },
  physique_card_gene_risk: { zh: '需留意', en: 'Worth watching' },
  physique_card_risk_warning: {
    zh: '该部位相关基因存在风险提示，训练前请确认已在计划中做相应调整。',
    en: 'A related gene carries a risk flag for this area; before training, confirm your plan already accounts for it.',
  },

  // ── 状态行 ─────────────────────────────────────────────────
  physique_status_no_training: {
    zh: '窗口内还没有训练记录，地图暂时按“未训练”着色。',
    en: 'No training records in this window yet, so the map is shown as untrained.',
  },
  physique_status_unmapped: {
    zh: '未识别动作 {count} 个（不计入负荷）：{names}',
    en: '{count} unrecognised exercises (excluded from load): {names}',
  },
  physique_status_unmapped_one: {
    zh: '未识别动作 {count} 个（不计入负荷）：{names}',
    en: '{count} unrecognised exercise (excluded from load): {names}',
  },
  physique_list_separator: { zh: '、', en: ', ' },
  physique_status_reports_error: {
    zh: '基因报告读取失败（{error}），悬停卡片里的基因只显示名称。',
    en: 'Could not read gene reports ({error}); hover cards will only show gene names.',
  },
  physique_status_no_reports: {
    zh: '还没有可用的基因报告，悬停卡片里的基因只显示名称。',
    en: 'No gene report available yet; hover cards will only show gene names.',
  },
  physique_error_repository_missing: {
    zh: '基因数据仓库未加载',
    en: 'Genetic data repository not loaded',
  },

  // ── 身体地图渲染器（body-map-musclemap.js） ─────────────────
  physique_body_figure_label: {
    zh: '{sex}性{view}肌肉分布图',
    en: '{view} view · {sex} muscle map',
  },
  physique_sex_male: { zh: '男', en: 'male' },
  physique_sex_female: { zh: '女', en: 'female' },
  physique_muscle_side_label: { zh: '{label}（{side}）', en: '{label} ({side})' },
  physique_side_left: { zh: '左', en: 'left' },
  physique_side_right: { zh: '右', en: 'right' },
  // ⚠️ 图例是 5 个色块 + 数字分档（0–20 … 80–100），数字与语言无关，
  // 所以这里**没有** physique_legend_low_load / _high_load 两个键了（旧的渐变条已删除）。
  // 加载骨架的文案：身体地图要等训练历史 / 身体地图 / 基因报告三个接口回来才渲染，
  // 以前这段时间整块是空的，看着像坏了。
  physique_loading: { zh: '正在绘制肌肉地形图...', en: 'Drawing your muscle map...' },
  physique_assets_missing: {
    zh: '身体地图资源未安装：请在 frontend/ 目录执行 npm install（需要 @musclemap/assets）。',
    en: 'Body map assets are missing: run npm install in frontend/ (requires @musclemap/assets).',
  },
});
