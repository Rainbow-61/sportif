/**
 * 基因页"运动基因概览"的雷达图回归。
 *
 * 背景（2026-10-11）：
 *  ① 报告 summary 里曾恒有一个空类别 `other: {score: 0.0, count: 0}`，页面上渲染成
 *     `🧬 其他 ☆☆☆☆☆ 0.0` —— 没有任何位点支撑，还会被读成"这一维只有 0 分"；
 *     后端已不再输出空类别，前端也必须能过滤掉**历史报告**里遗留的空桶；
 *  ② 星级被多维雷达图取代：星级看不出维度间强弱，也交代不了证据量。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createEnvironment,
  jsonResponse,
  loadScripts,
  settle,
  textOf,
} from './helpers/dom-stub.mjs';

/** 与真实报告同形：7 个有数据的维度 + 一个历史遗留的空 other 桶 */
const SUMMARY = {
  power: { score: 2.7, count: 3 },
  endurance: { score: 3.4, count: 7 },
  recovery: { score: 2.5, count: 5 },
  metabolism: { score: 2.9, count: 4 },
  injury_risk: { score: 3.0, count: 6 },
  cardiac_risk: { score: 3.9, count: 2 },
  motivation: { score: 2.5, count: 1 },
  other: { score: 0.0, count: 0 },   // ← 必须被丢弃
};

const ME = { success: true, data: { id: 'u1', email: 'a@b.com', membership: { tier: 'premium' } } };
const REPORT_LIST = { success: true, data: { reports: [{ report_id: 'r1', generated_at: '2026-10-11T00:00:00Z' }] } };

function reportDetail(summary) {
  return {
    success: true,
    data: {
      report_id: 'r1',
      generated_at: '2026-10-11T00:00:00Z',
      panel_version: 'v3.0.0',
      summary,
      findings: [
        { gene: 'ACTN3', rsid: 'rs1815739', user_genotype: 'CC', status: 'detected',
          effect_applies: true, category: 'power', phenotype_conclusion: '爆发力型' },
      ],
    },
  };
}

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

async function boot(summary) {
  const env = createEnvironment({
    search: '',
    token: 'test-token',
    fetchImpl: (url) => {
      if (url.includes('/auth/me')) return jsonResponse(ME);
      if (url.endsWith('/genetic/reports')) return jsonResponse(REPORT_LIST);
      if (url.includes('/genetic/reports/')) return jsonResponse(reportDetail(summary));
      if (url.endsWith('/training/plans')) return jsonResponse({ success: true, data: [] });
      return jsonResponse({ success: false, data: [] }, 404);
    },
  });
  loadScripts(env.sandbox, ['data/api-client.js', 'data/genetic-repository.js', 'genes-app.js']);
  await settle(200);
  return env;
}

test('★ 雷达图按维度渲染，且丢弃历史报告里遗留的空类别（other）', async () => {
  const env = await boot(SUMMARY);
  const html = textOf(env.nodes, 'genes-main');

  // 7 个有数据的维度 → 7 条轴、7 个顶点
  assert.equal(countOccurrences(html, 'class="radar-axis"'), 7, '轴数应等于有效维度数');
  assert.equal(countOccurrences(html, 'class="radar-dot"'), 7);
  // 5 圈网格 + 1 个数据面
  assert.equal(countOccurrences(html, 'class="radar-ring"'), 5);
  assert.equal(countOccurrences(html, 'class="radar-area"'), 1);
  assert.equal(countOccurrences(html, 'class="radar-outline"'), 1);

  // 空类别必须消失，且不能再出现"其他"
  assert.doesNotMatch(html, /其他/);
  assert.equal(countOccurrences(html, 'radar-legend-name'), 7);
  assert.doesNotMatch(html, /0\.0\s*\(0 位点\)/);

  // 星级彻底消失
  assert.doesNotMatch(html, /⭐|☆|category-stars/);
});

test('每根轴给出得分与证据量（参与评分的位点数）', async () => {
  const env = await boot(SUMMARY);
  const html = textOf(env.nodes, 'genes-main');

  assert.match(html, /爆发力/);
  assert.match(html, /心脏风险/);
  // 数值与位点数都要出现（雷达标注 + 图例）
  for (const [key, data] of Object.entries(SUMMARY)) {
    if (data.count === 0) continue;
    assert.match(html, new RegExp(data.score.toFixed(1)), `${key} 的得分应显示`);
    assert.match(html, new RegExp(`${data.count} 个位点`), `${key} 的位点数应显示`);
  }

  // 无障碍：aria-label 汇总各维度
  assert.match(html, /role="img"/);
  assert.match(html, /aria-label="[^"]*耐力 3\.4 分/);
});

test('图下必须说明"这个分数是什么、基于什么证据"', async () => {
  const env = await boot(SUMMARY);
  const html = textOf(env.nodes, 'genes-main');

  const explain = (html.match(/<p class="radar-explain">[\s\S]*?<\/p>/) || [''])[0];
  assert.match(explain, /0-5/);
  assert.match(explain, /数据质量/);
  assert.match(explain, /文献证据强度/);
  assert.match(explain, /不是临床或统计评分/);
});

