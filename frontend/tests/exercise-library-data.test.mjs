/**
 * 动作教学库的数据与搜索回归。
 *
 * 修的是三件"看起来页面正常、其实用不了"的事：
 *   ① 名称全是英文：数据集 1324 条**没有一条**含中文，旧的中文名表只有 46 条、
 *      其中 26 条指向数据集里不存在的名字（反查必然失败）。现在中文名表由
 *      `backend/build_exercise_library_data.py` 从 `backend/data/exercise-names-zh.json` 生成，
 *      并逐条校验对得上数据集；
 *   ② 搜不到中文：旧实现只 `exercise.name.toLowerCase().includes()`，输入"卧推"永远 0 结果；
 *   ③ 列表页每次读 17.5 MB 的 `exercises.json`（instructions + instruction_steps 就占 15 MB），
 *      首屏要等好几秒 —— 现在拆成 302 KB 索引 + 按需加载的详情。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const read = (relative) => fs.readFileSync(path.join(FRONTEND_DIR, relative), 'utf8');
const readJson = (relative) => JSON.parse(read(relative));

const INDEX = readJson('data/exercises-index.json');
const DETAIL = readJson('data/exercises-detail.json');
const DATASET = readJson('data/exercises.json');

/**
 * 在沙箱里跑一段挂 window 的经典脚本，拿回它挂上去的值。
 *
 * ⚠️ 必须 JSON 往返一次：`vm` 里创建的数组/对象属于**另一个 realm**，
 * 它们的 Array.prototype 与宿主不同，`assert.deepEqual`（严格版）会因为
 * 原型不同把 `[]` 和 `[]` 判成不相等 —— 报出来的却是"这些名字不存在："空列表。
 */
function runInSandbox(source) {
  const sandbox = { window: {}, module: { exports: {} } };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return {
    window: JSON.parse(JSON.stringify(sandbox.window)),
    exports: JSON.parse(JSON.stringify(sandbox.module.exports)),
  };
}

const NAMES_ZH = runInSandbox(read('data/exercise-names-zh.js')).window.SPORTIF_EXERCISE_NAMES_ZH;
const PLAN_MAPPING = runInSandbox(read('data/exercise-name-mapping.js')).window.exerciseNameMapping;
const CATEGORIES = runInSandbox(read('data/exercise-categories.js')).exports;

const INDEX_BY_NAME = new Map(INDEX.map((item) => [item.name, item]));
const INDEX_BY_ID = new Map(INDEX.map((item) => [item.id, item]));

// ── ① 瘦索引：不许把 17.5 MB 再塞回来 ──────────────────────────────

test('列表索引只带列表页字段，体积远小于原始数据集', () => {
  assert.equal(INDEX.length, DATASET.length, '索引必须覆盖数据集全部动作');

  const bytes = Buffer.byteLength(read('data/exercises-index.json'), 'utf8');
  assert.ok(bytes < 1_000_000, `索引 ${(bytes / 1024).toFixed(0)} KB 太大了（首屏会卡）；只该放列表字段`);

  const datasetBytes = Buffer.byteLength(read('data/exercises.json'), 'utf8');
  assert.ok(bytes * 20 < datasetBytes, '索引至少要比原始数据集小 20 倍');

  INDEX.forEach((item) => {
    assert.ok(item.id && item.name, '每条都要有 id 与 name');
    assert.ok(item.body_part, `${item.name} 缺 body_part（列表页靠它分类）`);
    assert.equal(item.instructions, undefined, 'instructions 属于详情，不许进索引');
    assert.equal(item.instruction_steps, undefined, 'instruction_steps 属于详情，不许进索引');
  });
});

test('详情按 id 对齐，且体积可控', () => {
  const missing = INDEX.filter((item) => !DETAIL[item.id]).map((item) => item.name);
  assert.deepEqual(missing.slice(0, 5), [], `这些动作没有详情记录：${missing.slice(0, 5).join(', ')}`);

  const withSteps = Object.values(DETAIL).filter((entry) => Array.isArray(entry.steps) && entry.steps.length);
  assert.ok(withSteps.length > DATASET.length * 0.9,
    `只有 ${withSteps.length} 条有分步说明（应该几乎全部都有）`);

  const bytes = Buffer.byteLength(read('data/exercises-detail.json'), 'utf8');
  assert.ok(bytes < 2_000_000, `详情 ${(bytes / 1024).toFixed(0)} KB 超出预期（只该保留 en 的分步文本）`);
});

