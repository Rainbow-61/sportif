/**
 * 排版位置守门：**同等位置必须同一字族**，且字族只能来自 token。
 *
 * 背景：改造前"页面主标题"这一个位置有 5 种实现 ——
 *   `.archive-title`（衬线，training-plan / exercise-library）、
 *   `.gene-detail-title`（gene-detail-app.js 注入，继承无衬线）、
 *   `.feedback-title`（无衬线）、
 *   内联 font-size 的裸 h1（index / 认证页，无衬线）、
 *   完全没有类名的 h1（my / physique，无衬线）。
 * 加上 genes.html / gene-detail.html 的标题是 JS 动态渲染的，类名清单追不上，
 * 所以统一规则写在**元素选择器**上（h1/h2/h3），本测试守住这条规则不被绕过。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const CSS = fs.readFileSync(path.join(FRONTEND_DIR, 'styles.css'), 'utf8');
const NO_COMMENTS = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** 顶层 + @media 内的所有规则（选择器 → 声明体）。 */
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
        rules.push({ context: stack.filter((p) => p.startsWith('@')).join(' '), selector: prelude, body: buf });
      }
      buf = '';
    } else buf += ch;
  }
  return rules;
}

const RULES = allRules(CSS);

test('字族只能来自 token（不许再写字族字面量）', () => {
  const offenders = [];
  for (const rule of RULES) {
    const m = rule.body.match(/font-family:\s*([^;]+);/);
    if (!m) continue;
    const value = m[1].replace(/\s+/g, ' ').trim();
    // 允许：token、inherit。其余（"IBM Plex Mono", monospace / 'Space Grotesk', sans-serif …）
    // 一律视为硬编码 —— 它们曾经让同一族出现 4 种写法、fallback 链还不一致。
    if (/^var\(--font-[a-z]+\)$/.test(value) || value === 'inherit') continue;
    offenders.push(`${rule.selector} { font-family: ${value} }`);
  }
  assert.deepEqual(offenders, [], `字族字面量应改为 token：\n  ${offenders.join('\n  ')}`);
});

test('标题位置（页面主标题 / 区块标题 / 卡片标题）统一走衬线，且用元素选择器覆盖', () => {
  const rule = RULES.find((r) => /h1:not\(\.splash-screen__wordmark\)/.test(r.selector));
  assert.ok(rule, '找不到标题位置的统一规则（应以 h1:not(.splash-screen__wordmark) 起头）');
  const sel = rule.selector.replace(/\s+/g, ' ');
  for (const need of ['h1:not(.splash-screen__wordmark)', 'h2', 'h3']) {
    assert.ok(sel.includes(need), `标题规则必须包含 ${need}（否则 JS 注入或新页面会漏掉）`);
  }
  assert.match(rule.body, /font-family:\s*var\(--font-serif\)/,
    '标题位置应统一为 --font-serif；要整体换族就改这一处');
});

test('数值位置统一走等宽（统计卡与质量分曾被漏掉）', () => {
  for (const sel of ['.stat-value', '.quality-value']) {
    // 注意：同一个类可能有多条规则（字号/颜色各一条），必须找**声明 font-family 的那条**
    const rule = RULES.find((r) => r.selector.replace(/\s+/g, ' ').includes(sel)
      && /font-family:/.test(r.body));
    assert.ok(rule, `数值位置 ${sel} 缺少字族规则`);
    assert.match(rule.body, /font-family:\s*var\(--font-mono\)/, `${sel} 应是等宽（与其它数值位置一致）`);
  }
});

test('页内 <style> 不得给标题另立字族（只允许 inherit / 等宽计时器）', () => {
  const offenders = [];
  for (const file of fs.readdirSync(FRONTEND_DIR).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(FRONTEND_DIR, file), 'utf8');
    for (const block of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
      const css = block[1].replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/([^{}]+)\{([^{}]*font-family[^{}]*)\}/g)) {
        const selector = m[1].replace(/\s+/g, ' ').trim();
        const value = (m[2].match(/font-family:\s*([^;]+);/) || [])[1]?.trim();
        if (!value) continue;
        // 标题类/标签类选择器不许在页内另立字族；表单控件与计时器数值是允许的
        if (/h[1-6]\b|title|heading/i.test(selector)) {
          offenders.push(`${file}: ${selector} { font-family: ${value} }`);
        }
        if (!/^(inherit|var\(--font-(mono|display|serif)\))$/.test(value)) {
          offenders.push(`${file}: ${selector} 用了非 token 字族 ${value}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `页内样式破坏了全站一致性：\n  ${offenders.join('\n  ')}`);
});

test('HTML 内联样式与 JS 注入都不许写死 font-family', () => {
  const offenders = [];
  const scan = (file, text) => {
    for (const m of text.matchAll(/style="([^"]*)"/g)) {
      const decl = m[1].match(/font-family:\s*([^;"]+)/);
      if (!decl) continue;
      const value = decl[1].trim();
      // `inherit` 不构成漂移风险（父级仍走 token），放行；字面量字族一律拒绝
      if (value === 'inherit' || /^var\(--font-[a-z]+\)$/.test(value)) continue;
      offenders.push(`${file}: 内联 style 写死了 ${value}`);
    }
    for (const m of text.matchAll(/fontFamily\s*[:=]/g)) {
      offenders.push(`${file}: JS 直接改 fontFamily`);
    }
  };
  for (const file of fs.readdirSync(FRONTEND_DIR)) {
    const full = path.join(FRONTEND_DIR, file);
    if (!fs.statSync(full).isFile()) continue;
    if (file.endsWith('.html') || file.endsWith('.js')) scan(file, fs.readFileSync(full, 'utf8'));
  }
  assert.deepEqual(offenders, [], `这些地方绕过了 token：\n  ${offenders.join('\n  ')}`);
});

test('品牌标识不参与标题位置（splash logo 与登录页品牌块保持无衬线）', () => {
  const rule = RULES.find((r) => /h1:not\(\.splash-screen__wordmark\)/.test(r.selector));
  assert.ok(rule.selector.includes('splash-screen__wordmark'), 'splash 的 logo 字必须显式排除');
  // 品牌块不是 h1/h2/h3，天然不会命中；这里确认它没有被顺手写进标题规则
  const sel = rule.selector.replace(/\s+/g, ' ');
  assert.ok(!sel.includes('.brand-name') && !sel.includes('.login-brand'),
    '品牌标识位置不应并入标题位置（它与 splash 的 logo 字同族）');
});
