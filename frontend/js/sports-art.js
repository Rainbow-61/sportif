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

    /** 登山包：按产品方提供的实物参考图（90L，黑包体 + 红面 + 灰网）重画。
     *  部件自上而下：顶盖（红，带黑织带与白标）→ 主包体（黑）→
     *  正面红面 + 两侧灰网 + 中央黑织带（三个金属扣）→ 侧袋 → 底仓（带印刷标）。
     *  ⚠️ 包体上的印字（90L 等）**不写成文字**：这个尺寸下字会糊成一团，
     *     用一道白条表示"这里有印刷"，不假装能读出内容。 */
    backpack:
      // 顶盖 + 织带 + 白标
      '<path class="art__accent" d="M13 13a8 8 0 0 1 8-8h22a8 8 0 0 1 8 8v5H13z"/>' +
      '<rect class="art__body" x="15" y="7" width="34" height="4" rx="2"/>' +
      '<path class="art__mark" d="M27 12l4-5 3 4 2-2 4 3z"/>' +
      // 主包体
      '<path class="art__body" d="M15 17h34v31a6 6 0 0 1-6 6H21a6 6 0 0 1-6-6z"/>' +
      // 正面红面 + 两侧灰网
      '<rect class="art__accent" x="22" y="20" width="20" height="26"/>' +
      '<rect class="art__metal" x="17" y="26" width="4" height="20"/>' +
      '<rect class="art__metal" x="43" y="26" width="4" height="20"/>' +
      // 中央黑织带 + 三个金属扣
      '<rect class="art__body" x="29" y="20" width="6" height="26" rx="2"/>' +
      '<rect class="art__metal" x="30" y="24" width="4" height="4" rx="1.5"/>' +
      '<rect class="art__metal" x="30" y="31" width="4" height="4" rx="1.5"/>' +
      '<rect class="art__metal" x="30" y="38" width="4" height="4" rx="1.5"/>' +
      // 左右侧袋（黑 + 红边 + 扣）
      '<rect class="art__body" x="9" y="25" width="6" height="19" rx="2"/>' +
      '<rect class="art__accent" x="9" y="25" width="6" height="3" rx="1"/>' +
      '<rect class="art__metal" x="10" y="33" width="4" height="3" rx="1"/>' +
      '<rect class="art__body" x="49" y="25" width="6" height="19" rx="2"/>' +
      '<rect class="art__accent" x="49" y="25" width="6" height="3" rx="1"/>' +
      '<rect class="art__metal" x="50" y="33" width="4" height="3" rx="1"/>' +
      // 底仓 + 印刷标
      '<path class="art__body" d="M19 48h26v6a5 5 0 0 1-5 5H24a5 5 0 0 1-5-5z"/>' +
      '<rect class="art__accent" x="24" y="51" width="16" height="5" rx="2"/>' +
      '<rect class="art__mark" x="28" y="53" width="8" height="1.6" rx="0.8"/>' +
      // 两侧露出的肩带
      '<path class="art__body" d="M13 23l-4 7 3 1.6 4-7z"/>' +
      '<path class="art__body" d="M51 23l4 7-3 1.6-4-7z"/>' +
      // 左上高光
      '<path class="art__gleam" d="M19 15v34"/>',

    /** 雪板：按产品方参考图（粉/青底 + 白色固定器）。
     *  整块板斜着挂（rotate 组），比竖着画更占满方形、也更像挂在墙上。 */
    snowboard:
      '<g transform="rotate(-20 32 32)">' +
      '<rect class="art__body" x="26" y="4" width="12" height="56" rx="6"/>' +
      '<rect class="art__accent" x="26" y="16" width="12" height="6"/>' +
      '<rect class="art__accent" x="26" y="42" width="12" height="6"/>' +
      // 白色固定器（两只）+ 绑带扣
      '<rect class="art__mark" x="23" y="21" width="18" height="6" rx="3"/>' +
      '<rect class="art__mark" x="23" y="37" width="18" height="6" rx="3"/>' +
      '<rect class="art__metal" x="26" y="22.5" width="12" height="3" rx="1.5"/>' +
      '<rect class="art__metal" x="26" y="38.5" width="12" height="3" rx="1.5"/>' +
      '<path class="art__gleam" d="M29 8v48"/>' +
      '</g>',

    /** 公路车：侧视图 + **底板**（产品要求"下方生成一个底板托着车"）。
     *  底板画在**同一张图里**（不是 CSS 伪元素）：这样它跟着车一起缩放，
     *  也不会在格子里多出一个需要单独定位的元素。
     *  ⚠️ 车架用 `art__stroke`（描边类）而不是填充：几根管子用填充画要拼一堆平行四边形，
     *     描边一根 path 就够，缩放时也不会变形。
     *  ⚠️ 这辆是**唯一不挂挂钩**的器材（`FREESTANDING`）：它站在底板上，
     *     上面再挂个钩子会自相矛盾。 */
    bicycle:
      // 底板 + 板上一道高光
      '<rect class="art__metal" x="2" y="54" width="60" height="7" rx="3"/>' +
      '<path class="art__gleam" d="M7 57h50"/>' +
      // 车轮：胎圈 + 轮辐
      '<circle class="art__tire" cx="15" cy="40" r="12"/>' +
      '<circle class="art__tire" cx="49" cy="40" r="12"/>' +
      '<path class="art__line" d="M15 28v24M3 40h24M49 28v24M37 40h24" fill="none"/>' +
      // 车架：后轴—五通—座管—上管—头管—前叉
      '<path class="art__stroke" d="M15 40h16M31 40l-4-21M27 19l18 2M31 40l14-19M15 40l12-21M45 21l4 19"/>' +
      // 车座 / 弯把 / 牙盘 / 曲柄
      '<rect class="art__body" x="19" y="13" width="15" height="5" rx="2.5"/>' +
      '<path class="art__stroke" d="M45 21h5a4 4 0 0 1 4 4v2"/>' +
      '<circle class="art__metal" cx="31" cy="40" r="5"/>' +
      '<path class="art__line" d="M31 40l6 5" fill="none"/>' +
      '<path class="art__gleam" d="M11 33a12 12 0 0 1 5-6"/>',

    /** 网球拍 + 球：拍面线床 + 拍喉 + 握把，配一只带球缝的球。
     *  参考图（白框红弦）→ 按我们的语言：拍框用 --art-body、球用 --art-accent。 */
    tennis:
      '<g transform="rotate(26 32 32)">' +
      '<ellipse class="art__stroke" cx="32" cy="18" rx="11" ry="14"/>' +
      // 线床
      '<path class="art__line" d="M26 5v26M32 4v28M38 5v26M22 12h20M21 18h22M22 24h20" fill="none"/>' +
      // 拍喉 + 握把 + 底盖
      '<path class="art__stroke" d="M28 32l-1 7h10l-1-7"/>' +
      '<rect class="art__body" x="26" y="39" width="12" height="17" rx="4"/>' +
      '<rect class="art__mark" x="29" y="51" width="6" height="2.4" rx="1.2"/>' +
      '</g>' +
      // 球 + 两道球缝
      '<circle class="art__accent" cx="14" cy="52" r="7"/>' +
      '<path class="art__line" d="M7.5 49.5a9 9 0 0 0 6.5 6.5M20.5 49.5a9 9 0 0 1-6.5 6.5" fill="none"/>',

    /** 羽毛球拍 + 羽毛球：拍面比网球拍更窄长、拍杆细；球是软木底 + 锥形羽裙。 */
    badminton:
      '<g transform="rotate(22 32 32)">' +
      '<ellipse class="art__stroke" cx="32" cy="15" rx="9.5" ry="12.5"/>' +
      '<path class="art__line" d="M27 5v20M32 3.5v23M37 5v20M24 11h16M23 17h18M25 23h14" fill="none"/>' +
      // 细拍杆 + 握把
      '<path class="art__stroke" d="M32 28v9"/>' +
      '<rect class="art__body" x="28" y="36" width="9" height="16" rx="3.5"/>' +
      '</g>' +
      // 羽毛球：软木底 + 羽裙 + 羽片分隔
      '<circle class="art__accent" cx="13" cy="52" r="4.2"/>' +
      '<path class="art__mark" d="M9 50l-4-9h16l-4 9z"/>' +
      '<path class="art__line" d="M10.5 49l-2.6-7M13 49v-8M15.5 49l2.6-7" fill="none"/>',
  };

  /**
   * 尺寸表：每件器材相对"基础尺寸"（56px）的**线性**倍率。
   *
   * ⚠️ 产品是按"看起来大几倍"（= **面积**倍数）提需求的，所以这里写的是线性倍率，
   *    换算关系：线性 = √(面积倍数)。留档免得下次又算错：
   *      跑鞋     = 1        56px   基准（产品拿它当参照物）
   *      登山包   = 2        112px  面积 4 倍于跑鞋（产品原话"体积 4 倍"）
   *      网球/羽毛球 = 2     112px  产品："和包差不多大"
   *      雪板     = √2.7×2 ≈ 3.29   184px  面积 2.7 倍于**包**
   *      自行车   = √7×2   ≈ 5.29   296px  面积 7 倍于**包**（带底板，且不挂挂钩）
   *    想改大小只动这张表（JS 会把它写成各挂件的 --art-scale），不用碰图形与 CSS。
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

  window.SportsArt = {
    /** 挂件的挂钩 */
    hook: () => svg('hook', HOOK),
    /** 器材图形；未知键返回空串（调用方负责兜底，不静默画出空挂件） */
    gear: (key) => (GEAR[key] ? svg(key, GEAR[key]) : ''),
    /** 支持的器材键（守门测试用） */
    gearKeys: () => Object.keys(GEAR),
    /** 该器材的线性倍率（默认 1） */
    scale: (key) => SIZES[key] || 1,
    /** 是否靠底板站着、不挂挂钩 */
    isFreestanding: (key) => FREESTANDING.has(key),
  };
}());
