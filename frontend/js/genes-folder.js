/**
 * 档案文件夹交互（genes.html 的三层：运动基因概览 / 基因位点详情 / 训练建议）
 * ----------------------------------------------------------------------------
 * 职责只有三件事：
 *   ① 一次只展开一层（点标签切换，其余收起，300ms —— 时长来自 --skeu-duration）
 *   ② 深链：训练计划页会链到 `genes.html#training-advice`，进来必须自动展开第 3 层
 *   ③ 可达性：标签是真 <button>，带 aria-expanded / aria-controls；
 *      收起层里的可聚焦元素要给 tabindex="-1"，否则键盘用户会 Tab 进看不见的内容
 *
 * 用法（genes-app.js 渲染完报告后调用）：
 *   window.SportifFolder.enhance(document.getElementById('genes-main'));
 *
 * ⚠️ 与 body-map 那套性能约束同源：这里只用 class 切换 + CSS 过渡，
 *    不碰 filter/box-shadow 的逐帧动画，也不写 innerHTML。
 */
(function () {
  'use strict';

  /**
   * 展开/收起一层。
   * @param {HTMLElement} layer
   * @param {boolean} open
   */
  function setOpen(layer, open) {
    layer.classList.toggle('is-open', open);
    const tab = layer.querySelector('.folder__tab');
    const body = layer.querySelector('.folder__body-wrap');
    if (tab) tab.setAttribute('aria-expanded', String(open));
    if (body) {
      body.setAttribute('aria-hidden', String(!open));
      // 收起层内的可聚焦元素移出 Tab 序列（展开时恢复）
      body.querySelectorAll('a[href], button, input, select, textarea').forEach((el) => {
        if (open) el.removeAttribute('tabindex');
        else el.setAttribute('tabindex', '-1');
      });
    }
  }

  /**
   * 点标签：收起状态 → 展开（同栈其它层收起）；已展开 → 收起。
   * 产品要求「三层都可以是折叠状态」，所以**允许全部合上** ——
   * 不能写成"永远保持有一层打开"（那样最后一层关不掉）。
   */
  function toggle(stack, target) {
    if (target.classList.contains('is-open')) {
      setOpen(target, false);
      return;
    }
    stack.querySelectorAll(':scope > .folder').forEach((layer) => {
      setOpen(layer, layer === target);
    });
  }

  /**
   * 展开指定层，收起同栈内其它层（初始化 / 深链用；不参与"再点一下收起"）。
   */
  function activate(stack, target) {
    stack.querySelectorAll(':scope > .folder').forEach((layer) => {
      setOpen(layer, layer === target);
    });
  }

  /**
   * 给容器里的每个文件夹栈接上交互。
   * @param {HTMLElement} root 渲染容器（如 #genes-main）
   * @returns {number} 接上的层数（0 表示这个页面没有文件夹）
   */
  function enhance(root) {
    if (!root) return 0;
    let count = 0;

    root.querySelectorAll('.folder-stack').forEach((stack) => {
      const layers = Array.from(stack.querySelectorAll(':scope > .folder'));
      if (!layers.length) return;
      // 由 JS 接管折叠：CSS 默认是"全部展开"，避免脚本加载失败时内容全被收没
      stack.classList.add('is-enhanced');

      layers.forEach((layer) => {
        const tab = layer.querySelector('.folder__tab');
        if (!tab) return;
        count += 1;
        tab.addEventListener('click', () => toggle(stack, layer));
        // 只有标签本身可聚焦；左右方向键在同栈的标签间移动（ARIA tabs 的习惯）
        tab.addEventListener('keydown', (event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
          event.preventDefault();
          const i = layers.indexOf(layer);
          const next = layers[(i + 1) % layers.length];
          const nextTab = next && next.querySelector('.folder__tab');
          if (nextTab) nextTab.focus();
        });
      });

      // ② 深链优先：`#training-advice`（训练计划页链过来）或任意层的 hash
      const hash = (window.location.hash || '').replace('#', '');
      const target = hash
        ? layers.find((l) => l.id === hash || l.dataset.layer === hash)
        : null;
      const initial = target || layers.find((l) => l.classList.contains('is-open')) || layers[0];
      activate(stack, initial);

      // 深链展开后补一次滚动（展开动画会把内容往下推，浏览器原生的锚点滚动会落空）
      if (target) {
        window.setTimeout(() => {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
    });

    return count;
  }

  window.SportifFolder = { enhance, activate, toggle, setOpen };
}());
