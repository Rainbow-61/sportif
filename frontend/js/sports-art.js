/**
 * 运动器材的矢量图形库（洞洞板用）。
 * ----------------------------------------------------------------------------
 * 约定（改图形前先读，走偏就不像同一套东西）：
 *   · 一律 `viewBox="0 0 64 64"`，只画轮廓内的形状，**不带颜色属性** ——
 *     颜色全部由 css/pegboard.css 的 `.art__*` 类决定（换色不用动图形）。
 *   · **光源左上**：高光只出现在形状的左上，暗部/描边在右下（与金属夹子同一套）。
 *   · 平涂 + 深色描边（`--skeu-line`），**不用渐变、不用 blur**（玻璃感的来源）。
 *   · 一件运动一件器材；"拍 + 球"这类**画在同一张图里**，不拆成多个挂件。
 *   · 图形是装饰性的：语义由悬停小卡片与 aria-label 承担，所以 SVG 自带 aria-hidden。
 *   · 每个键都必须能画出东西 —— 守门测试校验数据里的 gear 键在这里都有画法。
 *
 * 待补画法（按难度排序，数据层暂不写这两个键，所以不会上板）：
 *   4 滑雪 snowboard   —— 细长板 + 固定器
 *   5 骑行 bicycle     —— 两轮 + 车架 + 车把
 *   6 网球 tennis      —— 拍面线床 + 球（含球缝）
 *   7 羽毛球 badminton —— 拍 + 锥形羽片
 *
 * 用法：
 *   window.SportsArt.gear('frisbee')  → SVG 字符串（未知键返回空串，由调用方兜底）
 *   window.SportsArt.hook()           → 挂件的挂钩
 *   window.SportsArt.gearKeys()       → 支持的器材键（守门测试用）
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
    /** 跑鞋：鞋底 + 鞋面 + 鞋带 */
    shoe:
      '<path class="art__accent" d="M6 44h52a4 4 0 0 1 0 8H10a4 4 0 0 1-4-4z"/>' +
      '<path class="art__body" d="M6 44V33c0-3 2-5 5-5h6l8-11c2-3 5-3 7-1l5 5 9 5c6 3 12 6 12 11v2z"/>' +
      '<path class="art__gleam" d="M20 30l8-9"/>' +
      '<path class="art__line" d="M27 31l7-6M31 36l7-6" fill="none"/>',

    /** 飞盘：盘面 + 侧壁（下沿那圈"厚度"）+ 内圈线 */
    frisbee:
      '<ellipse class="art__body" cx="32" cy="33" rx="27" ry="12"/>' +
      '<path class="art__accent" d="M5 33c0 6.6 12.1 12 27 12s27-5.4 27-12v4c0 6.6-12.1 12-27 12S5 44.6 5 37z"/>' +
      '<ellipse class="art__line" cx="32" cy="33" rx="14" ry="6" fill="none"/>' +
      '<path class="art__gleam" d="M12 28a23 9 0 0 1 24-6"/>',

    /** 登山包：包体 + 顶盖 + 前袋 + 顶扣带 + 压条 */
    backpack:
      '<rect class="art__body" x="13" y="15" width="38" height="44" rx="9"/>' +
      '<path class="art__accent" d="M13 25a10 10 0 0 1 10-10h18a10 10 0 0 1 10 10v3H13z"/>' +
      '<rect class="art__accent" x="21" y="37" width="22" height="15" rx="5"/>' +
      '<rect class="art__metal" x="29" y="17" width="6" height="16" rx="2"/>' +
      '<path class="art__line" d="M27 44h10M18 53h28" fill="none"/>' +
      '<path class="art__gleam" d="M18 22v32"/>',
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
