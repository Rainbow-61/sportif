/**
 * 复古印刷插画风器材图形（洞洞板用）。
 * ----------------------------------------------------------------------------
 * 与 js/sports-art.js（简笔画版）的分工：
 *   · 本文件 = **印刷插画**：不用粗黑描边，靠色块 + 同色系深色细线；
 *     有套印错位（1.5~2px 鬼影）与网点/条纹网纹；每个器材自带完整多色构图。
 *   · sports-art.js = 公开 API（gear/scale/hook/isFreestanding）与简笔画版，
 *     并负责优先返回这里的画法。
 *
 * ⚠️ 三条硬约定（改之前先读，走偏会让风格或测试崩）：
 *   ① **颜色一律走类名**（.pt-fill-* / .pt-stroke-*，定义在 css/variables-skeu.css），
 *      不写死 hex —— 换整组插图配色只改那 10 个 --print-* token。
 *   ② **不在单张插图里写 <defs>**：网点/条纹/线床/裁剪都放在本文件的 defs()，
 *      由页面注入一次。每张图各带一份会撞 id（只有第一份生效）。
 *   ③ **不写 width/height**：尺寸由 css/pegboard.css 的 --art-size 决定；
 *      高度按 viewBox 比例自适应（比例不同的器材不该被塞进正方形）。
 *      线条只有两档且都是 1.5 的倍数：结构线 4.5、细节线 1.5。
 *
 * 与 design-refs/*.svg 的关系：那三只是**带 hex 色值的独立参考版**（可直接双击打开），
 * 本文件是**上线版**（色值走 token）。改图形要两边一起改，测试会比对几何是否一致。
 */
