/**
 * 页面完整性守门（清理掉 body / profile / community / Genes 之后）。
 *
 * 这一批页面是"被替换了但一直没删"的遗留物：
 *  · `body.html`        —— 自写内联 SVG 肌肉图 + `homepage-map.js`，已被 `physique.html`（MuscleMap）取代；
 *  · `profile.html`     —— 运动档案表单，只写 localStorage，且训练模块子导航指向不存在的 `training.html`；
 *  · `community.html`   —— 只有骨架卡片的空壳；
 *  · `frontend/Genes/*` —— 5 个静态基因页，只被 `script.js` 的档案夹（binder）模态框 fetch。
 *
 * 删除它们连带删掉了 `profile-app.js`、`homepage-map.js`、`data/profile-repository.js`、
 * `script.js` 里的档案夹/基因卡/modal 代码，以及 `styles.css` 中所有
 * "选择器里的类名在前端已完全无人引用" 的规则（84484 → 47868 字节）。
 *
 * 这里守住四件事：
 *  ① 被删的页面/脚本不能复活，也不能再被任何前端文件引用；
 *  ② 每个页面里的本地 href/src 必须指向真实存在的文件（死链 = 404）；
 *  ③ 各页导航项必须与 `nav-component.js` 的标准导航一致；
 *  ④ i18n 键既不能缺失（页面会显示原始 key 字符串），也不能有死键。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const REMOVED_FILES = [
  'body.html',
  'profile.html',
  'community.html',
  'Genes/ACTN3.html',
  'Genes/AMPD1.html',
  'Genes/COL12A1.html',
  'Genes/GDF5.html',
  'Genes/MYBPC3.html',
  'profile-app.js',
  'homepage-map.js',
  'data/profile-repository.js',
];

const REMOVED_REFERENCES = [
  'body.html',
  'profile.html',
  'community.html',
  'Genes/ACTN3.html',
  'Genes/AMPD1.html',
  'Genes/COL12A1.html',
  'Genes/GDF5.html',
  'Genes/MYBPC3.html',
  'profile-app.js',
  'overall_ability.html',
  'specific_sports.html',
  'training.html',
  'training-detail.html',
];

/** 断言本身也要提到这些名字，扫描时互相跳过。 */
const SELF = 'page-integrity.test.mjs';

/** 前端所有 HTML / JS / MJS（同 i18n 清理脚本的语料范围）。
 *  排除 tests/：测试不是随页面发布的代码，里面出现的键名不代表界面需要它。 */
function frontendFiles(dir = FRONTEND_DIR, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'tests') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) frontendFiles(full, found);
    else if (/\.(html|js|mjs)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const read = (file) => fs.readFileSync(file, 'utf8');
const relative = (file) => path.relative(FRONTEND_DIR, file).split(path.sep).join('/');

test('被删除的页面与脚本不再存在', () => {
  const alive = REMOVED_FILES.filter((f) => fs.existsSync(path.join(FRONTEND_DIR, f)));
  assert.deepEqual(alive, [], `这些文件已被删除，不该复活：${alive.join(', ')}`);
  assert.equal(fs.existsSync(path.join(FRONTEND_DIR, 'Genes')), false, 'Genes/ 目录应整目录删除');
});

test('前端没有任何文件再引用已删除的页面 / 死页面', () => {
  const offenders = [];
  for (const file of frontendFiles()) {
    if (file.endsWith(SELF)) continue;
    const text = read(file);
    for (const target of REMOVED_REFERENCES) {
      if (!text.includes(target)) continue;
      // 注释里提到旧文件是合理的说明（如 muscle-map-mapping.js 记录映射来源），只拦真正的引用
      const lines = text.split('\n').filter((line) => line.includes(target));
      const real = lines.filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && !/'[^']*'[^:]*:$/.test(line));
      if (real.length) offenders.push(`${relative(file)} -> ${target}`);
    }
  }
  assert.deepEqual(offenders, [], `仍有指向已删除页面的引用：\n${offenders.join('\n')}`);
});

