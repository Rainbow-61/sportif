/**
 * 统一导航栏组件
 * 在所有页面自动插入标准的左侧导航
 */

(function() {
  'use strict';

  // 标准导航项配置
  const NAV_ITEMS = [
    { href: 'index.html', label: '首页', page: 'index.html' },
    { href: 'training-plan.html', label: '训练计划', page: 'training-plan.html' },
    { href: 'exercise-library.html', label: '动作库', page: 'exercise-library.html' },
    { href: 'physique.html', label: '体质画像', page: 'physique.html' },
    { href: 'genes.html', label: '基因档案', page: 'genes.html' },
    { href: 'my.html', label: '我的', page: 'my.html' }
  ];

  // 获取当前页面
  function getCurrentPage() {
    const path = window.location.pathname;
    const page = path.split('/').pop() || 'index.html';
    return page;
  }

  // 更新导航栏
  function updateNavigation() {
    const nav = document.querySelector('.product-nav--rail');
    if (!nav) return;

    const currentPage = getCurrentPage();

    // 清空现有导航
    nav.innerHTML = '';

    // 添加标准导航项
    NAV_ITEMS.forEach(item => {
      const link = document.createElement('a');
      link.className = 'product-nav__link';
      link.href = item.href;

      // 高亮当前页面
      if (item.page === currentPage) {
        link.classList.add('active');
      }

      const span = document.createElement('span');
      span.textContent = item.label;
      link.appendChild(span);

      nav.appendChild(link);
    });
  }

  // 页面加载时执行
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateNavigation);
  } else {
    updateNavigation();
  }

})();
