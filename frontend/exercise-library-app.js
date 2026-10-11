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
        <div style="font-size: 3rem; margin-bottom: 1rem;">❌</div>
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

        if (isSearchActive) {
          applyFilters();
        }
      });
    });

    // 关闭模态框
    elements.closeModal.addEventListener('click', closeModal);
    elements.exerciseModal.querySelector('.gene-modal-overlay').addEventListener('click', closeModal);

    // 语言切换
    document.addEventListener('languageChanged', () => {
      renderFilterOptions();
      if (isSearchActive) {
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
      showRecommendedExercises();
      return;
    }

    currentFilter.search = searchTerm.toLowerCase();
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
      const exercises = allExercises
        .filter(e => e.body_part === part)
        .slice(0, 3); // 每个部位取3个
      console.log(`Found ${exercises.length} exercises for ${part}`);
      recommended.push(...exercises);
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

        if (isSearchActive || currentFilter.value) {
          isSearchActive = true;
          applyFilters();
        }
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
   */
  function applyFilters() {
    // 筛选
    filteredExercises = allExercises.filter(exercise => {
      // 搜索词筛选
      if (currentFilter.search) {
        const searchLower = currentFilter.search;
        const nameLower = exercise.name.toLowerCase();
        if (!nameLower.includes(searchLower)) {
          return false;
        }
      }

      // 分类筛选
      if (currentFilter.value) {
        if (currentFilter.type === 'bodyPart' && exercise.body_part !== currentFilter.value) {
          return false;
        }
        if (currentFilter.type === 'equipment' && exercise.equipment !== currentFilter.value) {
          return false;
        }
        if (currentFilter.type === 'target' && exercise.target !== currentFilter.value) {
          return false;
        }
      }

      return true;
    });

    // 排序 - 按名称
    filteredExercises.sort((a, b) => a.name.localeCompare(b.name));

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
   */
  function renderExerciseCard(exercise) {
    const gifUrl = window.exerciseDataset.getGifUrl(exercise);
    const bodyPartName = getDisplayName('bodyPart', exercise.body_part);
    const equipmentName = getDisplayName('equipment', exercise.equipment);

    return `
      <div class="exercise-card panel reveal" data-exercise-id="${exercise.id}">
        <div class="exercise-card-image">
          <img src="${gifUrl}" alt="${exercise.name}" loading="lazy" />
        </div>
        <div class="exercise-card-content">
          <h3 class="exercise-card-title">${exercise.name}</h3>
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
   */
  function showExerciseDetail(exerciseId) {
    const exercise = allExercises.find(e => e.id === exerciseId);
    if (!exercise) return;

    const gifUrl = window.exerciseDataset.getGifUrl(exercise);
    const instructions = window.exerciseDataset.getInstructions(exercise);

    elements.modalGif.src = gifUrl;
    elements.modalName.textContent = exercise.name;
    elements.modalBodyPart.textContent = getDisplayName('bodyPart', exercise.body_part);
    elements.modalTarget.textContent = getDisplayName('target', exercise.target);
    elements.modalEquipment.textContent = getDisplayName('equipment', exercise.equipment);

    // 处理说明 - 可能是字符串或数组
    let instructionSteps = [];
    if (typeof instructions === 'string') {
      instructionSteps = [instructions];
    } else if (Array.isArray(instructions)) {
      instructionSteps = instructions;
    }

    elements.modalInstructions.innerHTML = instructionSteps.map(step =>
      `<li>${step}</li>`
    ).join('');

    elements.exerciseModal.classList.add('active');
    document.body.style.overflow = 'hidden';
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
