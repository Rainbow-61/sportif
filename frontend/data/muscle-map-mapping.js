/**
 * MuscleMap 适配层（纯数据 + 纯函数，无 DOM、无 window）。
 *
 * 这一层解决三件在库里不存在的事：
 *   1. 命名翻译：Sportif 后端肌群（中文名/英文名/旧 slug）→ MuscleMap 的 21 个 MuscleGroup 枚举。
 *   2. 数值来源：把训练历史 / 身体地图 API 转成 MuscleMap 需要的 `values = { GROUP: { score } }`。
 *   3. 基因关联：把基因报告 findings 关联到肌肉群（面板 28 位点里的相关基因）。
 *
 * 只依赖 `@musclemap/core` 的类型约定，不 import 任何运行时，方便 `node --test` 直接跑。
 *
 * ⚠️ MUSCLE_GENES 是"解剖学相关性"的人工映射（沿用首页 homepage-map.js 的既有基因标签，
 *    并收窄到 gene_panel_v3.json 里的 28 个位点），只用于展示"这个部位和哪些基因有关"，
 *    不是临床结论。真正决定训练参数的永远是后端规则引擎。
 */

/** MuscleMap 的 21 个肌群枚举（与 @musclemap/core 的 MuscleGroup 一致）。 */
export const MUSCLE_GROUPS = [
  'CHEST',
  'BACK_UPPER',
  'BACK_LOWER',
  'TRAPEZIUS',
  'RHOMBOIDS',
  'LATS',
  'SHOULDERS_FRONT',
  'SHOULDERS_SIDE',
  'SHOULDERS_REAR',
  'BICEPS',
  'TRICEPS',
  'FOREARMS',
  'CORE',
  'OBLIQUES',
  'GLUTES',
  'QUADS',
  'HAMSTRINGS',
  'CALVES',
  'HIP_FLEXORS',
  'ADDUCTORS',
  'ABDUCTORS',
];

/** 卡片展示用的中英文标签（库本身只提供英文枚举，标签由宿主应用负责）。 */
export const MUSCLE_LABELS = {
  CHEST: { zh: '胸大肌', en: 'Chest' },
  BACK_UPPER: { zh: '上背', en: 'Upper back' },
  BACK_LOWER: { zh: '下背 / 竖脊肌', en: 'Lower back' },
  TRAPEZIUS: { zh: '斜方肌', en: 'Trapezius' },
  RHOMBOIDS: { zh: '菱形肌', en: 'Rhomboids' },
  LATS: { zh: '背阔肌', en: 'Lats' },
  SHOULDERS_FRONT: { zh: '三角肌前束', en: 'Front delts' },
  SHOULDERS_SIDE: { zh: '三角肌中束', en: 'Side delts' },
  SHOULDERS_REAR: { zh: '三角肌后束', en: 'Rear delts' },
  BICEPS: { zh: '肱二头肌', en: 'Biceps' },
  TRICEPS: { zh: '肱三头肌', en: 'Triceps' },
  FOREARMS: { zh: '前臂', en: 'Forearms' },
  CORE: { zh: '腹直肌 / 核心', en: 'Core' },
  OBLIQUES: { zh: '腹斜肌', en: 'Obliques' },
  GLUTES: { zh: '臀肌', en: 'Glutes' },
  QUADS: { zh: '股四头肌', en: 'Quadriceps' },
  HAMSTRINGS: { zh: '腘绳肌', en: 'Hamstrings' },
  CALVES: { zh: '小腿', en: 'Calves' },
  HIP_FLEXORS: { zh: '髋屈肌', en: 'Hip flexors' },
  ADDUCTORS: { zh: '内收肌', en: 'Adductors' },
  ABDUCTORS: { zh: '外展肌', en: 'Abductors' },
};

