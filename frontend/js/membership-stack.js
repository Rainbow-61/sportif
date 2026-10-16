/**
 * 权益等级「堆叠卡片」控制器（独立文件，无框架、无依赖）
 * ----------------------------------------------------------------------------
 * 与 css/membership-stack.css 配套：样式负责"怎么摆"，这里只负责"摆第几张" ——
 * 每张卡只写一个变量 `--stack-offset`（0=最前、1=后面第一张、2=最后），
 * 位移/缩放/层级全部由 CSS 的 calc 推出，JS 里不重复写几何数值。
 *
 * 交互契约（对应产品列的五个坑）：
 *   ① **节流**：一次滚轮只切一张。用 460ms 时间锁 + requestAnimationFrame 合并同一帧的重复事件，
 *      否则惯性滚动会把三张"飞过去"。
 *   ② **到头不拦截**：已经在第一张时向上滚、最后一张时向下滚 —— **不响应也不 preventDefault**，
 *      让页面照常滚动（把整页滚轮吞掉是最容易挨骂的实现）。
 *   ③ **不用滚动容器**：监听的是这张卡区域上的 wheel/touch，不创建 scroll 容器，
 *      所以不会出现"卡片在动、页面也在动"的双重滚动。
 *   ④ **触摸与滚轮分开写**：wheel 判 deltaY，touch 用 touchstart/touchmove 判纵向位移
 *      （阈值 28px），两者共用同一套节流与边界判断。
 *   ⑤ **键盘也能切**（产品没提，但只有滚轮就没法用键盘操作）：容器可聚焦，
 *      ↑/↓ 或 PageUp/PageDown 切换；卡内的按钮获得焦点时，把那张卡带到最前。
 *
 * 暴露 window.MembershipStack：init / next / prev / goTo / getIndex / apply ——
 * 供守门测试直接驱动（不需要合成滚轮事件）。
 */
