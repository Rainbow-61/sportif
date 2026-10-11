/**
 * Body Map 渲染器（MuscleMap / @musclemap/assets + @musclemap/core 的 vanilla 适配）。
 *
 * 为什么自己渲染而不是用 `@musclemap/react`：本项目没有打包工具、也没有 React，
 * 而 assets 包只是 SVG path 数据、core 只是颜色函数——两者都是零依赖的纯 ESM，
 * 可以被 Flask 直接当静态文件喂给浏览器。这里把 `@musclemap/react` 里 BodyFigure
 * 的渲染逻辑用原生 DOM 重写了一遍。
 *
 * 性能上的三条硬约束（改这个文件时请保持）：
 *   1. **一张图只构建一次**：`<svg>` 按 性别+视角 缓存，切换视角/换肤只是换属性，
 *      不重新解析 60KB 的 path 数据。
 *   2. **悬停不写 DOM**：鼠标在同一个肌肉内部移动不触发任何回调/DOM 变更。
 *   3. **命中/选中只改属性**：不给 path 加 filter / 过渡动画，避免整块 SVG 反复重绘。
 *
 * 不依赖 `window`：所有 DOM 从参数传入，方便测试与复用。
 */

import { EMPTY_MUSCLE_COLOR, MUSCLE_LABELS } from './data/muscle-map-mapping.js';

// assets 包按“具体图”import：包入口会把 4 张图（~250KB path 数据）全部拉进来，
// 而 exports map 只约束打包器，浏览器可以直接按 URL 取单个文件。
const ASSETS_BASE = './node_modules/@musclemap/assets/dist';
const CORE_BASE = './node_modules/@musclemap/core/dist';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 裁剪 viewBox：四张图的内容包围盒并集是 x200..820 / y39..1522，而原始 viewBox 是
 * 1024×1536 —— 左右各有约 200px 空白，直接用会让身体只占可视宽度的 60%。
 * 这里按内容裁掉空白（留一点内边距），同样的显示高度下身体约大 40%。
 * 数值由探针实测得出，升级 @musclemap/assets 后需要重新核对
 * （frontend/tests/body-map-render.test.mjs 会检查裁剪包围盒能覆盖内容）。
 */
export const CROP_VIEWBOX = '190 30 640 1500';

const DIAGRAM_CACHE = new Map(); // key -> Promise<diagram>

/**
 * 三层配色（页面是浅色纸张主题，卡片底 #fafaf8）：
 *   ① 身体轮廓：中间调灰蓝，必须明显比卡片底深 —— 原来的 #f4f7fb/#dce3ee 对卡片底
 *      只有 1.03/1.24 的对比度，等于看不见人形（而且和"未训练"的 #dde3ec 完全同色）。
 *      注意不能选深色：LOAD 色阶最低端是 #1e293b，深色身体会让"低负荷"再次隐形。
 *   ② 轮廓描边：原来轮廓只有 fill、没有 stroke，所以边界只能靠底色差；
 *      肌肉有描边、身体没有，正是"看得见肌肉、看不见轮廓"的原因。
 *   ③ 未训练肌肉比身体更亮（EMPTY_MUSCLE_COLOR，对轮廓下沿 ≥1.5），三层信息才分得开。
 *
 * 导出给测试做对比度守门（`body-map-render.test.mjs`）。
 */
export const BODY_PALETTE = {
  top: '#c9d3e0',
  bottom: '#a9b6c9',
  outlineStroke: 'rgba(29, 93, 142, 0.45)',
  outlineStrokeWidth: '1',
  /** 布局/配色基准：地图所在卡片的底色（`--panel`）。 */
  surface: '#fafaf8',
};

const NEUTRAL_TOP = BODY_PALETTE.top;
const NEUTRAL_BOTTOM = BODY_PALETTE.bottom;
const OUTLINE_STROKE = BODY_PALETTE.outlineStroke;
const OUTLINE_STROKE_WIDTH = BODY_PALETTE.outlineStrokeWidth;
const STROKE = 'rgba(29, 93, 142, 0.35)';
const STROKE_SELECTED = '#f46c0b';
const FALLBACK_SCALE = ['#bcd4ec', '#7fb2dd', '#f0a35e', '#e8722f'];