/**
 * Sportif 肌群 → MuscleMap 枚举（一对多）。
 *
 * 键同时接受后端 `MuscleGroup.name`（中文）、`name_en`（英文）和旧前端 slug，
 * 因为这三套命名在项目里同时存在（见 body_map_service / body-map-repository.js）。
 * 关节类肌群（手腕/肘/膝/踝）与"心肺"在 MuscleMap 里没有对应表面，显式忽略。
 */
export const SPORTIF_MUSCLE_ALIASES = {
  // 中文（后端 MuscleGroup.name）
  胸: ['CHEST'],
  背: ['LATS', 'BACK_UPPER', 'RHOMBOIDS', 'BACK_LOWER'],
  肩: ['SHOULDERS_FRONT', 'SHOULDERS_SIDE', 'SHOULDERS_REAR'],
  肱二头肌: ['BICEPS'],
  肱三头肌: ['TRICEPS'],
  前臂: ['FOREARMS'],
  腹肌: ['CORE', 'OBLIQUES'],
  腰背: ['BACK_LOWER'],
  腿部: ['QUADS', 'HAMSTRINGS', 'GLUTES', 'CALVES'],
  股四头肌: ['QUADS'],
  腘绳肌: ['HAMSTRINGS'],
  小腿: ['CALVES'],
  臀部: ['GLUTES'],
  斜方肌: ['TRAPEZIUS'],
  菱形肌: ['RHOMBOIDS'],
  上背: ['BACK_UPPER'],
  腹斜肌: ['OBLIQUES'],
  内收肌: ['ADDUCTORS'],
  外展肌: ['ABDUCTORS'],
  髋屈肌: ['HIP_FLEXORS'],

  // 英文（后端 MuscleGroup.name_en）
  chest: ['CHEST'],
  back: ['LATS', 'BACK_UPPER', 'RHOMBOIDS', 'BACK_LOWER'],
  shoulders: ['SHOULDERS_FRONT', 'SHOULDERS_SIDE', 'SHOULDERS_REAR'],
  biceps: ['BICEPS'],
  triceps: ['TRICEPS'],
  forearms: ['FOREARMS'],
  abs: ['CORE', 'OBLIQUES'],
  core: ['CORE', 'OBLIQUES'],
  'lower back': ['BACK_LOWER'],
  'lower-back': ['BACK_LOWER'],
  lower_back: ['BACK_LOWER'],
  legs: ['QUADS', 'HAMSTRINGS', 'GLUTES', 'CALVES'],
  quadriceps: ['QUADS'],
  quads: ['QUADS'],
  hamstrings: ['HAMSTRINGS'],
  calves: ['CALVES'],
  glutes: ['GLUTES'],
  traps: ['TRAPEZIUS'],
  trapezius: ['TRAPEZIUS'],
  lats: ['LATS'],
  rhomboids: ['RHOMBOIDS'],
  'upper back': ['BACK_UPPER'],
  obliques: ['OBLIQUES'],
  adductors: ['ADDUCTORS'],
  abductors: ['ABDUCTORS'],
  'hip flexors': ['HIP_FLEXORS'],
  hipflexors: ['HIP_FLEXORS'],

  // 明确没有对应表面：关节与心肺（需求 3：本期不在地图上呈现韧带/关节）
  wrists: [],
  elbows: [],
  knees: [],
  ankles: [],
  手腕: [],
  肘: [],
  膝: [],
  踝: [],
  心肺: [],
  cardio: [],
};

/**
 * 动作（后端动作库的中文名）→ MuscleMap 肌群。
 *
 * 数据来源：`backend/migrations.py` 的动作库种子（primary/secondary 肌群），
 * 这里翻译成 MuscleMap 枚举，并补上训练计划模板/规则引擎里会出现的别名
 * （例如 exercise_aliases.py 的「腿举」）。
 */
