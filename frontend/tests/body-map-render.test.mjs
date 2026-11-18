/**
 * 身体地图渲染器回归（Node + 极简 SVG DOM 桩，无浏览器）。
 *
 * 这里真正加载 `@musclemap/assets` 的分布数据，验证三件最容易画错的事：
 *   1. 左右表面成对（1.1.0 的数据已预展开，不能再镜像一遍）；
 *   2. 有分数的肌群用热力渐变填充，没数据的用中性灰；
 *   3. 前/背切换会换成另一张图，点击/键盘能触发选中回调。
 *
 * 运行：cd frontend && node --test "tests/*.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createBodyMap } from '../body-map-musclemap.js';
import { BODY_PALETTE, CROP_VIEWBOX, HATCH_COLORS } from '../body-map-musclemap.js';
import { EMPTY_MUSCLE_COLOR, buildMuscleMapModel } from '../data/muscle-map-mapping.js';
import { createNode, findAll, musclePaths, settle } from './helpers/svg-dom-stub.mjs';
import { FRONTEND_DIR } from './helpers/dom-stub.mjs';

/** 不适反馈斜纹叠加层（与肌肉表面同形的第二份 path）。 */
function hatches(root) {
  return findAll(root, (node) => String(node.attrs && node.attrs.class || '').includes('muscle-discomfort-hatch'));
}

globalThis.document = {
  createElement: (tag) => createNode(tag),
  createElementNS: (ns, tag) => createNode(tag),
};

const MODEL = buildMuscleMapModel({
  sessions: [
    {
      session_date: new Date().toISOString(),
      session_type: '力量',
      exercises: [{ name: '深蹲', sets: 4 }, { name: '卧推', sets: 4 }],
    },
  ],
  findings: [],
  now: new Date(),
});

test('渲染：使用 MuscleMap 分布数据，左右表面成对', async () => {
  const container = createNode('div');
  const bodyMap = createBodyMap({ container });
  bodyMap.render(MODEL);
  await settle();

  const svg = findAll(container, (node) => node.tagName === 'SVG')[0];
  assert.ok(svg, '应该生成 svg 元素');
  assert.equal(svg.attrs.viewBox, CROP_VIEWBOX);
  assert.match(svg.attrs['aria-label'], /肌肉分布图/);

  // 裁剪必须真的裁掉了原始 viewBox（1024×1536）的空白：宽度至少窄 25%，
  // 且完整落在原始 viewBox 内。这是"图看着太小"的回归守门。
  const [cx, cy, cw, ch] = CROP_VIEWBOX.split(/\s+/).map(Number);
  assert.ok(cw <= 1024 * 0.75, `裁剪宽度 ${cw} 几乎没有裁掉空白`);
  assert.ok(cx >= 0 && cy >= 0 && cx + cw <= 1024 && cy + ch <= 1536, '裁剪框必须落在原始 viewBox 内');
  assert.ok(ch >= 1400, '高度要能容纳最高的一张图（女背 1483）');

  const paths = musclePaths(svg);
  assert.ok(paths.length >= 26, `肌肉 path 数量过少: ${paths.length}`);

  const lefts = paths.filter((path) => path.attrs['data-side'] === 'left');
  const rights = paths.filter((path) => path.attrs['data-side'] === 'right');
  assert.ok(lefts.length >= 10, `左侧表面过少: ${lefts.length}`);
  assert.equal(lefts.length, rights.length, '左右数量必须成对');

  // 1.1.0 的数据已经把左右都画好了（id 带 _LEFT/_RIGHT），因此不能再镜像一遍，
  // 否则右侧会被翻到错误的位置。
  const mirrored = paths.filter((path) => path.attrs.transform);
  assert.deepEqual(mirrored, [], '当前数据不需要任何镜像 transform');

  const leftIds = new Set(lefts.map((path) => path.attrs['data-part-id']));
  rights.forEach((path) => {
    assert.ok(
      leftIds.has(path.attrs['data-part-id'].replace(/_RIGHT$/, '_LEFT')),
      `${path.attrs['data-part-id']} 没有对应的左侧表面`,
    );
  });

  paths.forEach((path) => {
    assert.ok(path.attrs['data-group'], '每个表面都应带 data-group');
    assert.ok(path.attrs['aria-label'], '每个表面都应有可访问名称');
  });

  // 身体轮廓必须真的画出来：既有底色渐变，也有描边。
  // （曾经轮廓只有 fill、没有 stroke，颜色又几乎等于卡片底 → "看得见肌肉、看不见人形"。）
  const outlinePaths = findAll(svg, (node) =>
    node.tagName === 'PATH'
    && !String(node.attrs.class || '').includes('muscle-path')
    && !String(node.attrs.class || '').includes('muscle-discomfort-hatch'));
  assert.ok(outlinePaths.length > 0, '应该有人体轮廓 path');
  outlinePaths.forEach((path) => {
    assert.equal(path.attrs.fill, 'url(#mm-neutral)');
    assert.equal(path.attrs.stroke, BODY_PALETTE.outlineStroke);
    assert.ok(Number(path.attrs['stroke-width']) > 0, '轮廓描边宽度必须大于 0');
  });
});

