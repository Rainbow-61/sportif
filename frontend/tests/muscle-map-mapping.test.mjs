/**
 * MuscleMap 适配层回归（纯函数，无 DOM）。
 *
 * 重点守住三件容易静默坏掉的事：
 *   1. 21 个 MuscleGroup 都有中文标签与相关基因（新增肌群时不能漏）；
 *   2. 三套命名（后端中文名 / 英文名 / 旧 slug）都能映射，且关节类肌群映射为空；
 *   3. 负荷分与基因门控是确定性的（换个时间/顺序结果一致，被拦截的位点不得参与）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BLOCKED_FINDING_STATUSES,
  EXERCISE_MUSCLE_MAP,
  MUSCLE_GENES,
  MUSCLE_GROUPS,
  MUSCLE_LABELS,
  SPORTIF_MUSCLE_ALIASES,
  buildGeneIndex,
  buildMuscleMapModel,
  computeMuscleLoad,
  findingIsUsable,
  geneInsightsForGroup,
  mergeBodyMapData,
  muscleGroupsForExercise,
  muscleGroupsForSportifMuscle,
  parseFindings,
} from '../data/muscle-map-mapping.js';

const NOW = new Date('2026-03-15T12:00:00Z');

function daysBefore(days) {
  return new Date(NOW.getTime() - days * 86400000).toISOString();
}

function session(daysAgo, exercises) {
  return { session_date: daysBefore(daysAgo), session_type: '力量', exercises };
}

test('每个 MuscleGroup 都有标签与相关基因', () => {
  MUSCLE_GROUPS.forEach((group) => {
    assert.ok(MUSCLE_LABELS[group], `${group} 缺少中文标签`);
    assert.ok(MUSCLE_LABELS[group].zh && MUSCLE_LABELS[group].en, `${group} 标签不完整`);
    assert.ok(Array.isArray(MUSCLE_GENES[group]), `${group} 缺少相关基因`);
  });
  assert.equal(Object.keys(MUSCLE_LABELS).length, MUSCLE_GROUPS.length);
  assert.equal(Object.keys(MUSCLE_GENES).length, MUSCLE_GROUPS.length);
});

test('相关基因只引用面板里真实存在的基因符号', () => {
  const panelGenes = new Set([
    'ACE', 'ACTN3', 'ADRB2', 'ADRB3', 'AMPD1', 'CHST3', 'COL12A1', 'COL1A1', 'COL5A1',
    'CRP', 'FTO', 'GDF5', 'HIF1A', 'IGF1', 'IL6', 'KCNQ1', 'LMNA', 'MMP3', 'MYBPC3',
    'NAT2', 'PAPSS2', 'PPARA', 'PPARD', 'PPARG', 'PPARGC1A', 'SMOC1', 'SOD2', 'TNF',
    'VEGFA',
  ]);
  Object.entries(MUSCLE_GENES).forEach(([group, genes]) => {
    genes.forEach((gene) => {
      assert.ok(panelGenes.has(gene), `${group} 引用了面板外的基因 ${gene}`);
    });
  });
});

test('三套命名都能映射到 MuscleMap 肌群', () => {
  assert.deepEqual(muscleGroupsForSportifMuscle('胸'), ['CHEST']);
  assert.deepEqual(muscleGroupsForSportifMuscle('Chest'), ['CHEST']);
  assert.deepEqual(muscleGroupsForSportifMuscle('quads'), ['QUADS']);
  assert.deepEqual(muscleGroupsForSportifMuscle('Lower Back'), ['BACK_LOWER']);
  assert.deepEqual(muscleGroupsForSportifMuscle('lower-back'), ['BACK_LOWER']);

  // 一对多：背/腿部/肩 必须展开成多个表面
  assert.ok(muscleGroupsForSportifMuscle('背').length >= 3);
  assert.ok(muscleGroupsForSportifMuscle('腿部').includes('QUADS'));
  assert.ok(muscleGroupsForSportifMuscle('肩').includes('SHOULDERS_REAR'));

  assert.deepEqual(muscleGroupsForSportifMuscle('不存在'), []);
});

test('关节类肌群不映射到任何肌肉表面（本期不做韧带/关节）', () => {
  ['手腕', '肘', '膝', '踝', '心肺', 'Wrists', 'Knees'].forEach((name) => {
    assert.deepEqual(muscleGroupsForSportifMuscle(name), [], `${name} 不该出现在肌肉地图上`);
  });
  const allGroups = new Set(Object.values(SPORTIF_MUSCLE_ALIASES).flat());
  MUSCLE_GROUPS.forEach((group) => {
    assert.ok(allGroups.has(group), `${group} 没有任何 Sportif 肌群能映射到它`);
  });
});

test('动作名映射支持别名与包含匹配', () => {
  assert.deepEqual(muscleGroupsForExercise('卧推').primary, ['CHEST']);
  assert.ok(muscleGroupsForExercise('卧推').secondary.includes('TRICEPS'));

  // 「杠铃卧推」不在表里，但包含「卧推」
  assert.deepEqual(muscleGroupsForExercise('杠铃卧推').primary, ['CHEST']);
  assert.deepEqual(muscleGroupsForExercise('腿举').primary, ['QUADS', 'GLUTES']);

  assert.deepEqual(muscleGroupsForExercise('未知动作'), { primary: [], secondary: [] });
  assert.deepEqual(muscleGroupsForExercise(''), { primary: [], secondary: [] });

  // 表里每个动作的主肌群都必须落在 21 个枚举内
  Object.entries(EXERCISE_MUSCLE_MAP).forEach(([name, map]) => {
    [...map.primary, ...map.secondary].forEach((group) => {
      assert.ok(MUSCLE_GROUPS.includes(group), `${name} 映射到了未知肌群 ${group}`);
    });
    assert.ok(map.primary.length > 0, `${name} 没有主肌群`);
  });
});

test('负荷分随近期训练上升，并按半衰期衰减', () => {
  const fresh = computeMuscleLoad({
    sessions: [session(0, [{ name: '卧推', sets: 3 }])],
    now: NOW,
  });
  const old = computeMuscleLoad({
    sessions: [session(40, [{ name: '卧推', sets: 3 }])],
    now: NOW,
  });

  assert.ok(fresh.stats.CHEST.score > 0, '近期训练应有分数');
  assert.equal(old.stats.CHEST.score, 0, '窗口外的训练不计入');
  assert.equal(fresh.stats.CHEST.sessionCount, 1);
  assert.ok(fresh.stats.CHEST.lastTrainedAt.startsWith('2026-03-15'));

  // 主肌群权重是次肌群的两倍
  const both = computeMuscleLoad({
    sessions: [session(0, [{ name: '卧推', sets: 3 }])],
    now: NOW,
  });
  assert.ok(both.stats.CHEST.weightedLoad > both.stats.TRICEPS.weightedLoad);

  // 5 次主力训练 ≈ 满分（夹紧到 100）
  const many = computeMuscleLoad({
    sessions: Array.from({ length: 8 }, () => session(0, [{ name: '卧推', sets: 3 }])),
    now: NOW,
  });
  assert.equal(many.stats.CHEST.score, 100);
});

test('认不出的动作会被报告而不是静默丢弃', () => {
  const { stats, unmappedExercises } = computeMuscleLoad({
    sessions: [session(1, [{ name: '波比跳', sets: 3 }, { name: '卧推', sets: 3 }])],
    now: NOW,
  });
  assert.deepEqual(unmappedExercises, ['波比跳']);
  assert.ok(stats.CHEST.score > 0);
});

test('身体地图 API 数据能合并进模型（焦点 / 基因风险 / 不适）', () => {
  const { stats } = computeMuscleLoad({ sessions: [], now: NOW });
  mergeBodyMapData(stats, {
    entries: [
      { muscle_group_name: '胸', muscle_group_name_en: 'Chest', last_training_focus: true, genetic_highlight: true, genetic_injury_risk: 0.8 },
    ],
    heatmap: {
      'uuid-1': { name: '股四头肌', avg_discomfort: 3.5, count: 2, recent_sensations: ['酸'] },
    },
  });

  assert.equal(stats.CHEST.focus, true);
  assert.equal(stats.CHEST.geneticHighlight, true);
  assert.ok(stats.CHEST.score > 0, '有基因风险但近期没练到，也要给最低可见度');
  assert.equal(stats.QUADS.discomfort, 3.5);
  assert.equal(stats.QUADS.feedbackCount, 2);
});

test('基因 findings：双重编码、拦截状态、无效位点都要正确处理', () => {
  const raw = JSON.stringify([
    { gene: 'ACTN3', rsid: 'rs1815739', display_genotype: 'C/C', status: 'detected', effect_applies: true, category: 'power', phenotype_conclusion: '爆发力倾向' },
    { gene: 'COL5A1', rsid: 'rs12722', status: 'panel_mismatch', effect_applies: true, category: 'injury_risk' },
    { gene: 'GDF5', rsid: 'rs143383', status: 'detected', effect_applies: false, category: 'injury_risk' },
  ]);
  const findings = parseFindings(raw);
  assert.equal(findings.length, 3);

  const index = buildGeneIndex(findings);
  assert.equal(findingIsUsable(index.COL5A1), false, 'panel_mismatch 不得展示');
  assert.equal(findingIsUsable(index.GDF5), false, 'effect_applies=false 不得展示');

  const [actn3] = geneInsightsForGroup('CHEST', index);
  assert.equal(actn3.hasData, true);
  assert.equal(actn3.genotype, 'C/C');
  assert.equal(actn3.summary, '爆发力倾向');
  assert.equal(actn3.risk, false);

  // CHEST 现在只关联 ACTN3（MYBPC3 是心肌基因，不该挂到胸大肌上）
  assert.deepEqual(geneInsightsForGroup('CHEST', index).map((i) => i.gene), ['ACTN3']);
  // 没有相关基因的肌群返回空数组，卡片会显示"暂无关联基因"
  assert.deepEqual(geneInsightsForGroup('TRAPEZIUS', index), []);

  // 结缔组织类基因不再出现在地图映射里（COL12A1 一个就关联 14 个肌群，一标一大片）
  const mapped = new Set(MUSCLE_GROUPS.flatMap((group) => MUSCLE_GENES[group] || []));
  for (const gene of ['COL12A1', 'COL5A1', 'COL1A1', 'MMP3', 'GDF5', 'CHST3', 'SMOC1', 'MYBPC3']) {
    assert.equal(mapped.has(gene), false, `${gene} 不该再出现在 MUSCLE_GENES 里`);
  }
  assert.deepEqual([...mapped].sort(), ['ACTN3', 'AMPD1'], '地图只保留骨骼肌表型基因');

  assert.deepEqual(parseFindings('不是 JSON'), []);
  assert.deepEqual(parseFindings(null), []);
  assert.deepEqual(BLOCKED_FINDING_STATUSES, ['panel_mismatch', 'error', 'not_called']);
});

test('骨骼肌基因不产生"风险"标记；地图空间提示改由不适反馈承担', () => {
  const model = buildMuscleMapModel({
    sessions: [session(1, [{ name: '深蹲', sets: 4 }])],
    findings: [
      // 结缔组织类风险位点：不再进地图映射
      { gene: 'GDF5', rsid: 'rs143383', status: 'detected', effect_applies: true, injury_alert: true, category: 'injury_risk', phenotype_conclusion: '膝关节风险' },
      { gene: 'COL12A1', rsid: 'rs970547', status: 'detected', effect_applies: true, injury_alert: true, category: 'injury_risk' },
      // 骨骼肌基因：是 power/endurance 类别，不带 injury_alert，不是风险类
      { gene: 'ACTN3', rsid: 'rs1815739', status: 'detected', effect_applies: true, category: 'power', phenotype_conclusion: '爆发力倾向' },
    ],
    heatmap: { 'mg-quads': { name: '股四头肌', avg_discomfort: 6, count: 2 } },
    now: NOW,
  });

  assert.equal(model.groups.QUADS.geneticRisk, false, '结缔组织风险不该再从地图映射里产生');
  assert.equal(model.groups.CHEST.geneticRisk, false);
  assert.deepEqual(model.groups.QUADS.genes.map((g) => g.gene), ['ACTN3']);

  // 空间提示的数据源：不适反馈（0-10）
  assert.equal(model.groups.QUADS.discomfort, 6);
  assert.equal(model.groups.CHEST.discomfort, undefined);
  assert.ok(model.values.QUADS.score > 0);
  assert.equal(model.windowDays, 28);
  assert.ok(model.generatedAt.startsWith('2026-03-15'));

  // values 必须符合 MuscleMap 的 { GROUP: { score } } 契约
  Object.entries(model.values).forEach(([group, value]) => {
    assert.ok(MUSCLE_GROUPS.includes(group));
    assert.equal(typeof value.score, 'number');
    assert.ok(value.score >= 0 && value.score <= 100);
  });
});