export const EXERCISE_MUSCLE_MAP = {
  卧推: { primary: ['CHEST'], secondary: ['TRICEPS', 'SHOULDERS_FRONT'] },
  俯卧撑: { primary: ['CHEST'], secondary: ['TRICEPS', 'SHOULDERS_FRONT'] },
  哑铃卧推: { primary: ['CHEST'], secondary: ['TRICEPS'] },
  上斜卧推: { primary: ['CHEST', 'SHOULDERS_FRONT'], secondary: ['TRICEPS'] },
  窄握卧推: { primary: ['TRICEPS', 'CHEST'], secondary: ['SHOULDERS_FRONT'] },
  飞鸟: { primary: ['CHEST'], secondary: ['SHOULDERS_FRONT'] },
  夹胸: { primary: ['CHEST'], secondary: ['SHOULDERS_FRONT'] },

  引体向上: { primary: ['LATS', 'BACK_UPPER'], secondary: ['BICEPS', 'FOREARMS'] },
  划船: { primary: ['BACK_UPPER', 'RHOMBOIDS', 'LATS'], secondary: ['BICEPS', 'BACK_LOWER'] },
  杠铃划船: { primary: ['BACK_UPPER', 'RHOMBOIDS'], secondary: ['BICEPS', 'BACK_LOWER'] },
  坐姿划船: { primary: ['BACK_UPPER', 'RHOMBOIDS'], secondary: ['BICEPS'] },
  杠铃硬拉: { primary: ['BACK_LOWER', 'GLUTES', 'HAMSTRINGS'], secondary: ['LATS', 'TRAPEZIUS', 'QUADS'] },
  硬拉: { primary: ['BACK_LOWER', 'GLUTES', 'HAMSTRINGS'], secondary: ['LATS', 'TRAPEZIUS'] },
  罗马尼亚硬拉: { primary: ['HAMSTRINGS', 'GLUTES'], secondary: ['BACK_LOWER'] },
  高位下拉: { primary: ['LATS'], secondary: ['BICEPS', 'BACK_UPPER'] },
  坐姿下拉: { primary: ['LATS'], secondary: ['BICEPS'] },
  面拉: { primary: ['SHOULDERS_REAR', 'TRAPEZIUS'], secondary: ['RHOMBOIDS'] },

  侧平举: { primary: ['SHOULDERS_SIDE'], secondary: [] },
  推举: { primary: ['SHOULDERS_FRONT', 'SHOULDERS_SIDE'], secondary: ['TRICEPS'] },
  哑铃推举: { primary: ['SHOULDERS_FRONT', 'SHOULDERS_SIDE'], secondary: ['TRICEPS'] },
  哑铃推肩: { primary: ['SHOULDERS_FRONT'], secondary: ['TRICEPS'] },
  前平举: { primary: ['SHOULDERS_FRONT'], secondary: [] },
  直立划船: { primary: ['SHOULDERS_SIDE', 'TRAPEZIUS'], secondary: ['BICEPS'] },
  耸肩: { primary: ['TRAPEZIUS'], secondary: [] },

  弯举: { primary: ['BICEPS'], secondary: ['FOREARMS'] },
  哑铃弯举: { primary: ['BICEPS'], secondary: ['FOREARMS'] },
  锤式弯举: { primary: ['BICEPS', 'FOREARMS'], secondary: [] },
  三头肌下拉: { primary: ['TRICEPS'], secondary: [] },
  绳索下压: { primary: ['TRICEPS'], secondary: [] },
  臂屈伸: { primary: ['TRICEPS'], secondary: ['CHEST'] },
  颈后臂屈伸: { primary: ['TRICEPS'], secondary: [] },

  仰卧起坐: { primary: ['CORE'], secondary: ['HIP_FLEXORS'] },
  卷腹: { primary: ['CORE'], secondary: [] },
  平板支撑: { primary: ['CORE'], secondary: ['BACK_LOWER', 'SHOULDERS_FRONT'] },
  侧平板: { primary: ['OBLIQUES', 'CORE'], secondary: [] },
  悬垂举腿: { primary: ['CORE'], secondary: ['HIP_FLEXORS', 'FOREARMS'] },
  俄罗斯转体: { primary: ['OBLIQUES'], secondary: ['CORE'] },
  死虫: { primary: ['CORE'], secondary: ['HIP_FLEXORS'] },
  山地跑: { primary: ['CORE'], secondary: ['SHOULDERS_FRONT'] },

  深蹲: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS', 'CORE'] },
  前蹲: { primary: ['QUADS', 'GLUTES'], secondary: ['CORE'] },
  腿举: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS'] },
  腿部下压: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS'] },
  腿屈伸: { primary: ['QUADS'], secondary: [] },
  腿部屈伸: { primary: ['QUADS'], secondary: [] },
  腿弯举: { primary: ['HAMSTRINGS'], secondary: ['CALVES'] },
  腿部弯举: { primary: ['HAMSTRINGS'], secondary: ['CALVES'] },
  跨步蹲: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS'] },
  箭步蹲: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS'] },
  保加利亚深蹲: { primary: ['QUADS', 'GLUTES'], secondary: ['HAMSTRINGS'] },
  提踵: { primary: ['CALVES'], secondary: [] },

  跑步: { primary: ['QUADS', 'CALVES'], secondary: ['HAMSTRINGS', 'GLUTES', 'CORE'] },
  骑行: { primary: ['QUADS'], secondary: ['CALVES', 'GLUTES'] },
  跳绳: { primary: ['CALVES'], secondary: ['QUADS'] },

  // 规则引擎的「支持肌群训练」（safety_rules.py 的 add_support_exercises，会被追加进
  // 会话动作列表）。不写进来会出两个问题：
  //   ① 训练计划页的「目标部位」少一块（这些名字认不出 → 被跳过）；
  //   ② 「股二头肌弯举」会被**子串匹配**到「弯举」而算成肱二头肌（股二头肌 = 腘绳肌）。
  // 精确键优先于子串匹配，所以这里写全名就能纠正它。
  臀中肌激活: { primary: ['GLUTES', 'ABDUCTORS'], secondary: [] },
  股二头肌弯举: { primary: ['HAMSTRINGS'], secondary: [] },
  肩袖肌群训练: { primary: ['SHOULDERS_REAR'], secondary: ['RHOMBOIDS'] },
};

