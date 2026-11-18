/**
 * i18n 初始化链路回归（全站语言切换的"命门"）。
 *
 * 真实事故：清理死代码的脚本把 `initLanguage()` 连带删掉了 —— 它当时恰好夹在
 * `const translations = {...}` 和 `function t(...)` 之间，而清理脚本用
 * 「translations 起点 → `function t` 起点」这段区间做整段替换，把它一起换掉了。
 *
 * 后果是灾难性的：`script.js` 的 DOMContentLoaded 处理函数第一句就是 `initLanguage()`，
 * 抛 ReferenceError 后**整个处理函数中断** ——
 *   · `.lang-btn` 从没绑定 click → 语言根本切不了；
 *   · `updateI18n()` 从没执行 → 所有 data-i18n 元素停在内联中文；
 *   · `window.translateMuscle` / `translateLevel` 从没挂上 → 肌群/等级翻译全丢。
 *
 * 这里守住三件事：
 *   ① 该处理函数能在真实脚本上跑完、不抛异常（不是断言"某个函数存在"就完事）；
 *   ② i18n 的公开函数都挂上了；
 *   ③ 语言切换真的写 localStorage / 改 <html lang> / 改变 t() 的返回值 / 通知页面重渲染。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEnvironment,
  loadScripts,
  fireDocumentEvent,
  FRONTEND_DIR,
} from './helpers/dom-stub.mjs';
import fs from 'node:fs';
import path from 'node:path';

function boot(storage = {}) {
  const env = createEnvironment({ search: '', storage, fetchImpl: null });
  loadScripts(env.sandbox, ['script.js']);
  return env;
}

test('script.js 的 DOMContentLoaded 能完整跑完（不再中途抛 ReferenceError）', () => {
  const env = boot();
  assert.doesNotThrow(() => {
    fireDocumentEvent(env, 'DOMContentLoaded');
  }, 'DOMContentLoaded 处理函数不得抛异常；它一抛，后面的语言按钮/文案全都不会被初始化');
});

test('i18n 公开 API 全部挂上了', () => {
  const env = boot();
  fireDocumentEvent(env, 'DOMContentLoaded');
  for (const name of [
    't',
    'initLanguage',
    'setLanguage',
    'updateI18n',
    'applyPageI18nBindings',
  ]) {
    assert.equal(typeof env.sandbox[name], 'function', `${name}() 未定义`);
  }
  // 这两个是 DOMContentLoaded 里挂到 window 上的，中断就没了
  assert.equal(typeof env.sandbox.translateMuscle, 'function', 'window.translateMuscle 未挂上');
  assert.equal(typeof env.sandbox.translateLevel, 'function', 'window.translateLevel 未挂上');
});

test('语言按钮真的绑定并被 setLanguage 打过 active', () => {
  const env = boot({ 'sportif-lang': 'zh' });
  const zhBtn = env.nodes.get('__missing__'); // 占位，下方用 document 查询真实按钮
  void zhBtn;
  // 造两个语言按钮（stub 的 document.querySelectorAll('.lang-btn') 会按 class 找到它们）
  for (const lang of ['en', 'zh']) {
    const button = env.sandbox.document.createElement('button');
    button.classList.add('lang-btn');
    button.setAttribute('data-lang', lang);
    env.nodes.set(`lang-${lang}`, button);
  }
  fireDocumentEvent(env, 'DOMContentLoaded');

  assert.equal(env.nodes.get('lang-zh').classList.contains('active'), true, '当前语言按钮应标记 active');
  assert.equal(env.nodes.get('lang-en').classList.contains('active'), false);
});

test('切换语言：写 localStorage、改 <html lang>、t() 结果随之变化', () => {
  const env = boot({ 'sportif-lang': 'zh' });
  fireDocumentEvent(env, 'DOMContentLoaded');

  assert.equal(env.sandbox.t('nav_plan'), '训练计划');
  assert.equal(env.sandbox.document.documentElement.lang, 'zh-CN');

  env.sandbox.setLanguage('en');
  assert.equal(env.store.get('sportif-lang'), 'en');
  assert.equal(env.sandbox.document.documentElement.lang, 'en');
  assert.equal(env.sandbox.t('nav_plan'), 'Training plan');

  env.sandbox.setLanguage('zh');
  assert.equal(env.sandbox.t('nav_plan'), '训练计划');
});

test('未知语言回落到默认语言，未知键原样返回', () => {
  const env = boot();
  fireDocumentEvent(env, 'DOMContentLoaded');
  env.sandbox.setLanguage('fr');
  assert.equal(env.store.get('sportif-lang'), 'zh', '未知语言应回落到默认语言');
  assert.equal(env.sandbox.t('__not_a_key__'), '__not_a_key__', '未知键应原样返回，便于暴露漏配');
});

test('两层查找在真实加载顺序下生效：页面词典优先，公共词典兜底', () => {
  const cases = [
    { page: 'index', key: 'index_hero_statement', zh: '基因组学，让运动健康进入个性化时代' },
    { page: 'physique', key: 'physique_view_front', zh: '正面' },
    { page: 'genes', key: 'genes_upload_title', zh: null },
    { page: 'training-plan', key: 'plan_status_active', zh: null },
  ];

  for (const item of cases) {
    const env = createEnvironment({ search: '', storage: { 'sportif-lang': 'zh' }, fetchImpl: null });
    // 页面真实加载顺序：i18n/<page>.js → script.js
    loadScripts(env.sandbox, [`i18n/${item.page}.js`, 'script.js']);
    fireDocumentEvent(env, 'DOMContentLoaded');

    const zh = env.sandbox.t(item.key);
    assert.notEqual(zh, item.key, `${item.key} 没从 i18n/${item.page}.js 里解析出来`);
    assert.equal(typeof zh, 'string');
    assert.ok(zh.length > 0, `${item.key} 的 zh 是空串`);
    if (item.zh) assert.equal(zh, item.zh);

    env.sandbox.setLanguage('en');
    const en = env.sandbox.t(item.key);
    assert.notEqual(en, item.key, `${item.key} 在 en 下没解析出来`);
    assert.doesNotMatch(en, /[\u4e00-\u9fff]/, `${item.key} 的英文值里还有中文：${en}`);
    assert.notEqual(en, zh, `${item.key} 切到英文后文案没变`);

    // 公共词典的键依然可用
    assert.equal(env.sandbox.t('nav_plan'), 'Training plan');
    env.sandbox.setLanguage('zh');
    assert.equal(env.sandbox.t('nav_plan'), '训练计划');
  }
});

test('en / zh 两份词条键集完全对齐（缺一个就会出现原文 key）', () => {
  const source = fs.readFileSync(path.join(FRONTEND_DIR, 'script.js'), 'utf8');
  const block = source.slice(
    source.indexOf('const translations = {'),
    source.indexOf('function t(key, params')
  );
  const keys = { en: new Set(), zh: new Set() };
  let current = null;
  for (const line of block.split('\n')) {
    const section = /^\s{2}(en|zh):\s*\{/.exec(line);
    if (section) {
      current = section[1];
      continue;
    }
    const entry = /^\s{4}([a-z][a-z0-9_]*):\s/.exec(line);
    if (entry && current) keys[current].add(entry[1]);
  }
  assert.ok(keys.en.size > 100, '解析 translations 失败');
  assert.deepEqual([...keys.en].sort(), [...keys.zh].sort());
});
