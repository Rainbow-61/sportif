/**
 * 用户可见文案里的基因名必须**真的被分析**（产品硬要求：不允许虚假/mock 数据）。
 *
 * 背景：知情同意页曾经列出 8 个面板里根本不存在的基因（AGT / BDKRB2 / IL6R / IL10 /
 * FABP2 / IGF2 / TNNT2 / DRD2），位点数却是对的 —— 于是"我们分析 TNNT2 心脏基因"
 * 这种承诺看起来完全可信。硬编码的基因清单已经漂移过，所以这里把它钉在面板上：
 *
 *   ① 同意书每一行的**位点数**等于面板该类别的真实位点数；
 *   ② 同意书每一行的**基因清单**等于面板该类别的真实基因（不多不少，含顺序无关比较）；
 *   ③ 正文里的"共 N 个位点"等于面板位点总数；
 *   ④ 面板版本号与 `gene_panel_v3.json` 的 `version` 一致；
 *   ⑤ "功能预览"里的 DEMO 基因卡引用的也都是面板基因。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

const PANEL_PATH = path.resolve(FRONTEND_DIR, '..', 'backend', 'gene_panel_v3.json');
const I18N_PATH = path.join(FRONTEND_DIR, 'i18n', 'genes.js');
const APP_PATH = path.join(FRONTEND_DIR, 'genes-app.js');

const panel = JSON.parse(fs.readFileSync(PANEL_PATH, 'utf8'));
const i18nSource = fs.readFileSync(I18N_PATH, 'utf8');
const appSource = fs.readFileSync(APP_PATH, 'utf8');

/** 面板里每个类别的基因符号（去重排序）。 */
function panelGenesByCategory() {
  const byCategory = new Map();
  panel.snps.forEach((snp) => {
    const list = byCategory.get(snp.category) || [];
    list.push(snp.gene);
    byCategory.set(snp.category, list);
  });
  for (const [category, genes] of byCategory) {
    byCategory.set(category, [...new Set(genes)].sort());
  }
  return byCategory;
}

/** 取出某个键的 zh / en 文案（文案里不含单引号，直接切片即可）。 */
function i18nValue(key, lang) {
  const start = i18nSource.indexOf(`${key}: {`);
  assert.ok(start >= 0, `i18n/genes.js 里缺少键 ${key}`);
  const block = i18nSource.slice(start, i18nSource.indexOf('},', start));
  const match = new RegExp(`${lang}: '([^']*)'`).exec(block);
  assert.ok(match, `${key} 缺少 ${lang} 文案`);
  return match[1];
}

/** 从形如 `<strong>耐力</strong> (6 个位点) - AMPD1, MYBPC3` 的文案里取数量与基因。 */
function parseCategoryLine(text) {
  const countMatch = /\((\d+)\s*(?:个位点|loci|locus)\)/.exec(text);
  assert.ok(countMatch, `文案里没有位点数：${text}`);
  const genePart = text.split(/\s-\s/)[1];
  assert.ok(genePart, `文案里没有基因清单：${text}`);
  const genes = genePart
    .split(',')
    .map((gene) => gene.trim())
    .filter(Boolean)
    .sort();
  return { count: Number(countMatch[1]), genes };
}

/** i18n 键 → 面板类别。 */
const CATEGORY_KEYS = {
  genes_consent_cat_power: 'power',
  genes_consent_cat_endurance: 'endurance',
  genes_consent_cat_recovery: 'recovery',
  genes_consent_cat_metabolism: 'metabolism',
  genes_consent_cat_injury: 'injury_risk',
  genes_consent_cat_cardiac: 'cardiac_risk',
  genes_consent_cat_motivation: 'motivation',
};

test('同意书的基因清单与位点数逐类别等于现役面板', () => {
  const byCategory = panelGenesByCategory();
  const problems = [];

  for (const [key, category] of Object.entries(CATEGORY_KEYS)) {
    const expected = byCategory.get(category) || [];
    for (const lang of ['zh', 'en']) {
      const { count, genes } = parseCategoryLine(i18nValue(key, lang));
      if (count !== expected.length) {
        problems.push(`${key}.${lang}: 位点数 ${count}，面板实际 ${expected.length}`);
      }
      if (genes.join(',') !== expected.join(',')) {
        problems.push(
          `${key}.${lang}: 基因清单 [${genes.join(', ')}]，面板实际 [${expected.join(', ')}]`,
        );
      }
    }
  }

  assert.deepEqual(problems, [], `同意书与面板不一致：\n  ${problems.join('\n  ')}`);
});

test('同意书正文里的位点总数等于面板位点数', () => {
  for (const lang of ['zh', 'en']) {
    const text = i18nValue('genes_consent_data_desc', lang);
    const match = /(\d+)/.exec(text);
    assert.ok(match, `正文里没有位点数：${text}`);
    assert.equal(Number(match[1]), panel.snps.length, `${lang} 正文的位点总数与面板不一致`);
  }
});

test('同意书里的面板版本号与 gene_panel_v3.json 一致', () => {
  for (const lang of ['zh', 'en']) {
    const text = i18nValue('genes_consent_panel_version', lang);
    assert.ok(
      text.includes(panel.version),
      `${lang} 面板版本号与面板不一致（文案：${text}，面板：${panel.version}）`,
    );
  }
});

test('同意书列出的类别与面板类别一一对应（不多不少）', () => {
  const listed = new Set(Object.values(CATEGORY_KEYS));
  const actual = new Set(panel.snps.map((snp) => snp.category));
  const missing = [...actual].filter((category) => !listed.has(category));
  const extra = [...listed].filter((category) => !actual.has(category));
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    '同意书漏列或多列了面板类别（漏列 = 用户不知道我们在分析它）',
  );
});

test('“功能预览”的 DEMO 基因卡只引用面板基因', () => {
  const cards = [
    ...appSource.matchAll(
      /<div class="gene-card demo-card">\s*<span class="slip-tag">DEMO<\/span>\s*<h3>([A-Z0-9]+)<\/h3>/g,
    ),
  ].map((match) => match[1]);

  assert.ok(cards.length > 0, 'genes-app.js 里应能找到 DEMO 基因卡');
  const panelGenes = new Set(panel.snps.map((snp) => snp.gene));
  const unknown = cards.filter((gene) => !panelGenes.has(gene));
  assert.deepEqual(unknown, [], `DEMO 卡片引用了面板里没有的基因：${unknown.join(', ')}`);
});

test('genes-app.js 的内联兜底与词典 zh 一字不差', () => {
  const problems = [];
  for (const key of Object.keys(CATEGORY_KEYS)) {
    const zh = i18nValue(key, 'zh');
    if (!appSource.includes(`'${zh}'`)) {
      problems.push(`${key}: genes-app.js 的内联兜底与词典 zh 不一致`);
    }
  }
  assert.deepEqual(problems, [], problems.join('; '));
});