/**
 * 肌肉群 → 相关基因（**只收骨骼肌相关**）。
 *
 * ⚠️ 2026-10-11 收窄：原先还挂着胶原/软骨/骨关节类基因（COL12A1 / COL5A1 / GDF5 / MMP3）
 * 与心肌基因 MYBPC3，问题有两个：
 *   ① **部位对不上**：结缔组织遍布全身 —— COL12A1 一个基因就关联 14 个肌群，
 *      只要它带 `injury_alert`，21 个肌群里有 16 个被标成"风险"，地图变成一大片斜纹；
 *   ② **范畴错误**：MYBPC3 是**心肌**肌球蛋白结合蛋白，标在**胸大肌**（骨骼肌）上没有依据。
 * 结缔组织/关节风险属于基因档案页（`genes.html`）的内容，不该由"肌肉地图"承担。
 *
 * 留下的两个都是骨骼肌表型基因：ACTN3（快肌纤维 / 爆发力）、AMPD1（耐力代谢 / 恢复）。
 * 代价：BACK_UPPER / BACK_LOWER / TRAPEZIUS / RHOMBOIDS / FOREARMS /
 * HIP_FLEXORS / ADDUCTORS / ABDUCTORS 这 8 个肌群暂时没有相关基因，
 * 悬停卡片会显示"暂无关联基因"（不伪造映射）。
 *
 * ℹ️ 注意这两个基因**不会**触发"风险"标记：它们的类别是 power / endurance，
 * 不含 `injury_alert`，也都不在 `RISK_CATEGORIES` 里 —— 面板里的风险类基因全是结缔组织类。
 * 所以地图上的空间提示改由**不适反馈**承担（见 `body-map-musclemap.js` 的 HATCH_*）。
 */
