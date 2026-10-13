/**
 * 设计 token 守门（Phase 1 收敛的产物）。
 *
 * 背景：`styles.css` 曾经有两代语义别名并存（`--panel/--text/--muted/--accent/--border`
 * 与 `--paper/--ink/--line/--accent-ink`），语义完全重叠、值只是各写一遍 —— 写样式的人
 * 随手挑一个，风格自然分裂；另有 20 个十六进制色、26 条 `0.2s` 与 200ms 混写、
 * 9 种 `border-radius` 取值散在文件里。收敛后：
 *
 *   ① 品牌原色 + 状态色  —— 只允许在 `:root` 出现颜色字面量
 *   ② 语义正名           —— 写样式只用这一层（每个角色一个名字）
 *   ③ 旧名别名           —— 值必须是 `var(正名)`，不许写字面量（否则又变成两个真相来源）
 *   ④ 尺度               —— 圆角 / 时长都有 token，正文不许回退成字面量
 *
 * 本测试守住上面四条，并给"尚未收敛的颜色"设一个只减不增的预算。
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'styles.css'), 'utf8');

/** 取出 `:root { ... }` 块（含花括号配平）。 */
function rootBlock(css) {
  const at = css.indexOf(':root');
  assert.notEqual(at, -1, '找不到 :root');
  const open = css.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return { start: open, end: i, text: css.slice(open + 1, i) };
    }
  }
  throw new Error(':root 花括号不配平');
}

const ROOT = rootBlock(CSS);
/** `:root` 之外的正文（去注释，避免注释里的示例值干扰统计）。 */
const BODY = (CSS.slice(0, ROOT.start) + CSS.slice(ROOT.end + 1)).replace(/\/\*[\s\S]*?\*\//g, '');
/** `:root` 里所有 token 的值（同样去注释）。 */
const ROOT_TEXT = ROOT.text.replace(/\/\*[\s\S]*?\*\//g, '');

function tokenDefs(text) {
  const map = new Map();
  // 按 `;` 切声明而不是按行：`--gulf-stripe` 这类值是跨行的渐变
  for (const m of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(m[1], m[2].replace(/\s+/g, ' ').trim());
  }
  return map;
}

const TOKENS = tokenDefs(ROOT_TEXT);

/** 含 @media 内嵌规则在内的所有规则（选择器 → 声明体）。 */
function allRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const stack = [];
  let buf = '';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '{') { stack.push(buf.trim()); buf = ''; }
    else if (ch === '}') {
      const prelude = stack.pop();
      if (prelude !== undefined && !prelude.startsWith('@')) {
        rules.push({ selector: prelude, body: buf });
      }
      buf = '';
    } else buf += ch;
  }
  return rules;
}

