/**
 * 运动库数据（前端本地表，不依赖后端）。
 * ----------------------------------------------------------------------------
 * status:
 *   'active'   = 已上线：洞洞板上的挂件可点进 training-plan.html
 *   'reserved' = 待上线：上板展示但锁定（不是链接；仍可聚焦以便读到说明卡片）
 * gear:
 *   器材键数组。**一个运动一件器材**（产品决定：一件运动配一个器材图形；
 *   网球/羽毛球这类"拍 + 球"在**同一张图里**画，不再拆成多个挂件）。
 *   键必须能在 js/sports-art.js 找到画法 —— 守门测试逐个校验。
 * gear 为空的运动**暂不上板**（数据保留；画法补齐后自动出现），
 * 所以页面渲染用 getOnBoard()，而不是 getAll()。
 *   7 项的画法现在全部齐备：跑鞋 shoe / 雪板 snowboard / 自行车 bicycle /
 *   网球拍+球 tennis / 羽毛球拍+球 badminton / 登山包 backpack / 飞盘 frisbee
 * names / descs:
 *   按当前语言取（不走 i18n 词典，避免两套词表漂移）。
 *   descs 是鼠标悬停卡片里的那句说明 —— 只写公认的通行说法，不编造数据。
 */
(function () {
  'use strict';

  const SPORTS = [
    {
      id: 'running',
      status: 'active',
      names: { zh: '跑步', en: 'Running' },
      descs: {
        zh: '最基础的有氧项目。跑鞋决定落地缓冲与足弓支撑，也直接影响你每周能承受的跑量。',
        en: 'The most basic aerobic sport. Your shoes decide landing cushioning and arch support, which sets how much weekly mileage you can absorb.',
      },
      gear: ['shoe'],
    },
    {
      id: 'skiing',
      status: 'reserved',
      names: { zh: '滑雪', en: 'Skiing' },
      descs: {
        zh: '雪板（单板或双板）决定转向方式与发力节奏：单板靠扭转与重心转移，双板靠两腿独立承重。',
        en: 'The board or skis set how you steer and load: a snowboard turns on torsion and weight shift, skis load each leg independently.',
      },
      gear: ['snowboard'],
    },
    {
      id: 'tennis',
      status: 'reserved',
      names: { zh: '网球', en: 'Tennis' },
      descs: {
        zh: '球拍重量与线床张力影响控球与出球速度，是典型的"短时爆发 + 变向"项目。',
        en: 'Racket weight and string tension shape control and power; tennis is a burst-and-change-direction sport.',
      },
      gear: ['tennis'],
    },
    {
      id: 'badminton',
      status: 'reserved',
      names: { zh: '羽毛球', en: 'Badminton' },
      descs: {
        zh: '拍头轻、线床紧，靠手腕与前臂的小幅度爆发；步法与变向比绝对力量更关键。',
        en: 'A light head and tight strings reward wrist and forearm snap; footwork and change of direction matter more than raw strength.',
      },
      gear: ['badminton'],
    },
    {
      id: 'hiking',
      status: 'reserved',
      names: { zh: '登山', en: 'Hiking' },
      descs: {
        zh: '登山包按升数分日用与多日：背负系统把重量分到髋部，比肩带更能决定能走多远。',
        en: 'Packs are sized by litres for day or multi-day trips; a hip-belt suspension carries the load far better than shoulder straps alone.',
      },
      gear: ['backpack'],
    },
    {
      id: 'frisbee',
      status: 'reserved',
      names: { zh: '飞盘', en: 'Frisbee' },
      descs: {
        zh: '盘的重量与盘缘形状决定飞行稳定性；看起来轻松，实际靠反复的变向与短冲刺。',
        en: 'Disc weight and rim profile set flight stability; it looks casual but runs on repeated direction changes and short sprints.',
      },
      gear: ['frisbee'],
    },
    // 骑行**排在最后**：它是板上最大的一件（自行车，面积 17.5 倍于跑鞋），
    // 产品要求放在洞洞板下部。渲染顺序 = 这里的数组顺序。
    {
      id: 'cycling',
      status: 'reserved',
      names: { zh: '骑行', en: 'Cycling' },
      descs: {
        zh: '自行车的车架几何与齿比决定骑姿与踩踏节奏，是长距离有氧最容易量化的项目。',
        en: 'Frame geometry and gearing set your posture and cadence, making cycling the easiest aerobic sport to quantify.',
      },
      gear: ['bicycle'],
    },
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
