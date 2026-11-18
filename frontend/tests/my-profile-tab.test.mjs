/**
 * 「我的 → 个人资料」tab 的前端契约。
 *
 * 后端行为在 `backend/tests/test_profile_medical_history.py`（24 条）里；这里守的是
 * **页面这一层** —— 控件、默认 tab、接口地址、以及"不收集用药"这条产品边界。
 *
 * 历史教训：`profiles` 表与 `GET/POST /profiles/` 从 Phase 1 就在，但前端一次都没调用过，
 * 于是"训练水平"每次生成计划都要重填、身高体重无处登记。**只有接口没有界面 = 功能不存在。**
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const read = (relative) => fs.readFileSync(path.join(FRONTEND_DIR, relative), 'utf8');

const HTML = read('my.html');
const APP = read('my-app.js');
const I18N = read('i18n/my.js');

/** 取出某个 `id="..."` 元素的完整开标签，方便断言属性。 */
function tag(id) {
  const match = new RegExp(`<[^>]+id="${id}"[^>]*>`).exec(HTML);
  assert.ok(match, `my.html 里找不到 id="${id}"`);
  return match[0];
}

function panel(id) {
  const match = new RegExp(`<div id="${id}" class="tab-panel"([^>]*)>`).exec(HTML);
  assert.ok(match, `找不到面板 ${id}`);
  return match[1];
}

test('默认落地 tab 是「个人资料」，且顺序是 资料 → 权益 → 账户 → 隐私', () => {
  const tabs = [...HTML.matchAll(/<button class="mode-btn( active)?" data-tab="([\w]+)"/g)]
    .map(([, active, name]) => ({ name, active: Boolean(active) }));
  assert.deepEqual(tabs.map((t) => t.name), ['profile', 'membership', 'settings', 'privacy']);
  assert.deepEqual(tabs.filter((t) => t.active).map((t) => t.name), ['profile'],
    '只能有一个 active，而且必须是 profile');

  assert.doesNotMatch(panel('profileTab'), /display:\s*none/,
    '默认 tab 的面板不能是隐藏的');
  assert.match(panel('membershipTab'), /display:\s*none/, '非默认 tab 的面板必须初始隐藏');
});

test('身体基本信息：身高 / 体重 / BMI / 年龄 / 性别 / 水平 / 目标 / 经历', () => {
  assert.match(tag('profileHeight'), /type="number"[^>]*min="100"[^>]*max="250"/,
    '身高范围要与 profile_service.HEIGHT_RANGE 一致');
  assert.match(tag('profileWeight'), /type="number"[^>]*min="30"[^>]*max="300"/);
  assert.match(tag('profileAge'), /type="number"[^>]*min="10"[^>]*max="100"/);

  // BMI 是算出来的，不许手改
  assert.match(tag('profileBmi'), /readonly/, 'BMI 必须只读');

  assert.match(tag('profileGender'), /<select|select/, '性别是下拉框');
  assert.match(HTML, /<option value="male"[^>]*>男</);
  assert.match(HTML, /<option value="female"[^>]*>女</);
  assert.match(HTML, /<option value="beginner"[^>]*>初级</);
  assert.match(HTML, /<option value="intermediate"[^>]*>中级</);
  assert.match(HTML, /<option value="advanced"[^>]*>高级</);

  // 目标多选：至少覆盖生成计划支持的三种
  const goals = [...HTML.matchAll(/<input type="checkbox" value="([^"]+)"><span data-i18n="my_goal_/g)]
    .map((m) => m[1]);
  assert.deepEqual(goals.slice(0, 3), ['增肌', '减脂', '力量']);

  assert.match(tag('profileExperience'), /maxlength="2000"/);
});

test('健康与伤病史：伤病条目 / 心血管 / 呼吸 / 医生许可 / 备注', () => {
  ['injuryList', 'addInjuryBtn', 'medCardioDiagnosed', 'medCardioFamily',
   'medCardioRestricted', 'medAsthma', 'medExerciseInduced', 'medClearance', 'medNote']
    .forEach((id) => tag(id));

  // ⚠️ 产品决定：**不收集用药**（2026-10-17）。断言的是"没有用药输入框/词条"，
  // 而不是"页面里不能出现'用药'两个字" —— 提示语里必须写明"不收集用药记录"，
  // 否则用户会以为这里能填药。这条断言防的是"以后顺手加一个用药字段"。
  assert.doesNotMatch(HTML, /id="[^"]*medic/i, '不允许出现用药输入框');
  assert.doesNotMatch(HTML, /data-field="[^"]*medic/i);
  assert.doesNotMatch(I18N, /'my_[^']*medication/i, '词典里不允许有用药的词条');

  // 需要就医确认时的横幅
  assert.match(tag('profileRiskBanner'), /hidden/, '横幅默认隐藏，由服务端旗标打开');
});