/** WCAG 相对亮度对比度（十六进制）。 */
function contrast(a, b) {
  const lum = (hex) => {
    const n = hex.replace('#', '');
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** 旧名别名：值必须是 var(正名)。 */
const ALIASES = [
  '--panel', '--panel-strong', '--paper', '--paper-warm',
  '--ink', '--ink-muted', '--ink-faint',
  '--muted', '--muted-dim', '--accent-ink',
];

/** 仍留在正文里的颜色（品牌色透明度阶梯 + 阴影 tint），Phase 3 重做配色时一并处理。
 *  只减不增：预算调低是好事，调高必须先想清楚为什么。 */
const RGBA_BUDGET = 26;

test('token 收录：每个 var(--x) 都能在 :root 解析到，或自带 fallback', () => {
  const all = (ROOT_TEXT + BODY).replace(/\s+/g, ' ');
  const missing = [];
  const re = /var\(\s*(--[\w-]+)\s*([,)])/g;
  let m;
  while ((m = re.exec(all)) !== null) {
    const [, name, next] = m;
    if (TOKENS.has(name)) continue;
    // 允许 var(--x, fallback) 这种"可选覆盖钩子"，但必须真的给了 fallback
    if (next === ',') continue;
    if (!missing.includes(name)) missing.push(name);
  }
  assert.deepEqual(missing, [], `以下 token 被引用但 :root 未定义、也没有 fallback：${missing.join(', ')}`);
});

test('旧名别名只能是 var(正名)，不许再写字面量', () => {
  const bad = [];
  for (const name of ALIASES) {
    assert.ok(TOKENS.has(name), `别名 ${name} 丢了 —— 正文里还有大量引用指向它`);
    const value = TOKENS.get(name);
    if (!/^var\(\s*--[\w-]+\s*\)$/.test(value)) bad.push(`${name}: ${value}`);
  }
  assert.deepEqual(bad, [], `别名块里出现字面量（会重新分裂成两个真相来源）：\n  ${bad.join('\n  ')}`);
});

test('token 之间不许自引用或成环（否则该 token 整体失效）', () => {
  // 真实事故：`#e05252` 被当裸字符串全局替换，把 :root 里的 `--danger-line: #e05252;`
  // 也换成了 `--danger-line: var(--danger-line);` —— 定义还在、名字还在，
  // 但任何 `var(--danger-line)` 都是 invalid at computed-value time，那个属性等于白写。
  // ⚠️ 只检查"名字是否存在"的断言抓不到它（见上一条测试），必须单独走一遍引用图。
  const cycles = [];
  for (const name of TOKENS.keys()) {
    const seen = new Set();
    let cur = name;
    while (cur && TOKENS.has(cur)) {
      if (seen.has(cur)) {
        cycles.push(`${name} → … → ${cur}`);
        break;
      }
      seen.add(cur);
      const ref = TOKENS.get(cur).match(/var\(\s*(--[\w-]+)/);
      cur = ref ? ref[1] : null;
    }
  }
  assert.deepEqual(cycles, [], `token 引用成环：\n  ${cycles.join('\n  ')}`);
});

test('每条声明解析 var() 后都不该残留 var(（残留 = 引用了不存在的 token）', () => {
  const resolve = (input) => {
    let value = input;
    for (let guard = 0; guard < 30; guard += 1) {
      const at = value.indexOf('var(');
      if (at === -1) return value;
      let depth = 0;
      let end = -1;
      for (let i = at + 3; i < value.length; i += 1) {
        if (value[i] === '(') depth += 1;
        else if (value[i] === ')') {
          depth -= 1;
          if (depth === 0) { end = i; break; }
        }
      }
      if (end === -1) return value;
      const inner = value.slice(at + 4, end);
      let cut = -1;
      let d = 0;
      for (let i = 0; i < inner.length; i += 1) {
        if (inner[i] === '(') d += 1;
        else if (inner[i] === ')') d -= 1;
        else if (inner[i] === ',' && d === 0) { cut = i; break; }
      }
      const name = (cut === -1 ? inner : inner.slice(0, cut)).trim();
      const fallback = cut === -1 ? null : inner.slice(cut + 1).trim();
      if (TOKENS.has(name)) value = value.slice(0, at) + TOKENS.get(name) + value.slice(end + 1);
      else if (fallback !== null) value = value.slice(0, at) + fallback + value.slice(end + 1);
      else return value;
    }
    return value;
  };

  const offenders = [];
  for (const m of CSS.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    const [, prop, value] = m;
    if (!value.includes('var(')) continue;
    const resolved = resolve(value.trim());
    if (resolved.includes('var(')) offenders.push(`${prop}: ${value.trim()} → ${resolved}`);
  }
  assert.deepEqual(offenders, [], `这些声明解析后仍有未定义引用：\n  ${offenders.join('\n  ')}`);
});

test('颜色只能发生在 :root：正文里不得再出现十六进制色', () => {
  const hexes = [...BODY.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
  assert.deepEqual(hexes, [], `正文里出现十六进制色字面量：${[...new Set(hexes)].join(', ')}`);
});

test('正文 rgba 字面量只减不增（当前是待收敛的品牌色阶梯）', () => {
  const literals = [...BODY.matchAll(/rgba?\([^)]*\)/g)].map((m) => m[0]);
  assert.ok(
    literals.length <= RGBA_BUDGET,
    `正文 rgba 字面量 ${literals.length} 个，超过预算 ${RGBA_BUDGET}。`
    + `\n新增颜色请先问"它是哪个角色"，能从 token 复用就不要写字面量：\n  ${[...new Set(literals)].join('\n  ')}`,
  );
});

test('圆角与时长不得回退成字面量（正文里必须走 token）', () => {
  const badRadius = [...BODY.matchAll(/border-radius:\s*(\d+px(?: \d+px)*|999px)/g)].map((m) => m[1]);
  assert.deepEqual(badRadius, [], `正文里还有裸圆角值：${[...new Set(badRadius)].join(', ')}`);

  const badDuration = [...BODY.matchAll(/(^|[^\w.])(0?\.\d+s|\d+(?:\.\d+)?ms)\b/g)].map((m) => m[2]);
  // 动画时长（reveal / splash 等一次性动效）尚未收敛到尺度，允许存在；
  // 但 transition 里的 160/200/300ms 与 0.2s 必须走 --duration-*。
  const banned = badDuration.filter((d) => ['0.2s', '.2s', '160ms', '200ms', '300ms'].includes(d));
  assert.deepEqual(banned, [], `transition 时长应走 --duration-*：${[...new Set(banned)].join(', ')}`);
});

/** 块面色：只能做 background / border / fill / stroke，**不能**写进 color。
 *  对纸白卡片的实测：黄 1.63 / 蓝 2.77 / 绿 3.15:1 —— 看起来是"淡淡的彩色字"，
 *  实际读不出来；文字必须走 -text 档。
 *  ⚠️ **红色不在名单里**：它是唯一"块面与文字都能用"的颜色
 *  （#8c261e 对纸白 8.07 / 对底色 6.57:1），页面标题与危险态正靠它。 */
const BLOCK_COLORS = [
  '--accent', '--accent-hover', '--accent-ink', '--accent-2',
  '--success', '--brand-yellow', '--brand-blue', '--brand-green',
];

/** 间距里仍"离档位"的值：多为逐处细调（14px / 10px / 2px…）。
 *  只减不增 —— 新增间距请用 --space-*（4px 基：4/8/12/16/24/32/48/64）。 */
const SPACE_LITERAL_BUDGET = 62;

test('字号必须走 --text-* 档（只允许 clamp() 这类流体值）', () => {
  const offenders = [];
  for (const rule of allRules(CSS)) {
    for (const d of rule.body.split(';')) {
      const i = d.indexOf(':');
      if (i === -1 || d.slice(0, i).trim() !== 'font-size') continue;
      const value = d.slice(i + 1).trim();
      // 允许：token、clamp()（流体标题：字号随视口插值，没法归到固定档）
      if (/^var\(--text-[\w]+\)$/.test(value) || /^clamp\(/.test(value)) continue;
      offenders.push(`${rule.selector.replace(/\s+/g, ' ')} { font-size: ${value} }`);
    }
  }
  assert.deepEqual(offenders, [],
    `字号应走 --text-2xs/xs/sm/base/lg/xl/2xl/3xl/4xl/5xl：\n  ${offenders.join('\n  ')}`);
});

test('间距走 --space-*（离档位的值只减不增）', () => {
  const FREE = /^(0|auto|inherit|none|100%|50%)$/;
  const leftover = [];
  for (const rule of allRules(CSS)) {
    for (const d of rule.body.split(';')) {
      const i = d.indexOf(':');
      if (i === -1) continue;
      const prop = d.slice(0, i).trim();
      if (!/^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left))?$/.test(prop)) continue;
      const value = d.slice(i + 1).trim();
      const free = value.split(/\s+/).filter((p) => p && !p.startsWith('var(') && !FREE.test(p));
      if (free.length) leftover.push(`${rule.selector.replace(/\s+/g, ' ')} { ${prop}: ${value} }`);
    }
  }
  assert.ok(leftover.length <= SPACE_LITERAL_BUDGET,
    `间距离档位的值 ${leftover.length} 处，超过预算 ${SPACE_LITERAL_BUDGET}。`
    + `\n新增间距请用 --space-1..8（4/8/12/16/24/32/48/64px）：\n  ${leftover.slice(0, 10).join('\n  ')}`);
});

test('字号与间距档位 token 必须齐备（尺度被删了要立刻发现）', () => {
  for (const name of ['--text-2xs', '--text-xs', '--text-sm', '--text-base', '--text-lg',
    '--text-xl', '--text-2xl', '--text-3xl', '--text-4xl', '--text-5xl',
    '--space-1', '--space-2', '--space-3', '--space-4', '--space-5', '--space-6', '--space-7', '--space-8',
    '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl']) {
    assert.ok(TOKENS.has(name), `缺少尺度 token ${name}`);
  }
});

test('块面色不得用作文字色（必须走 -text 文字档）', () => {
  const offenders = [];
  for (const rule of allRules(CSS)) {
    const m = rule.body.match(/(^|;)\s*color:\s*([^;]+);/);
    if (!m) continue;
    const value = m[2].trim();
    const hit = BLOCK_COLORS.find((t) => new RegExp(`^var\\(${t}\\)$`).test(value));
    if (hit) offenders.push(`${rule.selector.replace(/\s+/g, ' ')} { color: ${value} }`);
  }
  assert.deepEqual(offenders, [],
    '这些地方把"块面色"当文字用了（对比度 1.63–3.15:1，读不出来）：'
    + `\n  ${offenders.join('\n  ')}`
    + '\n改用 --accent-text / --accent-2-text / --success-text / --danger-text。');
});

test('文字档 token 齐备（块面色各有对应的可读文字档）', () => {
  // token 的值可能是 var(另一个 token)（如 --surface: var(--brand-paper)），
  // 算对比度前要先跟一层引用，否则拿到 "var(...)" 会算出 NaN。
  const resolveToken = (name) => {
    let v = TOKENS.get(name) ?? '';
    for (let i = 0; i < 5 && v.includes('var('); i += 1) {
      const ref = v.match(/var\(\s*(--[\w-]+)\s*\)/);
      if (!ref || !TOKENS.has(ref[1])) break;
      v = TOKENS.get(ref[1]);
    }
    return v.trim();
  };

  for (const [name, min] of [['--accent-text', 4.5], ['--accent-2-text', 4.5], ['--success-text', 4.5], ['--danger-text', 4.5]]) {
    assert.ok(TOKENS.has(name), `缺少文字档 token ${name}`);
    const value = resolveToken(name);
    assert.match(value, /^#[0-9a-f]{6}$/i, `${name} 应是具体色值，实际是 ${value}`);
    // 对纸白卡片（--surface）实际算一遍对比度，避免以后改了值却没人复核
    const ratio = contrast(value, resolveToken('--surface'));
    assert.ok(ratio >= min, `${name} 对纸白卡片只有 ${ratio.toFixed(2)}:1（需 ≥${min}）`);
  }
});