(function () {
  'use strict';

  /** 统一的 SVG 外壳：无宽高（交给 CSS）、带 art--print 标记、装饰性。 */
  const svg = (name, viewBox, inner) =>
    `<svg class="art art--${name} art--print" viewBox="${viewBox}" aria-hidden="true" focusable="false">${inner}</svg>`;

  /**
   * 共享 defs：网点 / 条纹 / 线床 / 拍面裁剪。
   * 由 js/sports.js 在渲染洞洞板时注入一次（宽高 0，不占位）。
   */
  function defs() {
    return '<svg class="art-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>'
      + '<pattern id="pt-screen" width="3.5" height="3.5" patternUnits="userSpaceOnUse" patternTransform="rotate(20)">'
      + '<circle cx="1" cy="1" r="0.55" class="pt-fill-brown" fill-opacity="0.22"/></pattern>'
      + '<pattern id="pt-hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">'
      + '<line x1="0" y1="0" x2="0" y2="4" class="pt-stroke-brown" stroke-opacity="0.16" stroke-width="1"/></pattern>'
      + '<pattern id="pt-strings" width="7" height="7" patternUnits="userSpaceOnUse">'
      + '<path d="M0 0v7M0 0h7" class="pt-stroke-brown" stroke-opacity="0.55" stroke-width="1.5" fill="none"/></pattern>'
      + '<clipPath id="pt-head-clip"><ellipse cx="70" cy="62" rx="39" ry="49"/></clipPath>'
      + '</defs></svg>';
  }

  const GEAR = {
    /** 公路车：正侧面 + 底板（产品要求"下方生成一个底板托着车"，所以它不挂挂钩）。
     *  套印：车架往右下偏、车轮往左上偏（各色版各偏各的）。 */
    bicycle: svg('bicycle', '0 0 240 140',
      // 底板（鬼影 + 主色）
      '<rect class="pt-fill-brown" x="4" y="131" width="232" height="8" rx="4" transform="translate(2 1.5)"/>'
      + '<rect class="pt-fill-steel" x="2" y="129" width="236" height="8" rx="4"/>'
      // 车轮：鬼影 + 主色 + 右下暗部 + 左上高光 + 辐条 + 花鼓
      + '<g class="pt-stroke-brick-dark" stroke-width="4.5" fill="none" transform="translate(-1.5 1.5)">'
      + '<circle cx="58" cy="96" r="34"/><circle cx="182" cy="96" r="34"/></g>'
      + '<g class="pt-stroke-brick" stroke-width="4.5" fill="none">'
      + '<circle cx="58" cy="96" r="34"/><circle cx="182" cy="96" r="34"/></g>'
      + '<g class="pt-stroke-brick-dark" stroke-width="4.5" fill="none">'
      + '<path d="M92 96a34 34 0 0 1-34 34"/><path d="M216 96a34 34 0 0 1-34 34"/></g>'
      + '<g class="pt-stroke-brick-light" stroke-width="4.5" fill="none">'
      + '<path d="M24 96a34 34 0 0 1 34-34"/><path d="M148 96a34 34 0 0 1 34-34"/></g>'
      + '<g class="pt-stroke-brick-dark" stroke-width="1.5" stroke-linecap="round">'
      + '<path d="M88 96H28M79.2 117.2 36.8 74.8M58 126V66M36.8 117.2 79.2 74.8" fill="none"/>'
      + '<path d="M212 96h-60M203.2 117.2 160.8 74.8M182 126V66M160.8 117.2 203.2 74.8" fill="none"/></g>'
      + '<circle class="pt-fill-steel" cx="58" cy="96" r="4"/><circle class="pt-fill-steel" cx="182" cy="96" r="4"/>'
      // 链条（细线 + 细虚线）
      + '<g class="pt-stroke-brown" stroke-width="1.5" stroke-linecap="round">'
      + '<path d="M58 89.5 108 92" fill="none"/>'
      + '<path d="M108 112 58 102.5" fill="none" stroke-dasharray="3 2.5"/></g>'
      // 车架（鬼影 + 主色）
      + '<path class="pt-stroke-yellow-dark" d="M92 42h76M108 102 92 42M108 102l60-64M108 102l-50-6M92 42 58 96M168 38l14 58"'
      + ' stroke-width="4.5" fill="none" stroke-linecap="round" transform="translate(2 1.5)"/>'
      + '<path class="pt-stroke-yellow" d="M92 42h76M108 102 92 42M108 102l60-64M108 102l-50-6M92 42 58 96M168 38l14 58"'
      + ' stroke-width="4.5" fill="none" stroke-linecap="round"/>'
      // 车座 + 座管
      + '<path class="pt-stroke-brown" d="M92 42v-6" stroke-width="4.5" stroke-linecap="round" fill="none"/>'
      + '<path class="pt-fill-brown" d="M74 35q5-5 14-5 9 0 20 3-6 4-18 4t-16-2z"/>'
      // 车把（鬼影 + 主色）
      + '<g stroke-width="4.5" fill="none" stroke-linecap="round">'
      + '<path class="pt-stroke-teal-dark" d="M168 38 174 31h6a8 8 0 0 1 0 16h-7" transform="translate(-1.5 1.5)"/>'
      + '<path class="pt-stroke-teal" d="M168 38 174 31h6a8 8 0 0 1 0 16h-7"/></g>'
      // 传动：飞轮 / 牙盘 / 曲柄 / 脚踏
      + '<circle class="pt-fill-steel" cx="58" cy="96" r="6.5"/>'
      + '<circle class="pt-fill-steel" cx="108" cy="102" r="10"/>'
      + '<circle class="pt-fill-brown" cx="108" cy="102" r="4.5" fill-opacity="0.5"/>'
      + '<path class="pt-stroke-steel" d="M108 102 120 116" stroke-width="4.5" stroke-linecap="round" fill="none"/>'
      + '<rect class="pt-fill-steel" x="114" y="113" width="15" height="4.5" rx="2.25"/>'
      // 网纹叠印
      + '<g opacity="0.8">'
      + '<path d="M92 42h76M108 102 92 42M108 102l60-64M108 102l-50-6M92 42 58 96M168 38l14 58"'
      + ' stroke="url(#pt-screen)" stroke-width="4.5" fill="none" stroke-linecap="round"/>'
      + '<circle cx="58" cy="96" r="34" stroke="url(#pt-screen)" stroke-width="4.5" fill="none"/>'
      + '<circle cx="182" cy="96" r="34" stroke="url(#pt-screen)" stroke-width="4.5" fill="none"/>'
      + '<circle cx="108" cy="102" r="10" fill="url(#pt-hatch)"/>'
      + '</g>'),

    /** 登山包：正面。包体黄 / 顶盖·侧袋·底仓蓝绿 / 中幅·底幅砖红 / 织带深棕 / 五金浅灰蓝。 */
    backpack: svg('backpack', '0 0 140 180',
      // 背负带
      '<g class="pt-stroke-brown" fill="none" stroke-width="6" stroke-linecap="round">'
      + '<path d="M22 46c-10 12-12 32-8 48"/><path d="M118 46c10 12 12 32 8 48"/></g>'
      // 包体（鬼影 + 主色）
      + '<path class="pt-fill-yellow-dark" d="M24 50q0-12 12-12h68q12 0 12 12v80q0 12-12 12H36q-12 0-12-12z" transform="translate(2 1.5)"/>'
      + '<path class="pt-fill-yellow" d="M24 50q0-12 12-12h68q12 0 12 12v80q0 12-12 12H36q-12 0-12-12z"/>'
      // 网面 / 中幅 / 中幅高光 / 织带 / 扣具 / 压缩带 / 接缝
      + '<rect class="pt-fill-steel" x="33" y="60" width="12" height="58"/>'
      + '<rect class="pt-fill-steel" x="95" y="60" width="12" height="58"/>'
      + '<rect class="pt-fill-brick" x="47" y="54" width="46" height="64"/>'
      + '<rect class="pt-fill-brick-light" x="47" y="54" width="46" height="7"/>'
      + '<rect class="pt-fill-brown" x="64" y="54" width="12" height="64"/>'
      + '<rect class="pt-fill-steel" x="66" y="64" width="8" height="9" rx="2"/>'
      + '<rect class="pt-fill-steel" x="66" y="82" width="8" height="9" rx="2"/>'
      + '<rect class="pt-fill-steel" x="66" y="100" width="8" height="9" rx="2"/>'
      + '<path class="pt-stroke-brown" d="M33 76h12M95 76h12M33 106h12M95 106h12" stroke-width="1.5" stroke-linecap="round" fill="none"/>'
      + '<path class="pt-stroke-brown" d="M24 50h92" stroke-width="1.5" fill="none"/>'
      // 侧袋
      + '<rect class="pt-fill-teal-dark" x="6" y="68" width="22" height="50" rx="6" transform="translate(-1.5 1.5)"/>'
      + '<rect class="pt-fill-teal" x="6" y="68" width="22" height="50" rx="6"/>'
      + '<rect class="pt-fill-brown" x="6" y="68" width="22" height="6" rx="3"/>'
      + '<rect class="pt-fill-steel" x="11" y="86" width="12" height="7" rx="2"/>'
      + '<rect class="pt-fill-teal-dark" x="112" y="68" width="22" height="50" rx="6" transform="translate(1.5 -1.5)"/>'
      + '<rect class="pt-fill-teal" x="112" y="68" width="22" height="50" rx="6"/>'
      + '<rect class="pt-fill-brown" x="112" y="68" width="22" height="6" rx="3"/>'
      + '<rect class="pt-fill-steel" x="117" y="86" width="12" height="7" rx="2"/>'
      // 底仓
      + '<path class="pt-fill-teal-dark" d="M32 122h76v20q0 10-10 10H42q-10 0-10-10z" transform="translate(1.5 -1.5)"/>'
      + '<path class="pt-fill-teal" d="M32 122h76v20q0 10-10 10H42q-10 0-10-10z"/>'
      + '<rect class="pt-fill-brick" x="46" y="129" width="48" height="17" rx="4"/>'
      + '<rect class="pt-fill-brown" x="66" y="126" width="8" height="22"/>'
      // 顶盖
      + '<path class="pt-fill-teal-dark" d="M22 42q0-26 22-26h52q22 0 22 26v6H22z" transform="translate(-1.5 1.5)"/>'
      + '<path class="pt-fill-teal" d="M22 42q0-26 22-26h52q22 0 22 26v6H22z"/>'
      + '<path class="pt-stroke-brown" d="M62 17q8-11 16 0" fill="none" stroke-width="4.5" stroke-linecap="round"/>'
      + '<rect class="pt-fill-brown" x="28" y="22" width="84" height="6" rx="3"/>'
      + '<path class="pt-fill-yellow" d="M60 40 71 27l8 9 4-4 11 8z"/>'
      + '<path class="pt-stroke-brown" d="M44 12v34M96 12v34" stroke-width="4.5" stroke-linecap="round" fill="none"/>'
      + '<rect class="pt-fill-steel" x="39" y="33" width="10" height="8" rx="2"/>'
      + '<rect class="pt-fill-steel" x="91" y="33" width="10" height="8" rx="2"/>'
      // 网纹叠印
      + '<g opacity="0.8">'
      + '<g fill="url(#pt-screen)">'
      + '<rect x="33" y="60" width="12" height="58"/><rect x="95" y="60" width="12" height="58"/>'
      + '<rect x="47" y="54" width="46" height="64"/><rect x="6" y="68" width="22" height="50" rx="6"/>'
      + '<rect x="112" y="68" width="22" height="50" rx="6"/><rect x="46" y="129" width="48" height="17" rx="4"/></g>'
      + '<g fill="url(#pt-hatch)">'
      + '<path d="M24 50q0-12 12-12h68q12 0 12 12v80q0 12-12 12H36q-12 0-12-12z"/>'
      + '<path d="M22 42q0-26 22-26h52q22 0 22 26v6H22z"/></g>'
      + '</g>'),

    /** 网球拍 + 球：拍框黄 / 拍喉蓝绿 / 球砖红 / 握把深棕 / 缠带与线床浅灰蓝。 */
    tennis: svg('tennis', '0 0 140 200',
      // 拍框（鬼影 + 主色）+ 线床（淡底 + 交叉网纹 + 网点）+ 高光
      '<ellipse class="pt-stroke-yellow-dark" cx="70" cy="62" rx="42" ry="52" fill="none" stroke-width="6" transform="translate(2 1.5)"/>'
      + '<ellipse class="pt-stroke-yellow" cx="70" cy="62" rx="42" ry="52" fill="none" stroke-width="6"/>'
      + '<rect class="pt-fill-steel" x="28" y="10" width="84" height="104" fill-opacity="0.16" clip-path="url(#pt-head-clip)"/>'
      + '<rect x="28" y="10" width="84" height="104" fill="url(#pt-strings)" clip-path="url(#pt-head-clip)"/>'
      + '<rect x="28" y="10" width="84" height="104" fill="url(#pt-screen)" clip-path="url(#pt-head-clip)" opacity="0.55"/>'
      + '<path class="pt-stroke-yellow-light" d="M36 30q14-22 34-24" fill="none" stroke-width="4.5" stroke-linecap="round"/>'
      // 拍喉（鬼影 + 主色）+ 桥
      + '<g fill="none" stroke-width="6" stroke-linecap="round">'
      + '<path class="pt-stroke-teal-dark" d="M54 104c4 12 10 20 16 26M86 104c-4 12-10 20-16 26" transform="translate(-1.5 1.5)"/>'
      + '<path class="pt-stroke-teal" d="M54 104c4 12 10 20 16 26M86 104c-4 12-10 20-16 26"/></g>'
      + '<path class="pt-stroke-teal" d="M56 100h28" fill="none" stroke-width="4.5" stroke-linecap="round"/>'
      // 握把 + 缠带 + 底盖 + 侧面高光
      + '<rect class="pt-fill-brown" x="60" y="128" width="20" height="58" rx="7"/>'
      + '<path class="pt-stroke-steel" d="M60 140h20M60 152h20M60 164h20" stroke-width="1.5" fill="none"/>'
      + '<rect class="pt-fill-steel" x="57" y="182" width="26" height="6" rx="3"/>'
      + '<rect class="pt-fill-teal" x="61" y="130" width="5" height="54" rx="2.5" fill-opacity="0.35"/>'
      // 球（鬼影 + 主色 + 两道弯缝 + 高光）
      + '<circle class="pt-fill-brick-dark" cx="26" cy="166" r="15" transform="translate(1.5 -1.5)"/>'
      + '<circle class="pt-fill-brick" cx="26" cy="166" r="15"/>'
      + '<path class="pt-stroke-brick-dark" d="M15 158q9 8 0 16M37 158q-9 8 0 16" fill="none" stroke-width="3" stroke-linecap="round"/>'
      + '<path class="pt-stroke-brick-light" d="M17 155a15 15 0 0 1 9-3.5" fill="none" stroke-width="3" stroke-linecap="round"/>'),
  };

  window.SportsArtPrint = {
    /** 共享 defs（由 js/sports.js 注入一次） */
    defs,
    /** 印刷插画；未画返回空串（调用方兜底，不静默画出空挂件） */
    gear: (key) => GEAR[key] || '',
    /** 支持的键（守门测试用） */
    gearKeys: () => Object.keys(GEAR),
  };
}());