test('前端真的读写 /api/v1/profiles/（带尾斜杠，否则 308 会丢 Authorization）', () => {
  assert.match(APP, /request\('\/profiles\/'\)/, 'GET 要用带尾斜杠的地址');
  assert.match(APP, /request\('\/profiles\/',\s*\{\s*method:\s*'POST'/, '保存走 POST');
  assert.doesNotMatch(APP, /request\('\/profiles'\)/, '漏了尾斜杠会被 308 重定向并丢掉 JWT');
  assert.match(APP, /switchTab\('profile'\)/, '初始化时要落在 profile tab');
});

test('BMI 是本地即时预览 + 服务端权威值，两处口径一致', () => {
  assert.match(APP, /function previewBmi\(\)/, '输入时要有本地预览');
  assert.match(APP, /Math\.round\(\(weight \/ \(meters \* meters\)\) \* 10\) \/ 10/,
    '四舍五入到 1 位，与服务端 compute_bmi 一致');
  // 服务端算的 bmi 字段优先：回填时用 applyProfileToForm → renderBmiPreview
  assert.match(APP, /renderBmiPreview\(\)/);
});

test('伤病史最多 10 条，且空行不会被当成一条提交', () => {
  assert.match(APP, /const INJURY_MAX = 10/);
  assert.match(APP, /\.filter\(\(item\) => item\.area\)/,
    '只有部位填了的行才算一条病史');
  assert.match(APP, /createInjuryRow/);
  assert.match(APP, /dataset\.field = 'surgery'/);
  assert.match(APP, /dataset\.field = 'recovered'/);
});

test('新增词条 en/zh 齐备，且与 HTML 内联兜底一字不差', () => {
  const keys = [
    'my_tab_profile', 'my_profile_basic', 'my_profile_height', 'my_profile_weight',
    'my_profile_bmi', 'my_profile_bmi_placeholder', 'my_profile_age', 'my_profile_gender',
    'my_profile_level', 'my_profile_goals', 'my_profile_experience', 'my_profile_health',
    'my_profile_health_hint', 'my_profile_injuries', 'my_profile_add_injury',
    'my_profile_cardio', 'my_profile_respiratory', 'my_profile_clearance', 'my_profile_med_note',
    'my_profile_risk_title', 'my_profile_risk_body', 'my_profile_saved',
    'my_profile_save_failed', 'my_profile_load_failed',
  ];
  keys.forEach((key) => {
    const match = new RegExp(`'${key}':\\s*\\{\\s*zh:\\s*'([^']*)',\\s*en:\\s*'([^']*)'`).exec(I18N);
    assert.ok(match, `词条 ${key} 缺 zh/en`);
    assert.ok(match[1].trim() && match[2].trim(), `词条 ${key} 有一边为空`);
  });

  // HTML 里挂 data-i18n 的中文必须与词典 zh 一致（page-integrity 也查，这里只盯新 tab）
  const newKeys = new Set(keys.filter((k) => k !== 'my_profile_saved')
    .concat(['my_profile_unset', 'my_profile_saving']));
  const inline = [...HTML.matchAll(/data-i18n="([\w_]+)"[^>]*>([^<]+)</g)]
    .filter(([, key]) => newKeys.has(key));
  assert.ok(inline.length >= 20, `个人资料 tab 里应该有不少于 20 个带兜底的词条，实际 ${inline.length}`);
  inline.forEach(([, key, text]) => {
    const match = new RegExp(`'${key}':\\s*\\{\\s*zh:\\s*'([^']*)'`).exec(I18N);
    assert.ok(match, `${key} 没有词典条目`);
    assert.equal(text.trim(), match[1], `${key} 的内联兜底与词典 zh 不一致`);
  });
});
