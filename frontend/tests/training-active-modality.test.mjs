/**
 * 训练执行页（training-active.html）的处方分支与"不再像 mock 数据"的契约。
 *
 * 产品问题（2026-10-17）：「训练计划执行页面的 UI 和整体不统一，并且动作和组数等还是
 * 很像 mock 数据。比如跑步依旧有重量和组数」。
 *
 * 四件事一起修，缺一件页面就会回到原样：
 *   ① 后端按 `modality` 给处方（有氧 = 时长/心率区，力量 = 组×次）—— 见
 *      `backend/tests/test_training_modality.py`；
 *   ② 页面必须有**两套输入**（组×次 / 时长+距离），且靠 `data-modality` 切换；
 *   ③ 写死的示例「卧推 / 4组 × 10次 @ 60kg / 胸肌 三头肌」必须去掉，而且**不能挂
 *      data-i18n** —— 挂了之后切语言会把示例写回真实动作的位置；
 *   ④ 重量只能由用户填：预填或占位一个 60 会看起来像系统建议。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const read = (relative) => fs.readFileSync(path.join(FRONTEND_DIR, relative), 'utf8');

const HTML = read('training-active.html');
const APP = read('training-active-app.js');
const CSS = read(path.join('css', 'training-active.css'));
const I18N = read('i18n/training-active.js');

test('页面样式已抽成 css/training-active.css（不再有内联 <style>）', () => {
  assert.doesNotMatch(HTML, /<style[\s>]/, 'training-active.html 里还有内联样式');
  assert.match(HTML, /href="css\/training-active\.css"/, '必须引用外部样式表');
  assert.ok(CSS.length > 2000, '样式文件看起来是空的');
  // 纸面语言：纸白底 + 棕色描边 + 硬投影（与 physique / 计划页同一套）
  assert.match(CSS, /var\(--surface\)/);
  assert.match(CSS, /1\.5px solid var\(--brand-brown\)/);
  assert.match(CSS, /box-shadow:\s*4px 4px 0 var\(--overlay-weak\)/);
  // 数值位一律等宽
  assert.match(CSS, /\.timer-display\s*\{[^}]*var\(--font-mono\)/s);
});

test('两种处方各有一套输入，靠 data-modality 切换', () => {
  assert.match(HTML, /data-modality="strength"/, '容器要有默认处方类型');
  assert.match(HTML, /class="input-group strength-only" id="repsGroup"/);
  assert.match(HTML, /class="input-group strength-only" id="weightGroup"/);
  assert.match(HTML, /class="input-group cardio-only" id="durationGroup"/);
  assert.match(HTML, /class="input-group cardio-only" id="distanceGroup"/);
  assert.match(HTML, /id="actualDuration"/, '有氧要填时长');
  assert.match(HTML, /id="actualDistance"/, '有氧可选填距离');
  assert.match(HTML, /id="zoneHint"/, '有氧显示目标心率区');

  // CSS 必须真的隐藏另一套（只写类名不写规则等于没做）
  assert.match(CSS, /\[data-modality="cardio"\] \.strength-only[\s\S]{0,80}display:\s*none/);
  assert.match(CSS, /\[data-modality="strength"\] \.cardio-only[\s\S]{0,80}display:\s*none/);
});

test('写死的示例动作/目标/肌群已删除，且不挂 data-i18n', () => {
  // 注释里可以提这些词（说明"以前写死过什么"是必要的背景），只查真正的标记
  const markup = HTML.replace(/<!--[\s\S]*?-->/g, '');
  assert.doesNotMatch(markup, /卧推/, '页面里不能再出现示例动作名');
  assert.doesNotMatch(markup, /4组 × 10次/, '页面里不能再出现示例处方');
  assert.doesNotMatch(markup, /60kg/, '页面里不能再出现示例重量');

  // 这三个元素由 JS 渲染；挂 data-i18n 会让切语言把它们重置成静态示例
  ['exerciseName', 'exerciseSpecs', 'targetMuscles'].forEach((id) => {
    const tag = new RegExp(`<[^>]+id="${id}"[^>]*>`).exec(HTML);
    assert.ok(tag, `找不到 #${id}`);
    assert.doesNotMatch(tag[0], /data-i18n/, `#${id} 不能挂 data-i18n`);
  });

  // 对应的示例词条必须一起删（无死键守门）
  ['active_exercise_sample', 'active_target_spec_sample', 'active_muscle_chest', 'active_muscle_triceps']
    .forEach((key) => {
      assert.doesNotMatch(I18N, new RegExp(`${key}\\s*:`), `死键未删：${key}`);
    });
});

test('重量只能由用户填：不预填、不占位数值、不带建议重量文案', () => {
  assert.doesNotMatch(APP, /actualWeight\.value = exercise\.weight/,
    '不能把动作上的 weight 预填进输入框');
  assert.match(APP, /actualWeight\.value = ''/, '每次换动作都要清空重量');
  assert.doesNotMatch(HTML, /placeholder="60"/, '占位值 60 会被当成建议重量');
  assert.doesNotMatch(I18N, /active_target_spec_weight/, '目标文案里不该出现重量模板');
  assert.match(I18N, /active_weight_hint/, '重量输入框要说明"不填也可以"');
});

test('JS 按 modality 分支：进度、文案、完成动作都分开', () => {
  assert.match(APP, /function modalityOf\(/);
  assert.match(APP, /function plannedBlocks\(/);
  assert.match(APP, /function isDurationBased\(/);
  assert.match(APP, /container\.dataset\.modality/, '要把处方类型写到容器上给 CSS 用');

  // 进度：有氧算 1 段，不能拿 null 的 sets 去做除法
  assert.match(APP, /reduce\(\(sum, ex\) => sum \+ plannedBlocks\(ex\), 0\)/);

  // 完成：有氧记时长/距离，力量记次数/重量
  assert.match(APP, /duration_minutes: Math\.round\(duration\)/);
  assert.match(APP, /distance_km:/);
  assert.match(APP, /if \(currentSet >= blocks\)/, '完成判断要用段数，不是 exercise.sets');

  // 有氧的目标文案带心率区，力量的带 RPE
  assert.match(I18N, /active_target_spec_cardio_zone/);
  assert.match(I18N, /active_target_spec_rpe/);
  assert.match(I18N, /active_block_progress/);
  assert.match(I18N, /active_require_duration/);
});

test('新词条 en/zh 齐备，内联兜底与词典 zh 一致', () => {
  const keys = [
    'active_target_spec', 'active_target_spec_rpe', 'active_target_spec_cardio_zone',
    'active_target_spec_cardio', 'active_target_spec_mobility', 'active_modality_cardio',
    'active_modality_mobility', 'active_zone_hint', 'active_block_progress',
    'active_actual_reps', 'active_actual_weight', 'active_weight_hint', 'active_actual_duration',
    'active_unit_minutes', 'active_actual_distance', 'active_unit_km', 'active_require_duration',
  ];
  keys.forEach((key) => {
    const match = new RegExp(`${key}:\\s*\\{\\s*zh:\\s*'([^']*)'[\\s\\S]{0,120}?en:\\s*'([^']*)'`).exec(I18N);
    assert.ok(match, `词条 ${key} 缺 zh/en`);
    assert.ok(match[1].trim() && match[2].trim(), `词条 ${key} 有一边为空`);
  });

  // 有兜底文案的元素（HTML 里写死的 zh）必须与词典一致 —— 逐个比对。
  // 只比对**页面词典**里的键：`loading` 这类来自 script.js 公共词典，不在这里管。
  const inline = [...HTML.matchAll(/data-i18n="([\w_]+)"[^>]*>([^<]+)</g)];
  assert.ok(inline.length >= 10);
  inline.forEach(([, key, text]) => {
    const match = new RegExp(`^\\s*${key}:\\s*\\{\\s*zh:\\s*'([^']*)'`, 'm').exec(I18N);
    if (!match) return; // 公共词典的键，交给 page-integrity 守
    assert.equal(text.trim(), match[1], `${key} 的内联兜底与词典 zh 不一致`);
  });
});
