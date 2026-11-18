/* eslint-disable */
// ⚠️ 本文件由 backend/build_exercise_library_data.py 生成，不要手改：
//    中文名请改 backend/data/exercise-names-zh.json，然后重新跑脚本。
/**
 * 计划里的中文动作名 → 数据集英文名（训练页用中文名反查 gif）。
 *
 * ⚠️ 这张表以前是手写的 46 条，其中 26 条指向**数据集里不存在的名字** ——
 *    反查必然失败。现在由生成器从中文名表推导，每条目标都校验过存在。
 */
const exerciseNameMapping = {
  "卧推": "barbell bench press",
  "上斜卧推": "barbell incline bench press",
  "窄握卧推": "barbell close-grip bench press",
  "哑铃卧推": "dumbbell bench press",
  "俯卧撑": "push-up",
  "引体向上": "pull-up",
  "划船": "barbell bent over row",
  "杠铃硬拉": "barbell deadlift",
  "高位下拉": "cable lat pulldown full range of motion",
  "推举": "barbell seated overhead press",
  "哑铃推举": "dumbbell seated shoulder press",
  "侧平举": "dumbbell lateral raise",
  "前平举": "dumbbell front raise",
  "弯举": "barbell curl",
  "三头肌下拉": "cable triceps pushdown (v-bar)",
  "深蹲": "barbell full squat",
  "跨步蹲": "barbell lunge",
  "腿部下压": "lever alternate leg press",
  "腿部屈伸": "lever leg extension",
  "腿部弯举": "lever lying leg curl",
  "提踵": "barbell standing calf raise",
  "平板支撑": "weighted front plank",
  "卷腹": "crunch (hands overhead)",
  "仰卧起坐": "sit-up v. 2",
  "跑步": "run",
  "骑行": "cycle cross trainer",
  "跳绳": "jump rope",
};

function translateExerciseName(chineseName) {
  return exerciseNameMapping[chineseName] || chineseName;
}

function reverseTranslateExerciseName(englishName) {
  for (const [zh, en] of Object.entries(exerciseNameMapping)) {
    if (en === englishName) return zh;
  }
  return englishName;
}

if (typeof window !== 'undefined') {
  window.translateExerciseName = translateExerciseName;
  window.reverseTranslateExerciseName = reverseTranslateExerciseName;
  window.exerciseNameMapping = exerciseNameMapping;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exerciseNameMapping, translateExerciseName, reverseTranslateExerciseName };
}
