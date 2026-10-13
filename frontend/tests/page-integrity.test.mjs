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
import vm from 'node:vm';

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

/** 在沙箱里执行 i18n/<page>.js，取出它挂到 window.SPORTIF_I18N_PAGE 的词条。
 *  直接跑代码而不是正则解析，格式怎么排都不会读错。 */
function loadPageDictionaries() {
  const dir = path.join(FRONTEND_DIR, 'i18n');
  const merged = new Map();
  if (!fs.existsSync(dir)) return merged;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const sandbox = { window: {} };
    sandbox.window.window = sandbox.window;
    vm.createContext(sandbox);
    new vm.Script(read(path.join(dir, file)), { filename: `i18n/${file}` }).runInContext(sandbox);
    const dict = sandbox.window.SPORTIF_I18N_PAGE || {};
    for (const [key, value] of Object.entries(dict)) {
      if (merged.has(key) && JSON.stringify(merged.get(key)) !== JSON.stringify(value)) {
        throw new Error(`i18n/${file} 里的键 ${key} 与其它页面词典冲突`);
      }
      merged.set(key, { ...value, __file: `i18n/${file}` });
    }
  }
  return merged;
}

/** script.js 公共词典（en / zh 两份）。 */
function loadCommonDictionary() {
  const block = read(path.join(FRONTEND_DIR, 'script.js'));
  const slice = block.slice(block.indexOf('const translations = {'), block.indexOf('function t(key, params'));
  const keys = { en: new Set(), zh: new Set() };
  let current = null;
  for (const line of slice.split('\n')) {
    const section = /^\s{2}(en|zh):\s*\{/.exec(line);
    if (section) {
      current = section[1];
      continue;
    }
    const entry = /^\s{4}([a-z][a-z0-9_]*):\s/.exec(line);
    if (entry && current) keys[current].add(entry[1]);
  }
  return keys;
}

/** 页面/脚本里实际用到的 i18n 键。 */
function collectUsedKeys() {
  const used = new Set();
  for (const file of frontendFiles()) {
    const text = read(file);
    for (const m of text.matchAll(/data-i18n(?:-html|-title|-aria-label|-placeholder)?="([a-z0-9_]+)"/g)) {
      used.add(m[1]);
    }
    for (const m of text.matchAll(/\bt\('([a-z0-9_]+)'/g)) used.add(m[1]);
  }
  return used;
}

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

test('导航统一由 nav-component.js 生成，且各页位置/顺序一致', () => {
  const component = read(path.join(FRONTEND_DIR, 'nav-component.js'));
  const items = [...component.matchAll(/\{\s*href:\s*'([^']+)',\s*key:\s*'([^']+)'/g)].map((m) => ({
    href: m[1],
    key: m[2],
  }));
  assert.deepEqual(
    items.map((i) => i.href),
    [
      'index.html',
      'training-plan.html',
      'exercise-library.html',
      'sports.html',
      'physique.html',
      'genes.html',
      'my.html',
    ],
    'nav-component.js 的标准导航项/顺序发生了变化'
  );
  for (const item of items) {
    assert.match(item.key, /^nav_[a-z_]+$/, `${item.href} 的导航文案必须走 nav_* i18n 键`);
  }

  // 每个带主导航的页面：都必须是"空 nav + 引入 nav-component.js + home-shell 栅格"
  const offenders = [];
  for (const name of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html'))) {
    const html = read(path.join(FRONTEND_DIR, name));
    if (!/product-nav--rail/.test(html)) continue;
    if (!/nav-component\.js/.test(html)) {
      offenders.push(`${name}: 未引入 nav-component.js`);
      continue;
    }
    const nav = /<nav class="product-nav product-nav--rail"[\s\S]*?<\/nav>/.exec(html);
    if (nav && /<a\s/.test(nav[0])) {
      offenders.push(`${name}: <nav> 里仍有手写链接，应交给 nav-component.js 统一生成`);
    }
    if (!/page-shell[^"]*home-shell/.test(html)) {
      offenders.push(`${name}: 缺少 home-shell（左侧栏栅格不会生效）`);
    }
  }
  assert.deepEqual(offenders, [], `导航未统一：\n${offenders.join('\n')}`);
});

test('i18n：页面用到的每个键都在公共词典或页面词典中定义，且两种语言齐全', () => {
  const common = loadCommonDictionary();
  assert.ok(common.en.size > 50 && common.zh.size > 50, '解析 script.js 的 translations 失败');
  assert.deepEqual([...common.en].sort(), [...common.zh].sort(), '公共词典 en / zh 键必须一一对应');

  const page = loadPageDictionaries();

  // 页面词典：每个键都必须两种语言都有，且值不能为空
  const incomplete = [];
  for (const [key, value] of page) {
    for (const lang of ['zh', 'en']) {
      if (typeof value[lang] !== 'string' || !value[lang].trim()) {
        incomplete.push(`${value.__file} :: ${key}.${lang}`);
      }
    }
  }
  assert.deepEqual(incomplete, [], `页面词典缺词：\n${incomplete.join('\n')}`);

  const used = collectUsedKeys();
  const missing = [...used]
    .filter((k) => !common.en.has(k) && !page.has(k))
    .sort();
  assert.deepEqual(missing, [], `这些键没有定义（页面会直接显示 key）：${missing.join(', ')}`);
});

test('i18n：每个页面用到的键都能被"它自己加载的词典"解析', () => {
  const common = loadCommonDictionary();
  const page = loadPageDictionaries();

  const offenders = [];
  for (const name of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html'))) {
    const html = read(path.join(FRONTEND_DIR, name));
    if (!/data-i18n/.test(html)) continue;

    // 该页面实际引入的页面词典
    const loaded = new Set(
      [...html.matchAll(/<script[^>]+src="(i18n\/[^"]+\.js)"/g)].map((m) => m[1])
    );
    const used = new Set(
      [...html.matchAll(/data-i18n(?:-html|-title|-aria-label|-placeholder)?="([a-z0-9_]+)"/g)].map(
        (m) => m[1]
      )
    );

    for (const key of used) {
      if (common.en.has(key)) continue;
      const entry = page.get(key);
      if (!entry) {
        offenders.push(`${name} -> ${key}（没有任何词典定义它）`);
      } else if (!loaded.has(entry.__file)) {
        offenders.push(`${name} -> ${key}（定义在 ${entry.__file}，但页面没引入它）`);
      }
    }
  }
  assert.deepEqual(offenders, [], `页面词典未正确加载：\n${offenders.join('\n')}`);
});

test('i18n：本地 t(key, 内联兜底) 的中文兜底必须与词典 zh 完全一致', () => {
  // physique-app.js / body-map-musclemap.js 这类文件会在浏览器外被 Node 直接 import，
  // 拿不到全局 t()，所以自带"内联中文兜底"。兜底与词典 zh 是两份来源，必须一致，
  // 否则测试断言的中文和用户实际看到的中文会悄悄分叉。
  const page = loadPageDictionaries();
  const offenders = [];
  const pattern = /\bt\(\s*'([a-z0-9_]+)'\s*,\s*'((?:[^'\\]|\\.)*)'/g;

  for (const file of frontendFiles()) {
    const text = read(file);
    for (const m of text.matchAll(pattern)) {
      const [, key, rawFallback] = m;
      const entry = page.get(key);
      if (!entry) continue; // 公共词典里的键不用内联兜底
      const fallback = rawFallback.replace(/\\(['"\\])/g, '$1');
      if (fallback !== entry.zh) {
        offenders.push(
          `${relative(file)}\n  t('${key}', '${fallback}')\n  但 ${entry.__file} 的 zh 是 '${entry.zh}'`
        );
      }
    }
  }
  assert.deepEqual(offenders, [], `内联中文兜底与词典 zh 不一致：\n${offenders.join('\n')}`);
});

test('i18n：HTML 里不留未接入 i18n 的中文文本', () => {
  // 允许的例外，只有三类：
  //   · 语言切换按钮的字面量「中」（它就是语言标签本身）；
  //   · **自身或任意祖先**带 data-i18n* 的元素 —— 内联中文是"JS 未加载时的兜底"，
  //     也是文案的唯一中文出处（所以必须逐层判断祖先，不能只看当前标签）；
  //   · **运行时会整块重写**的元素（有 id 且该 id 被前端 JS 取用，如 `#exerciseProgress` 的
  //     「动作 1/8」）。这类静态文字只是占位，挂 data-i18n 反而会被 updateI18n() 无参调用，
  //     把 `{current}/{total}` 原样写进页面。
  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
    'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const offenders = [];

  // 被 JS 取用的 id：这些元素的内容由脚本渲染，静态文字不算漏配 i18n
  const scriptDrivenIds = new Set();
  for (const file of frontendFiles()) {
    if (!/\.(js|mjs)$/.test(file)) continue;
    const js = read(file);
    for (const m of js.matchAll(/getElementById\(\s*['"`]([\w-]+)['"`]/g)) scriptDrivenIds.add(m[1]);
    for (const m of js.matchAll(/querySelector\(\s*['"`]#([\w-]+)['"`]/g)) scriptDrivenIds.add(m[1]);
  }

  for (const name of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html'))) {
    const html = read(path.join(FRONTEND_DIR, name))
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '');

    const stack = [];
    const covered = () => stack.length > 0 && stack[stack.length - 1];
    const tags = [...html.matchAll(/<\/?([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)];

    for (const token of tags) {
      const [raw, tag, attrs, text] = token;
      if (tag) {
        const isClose = raw.startsWith('</');
        const selfClosing = /\/>$/.test(raw) || VOID_TAGS.has(tag.toLowerCase());
        if (isClose) {
          stack.pop();
        } else if (!selfClosing) {
          const id = /id="([\w-]+)"/.exec(attrs);
          const hasI18n = /data-i18n/.test(attrs)
            || /class="[^"]*lang-btn/.test(attrs)
            || (id && scriptDrivenIds.has(id[1]));
          stack.push(covered() || hasI18n);
        }
        continue;
      }
      if (!text || !/[\u4e00-\u9fff]/.test(text)) continue;
      if (covered()) continue;
      offenders.push(`${name}: ${text.trim().slice(0, 40)}`);
    }
  }
  assert.deepEqual(offenders, [], `这些中文没有接入 i18n：\n${offenders.join('\n')}`);
});

test('i18n：没有无人引用的死键（公共词典与页面词典都要查）', () => {
  const script = read(path.join(FRONTEND_DIR, 'script.js'));
  const block = script.slice(script.indexOf('const translations = {'), script.indexOf('function t(key, params'));
  const commonKeys = new Set([...block.matchAll(/^\s{4}([a-z][a-z0-9_]*):\s/mg)].map((m) => m[1]));
  const pageKeys = new Set(loadPageDictionaries().keys());

  // 语料：除了词典定义本身，其余前端代码都算"使用方"
  const dictionaryFiles = new Set(
    fs.existsSync(path.join(FRONTEND_DIR, 'i18n'))
      ? fs.readdirSync(path.join(FRONTEND_DIR, 'i18n')).map((f) => path.join(FRONTEND_DIR, 'i18n', f))
      : []
  );
  const corpus = frontendFiles()
    .filter((f) => !dictionaryFiles.has(f) && !f.endsWith(path.join('frontend', 'script.js')))
    .map((f) => read(f))
    .join('\n')
    .concat(
      '\n',
      script.slice(0, script.indexOf('const translations = {')) +
        script.slice(script.indexOf('function t(key, params'))
    );

  const dead = [...commonKeys, ...pageKeys]
    .filter((k) => !new RegExp(`\\b${k}\\b`).test(corpus))
    .sort();
  assert.deepEqual(dead, [], `这些翻译键已无人引用，应删除：${dead.join(', ')}`);
});