/**
 * 斜纹叠加层：**该部位近期有不适反馈**（不是基因风险）。
 *
 * 为什么不用描边：整张图按 `CROP_VIEWBOX`(高 1500) 缩放到 600–1200px 显示，
 * 缩放系数只有 **0.4–0.8**，0.7 的描边在屏幕上仅 0.3–0.5 像素（亚像素，抗锯齿后基本消失），
 * 虚线更会糊成一片。
 *
 * 为什么斜纹不再表示基因风险：面板里的风险类基因（`injury_risk`）**全是胶原/软骨/骨关节**
 * （COL12A1 / COL5A1 / GDF5 / MMP3 / COL1A1 / CHST3 / SMOC1），结缔组织遍布全身 ——
 * COL12A1 一个基因就关联 14 个肌群，21 个肌群里有 16 个会被标成"风险"，地图变成一大片斜纹，
 * 反而看不出"哪一块"。骨骼肌表型基因（ACTN3 / AMPD1）又不带 `injury_alert`、类别也不是风险类，
 * 永远不会触发标记。所以空间提示改由**不适反馈**承担 —— 这是肌肉侧、可行动的信号，
 * 与悬停卡片里的「不适反馈」同一份数据（`body_map_service.get_heatmap_data` 的 `avg_discomfort`）。
 *
 * 双色交替的理由不变：纹理不随缩放变细，深/浅两色**交替**使得无论肌肉底色是近白
 * （未训练 `#eef2f7`）还是近黑（刚开练的低分位），至少有一半条纹可见；
 * 透明度压得低，底下的负荷色仍能读出来。
 */
const HATCH_PATTERN_ID = 'mm-discomfort-hatch';
const HATCH_DARK = 'rgba(15, 76, 117, 0.45)';
const HATCH_LIGHT = 'rgba(255, 255, 255, 0.62)';
const HATCH_TILE = 12; // SVG 单位；配合 0.4–0.8 的缩放约合 5–10 屏幕像素
/**
 * 打斜纹的最低不适均值（0-10，`avg_discomfort`）。
 * `> 0` 与悬停卡片的判定一致（有记录就标）；想更保守就抬高，例如 3 = 轻中度以上。
 */
const HATCH_MIN_DISCOMFORT = 0;

/** core 提供颜色函数；加载失败时降级为固定色阶，地图本身仍然可用。 */
let colorModulePromise = null;
function loadColorModule() {
  if (!colorModulePromise) {
    colorModulePromise = import(`${CORE_BASE}/heat-colors.js`).catch(() => null);
  }
  return colorModulePromise;
}

async function loadDiagram(sex, view) {
  const key = `${sex}-${view}`;
  if (!DIAGRAM_CACHE.has(key)) {
    const promise = import(`${ASSETS_BASE}/${sex.toLowerCase()}-${view.toLowerCase()}.js`)
      .then((mod) => mod[`${sex}_${view}`] || mod.default)
      .catch((error) => {
        DIAGRAM_CACHE.delete(key); // 允许下次重试（开发服务器偶发断流时很关键）
        throw error;
      });
    DIAGRAM_CACHE.set(key, promise);
  }
  return DIAGRAM_CACHE.get(key);
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  Object.keys(attrs).forEach((name) => {
    if (attrs[name] != null) el.setAttribute(name, String(attrs[name]));
  });
  return el;
}

