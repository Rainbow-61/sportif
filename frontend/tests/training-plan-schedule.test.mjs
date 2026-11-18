/**
 * 「训练安排」（改期）的契约守门。
 *
 * 产品报的问题：「生成训练计划后无法更改训练日期」。根因有三层，缺一条就回到原样：
 *   ① 后端 `PATCH /sessions` 的白名单里没有 `session_date`（传了被静默忽略）；
 *   ② 没有"整份重排"的接口，`POST /plans` 又只在生成时算一次日期；
 *   ③ 页面上**根本没有日期控件** —— 前两条修了，用户也点不到。
 *
 * 这个测试守的是第 ③ 层（前端接线）与 en/zh 词条；后端行为由
 * `backend/tests/test_plan_reschedule.py` 的 17 条覆盖。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const read = (relative) => fs.readFileSync(path.join(FRONTEND_DIR, relative), 'utf8');

const HTML = read('training-plan.html');
const APP = read('training-plan-app.js');
const I18N = read('i18n/training-plan.js');

test('计划页有「训练安排」面板：开始日期 + 七个训练日 + 保存', () => {
  assert.match(HTML, /id="schedulePanel"/, '缺少训练安排面板');
  assert.match(HTML, /id="planStartDate"[^>]*type="date"|type="date"\s+id="planStartDate"/,
    '开始日期必须是 date 输入框');

  const picker = /id="weekdayPicker"[\s\S]*?<\/div>/.exec(HTML);
  assert.ok(picker, '缺少每周训练日选择器');
  const values = [...picker[0].matchAll(/<input type="checkbox" value="(\d)">/g)].map((m) => m[1]);
  assert.deepEqual(values, ['1', '2', '3', '4', '5', '6', '7'],
    `训练日必须是 ISO 星期 1-7（周一=1），实际是 ${values.join(',')}`);

  assert.match(HTML, /id="saveScheduleBtn"[^>]*data-i18n="plan_schedule_save"/,
    '保存按钮要接入 i18n');
});

test('面板与单次改期都接到了真实接口（不是只有控件）', () => {
  assert.match(APP, /\/training\/plans\/\$\{currentPlan\.id\}\/reschedule/,
    '保存安排必须调 POST /plans/<id>/reschedule');
  assert.match(APP, /method:\s*'POST'/, '重排要用 POST');
  assert.match(APP, /\/training\/sessions\/\$\{session\.id\}`[\s\S]{0,200}?method:\s*'PATCH'/,
    '单次改期必须调 PATCH /sessions/<id>');
  assert.match(APP, /session_date:\s*newDate/, 'PATCH 请求体要带 session_date');

  // 改完必须重新拉会话（日历/进度/下拉框都按日期排序，只改内存那一条会不一致）
  assert.match(APP, /getTrainingSessions\(currentPlan\.id\)[\s\S]{0,400}?renderPlan\(\)/,
    '改期成功后要重新取会话并重画');

  // 有变化的才发：只动开始日期时不能顺手把 weekdays 也发过去（后端两种语义不同）
  assert.match(APP, /if \(startDate && startDate !== originalStart\) payload\.start_date = startDate/);
});

test('单项改期只对"未完成"的训练开放（已完成的由后端拒绝）', () => {
  assert.match(APP, /session\.status === 'pending'[\s\S]{0,400}?sessionDateInput/,
    '只有 pending 的训练才渲染日期输入框');
  assert.match(APP, /id="rescheduleSessionBtn"/, '缺少「改期」按钮');
});

test('新增词条 en/zh 齐备，且与 HTML 内联兜底一字不差', () => {
  const keys = [
    'plan_schedule_title', 'plan_schedule_hint', 'plan_start_date', 'plan_weekdays',
    'plan_schedule_save', 'plan_schedule_saving', 'plan_schedule_saved', 'plan_schedule_none',
    'plan_schedule_nothing', 'plan_schedule_failed', 'plan_reschedule_btn',
    'plan_reschedule_done', 'plan_reschedule_failed',
    'weekday_mon', 'weekday_tue', 'weekday_wed', 'weekday_thu', 'weekday_fri',
    'weekday_sat', 'weekday_sun',
  ];
  keys.forEach((key) => {
    const match = new RegExp(`'${key}':\\s*\\{\\s*zh:\\s*'([^']*)',\\s*en:\\s*'([^']*)'`).exec(I18N);
    assert.ok(match, `词条 ${key} 缺 zh/en`);
    assert.ok(match[1].length && match[2].length, `词条 ${key} 有一边为空`);
  });

  // HTML 里挂 data-i18n 的中文必须与词典 zh 一致（否则切语言/刷新会跳一下）
  const inline = [...HTML.matchAll(/data-i18n="([\w_]+)"[^>]*>([^<]+)</g)]
    .filter(([, key]) => keys.includes(key));
  assert.ok(inline.length >= 11, `HTML 里应至少有 11 个新词条的内联兜底，实际 ${inline.length}`);
  inline.forEach(([, key, text]) => {
    const match = new RegExp(`'${key}':\\s*\\{\\s*zh:\\s*'([^']*)'`).exec(I18N);
    assert.equal(text.trim(), match[1], `${key} 的内联兜底与词典 zh 不一致`);
  });
});
