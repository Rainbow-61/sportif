/**
 * 训练计划页四项统计"一行展示"的守门。
 *
 * 背景：`.dashboard-grid` 基础样式是两列（2×2），第一版只写了
 * `.dashboard-grid--stats { grid-template-columns: repeat(4, ...) }`（特异性 0,1,0），
 * 被 `styles.css` 里既有的
 *   `.home-shell .dashboard-grid { grid-template-columns: minmax(0, 1.7fr) minmax(260px, .72fr) }`
 * （特异性 0,2,0）压住 —— **特异性优先于源码顺序**，所以把它放到文件末尾依然无效，
 * 页面照旧 2×2，且没有任何报错。这类"改了等于没改"的静默失效必须由断言守住。
 *
 * 这里不引入 CSS 引擎，只做两件事：
 *  ① 确认 `training-plan.html` 的统计容器确实带修饰类、且位于 `.home-shell` 之内
 *     （选择器前缀写对了才有意义）；
 *  ② 在 styles.css 的**顶层规则**里模拟一次层叠（特异性 → 源码顺序），
 *     断言最终胜出者声明的就是四列。
 * 简化：选择器只按"类名是否都在元素类集合里、且不含标签/ID 选择器"判断匹配，
 * 且只比较顶层规则（`@media` 内的规则不计入"宽视口"这一基准场景）。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const HTML = fs.readFileSync(path.join(FRONTEND_DIR, 'training-plan.html'), 'utf8');
const CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'styles.css'), 'utf8');

/** 顶层规则（`@media` 等 at-rule 整块跳过，只留"宽视口"下的基准声明）。 */
function topLevelRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf('{', i);
    if (open === -1) break;
    const selector = src.slice(i, open).trim();
    if (selector.startsWith('@')) {
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === '{') depth += 1;
        else if (src[j] === '}') depth -= 1;
        j += 1;
      }
      i = j;
      continue;
    }
    const close = src.indexOf('}', open);
    rules.push({ selector, body: src.slice(open + 1, close), index: open });
    i = close + 1;
  }
  return rules;
}

/** [id, class, type] 计数：CSS 层叠用的三段特异性。 */
function specificity(selector) {
  const ids = (selector.match(/#[\w-]+/g) || []).length;
  const classes = (selector.match(/\.[\w-]+/g) || []).length
    + (selector.match(/\[[^\]]*\]/g) || []).length
    + (selector.match(/:(?!:)[\w-]+/g) || []).length;
  const types = (selector.match(/(^|[\s>+~])([a-zA-Z][\w-]*)/g) || []).length;
  return [ids, classes, types];
}

function beats(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.spec[i] !== b.spec[i]) return a.spec[i] > b.spec[i];
  }
  return a.index > b.index; // 特异性相同则后出现者胜
}

test('训练计划页：统计容器带修饰类，且位于 .home-shell 之内', () => {
  const grid = HTML.indexOf('id="statusCards"');
  assert.notEqual(grid, -1, 'statusCards 容器不见了');
  const tagStart = HTML.lastIndexOf('<div', grid);
  const tag = HTML.slice(tagStart, HTML.indexOf('>', grid));
  assert.match(tag, /class="[^"]*dashboard-grid[^"]*"/, 'statusCards 必须是 .dashboard-grid');
  assert.match(tag, /dashboard-grid--stats/, 'statusCards 缺少一行展示的修饰类 .dashboard-grid--stats');

  // 统计容器必须仍在 .home-shell 内部，否则带前缀的选择器写法本身就是错的。
  const shell = HTML.lastIndexOf('home-shell', grid);
  assert.notEqual(shell, -1, '统计容器不在 .home-shell 内，前缀选择器需要重新确认');
  const between = HTML.slice(shell, grid);
  const opens = (between.match(/<div\b/g) || []).length;
  const closes = (between.match(/<\/div>/g) || []).length;
  assert.ok(opens > closes, '.home-shell 在统计容器之前就闭合了');
});

test('训练计划页：层叠后胜出的 grid-template-columns 是四列', () => {
  const elementClasses = new Set(['home-shell', 'dashboard-grid', 'dashboard-grid--stats']);
  const candidates = topLevelRules(CSS)
    .filter((rule) => /grid-template-columns/.test(rule.body))
    .filter((rule) => {
      const classes = rule.selector.match(/\.[\w-]+/g) || [];
      if (classes.length === 0) return false;
      if (/#/.test(rule.selector)) return false;
      if (!classes.every((cls) => elementClasses.has(cls.slice(1)))) return false;
      // 去掉类名后不应残留标签/组合子之外的实质选择器
      return rule.selector.replace(/\.[\w-]+/g, '').trim() === '';
    })
    .map((rule) => ({ ...rule, spec: specificity(rule.selector) }));

  assert.ok(candidates.length >= 2, '没有找到互相竞争的 .dashboard-grid 列定义，断言失去意义');

  const winner = candidates.reduce((best, cur) => (beats(cur, best) ? cur : best));
  const declared = winner.body.match(/grid-template-columns:\s*([^;]+)/)[1].trim();
  // `repeat(4, minmax(...))` → 4 列；没写 repeat 时按 minmax/1fr 轨道个数数。
  const repeat = declared.match(/repeat\(\s*(\d+)\s*,/);
  const columns = repeat
    ? Number(repeat[1])
    : (declared.match(/minmax\([^)]*\)|[\d.]+fr/g) || []).length;
  assert.equal(columns, 4, `胜出的规则是 ${winner.selector} → ${declared}，不是四列（四项统计会掉回 2×2）`);
  assert.match(winner.selector, /\.home-shell/, '胜出的规则必须带 .home-shell 前缀才压得住既有规则');
});
