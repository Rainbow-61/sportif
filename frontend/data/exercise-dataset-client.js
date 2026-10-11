/**
 * Exercise Dataset Client
 * 动作库数据访问模块
 */

class ExerciseDataset {
  constructor() {
    this.exercises = [];
    this.loaded = false;
    this.categories = new Set();
    this.bodyParts = new Set();
    this.equipment = new Set();
  }

  /**
   * 加载动作数据
   */
  async load() {
    if (this.loaded) return;

    try {
      const response = await fetch('/data/exercises.json');
      const data = await response.json();
      this.exercises = data;
      this.loaded = true;

      // 构建索引
      this.buildIndexes();
      console.log(`✅ Loaded ${this.exercises.length} exercises`);
    } catch (error) {
      console.error('❌ Failed to load exercises:', error);
      throw error;
    }
  }

  /**
   * 构建索引
   */
  buildIndexes() {
    this.exercises.forEach(ex => {
      if (ex.category) this.categories.add(ex.category);
      if (ex.body_part) this.bodyParts.add(ex.body_part);
      if (ex.equipment) this.equipment.add(ex.equipment);
    });
  }

  /**
   * 获取所有动作
   */
  getAll() {
    return this.exercises;
  }

  /**
   * 根据ID获取动作
   */
  getById(id) {
    return this.exercises.find(ex => ex.id === id);
  }

  /**
   * 根据名称搜索（支持中英文）
   */
  searchByName(query, lang = 'zh') {
    if (!query) return [];

    const lowerQuery = query.toLowerCase();

    return this.exercises.filter(ex => {
      const name = ex.name.toLowerCase();
      const hasInstructions = ex.instructions && ex.instructions[lang];
      const instructions = hasInstructions ? ex.instructions[lang].toLowerCase() : '';

      return name.includes(lowerQuery) || instructions.includes(lowerQuery);
    });
  }

  /**
   * 按分类筛选
   */
  filterByCategory(category) {
    if (!category) return this.exercises;
    return this.exercises.filter(ex => ex.category === category);
  }

  /**
   * 按身体部位筛选
   */
  filterByBodyPart(bodyPart) {
    if (!bodyPart) return this.exercises;
    return this.exercises.filter(ex => ex.body_part === bodyPart);
  }

  /**
   * 按器械筛选
   */
  filterByEquipment(equipment) {
    if (!equipment) return this.exercises;
    return this.exercises.filter(ex => ex.equipment === equipment);
  }

  /**
   * 按目标肌群筛选
   */
  filterByTarget(target) {
    if (!target) return this.exercises;
    return this.exercises.filter(ex => ex.target === target);
  }

  /**
   * 高级搜索（支持多条件）
   */
  advancedSearch(filters) {
    let results = this.exercises;

    if (filters.category) {
      results = results.filter(ex => ex.category === filters.category);
    }

    if (filters.bodyPart) {
      results = results.filter(ex => ex.body_part === filters.bodyPart);
    }

    if (filters.equipment) {
      results = results.filter(ex => ex.equipment === filters.equipment);
    }

    if (filters.target) {
      results = results.filter(ex => ex.target === filters.target);
    }

    if (filters.query) {
      const lowerQuery = filters.query.toLowerCase();
      results = results.filter(ex => {
        const name = ex.name.toLowerCase();
        const lang = filters.lang || 'zh';
        const hasInstructions = ex.instructions && ex.instructions[lang];
        const instructions = hasInstructions ? ex.instructions[lang].toLowerCase() : '';
        return name.includes(lowerQuery) || instructions.includes(lowerQuery);
      });
    }

    return results;
  }

  /**
   * 获取所有分类
   */
  getCategories() {
    return Array.from(this.categories).sort();
  }

  /**
   * 获取所有身体部位
   */
  getBodyParts() {
    return Array.from(this.bodyParts).sort();
  }

  /**
   * 获取所有器械类型
   */
  getEquipment() {
    return Array.from(this.equipment).sort();
  }

  /**
   * 获取动作的GIF URL
   */
  getGifUrl(exercise) {
    if (!exercise) return '';
    return exercise.gif_url ? `/assets/exercises/${exercise.gif_url.split('/').pop()}` : '';
  }

  /**
   * 获取动作的图片URL
   */
  getImageUrl(exercise) {
    if (!exercise) return '';
    return exercise.image ? `/assets/exercises/${exercise.image.split('/').pop()}` : '';
  }

  /**
   * 获取动作说明（指定语言）
   */
  getInstructions(exercise, lang = 'zh') {
    if (!exercise || !exercise.instructions) return '';
    return exercise.instructions[lang] || exercise.instructions['en'] || '';
  }

  /**
   * 获取动作步骤（指定语言）
   */
  getInstructionSteps(exercise, lang = 'zh') {
    if (!exercise || !exercise.instruction_steps) return [];
    return exercise.instruction_steps[lang] || exercise.instruction_steps['en'] || [];
  }

  /**
   * 获取随机动作
   */
  getRandom(count = 1) {
    const shuffled = [...this.exercises].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, count);
  }

  /**
   * 根据肌群推荐动作
   */
  recommendByMuscleGroup(muscleGroup, limit = 5) {
    const filtered = this.exercises.filter(ex =>
      ex.target === muscleGroup ||
      (ex.secondary_muscles && ex.secondary_muscles.includes(muscleGroup))
    );

    return filtered.slice(0, limit);
  }
}

// 创建全局实例
const exerciseDataset = new ExerciseDataset();

// 挂载到window对象
if (typeof window !== 'undefined') {
  window.exerciseDataset = exerciseDataset;
}

// 自动加载
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', async () => {
    try {
      await exerciseDataset.load();
      console.log('✅ Exercise dataset auto-loaded');
    } catch (error) {
      console.error('Failed to initialize exercise dataset:', error);
    }
  });
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ExerciseDataset;
}
