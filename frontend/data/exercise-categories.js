/**
 * 动作库分类映射（中英文）
 */

const EXERCISE_CATEGORIES = {
  'waist': { zh: '腰腹', en: 'Waist' },
  'back': { zh: '背部', en: 'Back' },
  'chest': { zh: '胸部', en: 'Chest' },
  'cardio': { zh: '有氧', en: 'Cardio' },
  'lower arms': { zh: '前臂', en: 'Lower Arms' },
  'lower legs': { zh: '小腿', en: 'Lower Legs' },
  'neck': { zh: '颈部', en: 'Neck' },
  'shoulders': { zh: '肩部', en: 'Shoulders' },
  'upper arms': { zh: '上臂', en: 'Upper Arms' },
  'upper legs': { zh: '大腿', en: 'Upper Legs' }
};

const EQUIPMENT_TYPES = {
  'body weight': { zh: '自重', en: 'Body Weight' },
  'barbell': { zh: '杠铃', en: 'Barbell' },
  'dumbbell': { zh: '哑铃', en: 'Dumbbell' },
  'cable': { zh: '拉索', en: 'Cable' },
  'machine': { zh: '器械', en: 'Machine' },
  'kettlebell': { zh: '壶铃', en: 'Kettlebell' },
  'resistance band': { zh: '弹力带', en: 'Resistance Band' },
  'medicine ball': { zh: '药球', en: 'Medicine Ball' },
  'stability ball': { zh: '瑜伽球', en: 'Stability Ball' },
  'foam roll': { zh: '泡沫轴', en: 'Foam Roll' },
  'ez barbell': { zh: 'EZ杠铃', en: 'EZ Barbell' },
  'assisted': { zh: '辅助', en: 'Assisted' },
  'leverage machine': { zh: '杠杆器械', en: 'Leverage Machine' },
  'sled machine': { zh: '推雪橇', en: 'Sled Machine' },
  'smith machine': { zh: '史密斯机', en: 'Smith Machine' },
  'trap bar': { zh: '六角杠', en: 'Trap Bar' },
  'rope': { zh: '绳索', en: 'Rope' },
  'weighted': { zh: '负重', en: 'Weighted' },
  'bosu ball': { zh: 'Bosu球', en: 'Bosu Ball' },
  'wheel roller': { zh: '腹轮', en: 'Wheel Roller' },
  'skierg machine': { zh: '滑雪机', en: 'SkiErg Machine' },
  'elliptical machine': { zh: '椭圆机', en: 'Elliptical Machine' },
  'stationary bike': { zh: '动感单车', en: 'Stationary Bike' },
  'upper body ergometer': { zh: '上肢功率车', en: 'Upper Body Ergometer' },
  // 2026-10-17 补齐：这 6 个数据集里真的有，但以前没翻译 → 筛选 chip 直接显示英文
  'band': { zh: '弹力带（短）', en: 'Band' },
  'hammer': { zh: '锤式器械', en: 'Hammer Strength' },
  'olympic barbell': { zh: '奥杆', en: 'Olympic Barbell' },
  'roller': { zh: '滚轴', en: 'Roller' },
  'stepmill machine': { zh: '登山机', en: 'Stepmill Machine' },
  'tire': { zh: '轮胎', en: 'Tire' }
};

const BODY_PARTS = {
  'waist': { zh: '腰腹', en: 'Waist' },
  'back': { zh: '背部', en: 'Back' },
  'chest': { zh: '胸部', en: 'Chest' },
  'cardio': { zh: '心血管', en: 'Cardio' },
  'lower arms': { zh: '前臂', en: 'Lower Arms' },
  'lower legs': { zh: '小腿', en: 'Lower Legs' },
  'neck': { zh: '颈部', en: 'Neck' },
  'shoulders': { zh: '肩部', en: 'Shoulders' },
  'upper arms': { zh: '上臂', en: 'Upper Arms' },
  'upper legs': { zh: '大腿', en: 'Upper Legs' }
};

const TARGET_MUSCLES = {
  'abs': { zh: '腹肌', en: 'Abs' },
  'quads': { zh: '股四头肌', en: 'Quads' },
  'lats': { zh: '背阔肌', en: 'Lats' },
  'calves': { zh: '小腿肌', en: 'Calves' },
  'pectorals': { zh: '胸肌', en: 'Pectorals' },
  'glutes': { zh: '臀肌', en: 'Glutes' },
  'hamstrings': { zh: '腘绳肌', en: 'Hamstrings' },
  'adductors': { zh: '内收肌', en: 'Adductors' },
  'abductors': { zh: '外展肌', en: 'Abductors' },
  'triceps': { zh: '三头肌', en: 'Triceps' },
  'cardiovascular system': { zh: '心血管系统', en: 'Cardiovascular System' },
  'spine': { zh: '脊柱', en: 'Spine' },
  'upper back': { zh: '上背部', en: 'Upper Back' },
  'biceps': { zh: '二头肌', en: 'Biceps' },
  'delts': { zh: '三角肌', en: 'Delts' },
  'forearms': { zh: '前臂', en: 'Forearms' },
  'serratus anterior': { zh: '前锯肌', en: 'Serratus Anterior' },
  'traps': { zh: '斜方肌', en: 'Traps' },
  'levator scapulae': { zh: '肩胛提肌', en: 'Levator Scapulae' }
};

/**
 * 获取分类的本地化名称
 */
function getCategoryName(category, lang = 'zh') {
  const mapping = EXERCISE_CATEGORIES[category];
  return mapping ? mapping[lang] : category;
}

/**
 * 获取器械的本地化名称
 */
function getEquipmentName(equipment, lang = 'zh') {
  const mapping = EQUIPMENT_TYPES[equipment];
  return mapping ? mapping[lang] : equipment;
}

/**
 * 获取身体部位的本地化名称
 */
function getBodyPartName(bodyPart, lang = 'zh') {
  const mapping = BODY_PARTS[bodyPart];
  return mapping ? mapping[lang] : bodyPart;
}

/**
 * 获取目标肌群的本地化名称
 */
function getTargetMuscleName(target, lang = 'zh') {
  const mapping = TARGET_MUSCLES[target];
  return mapping ? mapping[lang] : target;
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    EXERCISE_CATEGORIES,
    EQUIPMENT_TYPES,
    BODY_PARTS,
    TARGET_MUSCLES,
    getCategoryName,
    getEquipmentName,
    getBodyPartName,
    getTargetMuscleName
  };
}
