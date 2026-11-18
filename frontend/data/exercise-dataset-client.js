/**
 * Exercise Dataset Client
 * 动作库数据访问模块。
 *
 * ⚠️ 数据分成两份（2026-10-17 拆的）：
 *   · `data/exercises-index.json`  —— 列表页要的字段（id/名称/部位/器械/目标/gif…），**302 KB**；
 *   · `data/exercises-detail.json` —— 分步说明，**只在打开动作详情时**才拉（712 KB）。
 * 原来是一个 17.5 MB 的 `exercises.json`（instructions + instruction_steps 就占 15 MB），
 * 每次进动作库都要把它整个读完 —— 首屏要等好几秒，看起来像"页面坏了"。
 *
 * 中文名来自 `data/exercise-names-zh.js`（人手维护的表，由 backend 的生成脚本产出）：
 * 高频动作有中文名，其余**不伪造**，界面按英文显示；搜索对不上的动作仍可用英文名/部位/器械命中。
 *
 * ⚠️ 所有路径都是**相对**的（`data/…` / `assets/…`）：Flask 把 frontend/ 当静态根，
 * 相对路径与原来的绝对路径等价，但换静态根目录（本地预览、子路径部署）也不会 404。
 */

class ExerciseDataset {
  constructor() {
    this.exercises = [];
    this.loaded = false;
    this.details = {};
    this.detailsLoaded = false;
    this.detailsPromise = null;
    this.categories = new Set();
    this.bodyParts = new Set();
    this.equipment = new Set();
  }

  /** 加载**列表索引**（不含长文本）。 */
  async load() {
    if (this.loaded) return;

    try {
      const response = await fetch('data/exercises-index.json');
      const data = await response.json();
      this.exercises = data;
      this.applyChineseNames();
      this.buildIndexes();
      this.loaded = true;
      console.log(`✅ Loaded ${this.exercises.length} exercises (index)`);
    } catch (error) {
      console.error('❌ Failed to load exercises:', error);
      throw error;
    }
  }

  /** 把中文名表贴到动作上（en 名精确匹配；表里没有的保持英文）。 */
  applyChineseNames() {
    const table = (typeof window !== 'undefined' && window.SPORTIF_EXERCISE_NAMES_ZH) || [];
    const byName = new Map();
    table.forEach((entry) => {
      if (entry && entry.en) byName.set(entry.en, entry);
    });

    this.exercises.forEach((exercise) => {
      const entry = byName.get(exercise.name);
      if (!entry) return;
      exercise.name_zh = entry.zh;
      exercise.aliases = entry.aliases || [];
    });

    this.withChineseName = this.exercises.filter((exercise) => exercise.name_zh).length;
    console.log(`✅ 中文名覆盖 ${this.withChineseName} / ${this.exercises.length}`);
  }

  /** 详情（分步说明）：第一次打开动作卡片时才拉，之后走内存缓存。 */
  async loadDetails() {
    if (this.detailsLoaded) return this.details;
    if (this.detailsPromise) return this.detailsPromise;

    this.detailsPromise = fetch('data/exercises-detail.json')
      .then((response) => response.json())
      .then((data) => {
        this.details = data;
        this.detailsLoaded = true;
        return this.details;
      })
      .catch((error) => {
        console.error('❌ Failed to load exercise details:', error);
        this.detailsPromise = null;
        return {};
      });

    return this.detailsPromise;
  }