test('维度不足 3 个时退化为条形列表（雷达画不成面），不报错', async () => {
  const env = await boot({
    power: { score: 2.7, count: 3 },
    other: { score: 0.0, count: 0 },
  });
  const html = textOf(env.nodes, 'genes-main');

  assert.doesNotMatch(html, /radar-chart/);
  assert.match(html, /category-bar/);
  assert.match(html, /爆发力/);
  assert.match(html, /2\.7/);
  assert.doesNotMatch(html, /其他|渲染错误/);
});

test('没有任何可评分位点时给出空态文案，而不是空白或 0 分', async () => {
  const env = await boot({ other: { score: 0.0, count: 0 } });
  const html = textOf(env.nodes, 'genes-main');

  assert.match(html, /radar-empty/);
  assert.match(html, /还没有可用于评分的位点/);
  assert.doesNotMatch(html, /radar-chart|category-bar|其他/);
});

/* --------------------------------------------------------------------------
   布局几何：轴标签不得互相压字、不得溢出画布
   —— 这正是"雷达图看起来凌乱"的根因：轴标签曾把「维度名 + 得分 + (N 位点)」
   全塞进一行，7 维时相邻标签重叠、并盖住 5 分/0 分刻度、侵入右侧图例。
   -------------------------------------------------------------------------- */

/** 从渲染结果里解析轴标签，按 12px/汉字、7px/数字 估算包围盒 */
function labelBoxes(html) {
  const boxes = [];
  const pattern = /<text class="radar-label" x="([\d.-]+)" y="([\d.-]+)" text-anchor="(\w+)">([\s\S]*?)<\/text>/g;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const x = Number(match[1]);
    const y = Number(match[2]);
    const anchor = match[3];
    const body = match[4];
    const name = (body.match(/class="radar-label-name"[^>]*>([^<]*)</) || [, ''])[1];
    const value = (body.match(/class="radar-label-value"[^>]*>([^<]*)</) || [, ''])[1];
    const widthOf = (text) => Array.from(text)
      .reduce((sum, ch) => sum + (/[\u4e00-\u9fff]/.test(ch) ? 12 : 7), 0);
    const width = Math.max(widthOf(name), widthOf(value));
    const left = anchor === 'start' ? x : (anchor === 'end' ? x - width : x - width / 2);
    boxes.push({
      name,
      left,
      right: left + width,
      top: y - 10,        // 基线以上约一个字高
      bottom: y + 16,     // 含第二行得分（dy 13~14）
    });
  }
  return boxes;
}

function overlaps(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

test('★ 轴标签互不重叠，且都在画布内（7 维最挤的情况）', async () => {
  const env = await boot(SUMMARY);   // 7 个有效维度
  const html = textOf(env.nodes, 'genes-main');
  // ⚠️ 只认雷达自己的 SVG（class="radar-chart"）。此前取的是「页面里第一个 viewBox」，
  // 于是页面上一旦出现别的装饰性 SVG（档案夹的金属夹子 viewBox="0 0 42 52"），
  // 就会被当成画布，报出"42 !== 440"这种看不出所以然的失败。
  const viewBox = Number((html.match(/<svg class="radar-chart" viewBox="0 0 (\d+) /) || [, 0])[1]);
  assert.equal(viewBox, 440, '画布尺寸变了就要重新核对标签留白');

  const boxes = labelBoxes(html);
  assert.equal(boxes.length, 7);

  for (const box of boxes) {
    assert.ok(box.left >= 0 && box.right <= viewBox,
      `标签「${box.name}」横向溢出画布：${box.left.toFixed(1)}~${box.right.toFixed(1)}`);
    assert.ok(box.top >= 0 && box.bottom <= viewBox,
      `标签「${box.name}」纵向溢出画布：${box.top.toFixed(1)}~${box.bottom.toFixed(1)}`);
  }

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      assert.ok(!overlaps(boxes[i], boxes[j]),
        `轴标签重叠：「${boxes[i].name}」与「${boxes[j].name}」`);
    }
  }
});

test('轴标签只放短维度名（emoji 与"N 位点"留在右侧图例）', async () => {
  const env = await boot(SUMMARY);
  const html = textOf(env.nodes, 'genes-main');

  const names = labelBoxes(html).map(box => box.name);
  // 轴的先后取决于报告里类别的顺序（不作契约）；这里只校验"正好是这 7 个短名"
  assert.deepEqual(
    [...names].sort(),
    ['爆发力', '耐力', '恢复', '代谢', '损伤风险', '心脏风险', '运动动机'].sort(),
  );
  for (const name of names) {
    assert.doesNotMatch(name, /💪|🏃|🔋|🔥|⚠️|❤️|🎯/, '轴上不放 emoji');
    assert.doesNotMatch(name, /位点/, '轴上不放证据量文案');
  }

  // 刻度改成图注，不再被轴标签盖住
  assert.doesNotMatch(html, /<text class="radar-scale"/);
  assert.match(html, /<p class="radar-scale">图心 0 分 · 最外圈 5 分<\/p>/);
});
