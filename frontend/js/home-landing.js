/**
 * 首页的滚动交互动效（原生实现，**不引 GSAP**）。
 *
 * 契约（产品 2026-10-17 定稿）：
 *   · 四张平台特色长卡片滚到**屏幕中部**时放大到 1.025，离开中部缩回 1；
 *     **同一时刻只有一张**在放大态（离视口中心最近的那张）；
 *   · 不做悬停浮层、不加载照片 —— 卡片本身就是全部内容；
 *   · 只动 `transform`（CSS transition 负责补间），**不写** width/height/top/left；
 *   · 减少动效（prefers-reduced-motion）、触屏（hover: none）两种情况
 *     一律**保持静态** —— 动效是装饰，内容不依赖它。
 *
 * ⚠️ 为什么不用 IntersectionObserver（2026-10-17 改，修"卡片卡在放大状态"）：
 *    上一版把观察区压成视口中央的窄带，靠"是否相交"判断居中。但这个信号有两个
 *    与实际滚动位置脱节的场景，表现就是**卡片停在放大态缩不回去**：
 *      ① 卡片比窄带还高、或者用户刚好停在页面底部/顶部时，卡片会**长期留在带内**；
 *      ② `rootMargin` 的百分比随视口尺寸变化，切标签页回来 / 缩放窗口后
 *         可能收不到新回调，状态就停在上一次。
 *    IO 只回答"相交状态变没变"，不回答"现在滚到哪了"。
 *    现在改成**按滚动位置算**：滚动 / 缩放 / 切回标签页时直接重算（同步，不套 rAF），
 *    重新量四张卡的中心、挑出离视口中心最近的一张 —— 状态永远等于当前真实位置，
 *    而且同一时刻最多一张在放大态（不会出现"两张都放大"或"上一张没缩回"）。
 *    4 张卡的 `getBoundingClientRect()` 是廉价读操作，且只在状态**变化**时才写 class。
 */
(function () {
  'use strict';

  /** 视口中央容差（视口高度的 12%）：卡片中心进入「中心 ± (卡高/2 + 容差)」就放大。 */
  var CENTER_TOLERANCE = 0.12;

  function mediaMatches(query) {
    return typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  }

  /**
   * 纯函数：在这几张卡里挑出**离视口中央最近**的那一张（返回下标，没有则 -1）。
   *
   * 判据是"卡片中心落在视口中央附近"（容差 = 视口高度的 12%），而不是"卡片与某条
   * 固定窄带相交" —— 后者在卡片比窄带高时会一直相交（这也是上一版"卡在放大"的成因）。
   * 只挑一张：相邻两张都在容差内时，两张同时放大看起来像"没对准"，也没有主次。
   *
   * @param {Array<{top: number, height: number}>} rects 各卡片相对视口的矩形
   * @param {number} viewportHeight 视口高度
   * @returns {number} 要放大的卡片下标；都不在中央附近时返回 -1
   */
  function centeredIndex(rects, viewportHeight) {
    if (!Array.isArray(rects) || !viewportHeight) return -1;
    var center = viewportHeight / 2;
    var best = -1;
    var bestDistance = Infinity;

    rects.forEach(function (rect, index) {
      if (!rect) return;
      var distance = Math.abs(rect.top + rect.height / 2 - center);
      if (distance > rect.height / 2 + viewportHeight * CENTER_TOLERANCE) return;
      if (distance < bestDistance) {
        best = index;
        bestDistance = distance;
      }
    });

    return best;
  }

  // 导出纯函数：Node 测试用它直接驱动判定（不需要浏览器布局），
  // 与 `window.SportifMuscleMap` / `window.SportifFolder` 同一套做法。
  window.SportifHomeLanding = { centeredIndex: centeredIndex };

  function init() {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.feature-card'));
    if (!cards.length) return;
    if (mediaMatches('(prefers-reduced-motion: reduce)')) return;
    if (mediaMatches('(hover: none)')) return; // 触屏：没有"滚到中间"的语义

    /**
     * 把四张卡的放大态对齐到**当前滚动位置**。
     *
     * ⚠️ 直接绑在 scroll 上同步跑，**不**再套 requestAnimationFrame 去"合并帧"：
     *    上一版用 rAF + `if (frame) return` 防重入，一旦某帧的回调没被派发（标签页切走、
     *    无头/省电模式、渲染进程节流），`frame` 就永远非零 → 之后所有滚动都被吞掉，
     *    卡片停在放大态 —— 正是要修的那个 bug。这里只读 4 个 rect、最多写 4 次 class，
     *    同步跑的开销远小于"状态可能永远不更新"的风险。
     */
    function sync() {
      var viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      var rects = cards.map(function (card) { return card.getBoundingClientRect(); });
      var active = centeredIndex(rects, viewportHeight);

      cards.forEach(function (card, index) {
        var shouldScale = index === active;
        // 只在状态**变化**时写 DOM（每帧无脑 toggle 会让样式系统白算一遍）
        if (card.classList.contains('is-centered') !== shouldScale) {
          card.classList.toggle('is-centered', shouldScale);
        }
      });
    }

    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    // 后台标签页里不派发滚动；切回来必须重算，否则状态停在切走之前
    document.addEventListener('visibilitychange', sync);

    sync();                                   // 首屏先对一次：刷新时可能已经停在中间
    window.SportifHomeLanding.sync = sync;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
