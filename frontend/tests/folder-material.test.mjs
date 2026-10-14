/**
 * 档案文件夹（genes.html 三层）的结构与材质守门。
 *
 * 为什么单独一条：文件夹是唯一"结构 + 材质 + 交互"三者耦合的组件，
 * 前几轮踩过的坑都只有肉眼才能发现，所以要固定下来：
 *   ① 页面必须按顺序加载 变量 → 组件 → 交互脚本（交互脚本必须先于 genes-app.js，
 *      否则渲染完报告时 window.SportifFolder 还不存在，enhance() 被静默跳过）；
 *   ② 三层结构：标签 aria-controls 指向的 body id 必须真实存在且**不重复**；
 *   ③ 材质契约（"玻璃感"只有肉眼看得出来，所以写成断言）：
 *      不允许 blur、不允许 filter 压暗/饱和、纸的投影必须走硬投影 token；
 *   ④ 降级安全：折叠必须挂在 .folder-stack.is-enhanced 下 ——
 *      JS 没加载时三层要全部展开（否则脚本一失败页面只剩三个标签、内容全没）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const HTML = read('genes.html');
const APP = read('genes-app.js');
const FOLDER_CSS = read('css/folder.css');
const SKEU_CSS = read('css/variables-skeu.css');
const JS = read('js/genes-folder.js');

test('① genes.html 按顺序加载 拟物变量 → 文件夹组件 → 交互脚本 → genes-app.js', () => {
  // ⚠️ 必须匹配**真实标签**，不能用裸文件名：注释里也会出现这些文件名
  // （"交互必须在 genes-app.js 之前"这句就在注释里），裸 indexOf 会抓到注释。
  const order = [
    '<link rel="stylesheet" href="css/variables-skeu.css">',
    '<link rel="stylesheet" href="css/folder.css">',
    '<script src="js/genes-folder.js"></script>',
    '<script src="genes-app.js"></script>',
  ].map((needle) => {
    const at = HTML.indexOf(needle);
    assert.notEqual(at, -1, `genes.html 未加载 ${needle}`);
    return [needle, at];
  });

  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i - 1][1] < order[i][1],
      `${order[i][0]} 必须在 ${order[i - 1][0]} 之后加载`);
  }

  // 交互脚本必须在 genes-app.js **之前**：renderReportView 渲染完就调用 enhance()
  assert.ok(JS.includes('window.SportifFolder'), '交互脚本必须挂出 window.SportifFolder');
  assert.ok(APP.includes('window.SportifFolder'), 'genes-app.js 渲染后要调用 SportifFolder.enhance()');
});

test('② 三层结构：标签与 body 一一对应，id 不重复', () => {
  // folderLayer() 用同一份 bodyId 同时生成 aria-controls 与容器 id
  assert.match(APP, /aria-controls="\$\{bodyId\}"/, 'aid 必须来自同一个 bodyId 变量');
  assert.match(APP, /class="folder__body-wrap" id="\$\{bodyId\}"/);

  for (const layer of ['overview', 'loci', 'advice']) {
    assert.match(APP, new RegExp(`folder--${layer}`), `缺少 ${layer} 层`);
  }
  // 深链锚点（训练计划页会链到 genes.html#training-advice）
  assert.match(APP, /sectionId: 'training-advice'/, '训练建议层必须保留 #training-advice 锚点');
  // 标签用 <h2><button>：既有标题语义，又能点击/聚焦
  assert.match(APP, /<h2 class="folder__heading">[\s\S]*?<button type="button" class="folder__tab"/,
    '标签必须是 h2 里的真按钮');
});

test('③ 材质契约：不许出现"玻璃感"的写法', () => {
  for (const [name, css] of [['folder.css', FOLDER_CSS], ['variables-skeu.css', SKEU_CSS]]) {
    const body = stripComments(css);

    assert.doesNotMatch(body, /\bblur\(/, `${name}: 不允许 blur()（模糊=塑料/玻璃感）`);

    for (const decl of body.matchAll(/(?:^|;|\{)\s*filter\s*:\s*([^;]+);/g)) {
      const value = decl[1].trim();
      // 只允许 0 模糊的 drop-shadow（硬投影）；saturate/brightness/blur 都是玻璃语言
      assert.match(value, /^drop-shadow\([^)]*\s0\s/, `${name}: filter 只允许 0 模糊的硬投影，实际是 ${value}`);
    }

    assert.doesNotMatch(body, /\b(?:saturate|brightness|backdrop-filter)\s*\(/,
      `${name}: 状态切换压暗请用实色，不要 filter/backdrop-filter`);
  }

  // 纸的投影必须走硬投影 token（改回 blur 值会在这里失败）
  // ⚠️ 用 ^ 锚定"规则开头就是这个选择器"，且 [^}] 限制在**同一条规则内**：
  // 写成 /\.folder__body\s*\{[\s\S]*?box-shadow: var\(--skeu-shadow-\d\)/ 会跨到
  // 后面 `.folder.is-open .folder__body` 的规则上，把模糊值放过去（变异测试抓到的假通过）。
  assert.match(FOLDER_CSS, /^\.folder__body\s*\{[^}]*box-shadow:\s*var\(--skeu-shadow-\d\)/m,
    '纸的投影必须使用 --skeu-shadow-* 硬投影 token');
  // 描边必须是实色（半透明描边是玻璃边缘的特征）
  assert.match(FOLDER_CSS, /^\.folder__body\s*\{[^}]*border:\s*var\(--skeu-line-width\) solid var\(--skeu-line\)/m,
    '纸的边必须是实色 --skeu-line');
  // 封面右下角的档案标签是"另贴上去的一张纸"，同样必须走硬投影 token
  assert.match(FOLDER_CSS, /^\.folder-label\s*\{[^}]*box-shadow:\s*var\(--skeu-shadow-1\)/m,
    '档案标签也必须用硬投影 token（它是贴上去的纸片）');
});

test('④ 降级安全：折叠挂在 .is-enhanced 下，JS 未加载时三层全部展开', () => {
  const body = stripComments(FOLDER_CSS);

  // 基础态必须是 1fr（展开）
  // ⚠️ 同样要 ^ 锚定：`.folder-stack.is-enhanced .folder.is-open .folder__body-wrap {1fr}`
  // 也以 `.folder__body-wrap {` 结尾，不锚定就会把"默认改成收起"这种变异放过去。
  assert.match(body, /^\.folder__body-wrap\s*\{[^}]*grid-template-rows:\s*1fr;/m,
    '默认必须展开：脚本加载失败时内容不能消失');
  // 折叠态必须被 .is-enhanced 限定（由 JS 添加）
  assert.match(body, /\.folder-stack\.is-enhanced\s+\.folder__body-wrap\s*\{[^}]*grid-template-rows:\s*0fr;/,
    '折叠必须挂在 .folder-stack.is-enhanced 下');
  assert.ok(JS.includes("classList.add('is-enhanced')"), '交互脚本要负责加 .is-enhanced');
});

test('⑤ 交互契约：允许三层全部收起（点已展开的标签能关掉）', () => {
  assert.match(JS, /function toggle\(/, '必须有点击用的 toggle()');
  assert.match(JS, /if \(target\.classList\.contains\('is-open'\)\)\s*\{\s*setOpen\(target, false\);/,
    'toggle 必须支持"再点一下收起"——否则最后一层永远关不掉，做不到"三层都可折叠"');
  // 收起层内的可聚焦元素要移出 Tab 序列（键盘用户不该 Tab 进看不见的内容）
  assert.match(JS, /setAttribute\('tabindex', '-1'\)/);
  // 深链：进来要自动展开目标层并补一次滚动（展开动画会把内容往下推）
  assert.match(JS, /scrollIntoView/, '深链展开后要补滚动');
  assert.match(JS, /window\.location\.hash/);
});

test('⑥ 外皮：三层被牛皮纸外皮包住（合上时看到的是档案袋）', () => {
  assert.match(APP, /<div class="folder-shell skeu-paper">/, '模板要有外皮容器');
  assert.match(APP, /class="folder-shell__tab"/, '外皮要有自己的标签');
  // 外皮标签写明面板版本（像档案袋侧脊的标注）
  assert.match(APP, /genes_folder_cover_label/, '外皮标签文案要走 i18n');
  // 三层仍必须是 .folder-stack 的**直接子元素**（交互脚本用 :scope > .folder）
  assert.match(APP, /<div class="folder-stack" id="genes-folders">/);
  assert.match(JS, /:scope > \.folder/, '交互脚本按直接子元素取层');

  assert.match(FOLDER_CSS, /\.folder-shell\s*\{/, 'CSS 必须有 .folder-shell');
  assert.match(FOLDER_CSS, /\.folder-shell::after\s*\{/, 'CSS 必须有底部前挡片（口袋感）');
});

test('⑦ 纸片覆盖层：档案袋的柔投影在契约内，且加载顺序正确', () => {
  // 2026-10：档案袋改成"纸片拼贴"材质（柔投影 / 2px 圆角 / 轻微倾斜 / 顶部胶带）。
  // 覆盖写在独立文件里（不覆盖 folder.css），所以这条要同时守住**覆盖层**：
  // 它同样不许出现玻璃感写法，并且必须排在 folder.css 之后才压得住。
  const order = ['css/folder.css', 'css/paper-stack.css', 'css/paper-collage.css'];
  const positions = order.map((needle) => {
    const at = HTML.indexOf(needle);
    assert.notEqual(at, -1, `genes.html 未加载 ${needle}`);
    return at;
  });
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i - 1] < positions[i], `${order[i]} 必须排在 ${order[i - 1]} 之后`);
  }

  const collageRaw = read('css/paper-collage.css');
  // ⚠️ 断言必须落在**去掉注释**的代码上：注释里会提到 .folder__body-wrap
  //    （"不要给它加旋转"），否则这条会被自己的说明文字命中（踩过）。
  const collage = collageRaw.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(collage, /\bblur\(/, '纸片层也不允许 filter: blur()（那是玻璃感）');
  assert.doesNotMatch(collage, /\b(?:saturate|brightness|backdrop-filter)\s*\(/,
    '纸片层也不允许 saturate/brightness/backdrop-filter');
  assert.doesNotMatch(collage, /filter:\s*drop-shadow/, '纸片层不碰 filter（五金件的硬投影仍由 folder.css 负责）');

  // 覆盖点必须真的在：纸纹理、回形针、纸页/标签的纸投影、便签式小标题
  assert.match(collage, /\.folder-shell::before\s*\{[^}]*background-image:/s,
    '档案袋表面要有纸纹理（伪元素叠加，不覆盖 .skeu-paper 的底纹）');
  assert.match(collage, /\.folder-stack::after\s*\{[^}]*data:image\/svg\+xml/s,
    '回形针要以 data-URI 画在档案袋上（不加 DOM 节点）');
  assert.match(collage, /\.folder__tab\s*\{[^}]*transform:\s*rotate\(var\(--tab-rot/s,
    '小标题要做成**斜插**的便签');
  assert.match(collage, /\.folder__body\s*\{[^}]*box-shadow:/s, '纸页要改成纸投影');
  assert.match(collage, /\.folder-label\s*\{[^}]*box-shadow:/s, '档案标签要有纸投影');

  // **档案袋本身不许斜**（产品明确要求）：封面 / 三层 / 标签都不能带 rotate
  assert.doesNotMatch(collage, /\.folder-shell\s*\{[^}]*transform:/s, '封面不许旋转');
  assert.doesNotMatch(collage, /\.folder\s*\{[^}]*transform:\s*rotate/s, '三层纸不许整体旋转');
  assert.doesNotMatch(collage, /\.folder-label\s*\{[^}]*transform:\s*rotate/s, '档案标签不许旋转');
  // 也不要很多胶带：封面上已无胶带
  assert.doesNotMatch(collage, /\.folder-shell::before\s*\{[^}]*rgba\(245,\s*184,\s*46/s,
    '封面不该再有胶带');
  // ⚠️ 前挡片（口袋）是 folder.css 的 .folder-shell::after，覆盖层不许占用它
  assert.doesNotMatch(collage, /\.folder-shell::after/, '不许覆盖 .folder-shell::after（那是底部前挡片）');
  // 折叠机制是 folder.css 的职责，覆盖层不许碰（碰了会把"收起"弄坏）
  assert.doesNotMatch(collage, /\.folder__body-wrap/, '覆盖层不许碰折叠容器');
  assert.doesNotMatch(collage, /grid-template-rows/, '覆盖层不许碰折叠机制');
});
