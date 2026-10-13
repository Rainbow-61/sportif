/**
 * 运动库数据（前端本地表，不依赖后端）。
 * ----------------------------------------------------------------------------
 * status:
 *   'active'   = 已上线：洞洞板上的卡片可点进 training-plan.html
 *   'reserved' = 待上线：上板展示但锁定（aria-disabled，且不进入 Tab 序列）
 * gear:
 *   器材键。**必须能在 js/sports-art.js 里找到画法** —— 守门测试逐个校验，
 *   写了画不出来会直接失败（不允许"数据里挂着一个空白挂件"）。
 *   器材图为空的运动**暂不上板**（数据保留；补上画法后自动出现）——
 *   所以页面渲染用 getOnBoard()，而不是 getAll()。
 */
(function () {
  'use strict';

  const SPORTS = [
    {
      id: 'fitness',
      status: 'active',
      names: { zh: '健身', en: 'Fitness' },
      gear: ['dumbbell', 'barbell', 'kettlebell'],
    },
    {
      id: 'running',
      status: 'reserved',
      names: { zh: '跑步', en: 'Running' },
      gear: ['shoe', 'bottle', 'knee-sleeve'],
    },
    {
      id: 'cycling',
      status: 'reserved',
      names: { zh: '骑行', en: 'Cycling' },
      gear: ['helmet', 'pump', 'bottle'],
    },
    // 以下三项器材画法尚未补：数据先留着，补齐后自动上板
    { id: 'basketball', status: 'reserved', names: { zh: '篮球', en: 'Basketball' }, gear: [] },
    { id: 'football', status: 'reserved', names: { zh: '足球', en: 'Football' }, gear: [] },
    { id: 'swimming', status: 'reserved', names: { zh: '游泳', en: 'Swimming' }, gear: [] },
  ];

  window.SportRepository = {
    /** 全部运动（含未上板的） */
    getAll: () => SPORTS.slice(),
    getById: (id) => SPORTS.find((s) => s.id === id) || null,
    getActive: () => SPORTS.filter((s) => s.status === 'active'),
    /** 已上板（有器材画法）的运动：洞洞板渲染用 */
    getOnBoard: () => SPORTS.filter((s) => (s.gear || []).length > 0),
  };
}());