// ── ② 中文名表：每条都必须对得上数据集 ─────────────────────────────

test('中文名表每一条都能在数据集里找到（历史 bug：26/46 指向不存在的名字）', () => {
  assert.ok(NAMES_ZH.length >= 100, `中文名表只有 ${NAMES_ZH.length} 条，覆盖太少`);

  const unknown = NAMES_ZH.filter((entry) => !INDEX_BY_NAME.has(entry.en)).map((entry) => entry.en);
  assert.deepEqual(unknown, [], `这些英文名在数据集里不存在：${unknown.join(', ')}`);

  const emptyZh = NAMES_ZH.filter((entry) => !entry.zh || !entry.zh.trim()).map((entry) => entry.en);
  assert.deepEqual(emptyZh, [], '中文名不能为空');

  const duplicated = NAMES_ZH.map((entry) => entry.en).filter((en, i, all) => all.indexOf(en) !== i);
  assert.deepEqual(duplicated, [], '同一个英文名出现了两次');

  // 中文名必须是中文（防止有人拿英文占位当成"已翻译"）
  const notChinese = NAMES_ZH.filter((entry) => !/[\u4e00-\u9fff]/.test(entry.zh)).map((entry) => entry.zh);
  assert.deepEqual(notChinese, [], `这些"中文名"里没有汉字：${notChinese.join(', ')}`);
});

