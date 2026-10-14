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

test('⑦ 纸片覆盖层：散落拼贴在契约内，且加载顺序正确', () => {
  // 2026-10：genes.html 的基因档案区从"档案袋"改成"散落纸片拼贴"
  // （桌面大纸 + 三张独立纸片 + 小纸条 + 右下信息纸片 + 胶带/图钉）。
  // **有意推翻**上一轮的"档案袋本身不斜 + 保留底部口袋"：不再是袋子隐喻。
  // 覆盖写在独立文件里（不覆盖 folder.css），这条同时守住**覆盖层**。
  const order = ['css/folder.css', 'css/paper-stack.css', 'css/paper-collage.css'];
  const positions = order.map((needle) => {
    const at = HTML.indexOf(needle);
    assert.notEqual(at, -1, `genes.html 未加载 ${needle}`);
    return at;
  });
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i - 1] < positions[i], `${order[i]} 必须排在 ${order[i - 1]} 之后`);
  }

  // ⚠️ 断言（含"必须存在"那几条）一律落在**去掉注释**的代码上：
  //    注释里会提到 .folder__body-wrap（"不要给它加旋转"），否则会被自己的说明命中。
  const collage = read('css/paper-collage.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(collage, /\bblur\(/, '纸片层也不允许 filter: blur()（那是玻璃感）');
  assert.doesNotMatch(collage, /\b(?:saturate|brightness|backdrop-filter)\s*\(/,
    '纸片层也不允许 saturate/brightness/backdrop-filter');
  assert.doesNotMatch(collage, /filter:\s*drop-shadow/, '纸片层不碰 filter（五金件的硬投影仍由 folder.css 负责）');
  // ── 档案袋标志性形状（产品第三版要求：必须看得出是档案袋）──
  assert.match(collage, /\.folder__tab\s*\{[^}]*border-radius:\s*8px 8px 0 0/s,
    '标签要有档案袋标志性的圆角上沿');
  const tabRule = /\.folder__tab\s*\{[^}]*\}/s.exec(collage)[0];
  const tabH = Number(/height:\s*(\d+)px/.exec(tabRule)[1]);
  assert.ok(tabH >= 24 && tabH <= 32, `标签高度要在 24~32px，实际 ${tabH}px`);
  assert.match(tabRule, /border-bottom:\s*0/, '标签下沿要去掉边框，与主体顶线连成一条');
  assert.match(collage, /\.folder__heading\s*\{[^}]*margin:\s*0 0 -1px/s, '标签行要与主体顶线合缝');
  // 产品要求：每个标题便签下要**引出一条分割线**隔开上下两层。
  // 它挂在标签行（不是主体上边框）——收起时主体高度为 0、线会消失。
  assert.match(collage, /\.folder__heading\s*\{[^}]*border-bottom:\s*var\(--skeu-line-width\)/s,
    '标题便签下要有整条分割线隔开上下两层');
  assert.match(collage, /\.folder--overview\s*\{[^}]*--tab-left:/s, '三张标签的水平起始位置要错开');
  assert.match(collage, /\.folder__body\s*\{[^}]*border-radius:\s*0 0 4px 4px/s,
    '主体要是矩形 + 下沿圆角（档案袋主体）');
  const overlap = /\.folder\.is-open\s*\+\s*\.folder\s*\{\s*margin-top:\s*(-\d+)px/s.exec(collage);
  assert.ok(overlap, '重叠只作用在"展开那张之后"的那一张上');
  const overlapPx = Math.abs(Number(overlap[1]));
  assert.ok(overlapPx < 28, `重叠 ${overlapPx}px 必须小于标签高度 28px，否则会盖住标签`);
  // 折叠机制是 folder.css 的职责：覆盖层可以给折叠容器加外形（圆角），
  // 但**不许**改它的 grid/overflow —— 那才是"收起/展开"的实现。
  assert.doesNotMatch(collage, /\.folder__body-wrap\s*\{[^}]*(grid-template-rows|overflow)/s,
    '覆盖层不许改折叠机制（grid-template-rows / overflow）');
  assert.doesNotMatch(collage, /grid-template-rows/, '覆盖层不许碰折叠机制');

  // A. 主体大纸：**棕色牛皮纸**（产品指定）+ 柔纸投影（不用硬投影）+ 纸纹理
  assert.match(collage, /\.folder-shell\s*\{[^}]*background:\s*var\(--surface-warm\)/s,
    '主体要用棕色（--surface-warm / kraft）');
  const shellRule = /\.folder-shell\s*\{[^}]*\}/s.exec(collage);
  assert.match(shellRule[0], /box-shadow:\s*0\s+2px\s+3px/s, '桌面要用柔和纸投影（带模糊）');
  assert.doesNotMatch(shellRule[0], /--skeu-shadow/, '桌面不许用 0 模糊的硬投影');
  assert.match(collage, /\.folder-shell::before\s*\{[^}]*background-image:/s, '桌面表面要有纸纹理');
  // 不再是袋子：底部口袋在这页被有意关掉
  assert.match(collage, /\.folder-shell::after\s*\{\s*display:\s*none/, '这页要去掉底部口袋（桌面不是袋子）');

  // B. 小纸条 + 胶带
  assert.match(collage, /\.folder-shell__tab\s*\{[^}]*transform:\s*rotate\(/s, '"档案 · x.y.z" 要做成斜贴的小纸条');
  assert.match(collage, /\.folder-shell__tab::after\s*\{[^}]*rgba\(245,\s*184,\s*46/s,
    '小纸条要用半透明复古黄胶带固定');
  assert.match(collage, /\.folder-shell__tab::after\s*\{[^}]*dashed/s, '胶带两侧要有虚线');

  // C. 三张纸片：角度都在 -3°~+3° 内、尺寸不一、互相压边、展开的浮在最上
  const rots = [...collage.matchAll(/\.folder--(overview|loci|advice)\s*\{[^}]*--paper-rot:\s*(-?[\d.]+)deg/sg)]
    .map((m) => ({ layer: m[1], deg: Number(m[2]) }));
  assert.equal(rots.length, 3, '三层各自要有独立倾角，实际找到 ' + rots.length);
  for (const { layer, deg } of rots) {
    assert.ok(deg >= -3 && deg <= 3, `${layer} 的倾角 ${deg}deg 超出 -3°~+3°`);
    assert.notEqual(deg, 0, `${layer} 不该完全水平`);
  }
  const widths = [...collage.matchAll(/\.folder--(?:overview|loci|advice)\s*\{[^}]*width:\s*(\d+)%/sg)]
    .map((m) => Number(m[1]));
  assert.equal(new Set(widths).size, 3, `三层宽度应各不相同（尺寸不一），实际 ${widths.join('/')}`);
  assert.match(collage, /\.folder--loci\s*\{[^}]*width:\s*100%/s, '最重要的一层（位点详情）应最宽');
  // ⚠️ 产品反馈"遮挡过头了、看不清标题"：纸片之间**不许**再用负上边距压住上一张。
  //    遮挡感由旋转 + 宽度差 + 横向错位 + 纸张投影承担，不靠压标题。
  assert.doesNotMatch(collage, /\.folder--(?:overview|loci|advice)\s*\{[^}]*margin:\s*-/s,
    '纸片之间不许用负上边距压住标题');

  // D. 档案信息 → 右下角较小的纸片 + 图钉
  assert.match(collage, /\.folder-label\s*\{[^}]*position:\s*absolute/s, '档案信息要贴在桌面上');
  assert.match(collage, /\.folder-label\s*\{[^}]*right:[^;]*;[^}]*bottom:/s, '档案信息要贴在右下角');
  assert.match(collage, /\.folder-label\s*\{[^}]*transform:\s*rotate\(/s, '档案信息纸片也要有倾角');
  assert.match(collage, /\.folder-label::after\s*\{[^}]*border-radius:\s*50%/s, '档案信息要用图钉固定');

  // E. 回形针仍在（data-URI，不加 DOM）
  assert.match(collage, /\.folder-stack::after\s*\{[^}]*data:image\/svg\+xml/s, '回形针要以 data-URI 画');

  // F. 四张建议卡：遮挡 + 红蓝黄绿配色（按**语义类**，不用 nth-child）
  assert.match(collage, /\.recommendations-grid\s*\{[^}]*display:\s*flex/s, '建议卡不再是整齐网格');
  for (const token of ['--danger', '--accent-2', '--print-yellow', '--success']) {
    assert.ok(collage.includes(`background: var(${token})`), `建议卡缺少配色 ${token}`);
  }

  // 训练反馈卡必须是**绿色**（产品指定）；配色不许挂在 nth-child 上，
  // 否则 DOM 顺序一变颜色就跟着错位。
  assert.match(collage, /\.rec-box--feedback\s*\{[^}]*background:\s*var\(--success\)/s,
    '训练反馈卡要用绿色（--success）');
  assert.match(collage, /\.rec-box--safety\s*\{/, '建议卡要按语义类上色');
  assert.doesNotMatch(collage, /\.rec-box:nth-child\(\d\)\s*\{[^}]*background/s,
    '配色不许再挂在 nth-child 上');
});