export const MUSCLE_GENES = {
  CHEST: ['ACTN3'],
  BACK_UPPER: [],
  BACK_LOWER: [],
  TRAPEZIUS: [],
  RHOMBOIDS: [],
  LATS: ['ACTN3'],
  SHOULDERS_FRONT: ['ACTN3'],
  SHOULDERS_SIDE: ['ACTN3'],
  SHOULDERS_REAR: ['ACTN3'],
  BICEPS: ['ACTN3'],
  TRICEPS: ['ACTN3'],
  FOREARMS: [],
  CORE: ['ACTN3', 'AMPD1'],
  OBLIQUES: ['ACTN3', 'AMPD1'],
  GLUTES: ['ACTN3'],
  QUADS: ['ACTN3'],
  HAMSTRINGS: ['AMPD1'],
  CALVES: ['AMPD1'],
  HIP_FLEXORS: [],
  ADDUCTORS: [],
  ABDUCTORS: [],
};

/** 后端会拒绝解读 / 判定失败的位点状态：不参与"基因相关性"展示。 */
export const BLOCKED_FINDING_STATUSES = ['panel_mismatch', 'error', 'not_called'];

/** 这些类别的命中要在地图上给出"需要留意"的提示。 */
export const RISK_CATEGORIES = ['injury_risk', 'cardiac_risk'];

/** 默认统计窗口与半衰期（天）。 */
export const DEFAULT_WINDOW_DAYS = 28;
export const DEFAULT_HALF_LIFE_DAYS = 14;

/** 归一化命名：去空白、去分隔符、转小写。 */
export function normalizeKey(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

const ALIAS_INDEX = (() => {
  const index = {};
  Object.keys(SPORTIF_MUSCLE_ALIASES).forEach((key) => {
    index[normalizeKey(key)] = SPORTIF_MUSCLE_ALIASES[key];
  });
  return index;
})();

const EXERCISE_INDEX = (() => {
  const index = {};
  Object.keys(EXERCISE_MUSCLE_MAP).forEach((key) => {
    index[normalizeKey(key)] = key;
  });
  return index;
})();

/** Sportif 肌群名/旧 slug → MuscleMap 肌群数组（未知返回空数组）。 */
export function muscleGroupsForSportifMuscle(name) {
  const groups = ALIAS_INDEX[normalizeKey(name)];
  return groups ? groups.slice() : [];
}

/**
 * 动作名 → { primary, secondary }（MuscleMap 肌群）。
 * 先精确匹配，再按"表里键是该名称的子串"做最长匹配（覆盖「杠铃卧推」这类前缀写法）。
 */
export function muscleGroupsForExercise(name) {
  const normalized = normalizeKey(name);
  if (!normalized) return { primary: [], secondary: [] };

  let matched = EXERCISE_INDEX[normalized];
  if (!matched) {
    let bestLength = 0;
    Object.keys(EXERCISE_INDEX).forEach((key) => {
      if (key.length > bestLength && normalized.includes(key)) {
        bestLength = key.length;
        matched = EXERCISE_INDEX[key];
      }
    });
  }

  if (!matched) return { primary: [], secondary: [] };
  const entry = EXERCISE_MUSCLE_MAP[matched];
  return { primary: entry.primary.slice(), secondary: entry.secondary.slice() };
}

/** findings 可能是 JSON 字符串（后端 JSON 列会双重编码），统一解析成数组。 */
export function parseFindings(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      return parseFindings(JSON.parse(raw));
    } catch (error) {
      return [];
    }
  }
  if (typeof raw === 'object' && Array.isArray(raw.findings)) {
    return raw.findings;
  }
  return [];
}

