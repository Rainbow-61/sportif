/**
 * Exercise Name Mapping
 * 动作名称中英文映射表
 */

const exerciseNameMapping = {
  // 胸部动作
  '卧推': 'barbell bench press',
  '上斜卧推': 'barbell incline bench press',
  '下斜卧推': 'barbell decline bench press',
  '哑铃卧推': 'dumbbell bench press',
  '上斜哑铃推举': 'dumbbell incline bench press',
  '下斜哑铃推举': 'dumbbell decline bench press',
  '飞鸟': 'dumbbell fly',
  '夹胸': 'cable fly',
  '俯卧撑': 'push-up',

  // 背部动作
  '引体向上': 'pull-up',
  '杠铃划船': 'barbell row',
  '哑铃划船': 'dumbbell row',
  '坐姿下拉': 'lat pulldown',
  '硬拉': 'deadlift',
  '罗马尼亚硬拉': 'romanian deadlift',
  '高位下拉': 'cable pulldown',

  // 腿部动作
  '深蹲': 'barbell squat',
  '前蹲': 'barbell front squat',
  '腿举': 'leg press',
  '腿弯举': 'leg curl',
  '腿屈伸': 'leg extension',
  '箭步蹲': 'lunge',
  '保加利亚深蹲': 'bulgarian split squat',
  '提踵': 'calf raise',

  // 肩部动作
  '推肩': 'barbell shoulder press',
  '哑铃推肩': 'dumbbell shoulder press',
  '侧平举': 'dumbbell lateral raise',
  '前平举': 'dumbbell front raise',
  '俯身飞鸟': 'dumbbell rear delt fly',
  '面拉': 'cable face pull',
  '直立划船': 'barbell upright row',

  // 手臂动作
  '弯举': 'barbell curl',
  '哑铃弯举': 'dumbbell curl',
  '锤式弯举': 'dumbbell hammer curl',
  '臂屈伸': 'tricep dip',
  '绳索下压': 'cable tricep pushdown',
  '颈后臂屈伸': 'overhead tricep extension',
  '杠铃臂屈伸': 'barbell lying tricep extension',

  // 核心动作
  '平板支撑': 'plank',
  '侧平板': 'side plank',
  '卷腹': 'crunch',
  '仰卧起坐': 'sit-up',
  '悬垂举腿': 'hanging leg raise',
  '俄罗斯转体': 'russian twist',
  '山地跑': 'mountain climber',
  '死虫': 'dead bug'
};

/**
 * 将中文动作名称转换为英文
 */
function translateExerciseName(chineseName) {
  const englishName = exerciseNameMapping[chineseName];
  if (englishName) {
    console.log(`✓ 动作名称映射: ${chineseName} → ${englishName}`);
    return englishName;
  }
  console.warn(`⚠ 未找到映射: ${chineseName}`);
  return chineseName; // 如果没找到映射，返回原名称
}

/**
 * 将英文动作名称转换为中文
 */
function reverseTranslateExerciseName(englishName) {
  for (const [zh, en] of Object.entries(exerciseNameMapping)) {
    if (en === englishName) {
      return zh;
    }
  }
  return englishName; // 如果没找到映射，返回原名称
}

// 挂载到window对象
if (typeof window !== 'undefined') {
  window.translateExerciseName = translateExerciseName;
  window.reverseTranslateExerciseName = reverseTranslateExerciseName;
  window.exerciseNameMapping = exerciseNameMapping;
}

// 导出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    exerciseNameMapping,
    translateExerciseName,
    reverseTranslateExerciseName
  };
}
