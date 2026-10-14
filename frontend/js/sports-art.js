/**
 * 器材图形的公开 API（洞洞板用）。
 * ----------------------------------------------------------------------------
 * 画法全部在 js/sports-art-print.js（复古印刷插画风）；本文件负责：
 *   · 对外 API（gear / gearKeys / defs / scale / widthScale / span / isFreestanding）
 *   · **尺寸口径**与跨列数
 *   · 挂钩（唯一还是"简笔画 + 深描边"的元件，见下方说明）
 *
 * 尺寸口径（产品按"看起来大几倍"= **面积倍数**提需求，所以这里分两层）：
 *   SIZES 存的是**线性倍率** = √面积倍数（相对 56px 基准）。
 *   但印刷插画的 viewBox 比例各不相同（240×140 / 140×180 / 90×160…），
 *   直接把线性倍率当宽度会让"竖长件"面积暴涨、横长件面积缩水 ——
 *   所以 widthScale() 会按 viewBox 比例折算：
 *       目标面积 A = (56 × 线性倍率)²；渲染宽 W 满足 W² × (h/w) = A
 *       ⇒ W = 56 × 线性倍率 / √(h/w)  ⇒ widthScale = 线性倍率 / √(h/w)
 *   span() 再按渲染宽度决定跨几列（只有自行车够大）。
 *
 * 面积留档：跑鞋/飞盘 1 倍 ｜ 登山包 4 倍 ｜ 网球/羽毛球 4 倍 ｜
 *          雪板 2.7×4 ｜ 自行车 7×4×2.5（产品三次调整后的结果）
 */
(function () {
  'use strict';

  /**
   * 挂钩：洞洞板上每个挂件都靠它"挂住"。
   * ⚠️ 它是唯一没迁到印刷插画的元件：金属件本身就是平涂 + 深色描边，
   *    在两种风格下观感一致；迁它要连 CSS 的 .art__* 一起重做，收益很小。
   */
  const HOOK =
    '<svg class="art art--hook" viewBox="0 0 64 64" aria-hidden="true" focusable="false">'
    + '<rect class="art__metal" x="26" y="3" width="12" height="11" rx="2"/>'
    + '<path class="art__metal" d="M32 13v18a9 9 0 0 1-18 0v-7h7v7a2 2 0 0 0 4 0V13z"/>'
    + '<path class="art__gleam" d="M30 17v16"/>'
    + '<circle class="art__hole" cx="32" cy="8.5" r="2"/>'
    + '</svg>';

  /**
   * 尺寸表：**线性倍率**（= √面积倍数），相对 56px 基准。
   * 产品口径留档：跑鞋 1 ｜ 登山包 2（面积 4 倍）｜ 网球/羽毛球 2 ｜
   *              雪板 2√2.7 ≈ 3.286 ｜ 自行车 2√7×√2.5 ≈ 8.366（面积 17.5 倍于跑鞋）
   */
  const SIZES = {
    shoe: 1,
    frisbee: 1,
    backpack: 2,
    tennis: 2,
    badminton: 2,
    snowboard: 2 * Math.sqrt(2.7),
    bicycle: 2 * Math.sqrt(7) * Math.sqrt(2.5),
  };

  /** 不挂挂钩的器材：靠底板站着（目前只有自行车）。 */
  const FREESTANDING = new Set(['bicycle']);

  /** 基础尺寸（与 css/pegboard.css 的 --art-base 默认值保持一致） */
  const BASE_PX = 56;

  const printModule = () => (typeof window !== 'undefined' ? window.SportsArtPrint : null);

  /** viewBox 高宽比缓存：从图形自己身上解析，避免再维护一张表 */
  const ratios = new Map();
  function heightOverWidth(key) {
    if (ratios.has(key)) return ratios.get(key);
    const print = printModule();
    const svg = print && typeof print.gear === 'function' ? print.gear(key) : '';
    const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
    const w = box ? Number(box[1]) : 0;
    const h = box ? Number(box[2]) : 0;
    const value = w > 0 && h > 0 ? h / w : 1;   // 解析不到就按 1（不炸）
    ratios.set(key, value);
    return value;
  }

  window.SportsArt = {
    /** 共享 defs（印刷插画依赖）；页面注入一次 */
    defs: () => {
      const print = printModule();
      return print && typeof print.defs === 'function' ? print.defs() : '';
    },
    /** 挂件的挂钩 */
    hook: () => HOOK,
    /** 器材图形（印刷插画）；未知键返回空串 */
    gear: (key) => {
      const print = printModule();
      if (print && typeof print.gear === 'function') return print.gear(key);
      return '';
    },
    /** 支持的器材键 */
    gearKeys: () => {
      const print = printModule();
      return print && typeof print.gearKeys === 'function' ? print.gearKeys() : [];
    },
    /** 该器材是否已画（没有画法就不上板） */
    isPrint: (key) => {
      const print = printModule();
      return Boolean(print && typeof print.gear === 'function' && print.gear(key));
    },
    /** 线性倍率（= √面积倍数），相对 56px */
    scale: (key) => SIZES[key] || 1,
    /**
     * **宽度**倍率：把"目标面积"折算到自己的 viewBox 比例上。
     * 页面把它写成行内 --art-scale，CSS 负责 `width = 56px × 倍率`、高度随比例。
     */
    widthScale: (key) => {
      const ratio = heightOverWidth(key);           // h / w
      const factor = ratio > 0 ? Math.sqrt(ratio) : 1;
      return (SIZES[key] || 1) / factor;
    },
    /** 渲染宽度（px，按 56px 基准算），用于跨列判定 */
    width: (key) => BASE_PX * window.SportsArt.widthScale(key),
    /** 渲染高度（px，按 56px 基准算）= 宽度 × viewBox 比例，用于算占几行孔位 */
    height: (key) => window.SportsArt.width(key) * heightOverWidth(key),
    /** 跨几列：宽度超过一列（190px）就跨，避免把单列撑破 */
    span: (key) => {
      const width = window.SportsArt.width(key);
      if (width > 380) return 4;
      if (width > 250) return 3;
      if (width > 180) return 2;
      return 1;
    },
    /** 是否靠底板站着、不挂挂钩 */
    isFreestanding: (key) => FREESTANDING.has(key),
  };
}());