test('每个页面里的本地 href/src 都指向真实存在的文件', () => {
  const missing = [];
  for (const file of frontendFiles()) {
    if (!file.endsWith('.html')) continue;
    const dir = path.dirname(file);
    for (const match of read(file).matchAll(/(?:href|src)="([^"]+)"/g)) {
      const target = match[1].split('?')[0].split('#')[0];
      if (!target || /^(https?:|mailto:|data:|javascript:|#|\/)/.test(target)) continue;
      if (!fs.existsSync(path.join(dir, target))) missing.push(`${relative(file)} -> ${target}`);
    }
  }
  assert.deepEqual(missing, [], `存在死链：\n${missing.join('\n')}`);
});

test('各页导航项与 nav-component.js 的标准导航一致', () => {
  const component = read(path.join(FRONTEND_DIR, 'nav-component.js'));
  const standard = [...component.matchAll(/\{\s*href:\s*'([^']+)',\s*label:\s*'([^']+)'/g)].map(
    (m) => `${m[1]}|${m[2]}`
  );
  assert.deepEqual(standard, [
    'index.html|首页',
    'training-plan.html|训练计划',
    'exercise-library.html|动作库',
    'physique.html|体质画像',
    'genes.html|基因档案',
    'my.html|我的',
  ]);

  const pages = fs
    .readdirSync(FRONTEND_DIR)
    .filter((f) => f.endsWith('.html'))
    .map((f) => path.join(FRONTEND_DIR, f))
    .filter((f) => /product-nav--rail/.test(read(f)) && !/nav-component\.js/.test(read(f)));

  const mismatched = [];
  for (const file of pages) {
    const nav = /<nav class="product-nav product-nav--rail"[\s\S]*?<\/nav>/.exec(read(file));
    if (!nav) continue;
    const items = [...nav[0].matchAll(/href="([^"]+)"><span[^>]*>([^<]+)<\/span>/g)].map(
      (m) => `${m[1]}|${m[2]}`
    );
    const hrefs = items.map((i) => i.split('|')[0]);
    const expected = standard.map((s) => s.split('|')[0]);
    if (hrefs.length && JSON.stringify(hrefs) !== JSON.stringify(expected)) {
      mismatched.push(`${path.basename(file)}\n  实际: ${hrefs.join(', ')}\n  期望: ${expected.join(', ')}`);
    }
  }
  assert.deepEqual(mismatched, [], `这些页面的导航与标准导航不一致：\n${mismatched.join('\n')}`);
});

test('i18n：页面用到的每个键都在 en / zh 中定义', () => {
  const script = read(path.join(FRONTEND_DIR, 'script.js'));
  const block = script.slice(script.indexOf('const translations = {'), script.indexOf('function t(key, params'));

  const defined = { en: new Set(), zh: new Set() };
  let current = null;
  for (const line of block.split('\n')) {
    const lang = /^\s{2}(en|zh):\s*\{/.exec(line);
    if (lang) {
      current = lang[1];
      continue;
    }
    const key = /^\s{4}([a-z][a-z0-9_]*):\s/.exec(line);
    if (key && current) defined[current].add(key[1]);
  }
  assert.ok(defined.en.size > 50 && defined.zh.size > 50, '解析 translations 失败');
  assert.deepEqual(
    [...defined.en].sort(),
    [...defined.zh].sort(),
    'en 与 zh 的键必须一一对应'
  );

  const used = new Set();
  for (const file of frontendFiles()) {
    const text = read(file);
    for (const m of text.matchAll(/data-i18n(?:-title|-aria-label|-placeholder)?="([a-z0-9_]+)"/g)) used.add(m[1]);
    for (const m of text.matchAll(/\bt\('([a-z0-9_]+)'/g)) used.add(m[1]);
  }

  const missing = [...used].filter((k) => !defined.en.has(k)).sort();
  assert.deepEqual(missing, [], `这些键没有定义（页面会直接显示 key）：${missing.join(', ')}`);
});

test('i18n：没有无人引用的死键', () => {
  const files = frontendFiles();
  const script = read(path.join(FRONTEND_DIR, 'script.js'));
  const block = script.slice(script.indexOf('const translations = {'), script.indexOf('function t(key, params'));
  const allKeys = new Set([...block.matchAll(/^\s{4}([a-z][a-z0-9_]*):\s/mg)].map((m) => m[1]));

  const corpus = files
    .map((f) => (f.endsWith('script.js') ? '' : read(f)))
    .join('\n')
    .concat('\n', script.slice(0, script.indexOf('const translations = {')) + script.slice(script.indexOf('function t(key, params')));

  const dead = [...allKeys].filter((k) => !new RegExp(`\\b${k}\\b`).test(corpus)).sort();
  assert.deepEqual(dead, [], `这些翻译键已无人引用，应删除：${dead.join(', ')}`);
});
