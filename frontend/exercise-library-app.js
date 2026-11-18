/**
 * Exercise Library App
 * 动作教学库页面逻辑
 */

(function() {
  'use strict';

  // 使用全局的 t() 函数
  const t = window.t || ((key) => key);

  // 状态
  let allExercises = [];
  let filteredExercises = [];
  let currentFilter = {
    type: 'bodyPart',
    value: null,
    search: ''
  };
  let isSearchActive = false;

  // DOM元素
  const elements = {
    searchInput: document.getElementById('searchInput'),
    searchButton: document.getElementById('searchButton'),
    clearFilters: document.getElementById('clearFilters'),
    filterOptions: document.getElementById('filterOptions'),
    exerciseGrid: document.getElementById('exerciseGrid'),
    loadingState: document.getElementById('loadingState'),
    emptyState: document.getElementById('emptyState'),
    resultsHeader: document.getElementById('resultsHeader'),
    resultCount: document.getElementById('resultCount'),
    exerciseModal: document.getElementById('exerciseModal'),
    modalGif: document.getElementById('modalGif'),
    modalName: document.getElementById('modalName'),
    modalNameEn: document.getElementById('modalNameEn'),
    modalNote: document.getElementById('modalNote'),
    modalBodyPart: document.getElementById('modalBodyPart'),
    modalTarget: document.getElementById('modalTarget'),
    modalEquipment: document.getElementById('modalEquipment'),
    modalInstructions: document.getElementById('modalInstructions'),
    closeModal: document.getElementById('closeModal')
  };

  /**
   * 初始化
   */
  async function init() {
    console.log('🚀 Exercise Library App initialized');

    // 加载动作数据
    await loadExercises();

    // 设置事件监听
    setupEventListeners();

    // 初始渲染筛选选项
    renderFilterOptions();

    // 显示推荐动作
    showRecommendedExercises();
  }

  /**
   * 卡片主标题用哪个名字：有中文名就用中文名，否则原样英文（**不伪造**）。
   * 英文名放副标题，用户照样能把"训练计划里的中文动作"和这里对上。
   */
  function displayName(exercise) {
    return exercise.name_zh || exercise.name;
  }

  /**
   * 搜索用的文本：中英名 + 别名 + 部位/器械/目标肌群的**当前语言名**。
   * 以前只拼了 `exercise.name`（英文），所以输入"卧推"永远搜不到。
   */
  function searchHaystack(exercise) {
    return [
      exercise.name,
      exercise.name_zh,
      ...(exercise.aliases || []),
      getDisplayName('bodyPart', exercise.body_part),
      getDisplayName('equipment', exercise.equipment),
      getDisplayName('target', exercise.target),
    ].filter(Boolean).join(' ');
  }

  /** 排序用的语言（中文按拼音、英文按字母） */
  function sortLocale() {
    const lang = typeof window.currentLang === 'function'
      ? window.currentLang()
      : (localStorage.getItem('sportif-lang') || 'zh');
    return lang === 'en' ? 'en' : 'zh-Hans-CN';
  }

  /** 是否处于"有查询条件"的状态（搜索词或筛选项任一） */
  function hasQuery() {
    return Boolean(currentFilter.search || currentFilter.value);
  }

  /**
   * 加载动作数据
   */
  async function loadExercises() {
    try {
      await window.exerciseDataset.load();
      allExercises = window.exerciseDataset.exercises;
      console.log(`✓ Loaded ${allExercises.length} exercises`);
    } catch (error) {
      console.error('Failed to load exercises:', error);
      elements.loadingState.innerHTML = `
        <h2>${t('library_load_failed_title')}</h2>
        <p style="color: var(--muted);">${t('library_load_failed_desc')}</p>
      `;
    }
  }

  /**
   * 设置事件监听
   */
  function setupEventListeners() {
    // 搜索按钮
    elements.searchButton.addEventListener('click', () => {
      performSearch();
    });

    // 回车键搜索
    elements.searchInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        performSearch();
      }
    });

    // 清除筛选
    elements.clearFilters.addEventListener('click', () => {
      currentFilter = { type: 'bodyPart', value: null, search: '' };
      elements.searchInput.value = '';
      isSearchActive = false;

      // 重置筛选按钮
      document.querySelectorAll('[data-filter]').forEach(btn => {
        btn.classList.remove('active');
      });
      document.querySelector('[data-filter="bodyPart"]').classList.add('active');

      renderFilterOptions();
      showRecommendedExercises();
    });

    // 筛选类型切换
    document.querySelectorAll('[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-filter]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        currentFilter.type = btn.dataset.filter;
        currentFilter.value = null;
        renderFilterOptions();

        // ⚠️ 以前这里只有 `isSearchActive` 为真时才 applyFilters() ——
        // 于是"在推荐页直接点筛选"永远没反应（必须先搜索一次才行）。
        // 筛选本身就是一次查询，无条件应用。
        applyFilters();
      });
    });

    // 关闭模态框
    elements.closeModal.addEventListener('click', closeModal);
    elements.exerciseModal.querySelector('.gene-modal-overlay').addEventListener('click', closeModal);

    // 语言切换
    document.addEventListener('languageChanged', () => {
      renderFilterOptions();
      if (hasQuery()) {
        applyFilters();
      } else {
        showRecommendedExercises();
      }
    });
  }

  /**
   * 执行搜索
   */
  function performSearch() {
    const searchTerm = elements.searchInput.value.trim();

    if (!searchTerm && !currentFilter.value) {
      // 没有搜索词也没有筛选，显示推荐
      isSearchActive = false;
      currentFilter.search = '';
      showRecommendedExercises();
      return;
    }

    // 归一化交给 dataset.matches()，这里只存原文（中文不做小写化）
    currentFilter.search = searchTerm;
    isSearchActive = true;
    applyFilters();
  }

  /**
   * 显示推荐动作
   */
  function showRecommendedExercises() {
    console.log('📌 showRecommendedExercises called');
    console.log('Total exercises:', allExercises.length);

    elements.loadingState.style.display = 'none';
    elements.emptyState.style.display = 'none';
    elements.resultsHeader.style.display = 'none';

    if (allExercises.length === 0) {
      console.warn('⚠️ No exercises loaded yet');
      elements.loadingState.style.display = 'flex';
      return;
    }

    // 推荐策略：基于常见训练部位
    const recommendedBodyParts = ['chest', 'back', 'upper legs', 'shoulders'];
    const recommended = [];

    recommendedBodyParts.forEach(part => {
      const pool = allExercises.filter(e => e.body_part === part);
      // 优先推**有中文名**的动作：否则首屏十几张卡片全是英文，
      // 用户第一眼就会以为"这个库根本没有中文"（正是这次报的问题）。
      const withChineseName = pool.filter(e => e.name_zh);
      const picked = (withChineseName.length >= 3 ? withChineseName : pool).slice(0, 3);
      recommended.push(...picked);
    });

    console.log('Total recommended:', recommended.length);

    elements.exerciseGrid.style.display = 'grid';
    elements.exerciseGrid.innerHTML = `
      <div style="grid-column: 1 / -1; margin-bottom: 1rem;">
        <h2 style="font-size: 1.25rem; margin: 0 0 0.5rem; color: var(--text);">${t('library_recommended_title')}</h2>
        <p style="color: var(--muted); margin: 0;">${t('library_recommended_desc')}</p>
      </div>
      ${recommended.map(exercise => renderExerciseCard(exercise)).join('')}
    `;

    // 添加卡片点击事件
    addCardClickEvents();
  }

  /**
   * 渲染筛选选项
   */
  function renderFilterOptions() {
    const filterType = currentFilter.type;
    let options = [];

    if (filterType === 'bodyPart') {
      options = [...new Set(allExercises.map(e => e.body_part))].sort();
    } else if (filterType === 'equipment') {
      options = [...new Set(allExercises.map(e => e.equipment))].sort();
    } else if (filterType === 'target') {
      options = [...new Set(allExercises.map(e => e.target))].sort();
    }

    elements.filterOptions.innerHTML = `
      <div style="display: flex; flex-wrap: wrap; gap: 0.5rem;">
        ${options.map(option => {
          const displayName = getDisplayName(filterType, option);
          const isActive = currentFilter.value === option;
          return `
            <button
              class="filter-chip ${isActive ? 'active' : ''}"
              data-option="${option}"
            >
              ${displayName}
            </button>
          `;
        }).join('')}
      </div>
    `;

    // 添加筛选选项点击事件
    elements.filterOptions.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const option = chip.dataset.option;

        // 切换选中状态
        if (currentFilter.value === option) {
          currentFilter.value = null;
        } else {
          currentFilter.value = option;
        }

        renderFilterOptions();

        // 选了筛选项就是一次查询（清空时若还有搜索词，继续按搜索词过滤）
        isSearchActive = hasQuery();
        applyFilters();
      });
    });
  }

  /**
   * 获取显示名称
   *
   * 分类（部位 / 器械 / 目标肌群）的中英文名沿用 `data/exercise-categories.js` 里
   * 已有的 `{ zh, en }` 映射表：中文取 zh、英文取 en，这就是"分类英文名"的全部来源，
   * 不再另建一份英文字典（那会出现两处口径、且中文价值本身就是筛选键，不能动）。
   *
   * ⚠️ 这里只影响**展示**：筛选/排序始终用原始 value（`exercise.body_part` 等），
   * 拿到的英文名不会被写回数据。
   */
  function getDisplayName(type, value) {
    const lang = typeof window.currentLang === 'function'
      ? window.currentLang()
      : (localStorage.getItem('sportif-lang') || 'zh');

    const localizer = {
      bodyPart: window.getBodyPartName,
      equipment: window.getEquipmentName,
      target: window.getTargetMuscleName
    }[type];

    return typeof localizer === 'function' ? localizer(value, lang) : value;
  }

  /**
   * 应用筛选
   *
   * 搜索走 `exerciseDataset.matches()`：归一化 + 中英名/别名/部位/器械/目标肌群多字段 + 多词 AND。
   * 以前只 `exercise.name.toLowerCase().includes()`，中文输入必然 0 结果。
   */
  function applyFilters() {
    const dataset = window.exerciseDataset;

    filteredExercises = allExercises.filter((exercise) => {
      if (currentFilter.search && !dataset.matches(searchHaystack(exercise), currentFilter.search)) {
        return false;
      }

      if (currentFilter.value) {
        const field = {
          bodyPart: 'body_part',
          equipment: 'equipment',
          target: 'target',
        }[currentFilter.type];
        if (field && exercise[field] !== currentFilter.value) return false;
      }

      return true;
    });

    // 排序按**当前语言显示的名字**（中文按拼音、英文按字母），否则中文列表会按英文名乱序
    const locale = sortLocale();
    filteredExercises.sort((a, b) => displayName(a).localeCompare(displayName(b), locale));

    renderExercises();
  }

  /**
   * 渲染动作列表
   */
  function renderExercises() {
    elements.loadingState.style.display = 'none';
    elements.resultsHeader.style.display = 'flex';
    elements.resultCount.textContent = filteredExercises.length;

    if (filteredExercises.length === 0) {
      elements.exerciseGrid.style.display = 'none';
      elements.emptyState.style.display = 'block';
      return;
    }

    elements.exerciseGrid.style.display = 'grid';
    elements.emptyState.style.display = 'none';

    elements.exerciseGrid.innerHTML = filteredExercises.map(exercise =>
      renderExerciseCard(exercise)
    ).join('');

    // 添加卡片点击事件
    addCardClickEvents();
  }

  /**
   * 渲染单个动作卡片
   *
   * 主标题 = 中文名（没有中文名就显示英文，不伪造）；副标题 = 另一种语言的名字，
   * 这样"训练计划里的中文动作"和这里的卡片能对上。
   */
  function renderExerciseCard(exercise) {
    const gifUrl = window.exerciseDataset.getGifUrl(exercise);
    const bodyPartName = getDisplayName('bodyPart', exercise.body_part);
    const equipmentName = getDisplayName('equipment', exercise.equipment);
    const title = displayName(exercise);
    const subtitle = exercise.name_zh ? exercise.name : '';

    return `
      <div class="exercise-card panel reveal" data-exercise-id="${exercise.id}">
        <div class="exercise-card-image">
          <img src="${gifUrl}" alt="${exercise.name}" loading="lazy" />
        </div>
        <div class="exercise-card-content">
          <h3 class="exercise-card-title">${title}</h3>
          ${subtitle ? `<p class="exercise-card-subtitle">${subtitle}</p>` : ''}
          <div class="exercise-card-meta">
            <span class="exercise-badge">${bodyPartName}</span>
            <span class="exercise-badge secondary">${equipmentName}</span>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * 添加卡片点击事件
   */
  function addCardClickEvents() {
    elements.exerciseGrid.querySelectorAll('.exercise-card').forEach(card => {
      card.addEventListener('click', () => {
        const exerciseId = card.dataset.exerciseId;
        showExerciseDetail(exerciseId);
      });
    });
  }

  /**
   * 显示动作详情
   *
   * 详情（分步说明）不在首屏索引里，第一次点开时才拉 `exercises-detail.json`；
   * 所以这里先开卡片、再 await，说明区先给一句"加载中"。
   */
  async function showExerciseDetail(exerciseId) {
    const exercise = allExercises.find(e => e.id === exerciseId);
    if (!exercise) return;

    const gifUrl = window.exerciseDataset.getGifUrl(exercise);

    elements.modalGif.src = gifUrl;
    // 主标题与副标题：中文名优先，另一种语言退到副标题（没有中文名时副标题为空）
    elements.modalName.textContent = displayName(exercise);
    if (elements.modalNameEn) {
      elements.modalNameEn.textContent = exercise.name_zh ? exercise.name : '';
    }
    elements.modalBodyPart.textContent = getDisplayName('bodyPart', exercise.body_part);
    elements.modalTarget.textContent = getDisplayName('target', exercise.target);
    elements.modalEquipment.textContent = getDisplayName('equipment', exercise.equipment);

    elements.modalInstructions.innerHTML = `<li>${t('library_detail_loading')}</li>`;
    if (elements.modalNote) elements.modalNote.textContent = '';

    elements.exerciseModal.classList.add('active');
    document.body.style.overflow = 'hidden';

    await window.exerciseDataset.loadDetails();
    if (!elements.exerciseModal.classList.contains('active')) return; // 等待期间被关掉了

    const steps = window.exerciseDataset.getInstructionSteps(exercise);
    elements.modalInstructions.innerHTML = steps.length
      ? steps.map(step => `<li>${step}</li>`).join('')
      : `<li>${t('library_detail_unavailable')}</li>`;
    if (elements.modalNote && steps.length) {
      elements.modalNote.textContent = t('library_detail_lang_note');
    }
  }

  /**
   * 关闭模态框
   */
  function closeModal() {
    elements.exerciseModal.classList.remove('active');
    document.body.style.overflow = '';
  }

  // 当DOM加载完成后初始化
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