(function () {
  'use strict';

  /** 一次切换后的冷却时间（ms）：产品要求 400~500ms 的动画，冷却与之相当 */
  const THROTTLE_MS = 460;

  let stack = null;
  let cards = [];
  let index = 0;
  let lastAt = 0;          // 上次成功切换的时间戳（节流用）
  let rafId = 0;

  function readPeek() {
    if (!stack || typeof window.getComputedStyle !== 'function') return 56;
    const value = parseFloat(window.getComputedStyle(stack).getPropertyValue('--stack-peek'));
    return Number.isFinite(value) && value > 0 ? value : 56;
  }

  /** 把 index 落到 DOM 上：只写 --stack-offset 与 is-front，并按最前面那张定容器高度 */
  function apply() {
    if (!cards.length) return index;

    cards.forEach((card, i) => {
      const offset = i - index;                        // 负数（已经翻过去）夹到 0：它们藏在最前面那张底下
      const value = Math.max(0, offset);
      card.style.setProperty('--stack-offset', String(value));
      card.style.setProperty('--stack-z', String(10 - value));
      // 位置由 CSS 的 [data-depth] 决定（字面量三档），这里只打属性
      card.setAttribute('data-depth', String(value));
      card.setAttribute('aria-level', String(value + 1));
      card.classList.toggle('is-front', value === 0);
      // 只有最前面那张可以被 Tab 到（后面的卡仍可读屏，但不会被键盘"抓"到看不见的按钮上）
      card.querySelectorAll('button, a, input, select, textarea').forEach((el) => {
        if (value === 0) el.removeAttribute('tabindex');
        else el.setAttribute('tabindex', '-1');
      });
    });

    // ── 三张卡**等高**（产品要求：卡片大小一致）─────────────────────
    // 卡片是绝对定位 + 高度自适应，而三张的内容行数不同 →
    // 矮卡在最前时，高卡会从它**下面**露出一截，既像"大小不一"也像错位。
    // 做法：量出"自然高度"的最大值，再把三张都钉成这个高度。
    // ⚠️ 量之前必须先把内联高度清掉（否则量到的是上一轮钉的高度，越量越死）。
    const previous = cards.map((card) => card.style.height);
    cards.forEach((card) => { card.style.height = 'auto'; });
    const natural = cards.reduce((max, card) => Math.max(max, card.offsetHeight || 0), 0);
    if (natural) {
      const fixed = `${natural}px`;
      cards.forEach((card, i) => {
        if (card.style.height !== fixed) card.style.height = fixed;
      });
      // 容器高度 = 顶部内边距（后卡上移占用的那段）+ 卡高，**不多不少**：
      // 少了后卡会压到上面的内容，多了下面会空一块。
      const padTop = parseFloat(window.getComputedStyle(stack).paddingTop) || 0;
      const wanted = `${Math.round(padTop + natural)}px`;
      if (stack.style.minHeight !== wanted) stack.style.minHeight = wanted;
    } else {
      previous.forEach((h, i) => { cards[i].style.height = h; });
    }
    return index;
  }

  /** 越界判断：返回 -1 / 0 / +1，0 表示"到头了" */
  function clampStep(delta) {
    const next = index + delta;
    if (next < 0 || next > cards.length - 1) return 0;
    return delta;
  }

  /** 冷却中？ */
  function cooling() {
    return Date.now() - lastAt < THROTTLE_MS;
  }

  /**
   * 尝试切换。
   * @returns {boolean} 真的切了才返回 true（调用方据此决定要不要 preventDefault）
   */
  function step(delta) {
    if (!cards.length || !delta || cooling()) return false;
    const allowed = clampStep(delta);
    if (!allowed) return false;                        // 到头：不拦页面滚动
    index += allowed;
    lastAt = Date.now();
    apply();
    return true;
  }

  const next = () => step(1);
  const prev = () => step(-1);

  /** 直接跳到某一张（点标签、测试用） */
  function goTo(target) {
    if (!cards.length) return false;
    const bounded = Math.max(0, Math.min(cards.length - 1, Number(target) || 0));
    if (bounded === index) return false;
    index = bounded;
    lastAt = Date.now();
    apply();
    return true;
  }

  /**
   * 点卡片 → 切到下一张（到最后一张再点回到第一张，像翻一副牌）。
   * ⚠️ 卡里有真按钮（升级 / 退出登录…），点在它们身上**不算翻牌** ——
   *    否则用户点"升级"会同时把卡片翻走。
   */
  function onClick(event) {
    const target = event.target;
    if (target && target.closest) {
      const interactive = target.closest('button, a, input, select, textarea, label');
      if (interactive && stack.contains(interactive)) return;
    }
    const card = target && target.closest ? target.closest('.membership-card') : null;
    if (!card || !stack.contains(card)) return;
    const i = cards.indexOf(card);
    // 只有点"最前面那张"才翻牌：点后面露出来的边缘，直接把那张摆到前面（更符合直觉）
    if (i > -1 && i !== index) { goTo(i); return; }
    goTo((index + 1) % cards.length);
  }

  function onKeyDown(event) {
    const down = { ArrowDown: 1, PageDown: 1, ArrowRight: 1 }[event.key];
    const up = { ArrowUp: -1, PageUp: -1, ArrowLeft: -1 }[event.key];
    const delta = down || up;
    if (!delta) return;
    if (step(delta)) event.preventDefault();
  }

  /** 卡内控件获得焦点时把那张卡带到最前（否则键盘会停在看不见的卡片上） */
  function onFocusIn(event) {
    const card = event.target && event.target.closest ? event.target.closest('.membership-card') : null;
    if (!card) return;
    const i = cards.indexOf(card);
    if (i > -1 && i !== index) goTo(i);
  }

  function init(root) {
    stack = root || document.querySelector('.tier-stack');
    if (!stack) return null;

    cards = Array.prototype.slice.call(stack.querySelectorAll('.membership-card'));
    if (!cards.length) return null;

    // 初始：哪一张是"用户当前等级"就摆哪张（印章在那张上）；没有就摆第一张
    const marked = cards.findIndex((card) => {
      const marker = card.querySelector('.tier-current-marker');
      return marker && marker.offsetParent !== null;   // 可见 = my-app.js 判定为当前等级
    });
    index = Math.max(0, Math.min(cards.length - 1, marked === -1 ? 0 : marked));

    if (!stack.hasAttribute('tabindex')) stack.setAttribute('tabindex', '0');
    if (!stack.hasAttribute('role')) stack.setAttribute('role', 'group');

    // v3：切换方式改为**点击卡片**（产品要求）。
    // ⚠️ 去掉 wheel / touchmove 后，页面滚动不再被接管 ——
    //    这是顺带修掉的隐患：滚动切换会把整页滚轮吞掉，体验很怪。
    stack.addEventListener('click', onClick);
    stack.addEventListener('keydown', onKeyDown);
    stack.addEventListener('focusin', onFocusIn);

    apply();
    // 字体/内容加载完高度会变，重新量一次
    window.addEventListener('load', apply);
    window.addEventListener('resize', apply);
    // ⚠️ 等级是**异步**来的：api-client 拿到用户后会广播 sportif:user，
    //    my-app.js 在那一刻更新等级标记（印章会换卡）→ 这里随后重新摆牌。
    //    没有这条，首屏会按『还没有印章』的状态停在第一张。
    document.addEventListener('sportif:user', () => window.setTimeout(apply, 140));

    return { cards, index };
  }

  document.addEventListener('DOMContentLoaded', () => { init(); });

  window.MembershipStack = {
    THROTTLE_MS,
    init,
    apply,
    next,
    prev,
    goTo,
    step,
    getIndex: () => index,
    getCards: () => cards.slice(),
    /** 测试用：清掉节流锁 */
    resetLock: () => { lastAt = 0; },
  };
}());