test('配色：人形 / 未训练肌肉 / 卡片底 三层必须可分辨', () => {
  const luminance = (hex) => {
    const value = hex.replace('#', '');
    const channels = [0, 2, 4]
      .map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  const surface = BODY_PALETTE.surface;
  assert.ok(
    contrast(BODY_PALETTE.bottom, surface) >= 1.5,
    `人形对卡片底对比度太低（${contrast(BODY_PALETTE.bottom, surface).toFixed(2)}），会看不见轮廓`,
  );
  // 轮廓是上深下浅的渐变，**上沿**也要单独过一遍：只看下沿会放过"上半身隐形"
  assert.ok(
    contrast(BODY_PALETTE.top, surface) >= 1.5,
    `人形上沿对卡片底只有 ${contrast(BODY_PALETTE.top, surface).toFixed(2)}:1`,
  );
  assert.ok(
    contrast(EMPTY_MUSCLE_COLOR, BODY_PALETTE.bottom) >= 1.5,
    `未训练肌肉与人形对比度太低（${contrast(EMPTY_MUSCLE_COLOR, BODY_PALETTE.bottom).toFixed(2)}），两层会糊在一起`,
  );
  assert.ok(
    contrast(EMPTY_MUSCLE_COLOR, BODY_PALETTE.top) >= 1.5,
    `未训练肌肉与人形上沿只有 ${contrast(EMPTY_MUSCLE_COLOR, BODY_PALETTE.top).toFixed(2)}:1`,
  );
});

test('渲染：有分数用热力填充，无数据用中性灰', async () => {
  const container = createNode('div');
  const bodyMap = createBodyMap({ container });
  bodyMap.render(MODEL);
  await settle();

  const paths = musclePaths(container);
  const quads = paths.filter((path) => path.attrs['data-group'] === 'QUADS');
  const obliques = paths.filter((path) => path.attrs['data-group'] === 'OBLIQUES');

  assert.ok(quads.length > 0 && obliques.length > 0);
  assert.match(quads[0].attrs.fill, /^url\(#mm-heat-\d+\)$/, '深蹲练到的股四头肌应是热力色');
  assert.equal(obliques[0].attrs.fill, EMPTY_MUSCLE_COLOR, '未训练部位应是中性灰');
  assert.equal(quads[0].classList.contains('is-empty'), false);

  // 渐变定义必须和引用对得上
  const gradients = findAll(container, (node) => node.tagName === 'LINEARGRADIENT');
  const ids = gradients.map((gradient) => gradient.attrs.id);
  assert.ok(ids.includes(quads[0].attrs.fill.replace('url(#', '').replace(')', '')));
});

test('渲染：前/背切换与选中回调', async () => {
  const container = createNode('div');
  const selected = [];
  const hovered = [];
  const bodyMap = createBodyMap({
    container,
    onSelect: (payload) => selected.push(payload),
    onHover: (payload) => hovered.push(payload),
  });
  bodyMap.render(MODEL);
  await settle();

  const frontPath = musclePaths(container).find((path) => path.attrs['data-group'] === 'CHEST');
  assert.ok(frontPath, '正面图应有胸大肌');

  frontPath.dispatch('mouseenter');
  assert.equal(hovered.at(-1).group, 'CHEST');
  frontPath.dispatch('mouseleave');
  assert.equal(hovered.at(-1), null);

  frontPath.dispatch('click');
  assert.deepEqual(selected.at(-1).group, 'CHEST');
  assert.ok(frontPath.classList.contains('is-selected'), '点击后应带选中样式');
  assert.equal(frontPath.attrs.stroke, BODY_PALETTE.selectedStroke, '选中描边应是品牌红');

  // 键盘可达
  const other = musclePaths(container).find((path) => path.attrs['data-group'] === 'BICEPS');
  other.dispatch('keydown', { key: 'Enter' });
  assert.equal(selected.at(-1).group, 'BICEPS');

  bodyMap.setView('BACK');
  await settle();
  const backGroups = new Set(musclePaths(container).map((path) => path.attrs['data-group']));
  assert.ok(backGroups.has('LATS'), '背面图应包含背阔肌');
  assert.ok(backGroups.has('GLUTES'), '背面图应包含臀肌');
  assert.equal(backGroups.has('CHEST'), false, '背面图不应有胸大肌');

  bodyMap.destroy();
  assert.equal(container.children.length, 0);
});

test('渲染：女体 + 背面同样能出图', async () => {
  const container = createNode('div');
  const bodyMap = createBodyMap({ container, sex: 'FEMALE', view: 'BACK' });
  bodyMap.render(MODEL);
  await settle();

  const fallback = findAll(container, (node) => node.classList.contains('muscle-map-fallback'));
  assert.equal(fallback.length, 0, '资源存在时不应落到缺失提示');
  assert.ok(musclePaths(container).length > 0);
  assert.match(
    findAll(container, (node) => node.tagName === 'SVG')[0].attrs['aria-label'],
    /女性背面/,
  );
  bodyMap.destroy();
});

test('渲染：有不适反馈的部位靠 45° 双色斜纹叠加层提示（不是看不见的细虚线）', async () => {
  const container = createNode('div');
  // 斜纹的数据源是 body-map heatmap 的 avg_discomfort（0-10），不是基因风险：
  // 面板里的风险类基因全是结缔组织类、一标就是一大片，已从 MUSCLE_GENES 移除。
  const model = buildMuscleMapModel({
    sessions: [],
    findings: [],
    heatmap: {
      'mg-quads': { name: '股四头肌', avg_discomfort: 6.5, count: 3 },
      'mg-chest': { name: '胸', avg_discomfort: 0, count: 1 },
    },
    now: new Date(),
  });

  const bodyMap = createBodyMap({ container });
  bodyMap.render(model);
  await settle();

  const quads = musclePaths(container).filter((path) => path.attrs['data-group'] === 'QUADS');
  assert.ok(quads[0].classList.contains('has-discomfort'), '有不适反馈的部位应带标记');

  // 斜纹几何体与肌肉表面同形：副本复用同一段 d，靠 opacity 开关
  const quadsHatch = hatches(container).filter((path) => path.attrs['data-group'] === 'QUADS');
  assert.ok(quadsHatch.length > 0, '有不适反馈的肌群应有斜纹叠加层');
  assert.equal(quadsHatch[0].attrs.d, quads[0].attrs.d, '斜纹必须与肌肉表面同形');
  assert.match(quadsHatch[0].attrs.fill, /^url\(#mm-discomfort-hatch\)$/);
  assert.equal(quadsHatch[0].attrs.opacity, '1', '有不适反馈的肌群斜纹应打开');

  // 不适均值为 0 的肌群：斜纹存在但关着（只改属性，不增删节点）
  const chestHatch = hatches(container).filter((path) => path.attrs['data-group'] === 'CHEST');
  assert.ok(chestHatch.length > 0);
  assert.equal(chestHatch.every((path) => path.attrs.opacity === '0'), true);

  const chest = musclePaths(container).find((path) => path.attrs['data-group'] === 'CHEST');
  assert.equal(chest.classList.contains('has-discomfort'), false);

  // 图例样本必须和实际渲染一致（曾经图例画橙色 1.5px 虚线、地图是淡蓝 0.7px，完全对不上）
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'css', 'physique.css'), 'utf8');
  const sample = /\.muscle-map-legend-note \.risk-sample\s*\{([^}]*)\}/.exec(css);
  assert.ok(sample, '图例里应有 .risk-sample 样本（样式在 css/physique.css）');
  assert.match(sample[1], /repeating-linear-gradient\(/, '样本要用斜纹预览，不能用虚线');
  assert.doesNotMatch(sample[1], /dashed/, '样本不该再是虚线');
  // 颜色逐字比对：样本的两条色带必须就是渲染用的 HATCH_*（改一处忘另一处 = 图例说谎）
  const compact = sample[1].replace(/\s+/g, '');
  Object.entries(HATCH_COLORS).forEach(([name, color]) => {
    assert.ok(
      compact.includes(color.replace(/\s+/g, '')),
      `图例样本的${name}色带必须等于 HATCH_COLORS.${name}（${color}）`,
    );
  });
  bodyMap.destroy();
});

test('地图不再用基因风险决定斜纹（结缔组织类位点不会点亮全身）', async () => {
  const container = createNode('div');
  const model = buildMuscleMapModel({
    sessions: [],
    findings: [
      { gene: 'COL12A1', rsid: 'rs970547', status: 'detected', effect_applies: true, injury_alert: true, category: 'injury_risk' },
      { gene: 'GDF5', rsid: 'rs143383', status: 'detected', effect_applies: true, injury_alert: true, category: 'injury_risk' },
    ],
    now: new Date(),
  });

  const bodyMap = createBodyMap({ container });
  bodyMap.render(model);
  await settle();

  const on = hatches(container).filter((path) => path.attrs.opacity === '1');
  assert.equal(on.length, 0, '没有不适反馈时，结缔组织类基因风险不该点亮任何斜纹');

  // 而这些肌群仍应该有"相关基因"数据（只是不再来自结缔组织基因）
  const quads = model.groups.QUADS;
  assert.deepEqual(quads.genes.map((g) => g.gene), ['ACTN3']);
  assert.equal(quads.geneticRisk, false, '骨骼肌基因不是风险类，不该标红');
  bodyMap.destroy();
});

test('斜纹图案是深浅交替的双色（任何肌肉底色上至少一半可见）', async () => {
  const container = createNode('div');
  const bodyMap = createBodyMap({ container });
  bodyMap.render(buildMuscleMapModel({ sessions: [], findings: [], now: new Date() }));
  await settle();

  const pattern = findAll(container, (node) => node.attrs && node.attrs.id === 'mm-discomfort-hatch')[0];
  assert.ok(pattern, '缺少 mm-discomfort-hatch 图案定义');
  assert.equal(pattern.attrs.patternTransform, 'rotate(45)');

  const bands = pattern.children.filter((child) => child.tagName === 'RECT');
  assert.equal(bands.length, 2, '斜纹应由两条交替色带组成');
  const fills = bands.map((band) => band.attrs.fill);
  assert.equal(fills[0], HATCH_COLORS.dark, '深色带应是墨色（纸面语言：像记号笔划的）');
  assert.equal(fills[1], HATCH_COLORS.light, '浅色带是纸白，深底色肌肉上才看得见');
  bodyMap.destroy();
});

test('图例：5 个色块 + 分档数字，颜色取自**渲染用的同一份色阶**', async () => {
  // 产品 2026-10-17 定稿：把"一条渐变 + 两端文字"换成 5 个色块 + 分档数字。
  // 这两条是这个改动唯一的硬约束：档位文案固定、色块必须等于地图用的色阶。
  const { getMuscleHeatColor } = await import('../node_modules/@musclemap/core/dist/heat-colors.js');

  const container = createNode('div');
  const legend = createNode('ol');
  const bodyMap = createBodyMap({ container, legend });
  bodyMap.render(buildMuscleMapModel({ sessions: [], findings: [], now: new Date() }));
  await settle();
  await settle(); // 第二次等色阶模块的异步 import 落地

  const items = legend.children.filter((child) => child.tagName === 'LI');
  assert.equal(items.length, 5, `图例应有 5 个分档，实际 ${items.length} 个`);
  assert.deepEqual(
    items.map((item) => item.children[1].textContent),
    ['0–20', '20–40', '40–60', '60–80', '80–100'],
    '分档文案必须是这五段（语言无关，不翻译）',
  );

  const chips = items.map((item) => item.children[0]);
  [10, 30, 50, 70, 90].forEach((score, index) => {
    assert.equal(
      chips[index].style.background,
      getMuscleHeatColor(score, 'LOAD'),
      `第 ${index + 1} 档色块必须等于色阶在 ${score} 分处的取值（否则图例和地图讲两套话）`,
    );
  });

  bodyMap.destroy();
  assert.equal(container.children.length, 0, 'destroy 也要能清掉图');
});
