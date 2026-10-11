/**
 * 基因名称斜体（产品硬要求：MYBPC3、ACTN3 等**所有**基因名称都要斜体）。
 *
 * 实现方式（见 script.js 末尾）：不在每个模板里手写 <em>，而是渲染后用
 * `emphasizeGeneNames()` 遍历文本节点、把基因符号包成 `<em class="gene-name">`，
 * 并挂 MutationObserver 覆盖后续动态渲染（包括后端返回的解释/证据文本）。
 *
 * 这里守住四点：
 *   ① 词表与后端现役面板（backend/gene_panel_v3.json）的基因符号完全一致
 *      —— 面板加了基因却忘了加词表，页面上就会有基因名不斜体；
 *   ② 切词只认独立单词：`ACETYL`、`GDF5x` 里的片段不算基因名；
 *   ③ CSS 里 `.gene-name` 必须是 italic（且不能被子级/继承覆盖掉）；
 *   ④ 页面里不出现"手写 <em>/<i> 包基因名"的散装写法，统一走渲染后处理。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createEnvironment, loadScripts, FRONTEND_DIR } from './helpers/dom-stub.mjs';

const PANEL = path.resolve(FRONTEND_DIR, '..', 'backend', 'gene_panel_v3.json');

function boot() {
  const env = createEnvironment({ search: '', storage: {}, fetchImpl: null });
  loadScripts(env.sandbox, ['script.js']);
  return env.sandbox;
}

function declaredSymbols() {
  const source = fs.readFileSync(path.join(FRONTEND_DIR, 'script.js'), 'utf8');
  const block = /const GENE_SYMBOLS = \[([\s\S]*?)\];/.exec(source);
  assert.ok(block, 'script.js 里应声明 GENE_SYMBOLS');
  return [...block[1].matchAll(/'([A-Z0-9]+)'/g)].map((m) => m[1]).sort();
}

test('GENE_SYMBOLS 与后端现役面板的基因符号一一对应', () => {
  const panel = JSON.parse(fs.readFileSync(PANEL, 'utf8'));
  const panelGenes = [...new Set(panel.snps.map((s) => s.gene))].sort();
  assert.deepEqual(
    declaredSymbols(),
    panelGenes,
    '面板新增/改名基因后，必须同步 script.js 的 GENE_SYMBOLS，否则该基因不会斜体'
  );
});

test('切词只命中独立基因符号，不误伤更长的单词', () => {
  const sandbox = boot();
  // 沙箱是独立 realm，数组原型不同；这里转成本地数组再比对
  const split = (text) => Array.from(sandbox.splitGeneSymbols(text));

  assert.deepEqual(split('ACTN3'), ['', 'ACTN3', '']);
  assert.deepEqual(
    split('LMNA CC / KCNQ1 AA 限强度'),
    ['', 'LMNA', ' CC / ', 'KCNQ1', ' AA 限强度']
  );

  // 更长单词里的片段不算
  for (const text of ['ACETYL group', 'GDF5x', 'MYBPC33', 'TNFalpha']) {
    const parts = split(text);
    assert.equal(parts.length, 1, `${text} 不该被切开：${JSON.stringify(parts)}`);
  }

  // 小写单词不命中（基因符号是纯大写）
  assert.equal(split('ace of base').length, 1);
});

test('emphasizeGeneNames 已挂上，且可用于任意子树', () => {
  const sandbox = boot();
  assert.equal(typeof sandbox.emphasizeGeneNames, 'function');
  // 桩环境没有 TreeWalker，应安全返回 0 而不是抛错
  assert.equal(sandbox.emphasizeGeneNames(null), 0);
});

test('.gene-name 规则存在且是 italic', () => {
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'styles.css'), 'utf8');
  const rule = /\.gene-name\s*\{([^}]*)\}/.exec(css);
  assert.ok(rule, 'styles.css 里缺少 .gene-name 规则');
  assert.match(rule[1], /font-style:\s*italic/, '.gene-name 必须是 font-style: italic');
});

test('页面源码里没有散装手写斜体基因名（统一走渲染后处理）', () => {
  const files = fs
    .readdirSync(FRONTEND_DIR)
    .filter((f) => /\.(html|js)$/.test(f) && f !== 'script.js');
  const offenders = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(FRONTEND_DIR, file), 'utf8');
    for (const m of text.matchAll(/<(?:em|i)[^>]*>\s*([A-Z][A-Z0-9]{2,7})\s*<\/(?:em|i)>/g)) {
      if (declaredSymbols().includes(m[1])) offenders.push(`${file}: ${m[0]}`);
    }
  }
  assert.deepEqual(offenders, [], `这些地方手写了斜体基因名，应由 emphasizeGeneNames 统一处理：\n${offenders.join('\n')}`);
});