  /** 空闲时预取详情：用户点开第一张卡片时就不用再等。 */
  prefetchDetails() {
    if (this.detailsLoaded || this.detailsPromise) return;
    const start = () => { this.loadDetails(); };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(start, { timeout: 4000 });
    } else {
      window.setTimeout(start, 2500);
    }
  }

  /** 构建索引 */
  buildIndexes() {
    this.exercises.forEach((ex) => {
      if (ex.category) this.categories.add(ex.category);
      if (ex.body_part) this.bodyParts.add(ex.body_part);
      if (ex.equipment) this.equipment.add(ex.equipment);
    });
  }

  /** 获取所有动作 */
  getAll() {
    return this.exercises;
  }

  /** 根据ID获取动作 */
  getById(id) {
    return this.exercises.find((ex) => ex.id === id);
  }

  /** 归一化搜索词：小写、去标点与多余空白（"45°" 与 "45" 视为同一个词）。 */
  static normalize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[°'"’`]/g, '')
      .replace(/[（）()【】\[\]·,，。.;；:：/\\|_\-–—+]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** 该动作的可搜索文本（中文名 / 英文名 / 别名）。部位与器械由调用方补。 */
  searchText(exercise) {
    const parts = [exercise.name, exercise.name_zh, ...(exercise.aliases || [])];
    return ExerciseDataset.normalize(parts.filter(Boolean).join(' '));
  }

  /**
   * 多词 AND 匹配：查询词按空白切开，每个词都要在 haystack 里出现。
   *
   * ⚠️ **英文词必须按单词边界匹配**，不能直接 `includes`：`run` 会命中
   * "band bicycle **cr**un**ch**"（跑步因此拿了卷腹的 gif，页面看起来就像假数据）；
   * `row` 会命中的就更多了。中文没有词边界，仍是 `includes`（"卧推" 必须能命中"杠铃卧推"）。
   */
  matches(haystack, query) {
    const normalizedQuery = ExerciseDataset.normalize(query);
    if (!normalizedQuery) return true;
    const hay = ExerciseDataset.normalize(haystack);
    return normalizedQuery.split(' ').every((token) => {
      if (/[\u4e00-\u9fff]/.test(token)) return hay.includes(token);
      return ExerciseDataset.wordPattern(token).test(hay);
    });
  }

  /** 英文词的边界匹配：前后不能紧邻字母/数字（`bench` 命中 "bench press"，`run` 不命中 "crunch"）。 */
  static wordPattern(token) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9])${escaped}(?=[^a-z0-9]|$)`, 'i');
  }

  /**
   * 按名称搜索（兼容老调用：training-active 用英文名反查 gif）。
   *
   * 现在同时匹配中文名与别名；结果按"名字贴合度"排序：**完全同名 → 前缀 → 其余**。
   * ⚠️ 这个排序不是美化：训练页取 `results[0]` 的动作图，`跑步` 查到 "run" 之后
   * 如果第一条是 "medicine ball chest push with run release"，页面就会显示一张
   * 跟跑步毫无关系的图 —— 用户看到的就是"假数据"。
   */
  searchByName(query, lang = 'zh') {
    if (!query) return [];
    const target = ExerciseDataset.normalize(query);
    return this.exercises
      .filter((exercise) => this.matches(this.searchText(exercise), query))
      .map((exercise) => {
        const name = ExerciseDataset.normalize(exercise.name);
        const zh = ExerciseDataset.normalize(exercise.name_zh || '');
        let rank = 2;
        if (name === target || zh === target) rank = 0;
        else if (name.startsWith(target) || zh.startsWith(target)) rank = 1;
        return { exercise, rank };
      })
      .sort((a, b) => a.rank - b.rank)
      .map((row) => row.exercise);
  }

  /** 按分类筛选 */
  filterByCategory(category) {
    if (!category) return this.exercises;
    return this.exercises.filter((ex) => ex.category === category);
  }

  /** 按身体部位筛选 */
  filterByBodyPart(bodyPart) {
    if (!bodyPart) return this.exercises;
    return this.exercises.filter((ex) => ex.body_part === bodyPart);
  }

  /** 按器械筛选 */
  filterByEquipment(equipment) {
    if (!equipment) return this.exercises;
    return this.exercises.filter((ex) => ex.equipment === equipment);
  }

  /** 按目标肌群筛选 */
  filterByTarget(target) {
    if (!target) return this.exercises;
    return this.exercises.filter((ex) => ex.target === target);
  }

  /** 高级搜索（多条件 + 多词） */
  advancedSearch(filters) {
    let results = this.exercises;

    if (filters.category) results = results.filter((ex) => ex.category === filters.category);
    if (filters.bodyPart) results = results.filter((ex) => ex.body_part === filters.bodyPart);
    if (filters.equipment) results = results.filter((ex) => ex.equipment === filters.equipment);
    if (filters.target) results = results.filter((ex) => ex.target === filters.target);

    if (filters.query) {
      results = results.filter((ex) => this.matches(this.searchText(ex), filters.query));
    }

    return results;
  }

  /** 获取所有分类 */
  getCategories() {
    return Array.from(this.categories).sort();
  }

  /** 获取所有身体部位 */
  getBodyParts() {
    return Array.from(this.bodyParts).sort();
  }

  /** 获取所有器械类型 */
  getEquipment() {
    return Array.from(this.equipment).sort();
  }

  /** 获取动作的GIF URL（相对路径：换静态根目录也能用） */
  getGifUrl(exercise) {
    if (!exercise) return '';
    return exercise.gif_url ? `assets/exercises/${exercise.gif_url.split('/').pop()}` : '';
  }

  /** 获取动作的图片URL（相对路径） */
  getImageUrl(exercise) {
    if (!exercise) return '';
    return exercise.image ? `assets/exercises/${exercise.image.split('/').pop()}` : '';
  }

  /** 动作说明全文（来自详情缓存；未加载时返回空串，调用方应先 await loadDetails()） */
  getInstructions(exercise, lang = 'en') {
    const steps = this.getInstructionSteps(exercise);
    return steps.join(' ');
  }

  /** 动作分步说明（英文；数据集只有英文） */
  getInstructionSteps(exercise, lang = 'en') {
    if (!exercise) return [];
    const detail = this.details[exercise.id];
    if (!detail || !Array.isArray(detail.steps)) return [];
    return detail.steps;
  }

  /** 获取随机动作 */
  getRandom(count = 1) {
    const shuffled = [...this.exercises].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, count);
  }

  /** 根据肌群推荐动作 */
  recommendByMuscleGroup(muscleGroup, limit = 5) {
    const filtered = this.exercises.filter((ex) =>
      ex.target === muscleGroup ||
      (ex.secondary_muscles && ex.secondary_muscles.includes(muscleGroup)));
    return filtered.slice(0, limit);
  }
}

// 创建全局实例
const exerciseDataset = new ExerciseDataset();

// 挂载到window对象
if (typeof window !== 'undefined') {
  window.exerciseDataset = exerciseDataset;
}

// 自动加载（首屏只要 302 KB 的索引；详情等用户真的点开再说）
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', async () => {
    try {
      await exerciseDataset.load();
      exerciseDataset.prefetchDetails();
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