/** 该 finding 是否可以参与展示（质量门控与后端一致）。 */
export function findingIsUsable(finding) {
  if (!finding || !finding.gene) return false;
  if (BLOCKED_FINDING_STATUSES.includes(finding.status)) return false;
  if (finding.effect_applies === false) return false;
  return true;
}

/** findings → { GENE: finding }（同一基因多位点时保留第一个可用项）。 */
export function buildGeneIndex(findings) {
  const list = parseFindings(findings);
  const index = {};
  list.forEach((finding) => {
    const gene = finding && finding.gene ? String(finding.gene).toUpperCase() : null;
    if (!gene || index[gene]) return;
    index[gene] = finding;
  });
  return index;
}

/** 单个基因的展示信息（无数据时也返回一条，便于卡片列出"相关基因但未检测"）。 */
export function geneInsightFor(gene, geneIndex) {
  const finding = geneIndex ? geneIndex[gene] : null;
  if (!finding) {
    return { gene, hasData: false, risk: false };
  }
  const usable = findingIsUsable(finding);
  const category = finding.category || null;
  return {
    gene,
    hasData: usable,
    rsid: finding.rsid || null,
    genotype: finding.display_genotype || finding.user_genotype || null,
    applies: finding.effect_applies !== false,
    status: finding.status || null,
    category,
    summary: finding.phenotype_conclusion || finding.interpretation || null,
    trainingImpact: finding.training_impact || null,
    risk: usable && (finding.injury_alert === true || RISK_CATEGORIES.includes(category)),
  };
}

/** 某个肌肉群的相关基因列表（含用户结果）。 */
export function geneInsightsForGroup(group, geneIndex) {
  const genes = MUSCLE_GENES[group] || [];
  return genes.map((gene) => geneInsightFor(gene, geneIndex));
}

/** 某个肌肉群是否因基因需要留意（用于地图描边提示）。 */
export function groupHasGeneticRisk(group, geneIndex) {
  return geneInsightsForGroup(group, geneIndex).some((insight) => insight.risk);
}

