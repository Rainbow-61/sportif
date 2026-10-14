/**
 * 器材图形的公开 API（洞洞板用）。
 * ----------------------------------------------------------------------------
 * 这里有**两套画法**，本文件是门面：
 *   · js/sports-art-print.js —— 复古印刷插画风（**优先**）。产品选定方向，
 *     自行车/登山包/网球拍已迁过去，其余几件陆续迁。
 *   · 本文件的 GEAR 表 —— 早期简笔画版（描边 + 平涂），作为**未迁移器材**的画法，
 *     并兜底"没加载印刷模块"的情况。
 *
 * 约定（改图形前先读）：
 *   · 简笔画版：`viewBox="0 0 64 64"`、平涂 + 深色描边、**颜色全走 CSS 类**
 *     （`.art__*`，定义在 css/pegboard.css），不写死 hex、不用渐变/滤镜。
 *   · 印刷版：颜色走 `.pt-*` 类（css/variables-skeu.css 的 --print-* 色阶），
 *     共享 defs 由 defs() 提供给页面注入一次。
 *   · 尺寸：`SIZES` 表给每件器材一个**线性倍率**（基准 56px），JS 写成行内
 *     --art-scale，CSS 只负责 `--art-size: calc(--art-base × --art-scale)`。
 *     高度按各自 viewBox 比例自适应（不同器材比例不同，不硬塞正方形）。
 *   · 光源统一左上；线条只有两档，且都是 1.5 的倍数。
 *
 * 尺寸留档（产品按"看起来大几倍"= 面积倍数提需求，线性 = √面积）：
 *   跑鞋/飞盘 1（56px）｜ 登山包·网球·羽毛球 2（112px）｜
 *   雪板 2√2.7 ≈ 3.286 ｜ 自行车 2√7 ≈ 5.291（带底板，且不挂挂钩）
 */
(function () {
  'use strict';

  /** 统一的 SVG 外壳（简笔画版）：无颜色属性、装饰性、固定 viewBox。 */
  const svg = (name, inner) =>
    `<svg class="art art--${name}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${inner}</svg>`;

  /** 挂钩：固定板 + 弯钩。洞洞板上每个挂件都靠它"挂住"。 */
  const HOOK =
    '<rect class="art__metal" x="26" y="3" width="12" height="11" rx="2"/>' +
    '<path class="art__metal" d="M32 13v18a9 9 0 0 1-18 0v-7h7v7a2 2 0 0 0 4 0V13z"/>' +
    '<path class="art__gleam" d="M30 17v16"/>' +
    '<circle class="art__hole" cx="32" cy="8.5" r="2"/>';

  /** 简笔画画法表（未迁移到印刷版的器材）。 */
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

    /** 雪板：板身斜挂 + 图案带 + 白色固定器 */
    snowboard:
      '<g transform="rotate(-20 32 32)">' +
      '<rect class="art__body" x="26" y="4" width="12" height="56" rx="6"/>' +
      '<rect class="art__accent" x="26" y="16" width="12" height="6"/>' +
      '<rect class="art__accent" x="26" y="42" width="12" height="6"/>' +
      '<rect class="art__mark" x="23" y="21" width="18" height="6" rx="3"/>' +
      '<rect class="art__mark" x="23" y="37" width="18" height="6" rx="3"/>' +
      '<rect class="art__metal" x="26" y="22.5" width="12" height="3" rx="1.5"/>' +
      '<rect class="art__metal" x="26" y="38.5" width="12" height="3" rx="1.5"/>' +
      '<path class="art__gleam" d="M29 8v48"/>' +
      '</g>',

    /** 羽毛球拍 + 羽毛球：窄长拍面 + 细拍杆 + 锥形羽裙的球 */
    badminton:
      '<g transform="rotate(22 32 32)">' +
      '<ellipse class="art__stroke" cx="32" cy="15" rx="9.5" ry="12.5"/>' +
      '<path class="art__line" d="M27 5v20M32 3.5v23M37 5v20M24 11h16M23 17h18M25 23h14" fill="none"/>' +
      '<path class="art__stroke" d="M32 28v9"/>' +
      '<rect class="art__body" x="28" y="36" width="9" height="16" rx="3.5"/>' +
      '</g>' +
      '<circle class="art__accent" cx="13" cy="52" r="4.2"/>' +
      '<path class="art__mark" d="M9 50l-4-9h16l-4 9z"/>' +
      '<path class="art__line" d="M10.5 49l-2.6-7M13 49v-8M15.5 49l2.6-7" fill="none"/>',
  };

  /**
   * 尺寸表：每件器材相对"基础尺寸"（56px）的**线性**倍率。
   * ⚠️ 产品按"看起来大几倍"（= 面积倍数）提需求 → 线性 = √(面积倍数)。
   *    想改大小只动这张表（JS 写成各挂件的 --art-scale），不用碰图形与 CSS。
   */
  const SIZES = {
    shoe: 1,
    frisbee: 1,
    backpack: 2,
    tennis: 2,
    badminton: 2,
    snowboard: 2 * Math.sqrt(2.7),
    bicycle: 2 * Math.sqrt(7),
  };

  /** 不挂挂钩的器材：靠底板站着（目前只有自行车）。 */
  const FREESTANDING = new Set(['bicycle']);

  const printModule = () => (typeof window !== 'undefined' ? window.SportsArtPrint : null);

  window.SportsArt = {
    /** 共享 defs（印刷插画依赖）；页面注入一次 */
    defs: () => {
      const print = printModule();
      return print && typeof print.defs === 'function' ? print.defs() : '';
    },
    /** 挂件的挂钩 */
    hook: () => svg('hook', HOOK),
    /** 器材图形：**印刷插画优先**，未迁移的回落简笔画；未知键返回空串 */
    gear: (key) => {
      const print = printModule();
      if (print && typeof print.gear === 'function') {
        const art = print.gear(key);
        if (art) return art;
      }
      return GEAR[key] ? svg(key, GEAR[key]) : '';
    },
    /** 支持的器材键（两套画法的并集，守门测试用） */
    gearKeys: () => {
      const keys = new Set(Object.keys(GEAR));
      const print = printModule();
      if (print && typeof print.gearKeys === 'function') {
        print.gearKeys().forEach((key) => keys.add(key));
      }
      return [...keys];
    },
    /** 该器材是否已经迁到印刷插画 */
    isPrint: (key) => {
      const print = printModule();
      return Boolean(print && typeof print.gear === 'function' && print.gear(key));
    },
    /** 该器材的线性倍率（默认 1） */
    scale: (key) => SIZES[key] || 1,
    /** 是否靠底板站着、不挂挂钩 */
    isFreestanding: (key) => FREESTANDING.has(key),
  };
}());
