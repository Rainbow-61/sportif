/**
 * 统一导航栏组件
 *
 * 在所有页面自动插入标准的左侧主导航，文案走公共词典的 nav_* 键（见 i18n/README.md）。
 *
 * ⚠️ 不能只在 DOMContentLoaded 里渲染一次：`script.js` 的语言初始化也在 DOMContentLoaded，
 * 且它先于本文件执行（页面里 script.js 在前），那时 <nav> 还是空的 —— 只在启动时渲染会
 * 导致导航永远停在中/英某一种语言、切语言也不变。所以每次语言切换都重渲染。
 */

(function() {
  'use strict';

  // 标准导航项配置：href = 目标页面，key = 公共词典里的 i18n 键
  const NAV_ITEMS = [
    { href: 'index.html', key: 'nav_home', page: 'index.html' },
    { href: 'training-plan.html', key: 'nav_plan', page: 'training-plan.html' },
    { href: 'exercise-library.html', key: 'nav_exercises', page: 'exercise-library.html' },
    { href: 'sports.html', key: 'nav_sports', page: 'sports.html' },
    { href: 'physique.html', key: 'nav_physique', page: 'physique.html' },
    { href: 'genes.html', key: 'nav_genes', page: 'genes.html' },
    { href: 'my.html', key: 'nav_me', page: 'my.html' }
  ];

  function currentPage() {
    return window.location.pathname.split('/').pop() || 'index.html';
  }

  function label(key) {
    return typeof t === 'function' ? t(key) : key;
  }

  function renderNavigation() {
    const nav = document.querySelector('.product-nav--rail');
    if (!nav) return;

    const page = currentPage();
    nav.innerHTML = '';

    NAV_ITEMS.forEach((item) => {
      const link = document.createElement('a');
      link.className = 'product-nav__link';
      link.href = item.href;
      if (item.page === page) link.classList.add('active');
      link.setAttribute('data-i18n', item.key);

      const span = document.createElement('span');
      span.textContent = label(item.key);
      link.appendChild(span);

      nav.appendChild(link);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderNavigation);
  } else {
    renderNavigation();
  }

  document.addEventListener('languageChanged', renderNavigation);

})();
