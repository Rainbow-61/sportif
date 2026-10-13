/**
 * 运动器材 / 配件的矢量图形库（洞洞板用）。
 * ----------------------------------------------------------------------------
 * 约定（改图形前先读，走偏就不像同一套东西）：
 *   · 一律 `viewBox="0 0 64 64"`，只画轮廓内的形状，**不带颜色属性** ——
 *     颜色全部由 css/pegboard.css 的 `.art__*` 类决定（板面换色不用动图形）。
 *   · **光源左上**：高光只出现在形状的左上，暗部/描边在右下（与金属夹子同一套）。
 *   · 平涂 + 深色描边（`--skeu-line`），**不用渐变、不用 blur**（玻璃感的来源）。
 *   · 图形是装饰性的：语义由卡片上的纸标签与 aria-label 承担，
 *     所以 SVG 自己带 `aria-hidden="true"`。
 *   · 每个键都必须能画出东西 —— 守门测试会校验数据里的 gear 键在这里都有画法。
 *
 * 用法：
 *   window.SportsArt.gear('dumbbell')  → SVG 字符串（未知键返回空串，由调用方兜底）
 *   window.SportsArt.hook()            → 挂件的挂钩
 *   window.SportsArt.gearKeys()        → 支持的器材键（守门测试用）
 */
(function () {
  'use strict';

  /** 统一的 SVG 外壳：无颜色属性、装饰性、固定 viewBox。 */
  const svg = (name, inner) =>
    `<svg class="art art--${name}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${inner}</svg>`;

  /** 挂钩：固定板 + 弯钩。洞洞板上每个挂件都靠它"挂住"。 */
  const HOOK =
    '<rect class="art__metal" x="26" y="3" width="12" height="11" rx="2"/>' +
    '<path class="art__metal" d="M32 13v18a9 9 0 0 1-18 0v-7h7v7a2 2 0 0 0 4 0V13z"/>' +
    '<path class="art__gleam" d="M30 17v16"/>' +
    '<circle class="art__hole" cx="32" cy="8.5" r="2"/>';

  /** 器材画法表：键 → 形状。键名与 data/sport-repository.js 的 gear 对应。 */
  const GEAR = {
    /** 哑铃：横杆 + 两端配重片 */
    dumbbell:
      '<rect class="art__metal" x="10" y="28" width="44" height="8" rx="2"/>' +
      '<rect class="art__body" x="8" y="20" width="10" height="24" rx="3"/>' +
      '<rect class="art__body" x="46" y="20" width="10" height="24" rx="3"/>' +
      '<rect class="art__accent" x="18" y="23" width="6" height="18" rx="2"/>' +
      '<rect class="art__accent" x="40" y="23" width="6" height="18" rx="2"/>' +
      '<path class="art__gleam" d="M12 23v18M50 23v18"/>',

    /** 杠铃：长杆 + 两侧大配重 + 卡箍 */
    barbell:
      '<rect class="art__metal" x="4" y="30" width="56" height="5" rx="2"/>' +
      '<rect class="art__body" x="9" y="18" width="7" height="29" rx="2"/>' +
      '<rect class="art__body" x="48" y="18" width="7" height="29" rx="2"/>' +
      '<rect class="art__accent" x="17" y="21" width="4" height="23" rx="1.5"/>' +
      '<rect class="art__accent" x="43" y="21" width="4" height="23" rx="1.5"/>' +
      '<path class="art__gleam" d="M11 21v23M50 21v23"/>',

    /** 壶铃：球体 + 提手 */
    kettlebell:
      '<path class="art__metal" d="M23 20a9 9 0 0 1 18 0v4h-6v-4a3 3 0 0 0-6 0v4h-6z"/>' +
      '<circle class="art__body" cx="32" cy="40" r="17"/>' +
      '<path class="art__gleam" d="M23 32a11 11 0 0 1 8-7"/>' +
      '<rect class="art__accent" x="24" y="22" width="16" height="5" rx="2"/>',

    /** 跑鞋：鞋底 + 鞋面 + 鞋带 */
    shoe:
      '<path class="art__accent" d="M6 44h52a4 4 0 0 1 0 8H10a4 4 0 0 1-4-4z"/>' +
      '<path class="art__body" d="M6 44V33c0-3 2-5 5-5h6l8-11c2-3 5-3 7-1l5 5 9 5c6 3 12 6 12 11v2z"/>' +
      '<path class="art__gleam" d="M20 30l8-9"/>' +
      '<path class="art__line" d="M27 31l7-6M31 36l7-6" fill="none"/>',

    /** 运动水壶 */
    bottle:
      '<rect class="art__accent" x="24" y="6" width="16" height="8" rx="3"/>' +
      '<rect class="art__body" x="19" y="14" width="26" height="44" rx="9"/>' +
      '<path class="art__gleam" d="M26 20v30"/>' +
      '<rect class="art__line" x="19" y="30" width="26" height="7" fill="none"/>',

    /** 护膝：筒状 + 罗纹 */
    'knee-sleeve':
      '<rect class="art__body" x="20" y="8" width="24" height="48" rx="11"/>' +
      '<rect class="art__accent" x="20" y="8" width="24" height="7" rx="3.5"/>' +
      '<rect class="art__accent" x="20" y="49" width="24" height="7" rx="3.5"/>' +
      '<path class="art__gleam" d="M27 16v32"/>' +
      '<path class="art__line" d="M22 24h20M22 32h20M22 40h20" fill="none"/>',

    /** 骑行头盔：盔体 + 通风口 + 束带 */
    helmet:
      '<path class="art__body" d="M6 38a26 26 0 0 1 52 0v4H6z"/>' +
      '<path class="art__accent" d="M6 42h52v5H6z"/>' +
      '<path class="art__line" d="M20 20c2 6 3 13 3 22M32 15c1 7 1 20 0 27M44 20c-2 6-3 13-3 22" fill="none"/>' +
      '<path class="art__metal" d="M16 47l-3 10M48 47l3 10"/>' +
      '<path class="art__gleam" d="M14 30a20 20 0 0 1 12-12"/>',

    /** 打气筒：底座 + 筒身 + T 型手柄 + 气管 + 气压表 */
    pump:
      '<rect class="art__metal" x="14" y="54" width="28" height="6" rx="2"/>' +
      '<rect class="art__body" x="24" y="18" width="12" height="36" rx="4"/>' +
      '<rect class="art__accent" x="16" y="12" width="28" height="7" rx="3.5"/>' +
      '<path class="art__metal" d="M36 26c8 0 12 4 12 10"/>' +
      '<circle class="art__metal" cx="48" cy="40" r="7"/>' +
      '<path class="art__gleam" d="M27 22v28"/>',
  };

  window.SportsArt = {
    /** 挂件的挂钩 */
    hook: () => svg('hook', HOOK),
    /** 器材图形；未知键返回空串（调用方负责兜底，不静默画出空挂件） */
    gear: (key) => (GEAR[key] ? svg(key, GEAR[key]) : ''),
    /** 支持的器材键（守门测试用） */
    gearKeys: () => Object.keys(GEAR),
  };
}());