function hexToRgb(hex) {
  const value = String(hex).replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function shade(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  const target = amount < 0 ? 0 : 255;
  const ratio = Math.abs(amount);
  const channel = (value) =>
    Math.max(0, Math.min(255, Math.round(value + (target - value) * ratio)));
  return `#${[channel(r), channel(g), channel(b)]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

function groupLabel(group, lang) {
  const label = MUSCLE_LABELS[group];
  if (!label) return group;
  return lang === 'en' ? label.en : label.zh;
}

/**
 * 文案：优先走 script.js 的全局 t()（页面词典 i18n/physique.js → 公共词典）。
 *
 * 本模块刻意不依赖 window（可被 Node 渲染测试直接 import），拿不到全局 t() 时
 * 用内联中文兜底并按 {占位符} 插值，资源降级/无词典环境下的可访问名称仍然可读。
 * 肌群名不在这里：一律走 MUSCLE_LABELS（groupLabel），避免两套词表漂移。
 */
function t(key, fallback, params) {
  const values = params || {};
  if (typeof window !== 'undefined' && typeof window.t === 'function') {
    return window.t(key, values);
  }
  return String(fallback).replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
  );
}

function viewLabel(view) {
  return view === 'BACK'
    ? t('physique_view_back', '背面')
    : t('physique_view_front', '正面');
}

/** 整张图的替代文本，如「女性背面肌肉分布图」。 */
function figureLabel(sex, view) {
  return t('physique_body_figure_label', '{sex}性{view}肌肉分布图', {
    sex: sex === 'FEMALE' ? t('physique_sex_female', '女') : t('physique_sex_male', '男'),
    view: viewLabel(view),
  });
}

/** 单块肌肉表面的替代文本；左右表面成对时要带上左右。 */
function surfaceLabel(label, side) {
  if (side !== 'left' && side !== 'right') return label;
  return t('physique_muscle_side_label', '{label}（{side}）', {
    label,
    side: side === 'left' ? t('physique_side_left', '左') : t('physique_side_right', '右'),
  });
}

function surfaceSide(muscle) {
  if (muscle.side === 'LEFT' || muscle.side === 'RIGHT') return muscle.side.toLowerCase();
  const id = muscle.id || '';
  if (/_LEFT$/.test(id)) return 'left';
  if (/_RIGHT$/.test(id)) return 'right';
  return 'center';
}

/**
 * 创建一个身体地图实例。
 *
 * @param {object} options
 * @param {HTMLElement} options.container 挂载容器
 * @param {HTMLElement} [options.legend]  图例容器（可选）
 * @param {string} [options.sex]          'MALE' | 'FEMALE'
 * @param {string} [options.view]         'FRONT' | 'BACK'
 * @param {string} [options.lang]         'zh' | 'en'
 * @param {(payload: {group: string, partId?: string}|null) => void} [options.onHover]
 * @param {(payload: {group: string, partId?: string}) => void} [options.onSelect]
 */
export function createBodyMap({
  container,
  legend = null,
  sex = 'MALE',
  view = 'FRONT',
  lang = 'zh',
  onHover = () => {},
  onSelect = () => {},
} = {}) {
  if (!container) throw new Error('createBodyMap: container is required');

  const state = {
    sex: sex === 'FEMALE' ? 'FEMALE' : 'MALE',
    view: view === 'BACK' ? 'BACK' : 'FRONT',
    lang: lang === 'en' ? 'en' : 'zh',
    model: null,
    selected: null,
    hoverKey: null,
    destroyed: false,
    current: null,
    legendNodes: null,
  };

  // 每个实例自己持有已构建的 SVG（避免多实例之间互相抢节点）
  const svgCache = new Map(); // key -> { svg, defs, paths, gradientIndex }
  let renderToken = 0;

  function colorFor(score) {
    if (!Number.isFinite(score) || score <= 0) return null;
    if (state.heatColorFor) return state.heatColorFor(score);
    return null;
  }

  function useColorModule(mod) {
    if (mod && typeof mod.getMuscleHeatColor === 'function') {
      state.heatColorFor = (score) => mod.getMuscleHeatColor(score, 'LOAD');
      state.legendCss = mod.getColorScaleCss('LOAD', '90deg');
    } else {
      state.heatColorFor = (score) =>
        FALLBACK_SCALE[Math.min(FALLBACK_SCALE.length - 1, Math.floor(score / 26))];
      state.legendCss = `linear-gradient(90deg, ${FALLBACK_SCALE.join(', ')})`;
    }
  }

  // ── 构建（每个 性别+视角 只做一次） ─────────────────────────
  function buildSvg(diagram) {
    const svg = svgEl('svg', {
      viewBox: CROP_VIEWBOX,
      class: 'muscle-map-svg',
      role: 'img',
      'aria-label': figureLabel(state.sex, state.view),
      preserveAspectRatio: 'xMidYMid meet',
    });

    const defs = svgEl('defs');
    const neutral = svgEl('linearGradient', { id: 'mm-neutral', x1: '0', y1: '0', x2: '0', y2: '1' });
    neutral.appendChild(svgEl('stop', { offset: '0%', 'stop-color': NEUTRAL_TOP }));
    neutral.appendChild(svgEl('stop', { offset: '100%', 'stop-color': NEUTRAL_BOTTOM }));
    defs.appendChild(neutral);

    // 不适反馈斜纹：深浅交替，任何肌肉底色上至少有一半条纹可见（见 HATCH_* 注释）
    const hatch = svgEl('pattern', {
      id: HATCH_PATTERN_ID,
      width: String(HATCH_TILE),
      height: String(HATCH_TILE),
      patternUnits: 'userSpaceOnUse',
      patternTransform: 'rotate(45)',
    });
    const half = HATCH_TILE / 2;
    hatch.appendChild(svgEl('rect', { width: String(half), height: String(HATCH_TILE), fill: HATCH_DARK }));
    hatch.appendChild(svgEl('rect', { x: String(half), width: String(half), height: String(HATCH_TILE), fill: HATCH_LIGHT }));
    defs.appendChild(hatch);
    svg.appendChild(defs);

    const outlineGroup = svgEl('g', { class: 'mm-outline' });
    diagram.outline.forEach((part) => {
      outlineGroup.appendChild(
        svgEl('path', {
          d: part.d,
          fill: 'url(#mm-neutral)',
          // 轮廓必须有描边：只靠底色差的话，浅色主题下人形会整个消失。
          stroke: OUTLINE_STROKE,
          'stroke-width': OUTLINE_STROKE_WIDTH,
        }),
      );
    });
    svg.appendChild(outlineGroup);

    const muscleGroup = svgEl('g', { class: 'mm-muscles' });
    // 斜纹单独成组、叠在所有肌肉之上：相邻肌群边缘互相压盖时，标记不会被后画的肌肉盖住。
    const hatchGroup = svgEl('g', { class: 'mm-discomfort-hatches', 'pointer-events': 'none' });
    const paths = new Map(); // group -> [path, ...]
    const hatches = new Map(); // group -> [path, ...]

    diagram.muscles.forEach((muscle) => {
      const group = muscle.group;
      const side = surfaceSide(muscle);
      const path = svgEl('path', {
        d: muscle.d,
        class: 'muscle-path',
        fill: EMPTY_MUSCLE_COLOR,
        stroke: STROKE,
        'stroke-width': '0.7',
        'data-group': group,
        'data-part-id': muscle.id || '',
        'data-side': side,
      });
      bindInteractions(path, { group, partId: muscle.id || undefined, side });
      const list = paths.get(group) || [];
      list.push(path);
      paths.set(group, list);
      muscleGroup.appendChild(path);

      // 同一段 d 的斜纹副本，平时 opacity=0；只有该部位有不适反馈时才打开（只改属性，不增删节点）
      const hatchPath = svgEl('path', {
        d: muscle.d,
        class: 'muscle-discomfort-hatch',
        fill: `url(#${HATCH_PATTERN_ID})`,
        stroke: 'none',
        opacity: '0',
        'data-group': group,
        'data-part-id': muscle.id || '',
        'data-side': side,
      });
      const hatchList = hatches.get(group) || [];
      hatchList.push(hatchPath);
      hatches.set(group, hatchList);
      hatchGroup.appendChild(hatchPath);
    });
    svg.appendChild(muscleGroup);
    svg.appendChild(hatchGroup);

    return { svg, defs, paths, hatches, gradientIndex: new Map() };
  }

  function ensureGradients(colors) {
    const current = state.current;
    if (!current) return;
    colors.forEach((color) => {
      if (!color || current.gradientIndex.has(color)) return;
      const id = `mm-heat-${current.gradientIndex.size}`;
      current.gradientIndex.set(color, id);
      const gradient = svgEl('linearGradient', { id, x1: '0', y1: '0', x2: '0', y2: '1' });
      gradient.appendChild(svgEl('stop', { offset: '0%', 'stop-color': shade(color, 0.25) }));
      gradient.appendChild(svgEl('stop', { offset: '55%', 'stop-color': color }));
      gradient.appendChild(svgEl('stop', { offset: '100%', 'stop-color': shade(color, -0.22) }));
      current.defs.appendChild(gradient);
    });
  }

  function bindInteractions(path, surface) {
    const payload = { group: surface.group, partId: surface.partId };
    const label = groupLabel(surface.group, state.lang);
    const side = surface.side;
    const key = `${surface.group}|${surface.partId || ''}`;

    path.setAttribute('tabindex', '0');
    path.setAttribute('role', 'button');
    path.setAttribute('aria-label', surfaceLabel(label, side));

    const enter = () => {
      if (state.hoverKey === key) return; // 同一肌肉内部移动不重复回调
      state.hoverKey = key;
      onHover(payload);
    };
    const leave = () => {
      if (state.hoverKey !== key) return;
      state.hoverKey = null;
      onHover(null);
    };

    path.addEventListener('mouseenter', enter);
    path.addEventListener('mouseleave', leave);
    path.addEventListener('focus', enter);
    path.addEventListener('blur', leave);
    path.addEventListener('click', (event) => {
      event.preventDefault();
      state.selected = payload;
      applyState();
      onSelect(payload);
    });
    path.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        state.selected = payload;
        applyState();
        onSelect(payload);
      }
    });
  }

  // ── 渲染 ────────────────────────────────────────────────────
  function paint() {
    const token = ++renderToken;
    const key = `${state.sex}-${state.view}`;

    loadDiagram(state.sex, state.view).then(
      (diagram) => {
        if (state.destroyed || token !== renderToken) return;

        let cached = svgCache.get(key);
        if (!cached) {
          cached = buildSvg(diagram);
          svgCache.set(key, cached);
        }
        // 同一个 <svg> 节点在视角之间来回复用：先摘下来再挂回去，不重新解析 path。
        while (container.firstChild) container.removeChild(container.firstChild);
        const wrapper = document.createElement('div');
        wrapper.className = 'muscle-map-figure';
        wrapper.appendChild(cached.svg);
        container.appendChild(wrapper);
        state.current = cached;
        applyState();
      },
      (error) => {
        if (state.destroyed || token !== renderToken) return;
        while (container.firstChild) container.removeChild(container.firstChild);
        const wrapper = document.createElement('div');
        wrapper.className = 'muscle-map-figure muscle-map-fallback';
        wrapper.textContent = t(
          'physique_assets_missing',
          '身体地图资源未安装：请在 frontend/ 目录执行 npm install（需要 @musclemap/assets）。',
        );
        container.appendChild(wrapper);
        if (typeof console !== 'undefined') console.warn('MuscleMap 资源加载失败：', error);
      },
    );
  }

  /** 只改属性（fill / class），不重建节点；没有变化时直接跳过。 */
  function applyState() {
    if (state.destroyed) return;
    const current = state.current;
    if (!current) return;
    const model = state.model;

    const usedColors = [];
    current.paths.forEach((list, group) => {
      const value = model && model.values ? model.values[group] : null;
      const score = value && Number.isFinite(value.score) ? value.score : 0;
      const color = colorFor(score);
      if (color && !usedColors.includes(color)) usedColors.push(color);
    });
    ensureGradients(usedColors);

    current.paths.forEach((list, group) => {
      const value = model && model.values ? model.values[group] : null;
      const score = value && Number.isFinite(value.score) ? value.score : 0;
      const info = model && model.groups ? model.groups[group] : null;
      const color = colorFor(score);
      const id = color ? current.gradientIndex.get(color) : null;
      const fill = id ? `url(#${id})` : EMPTY_MUSCLE_COLOR;
      const selected = Boolean(state.selected && state.selected.group === group);
      // 斜纹 = 该部位近期有不适反馈（见 HATCH_MIN_DISCOMFORT 注释），不再是基因风险
      const discomfort = info ? Number(info.discomfort) : NaN;
      const hatched = Number.isFinite(discomfort) && discomfort > HATCH_MIN_DISCOMFORT;

      list.forEach((path) => {
        if (path.getAttribute('fill') !== fill) path.setAttribute('fill', fill);
        const scoreText = String(score);
        if (path.getAttribute('data-score') !== scoreText) {
          path.setAttribute('data-score', scoreText);
        }
        if (path.classList.contains('is-empty') !== !id) path.classList.toggle('is-empty', !id);

        if (path.classList.contains('is-selected') !== selected) {
          path.classList.toggle('is-selected', selected);
          path.setAttribute('stroke', selected ? STROKE_SELECTED : STROKE);
          path.setAttribute('stroke-width', selected ? '1.8' : '0.7');
        }
        if (path.classList.contains('has-discomfort') !== hatched) {
          path.classList.toggle('has-discomfort', hatched);
        }
      });

      // 打开/关闭同一段 d 的斜纹副本（只改属性）。
      const hatchOpacity = hatched ? '1' : '0';
      (current.hatches.get(group) || []).forEach((hatchPath) => {
        if (hatchPath.getAttribute('opacity') !== hatchOpacity) {
          hatchPath.setAttribute('opacity', hatchOpacity);
        }
      });
    });

    if (legend && model) renderLegend();
  }

  function renderLegend() {
    if (!legend) return;
    let bar = legend.querySelector('.muscle-map-legend-bar');

    if (!bar) {
      legend.innerHTML = '';
      bar = document.createElement('div');
      bar.className = 'muscle-map-legend-bar';
      legend.appendChild(bar);

      const scale = document.createElement('div');
      scale.className = 'muscle-map-legend-scale';
      const low = document.createElement('span');
      low.textContent = t('physique_legend_low_load', '近期负荷低');
      const high = document.createElement('span');
      high.textContent = t('physique_legend_high_load', '近期负荷高');
      scale.appendChild(low);
      scale.appendChild(high);
      legend.appendChild(scale);
      // 语言切换时只改这两段文本（图例仍在图的上方），不重建图例 DOM。
      state.legendNodes = { low, high };
    }

    // 色阶模块是异步到的，第一次画的是兜底色阶；这里只在真的变化时更新。
    if (state.legendCss && state.renderedLegendCss !== state.legendCss) {
      bar.style.background = state.legendCss;
      state.renderedLegendCss = state.legendCss;
    }
  }

  const api = {
    /** 用模型数据重绘（模型来自 data/muscle-map-mapping.js 的 buildMuscleMapModel）。 */
    render(model) {
      state.model = model || null;
      applyState();
    },
    setView(view) {
      const next = view === 'BACK' ? 'BACK' : 'FRONT';
      if (next === state.view) return;
      state.view = next;
      paint();
    },
    setSex(sex) {
      const next = sex === 'FEMALE' ? 'FEMALE' : 'MALE';
      if (next === state.sex) return;
      state.sex = next;
      paint();
    },
    setLang(lang) {
      const next = lang === 'en' ? 'en' : 'zh';
      if (next === state.lang) return;
      state.lang = next;
      updateAriaLabels();
      updateLegendLabels();
    },
    select(payload) {
      state.selected = payload || null;
      applyState();
    },
    getState() {
      return { sex: state.sex, view: state.view, selected: state.selected };
    },
    destroy() {
      state.destroyed = true;
      while (container.firstChild) container.removeChild(container.firstChild);
      state.current = null;
    },
  };

  /** 语言切换只影响可访问名称与图例文字，不需要重建 SVG。 */
  function updateAriaLabels() {
    const current = state.current;
    if (!current) return;
    current.svg.setAttribute('aria-label', figureLabel(state.sex, state.view));
    current.paths.forEach((list, group) => {
      list.forEach((path) => {
        const side = path.getAttribute('data-side');
        path.setAttribute('aria-label', surfaceLabel(groupLabel(group, state.lang), side));
      });
    });
  }

  /** 图例两端文字（在图的**上方**，位置不变，只换文本）。 */
  function updateLegendLabels() {
    const nodes = state.legendNodes;
    if (!nodes) return;
    nodes.low.textContent = t('physique_legend_low_load', '近期负荷低');
    nodes.high.textContent = t('physique_legend_high_load', '近期负荷高');
  }

  // 先渲染一帧（兜底色阶），拿到 core 的色阶后只更新填充色，不重建 SVG。
  useColorModule(null);
  paint();
  loadColorModule().then((mod) => {
    if (state.destroyed) return;
    useColorModule(mod);
    applyState();
  });

  return api;
}

export { groupLabel };