test('计划里的中文动作名都能反查到数据集（训练页靠它取 gif）', () => {
  const planNames = Object.keys(PLAN_MAPPING);
  assert.ok(planNames.length >= 20, `计划名映射只有 ${planNames.length} 条`);

  const broken = planNames.filter((zh) => !INDEX_BY_NAME.has(PLAN_MAPPING[zh]));
  assert.deepEqual(broken, [],
    `这些计划名指向数据集里不存在的动作：${broken.map((zh) => `${zh}→${PLAN_MAPPING[zh]}`).join(', ')}`);

  // 训练模板里真正用到的动作名必须有映射（否则训练页拿不到动作图）
  const service = fs.readFileSync(
    path.join(FRONTEND_DIR, '..', 'backend', 'training_plan_service.py'),
    'utf8',
  );
  const templateBlock = service.split('TRAINING_TEMPLATES = {')[1].split('INTENSITY_BASELINE')[0];
  const templateNames = new Set(
    [...templateBlock.matchAll(/"([\u4e00-\u9fff]{2,6})"/g)].map((match) => match[1]),
  );
  // 模板里除了动作名还有"推日/拉日"这类课次名，只校验那些**确实在动作表种子里的**
  const seeded = /exercises_data = \[([\s\S]*?)\]\s*\n\s*for name_cn/.exec(
    fs.readFileSync(path.join(FRONTEND_DIR, '..', 'backend', 'migrations.py'), 'utf8'),
  );
  assert.ok(seeded, '找不到动作表种子数据');
  const seededNames = new Set([...seeded[1].matchAll(/\("([^"]+)",\s*"([^"]+)"/g)].map((m) => m[1]));
  const uncovered = [...templateNames].filter((name) => seededNames.has(name) && !PLAN_MAPPING[name]);
  assert.deepEqual(uncovered, [], `训练模板用到、但没有中文名映射的动作：${uncovered.join(', ')}`);
});

// ── ④ 筛选维度也必须全是中文（否则 chip 里混着 band / hammer / tire）───────

test('部位 / 器械 / 目标肌群的取值都有中文名，筛选 chip 不会退化成英文', () => {
  const values = (field) => [...new Set(INDEX.map((item) => item[field]).filter(Boolean))];

  const missingEquipment = values('equipment').filter((value) => !CATEGORIES.EQUIPMENT_TYPES[value]);
  assert.deepEqual(missingEquipment, [],
    `这些器械没有中文名（会原样显示英文）：${missingEquipment.join(', ')}`);

  const missingBodyPart = values('body_part').filter((value) => !CATEGORIES.BODY_PARTS[value]);
  assert.deepEqual(missingBodyPart, [], `这些部位没有中文名：${missingBodyPart.join(', ')}`);

  const missingTarget = values('target').filter((value) => !CATEGORIES.TARGET_MUSCLES[value]);
  assert.deepEqual(missingTarget, [], `这些目标肌群没有中文名：${missingTarget.join(', ')}`);
});

// ── ③ 搜索：中文、英文、多词都能命中 ──────────────────────────────

const require = createRequire(import.meta.url);
const ExerciseDataset = require(path.join(FRONTEND_DIR, 'data', 'exercise-dataset-client.js'));

function buildDataset() {
  globalThis.window = { SPORTIF_EXERCISE_NAMES_ZH: NAMES_ZH };
  const dataset = new ExerciseDataset();
  dataset.exercises = INDEX.map((item) => ({ ...item }));
  dataset.applyChineseNames();
  return dataset;
}

test('中文名贴到动作上（没有中文名的保持英文，不伪造）', () => {
  const dataset = buildDataset();
  const bench = dataset.exercises.find((ex) => ex.name === 'barbell bench press');

  assert.equal(bench.name_zh, '杠铃卧推');
  // ⚠️ 数据集里 1324 条只有 1318 个不重名的名字（同名变体是允许的），
  // 所以这里比"被覆盖的**名字**数量"，不是"被贴标签的条数"。
  const coveredNames = new Set(dataset.exercises.filter((ex) => ex.name_zh).map((ex) => ex.name));
  assert.equal(coveredNames.size, NAMES_ZH.length);

  const untranslated = dataset.exercises.filter((ex) => !ex.name_zh);
  assert.ok(untranslated.length > 0, '数据集里绝大多数动作不该有中文名（只覆盖高频）');
  assert.ok(untranslated.every((ex) => !('name_zh' in ex) || !ex.name_zh), '没有中文名时不能留空串占位');
});

test('搜索：中文名 / 英文名 / 别名 / 多词都能命中', () => {  const dataset = buildDataset();

  const byChinese = dataset.searchByName('卧推').map((ex) => ex.name);
  assert.ok(byChinese.includes('barbell bench press'), '输入"卧推"要能命中杠铃卧推');
  assert.ok(byChinese.includes('dumbbell bench press'), '输入"卧推"要能命中哑铃卧推');

  assert.ok(dataset.searchByName('bench press').length > 5, '英文名仍要能搜');

  const multi = dataset.searchByName('哑铃 卧推').map((ex) => ex.name);
  assert.ok(multi.includes('dumbbell bench press'), '多词 AND（"哑铃 卧推"）应命中哑铃卧推');
  assert.ok(!multi.includes('barbell bench press'), '多词 AND 不该把只有其中一个词的也算上');

  // 别名（"平板卧推" 是杠铃卧推的别名）
  assert.ok(dataset.searchByName('平板卧推').map((ex) => ex.name).includes('barbell bench press'));
  // 归一化：大小写与标点不影响
  assert.equal(dataset.searchByName('  BENCH   press ').length, dataset.searchByName('bench press').length);
});

test('英文词按单词边界匹配（run 不许命中 crunch），且完全同名排第一', () => {
  const dataset = buildDataset();

  // 词边界：以前 `includes('run')` 会让 跑步 命中 "band bicycle crunch"
  const runs = dataset.searchByName('run').map((ex) => ex.name);
  assert.ok(!runs.some((name) => name.includes('crunch')), 'run 不能匹配 crunch');
  assert.ok(runs.includes('run'), 'run 本身必须命中');

  // 排序：训练页取 results[0] 的动作图，完全同名必须排第一
  assert.equal(runs[0], 'run', `完全同名应排第一，实际第一条是 ${runs[0]}`);

  const benches = dataset.searchByName('bench').map((ex) => ex.name);
  assert.ok(benches.length > 5);
  // 前缀优先于"词出现在中间"的名字
  const firstNonPrefix = benches.findIndex((name) => !name.startsWith('bench'));
  if (firstNonPrefix !== -1) {
    assert.ok(benches.slice(0, firstNonPrefix).every((name) => name.startsWith('bench')));
  }
});