function daysBetween(a, b) {
  return (a.getTime() - b.getTime()) / 86400000;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function round(value, digits = 0) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clampScore(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * 从训练历史计算每个 MuscleMap 肌群的负荷分（0-100，越小越"没练到"）。
 *
 * 规则（确定性、可测试）：
 *   - 只统计窗口内（默认 28 天）的会话，按半衰期 14 天做指数衰减，越近权重越高；
 *   - 每个动作按 primary=1 / secondary=0.5 计入，再乘以 `min(sets,6)/3` 的组数系数；
 *   - 累加后 `score = min(100, round(weighted * 20))`，即"约 5 次主力训练 ≈ 满分"。
 *
 * 训练历史里的 `exercises[].name` 是后端动作库的中文名，靠 EXERCISE_MUSCLE_MAP 翻译。
 * （注意：`focus_muscle_groups` 字段名有误导性，它存的其实是动作名，且 /training/history
 *   根本不返回该字段，所以这里只认 exercises。）
 */
export function computeMuscleLoad({
  sessions = [],
  now = new Date(),
  windowDays = DEFAULT_WINDOW_DAYS,
  halfLifeDays = DEFAULT_HALF_LIFE_DAYS,
} = {}) {
  const today = toDate(now) || new Date();
  const stats = {};
  MUSCLE_GROUPS.forEach((group) => {
    stats[group] = {
      group,
      score: 0,
      weightedLoad: 0,
      sessionCount: 0,
      entryCount: 0,
      lastTrainedAt: null,
      recentLoad: 0,
      previousLoad: 0,
      unMappedExercises: [],
    };
  });

  sessions.forEach((session) => {
    const date = toDate(session && session.session_date);
    if (!date) return;
    const daysAgo = daysBetween(today, date);
    if (daysAgo < 0 || daysAgo > windowDays) return;

    const decay = 2 ** (-daysAgo / halfLifeDays);
    const exercises = Array.isArray(session.exercises) ? session.exercises : [];
    if (exercises.length === 0) return;

    const touched = new Set();

    exercises.forEach((exercise) => {
      const name = exercise && (exercise.name || exercise.exercise_name);
      if (!name) return;

      const map = muscleGroupsForExercise(name);
      if (map.primary.length === 0 && map.secondary.length === 0) {
        // 认不出来的动作要能查得到，不然地图会静默少一块。
        const bucket = stats.__unmapped || (stats.__unmapped = []);
        if (!bucket.includes(name)) bucket.push(name);
        return;
      }

      const sets = Number(exercise.sets);
      const setsFactor = Number.isFinite(sets) && sets > 0 ? Math.min(sets, 6) / 3 : 1;

      map.primary.forEach((group) => {
        const entry = stats[group];
        const load = decay * setsFactor;
        entry.weightedLoad += load;
        entry.entryCount += 1;
        entry.recentLoad += daysAgo <= 7 ? load : 0;
        entry.previousLoad += daysAgo > 7 ? load : 0;
        touched.add(group);
      });
      map.secondary.forEach((group) => {
        const entry = stats[group];
        const load = decay * setsFactor * 0.5;
        entry.weightedLoad += load;
        entry.entryCount += 1;
        entry.recentLoad += daysAgo <= 7 ? load : 0;
        entry.previousLoad += daysAgo > 7 ? load : 0;
        touched.add(group);
      });
    });

    touched.forEach((group) => {
      const entry = stats[group];
      entry.sessionCount += 1;
      if (!entry.lastTrainedAt || date > entry.lastTrainedAt) entry.lastTrainedAt = date;
    });
  });

  const unmapped = stats.__unmapped || [];
  delete stats.__unmapped;

  MUSCLE_GROUPS.forEach((group) => {
    const entry = stats[group];
    entry.score = clampScore(entry.weightedLoad * 20);
    entry.weightedLoad = round(entry.weightedLoad, 2);
    entry.recentLoad = round(entry.recentLoad, 2);
    entry.previousLoad = round(entry.previousLoad, 2);
    entry.lastTrainedAt = entry.lastTrainedAt ? entry.lastTrainedAt.toISOString() : null;
    if (entry.recentLoad > entry.previousLoad * 1.15) entry.trend = 'UP';
    else if (entry.recentLoad < entry.previousLoad * 0.85) entry.trend = 'DOWN';
    else entry.trend = 'STABLE';
  });

  return { stats, unmappedExercises: unmapped };
}

/**
 * 合并身体地图 API 数据。
 *
 * `entries`：GET /api/v1/body-map/muscle → data[]（含 muscle_group_name/name_en、
 *            last_training_focus、genetic_highlight、genetic_injury_risk）。
 * `heatmap`：GET /api/v1/body-map/heatmap → data.regions，键是 muscle_group_id（UUID），
 *            这里只能用中文名 `name` 反查，所以调用方需要把二者和 entries 一起传进来。
 */
export function mergeBodyMapData(stats, { entries = [], heatmap = {} } = {}) {
  const byGroup = {};

  entries.forEach((entry) => {
    if (!entry) return;
    const names = [entry.muscle_group_name_en, entry.muscle_group_name, entry.name];
    const groups = new Set();
    names.forEach((name) => {
      muscleGroupsForSportifMuscle(name).forEach((group) => groups.add(group));
    });
    groups.forEach((group) => {
      const current = byGroup[group] || (byGroup[group] = {});
      current.focus = current.focus || entry.last_training_focus === true;
      current.geneticHighlight = current.geneticHighlight || entry.genetic_highlight === true;
      const risk = Number(entry.genetic_injury_risk);
      if (Number.isFinite(risk)) {
        current.geneticRisk = Math.max(current.geneticRisk || 0, risk);
      }
    });
  });

  Object.keys(heatmap || {}).forEach((muscleGroupId) => {
    const region = heatmap[muscleGroupId];
    if (!region) return;
    const groups = muscleGroupsForSportifMuscle(region.name);
    groups.forEach((group) => {
      const target = byGroup[group] || (byGroup[group] = {});
      target.discomfort = Math.max(target.discomfort || 0, Number(region.avg_discomfort) || 0);
      target.feedbackCount = (target.feedbackCount || 0) + (Number(region.count) || 0);
      if (region.recent_sensations) target.sensations = region.recent_sensations;
    });
  });

  MUSCLE_GROUPS.forEach((group) => {
    const extra = byGroup[group];
    if (!extra) return;
    Object.assign(stats[group], extra);
    if (extra.geneticRisk > 0 && stats[group].score < 20) {
      // 基因风险但近期没练到：给一个最低可见度，避免"看不见 = 没问题"的误读。
      stats[group].score = Math.max(stats[group].score, Math.round(extra.geneticRisk * 30));
    }
  });

  return stats;
}

/**
 * 组装渲染所需的完整视图模型。
 *
 * 返回 `{ values, groups, geneIndex, unmappedExercises, windowDays, generatedAt }`，
 * 其中 `values` 直接满足 MuscleMap 的 `MuscleMapValues` 契约（{ GROUP: { score } }）。
 */
export function buildMuscleMapModel({
  sessions = [],
  bodyMapEntries = [],
  heatmap = {},
  findings = [],
  now = new Date(),
  windowDays = DEFAULT_WINDOW_DAYS,
  halfLifeDays = DEFAULT_HALF_LIFE_DAYS,
} = {}) {
  const geneIndex = buildGeneIndex(findings);
  const { stats, unmappedExercises } = computeMuscleLoad({ sessions, now, windowDays, halfLifeDays });
  mergeBodyMapData(stats, { entries: bodyMapEntries, heatmap });

  const values = {};
  const groups = {};

  MUSCLE_GROUPS.forEach((group) => {
    const stat = stats[group];
    const genes = geneInsightsForGroup(group, geneIndex);
    const geneRisk = genes.some((insight) => insight.risk);
    const apiRisk = Number(stat.geneticRisk);
    stat.genes = genes;
    stat.label = MUSCLE_LABELS[group];
    stat.geneticRiskScore = Number.isFinite(apiRisk) ? apiRisk : 0;
    // 两个来源任一命中都要给出"留意"提示：报告里的风险位点，或身体地图的基因标注。
    stat.geneticRisk = Boolean(geneRisk || stat.geneticRiskScore > 0);
    values[group] = { score: stat.score, sets: stat.entryCount, sessions: stat.sessionCount, trend: stat.trend };
    groups[group] = stat;
  });

  return {
    values,
    groups,
    geneIndex,
    unmappedExercises,
    windowDays,
    generatedAt: (toDate(now) || new Date()).toISOString(),
  };
}

/**
 * 地图配色：
 *   - 未训练肌肉用**比身体轮廓更亮**的暖白（#f4f0e4），和身体的暖砂中间调形成"内凹"感；
 *   - 有数据时用 core 的 LOAD 热力色阶（产品 2026-10-17 决定保留 turbo，不换暖色阶）。
 *
 * ⚠️ 这两个值必须和 `body-map-musclemap.js` 的 BODY_PALETTE 成对调整：
 * 曾经 #dde3ec 与轮廓下沿 #dce3ee 对比度是 1.000（完全相同），
 * 结果"没练到"和"身体"糊在一起，这一层信息直接丢失。
 * 现在实测：未训练对轮廓上/下沿 1.52 / 2.00:1（`body-map-render.test.mjs` 会重算）。
 */
export const EMPTY_MUSCLE_COLOR = '#f4f0e4';
export const EMPTY_MUSCLE_COLOR_DIM = '#eae3d2';
