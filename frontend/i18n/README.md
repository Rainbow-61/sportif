# 前端 i18n 约定

全站支持 **中文 / English** 双语。默认语言 `zh`（页面正文以中文撰写），用户点右上角 EN 切换，
选择记在 `localStorage['sportif-lang']`。

## 两层词典

| 层 | 位置 | 用途 |
|---|---|---|
| 公共层 | `script.js` 的 `const translations = { en: {...}, zh: {...} }` | 导航、登录/注册、跨页面复用的通用词 |
| 页面层 | `i18n/<page>.js` | 该页专属文案；页面必须引入自己的词典文件 |

查找顺序：**页面词典 → 公共词典（当前语言）→ 公共词典（en）→ 原样返回 key**。
最后那条"原样返回"是故意的：漏配时页面会直接显示 `index_hero_title` 这种 key，一眼能看见。
`tests/page-integrity.test.mjs` 会拦住漏配、缺语言、以及没人引用的死键。

## 页面词典写法

```js
// i18n/genes.js
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  'genes_title': { zh: '基因档案', en: 'Gene archive' },
  'genes_upload_cta': { zh: '上传 VCF 文件', en: 'Upload a VCF file' },
});
```

- 键名：`<page>_<semantic>`，小写 snake_case。
- **zh 与 en 都必须给，都不能为空**（测试会检查）。
- 页面里在 `script.js` 之前引入：`<script src="i18n/genes.js"></script>`。

## HTML 静态文案

```html
<h1 data-i18n="genes_title">基因档案</h1>                    <!-- textContent -->
<span data-i18n-html="my_feature_1"><strong>基因数据分析</strong></span>  <!-- 需要内嵌标记时 -->
<input data-i18n-placeholder="genes_search_ph" placeholder="搜索基因">
<button data-i18n-title="genes_refresh_title" title="刷新">
<aside data-i18n-aria-label="genes_panel_label">
```

内联的中文原文 **要保留**：JS 没加载出来时它仍是可读的兜底，也是文案的唯一中文出处。

### 什么时候**不该**挂 data-i18n

`updateI18n()` 对所有 `[data-i18n]` 元素调用 `t(key)`（**不带参数**）。所以带运行时数字的
占位文案（例如 `动作 1/8`、`目标: 4组 × 10次`）**不能**挂 `data-i18n` —— 否则它会被写成
字面的 `{current}/{total}`。这类元素由页面 JS 用 `t(key, {params})` 渲染。

`tests/page-integrity.test.mjs` 的"HTML 里不留未接入 i18n 的中文文本"会放行三种情况：
带 `data-i18n*` 的元素、语言按钮、「**有 id 且该 id 被前端 JS 取用**」的元素（即运行时会整块重写的内容）。
第三种是自动判定的 —— 只要脚本里出现 `getElementById('exerciseProgress')`，该元素里的静态中文
就被视为占位而不是漏配。新增这种占位时，请一并给元素加 id 并在 JS 里取用它。

## JS 动态渲染

直接换成 `t()`：

```js
container.innerHTML = `<h2>${t('genes_empty_title')}</h2><p>${t('genes_empty_desc')}</p>`;
```

需要占位符时：`t('genes_report_count', { count: 3 })` 配 `'已生成 {count} 份报告'`。
语言切换时 `document` 会派发 `languageChanged` 事件，页面在该事件里重渲染即可。

## 不翻译的内容

- **基因符号**（`ACTN3`、`MYBPC3`…）：一律保持原样，并且由 `script.js` 的
  `emphasizeGeneNames()` 在渲染后统一包成 `<em class="gene-name">` 显示为**斜体**。
  词表 `GENE_SYMBOLS` 必须与 `backend/gene_panel_v3.json` 的基因列表一致（测试守住）。
- rsID（`rs1815739`）、品牌 `Sportif`、数值与单位（`kg`、`cm`、`%`）。
- 后端返回的枚举值（`detected` / `inferred_hom_ref` 等），展示前请映射成文案。
- 动作名、肌群名：优先用已有英文映射（`window.translateMuscle`、`data/exercise-name-mapping.js`、
  exercise dataset 的英文字段）；确实没有英文来源的，保留中文并在交付说明里列出来。

## 导航

所有页面的主导航由 `nav-component.js` 生成，**不要手写 `<nav>` 里的链接**：

```html
<nav class="product-nav product-nav--rail" aria-label="Primary navigation">
  <!-- 导航由 nav-component.js 自动生成 -->
</nav>
```

页面需要同时满足：`<div class="page-shell profile-shell home-shell">`（提供左侧栏栅格）
并引入 `nav-component.js`。导航文案走公共词典的 `nav_*` 键。
