"""动作库数据生成器（唯一来源）。

输入：
  · `frontend/data/exercises.json`（原始数据集，1324 条英文）——**只读**；
  · `backend/data/exercise-names-zh.json`（人手维护的中文名表）。

输出：
  · `frontend/data/exercises-index.json`  列表页用的瘦索引（~0.3 MB，替代 17.5 MB 全量）
  · `frontend/data/exercises-detail.json` 详情（分步说明）按需加载（~7.6 MB，只在打开卡片时取）
  · `frontend/data/exercise-names-zh.js`  中文名 + 别名（按 en 名索引）
  · `frontend/data/exercise-name-mapping.js` 计划里的中文动作名 → 数据集英文名（gif 反查用）

跑法：python backend/build_exercise_library_data.py [--check]
  --check 只校验中文名表（不写文件）：条目必须对得上数据集、`plan` 不许重名。
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATASET = ROOT / "frontend" / "data" / "exercises.json"
# ⚠️ 源表放在 backend/ 根目录，**不要**放 backend/data/ —— 那个目录在 backend/.gitignore 里
#    （加密 VCF、面板备份、PubMed 缓存），放进去等于这份手写内容不会进版本库。
NAMES_ZH = ROOT / "backend" / "exercise-names-zh.json"
OUT_INDEX = ROOT / "frontend" / "data" / "exercises-index.json"
OUT_DETAIL = ROOT / "frontend" / "data" / "exercises-detail.json"
OUT_JS_ZH = ROOT / "frontend" / "data" / "exercise-names-zh.js"
OUT_JS_MAP = ROOT / "frontend" / "data" / "exercise-name-mapping.js"

#: 列表页真正要用的字段（其余字段全在详情里）
INDEX_FIELDS = (
    "id",
    "name",
    "body_part",
    "equipment",
    "target",
    "category",
    "muscle_group",
    "gif_url",
    "image",
)

BANNER = "/* eslint-disable */\n// ⚠️ 本文件由 backend/build_exercise_library_data.py 生成，不要手改：\n//    中文名请改 backend/data/exercise-names-zh.json，然后重新跑脚本。\n"


def load_names() -> list:
    entries = json.loads(NAMES_ZH.read_text(encoding="utf-8"))
    assert isinstance(entries, list) and entries, "中文名表必须是数组"
    return entries


def check(entries: list, dataset_names: set) -> list:
    """返回问题列表；空 = 通过。"""
    problems = []
    seen_en = set()
    plan_owner = {}

    for i, entry in enumerate(entries):
        en = entry.get("en")
        zh = entry.get("zh")
        if not en or not zh:
            problems.append(f"第 {i} 条缺 en/zh：{entry}")
            continue
        if en not in dataset_names:
            problems.append(f"数据集里没有这个英文名：{en}")
        if en in seen_en:
            problems.append(f"英文名重复：{en}")
        seen_en.add(en)
        for alias in entry.get("aliases", []):
            if not alias.strip():
                problems.append(f"{en} 有空别名")
        for plan_name in entry.get("plan", []):
            if plan_name in plan_owner and plan_owner[plan_name] != en:
                problems.append(
                    f"计划名 {plan_name} 同时指向 {plan_owner[plan_name]} 和 {en}"
                )
            plan_owner[plan_name] = en
    return problems


def build_index(dataset: list) -> list:
    index = []
    for exercise in dataset:
        item = {key: exercise.get(key) for key in INDEX_FIELDS if exercise.get(key) is not None}
        # 详情里才有的字段：列表页用不到，去掉能省 17 MB
        index.append(item)
    return index


def build_detail(dataset: list) -> dict:
    detail = {}
    for exercise in dataset:
        steps = exercise.get("instruction_steps") or {}
        if isinstance(steps, dict):
            steps_en = steps.get("en") or steps.get("zh") or []
        else:
            steps_en = steps or []
        if not steps_en:
            plain = exercise.get("instructions")
            if isinstance(plain, dict):
                plain = plain.get("en") or plain.get("zh") or ""
            steps_en = [s for s in str(plain).split(". ") if s.strip()] if plain else []
        detail[exercise["id"]] = {
            "steps": steps_en,
            "attribution": exercise.get("attribution"),
        }
    return detail


def write_json(path: Path, payload) -> None:
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")
    print(f"  {path.name}: {len(text.encode()) / 1024:.0f} KB")


def write_names_js(entries: list) -> None:
    payload = [
        {
            "en": entry["en"],
            "zh": entry["zh"],
            **({"aliases": entry["aliases"]} if entry.get("aliases") else {}),
        }
        for entry in entries
    ]
    body = json.dumps(payload, ensure_ascii=False, indent=2)
    OUT_JS_ZH.write_text(
        BANNER
        + "/**\n"
        " * 动作中文名表（en 名 → 中文名 + 搜索别名）。\n"
        " *\n"
        " * 只覆盖高频动作（约 150 条）：其余动作不伪造中文名，界面按「英文名 + 无中文」显示，\n"
        " * 搜索仍可用英文名/部位/器械命中。新增请改 backend/data/exercise-names-zh.json。\n"
        " */\n"
        f"window.SPORTIF_EXERCISE_NAMES_ZH = {body};\n",
        encoding="utf-8",
    )
    print(f"  exercise-names-zh.js: {len(payload)} 条")


def write_mapping_js(entries: list) -> None:
    lines = []
    for entry in entries:
        for plan_name in entry.get("plan", []):
            lines.append(f"  {json.dumps(plan_name, ensure_ascii=False)}: "
                         f"{json.dumps(entry['en'], ensure_ascii=False)},")
    OUT_JS_MAP.write_text(
        BANNER
        + "/**\n"
        " * 计划里的中文动作名 → 数据集英文名（训练页用中文名反查 gif）。\n"
        " *\n"
        " * ⚠️ 这张表以前是手写的 46 条，其中 26 条指向**数据集里不存在的名字** ——\n"
        " *    反查必然失败。现在由生成器从中文名表推导，每条目标都校验过存在。\n"
        " */\n"
        "const exerciseNameMapping = {\n"
        + "\n".join(lines)
        + "\n};\n\n"
        "function translateExerciseName(chineseName) {\n"
        "  return exerciseNameMapping[chineseName] || chineseName;\n"
        "}\n\n"
        "function reverseTranslateExerciseName(englishName) {\n"
        "  for (const [zh, en] of Object.entries(exerciseNameMapping)) {\n"
        "    if (en === englishName) return zh;\n"
        "  }\n"
        "  return englishName;\n"
        "}\n\n"
        "if (typeof window !== 'undefined') {\n"
        "  window.translateExerciseName = translateExerciseName;\n"
        "  window.reverseTranslateExerciseName = reverseTranslateExerciseName;\n"
        "  window.exerciseNameMapping = exerciseNameMapping;\n"
        "}\n\n"
        "if (typeof module !== 'undefined' && module.exports) {\n"
        "  module.exports = { exerciseNameMapping, translateExerciseName, reverseTranslateExerciseName };\n"
        "}\n",
        encoding="utf-8",
    )
    print(f"  exercise-name-mapping.js: {len(lines)} 条计划名")


def main() -> int:
    check_only = "--check" in sys.argv
    dataset = json.loads(DATASET.read_text(encoding="utf-8"))
    dataset_names = {item["name"] for item in dataset}
    entries = load_names()

    problems = check(entries, dataset_names)
    if problems:
        print("中文名表有问题：")
        for problem in problems:
            print("  ✗", problem)
        return 1
    print(f"中文名表校验通过：{len(entries)} 条，全部对得上数据集")
    if check_only:
        return 0

    print("写出：")
    write_json(OUT_INDEX, build_index(dataset))
    write_json(OUT_DETAIL, build_detail(dataset))
    write_names_js(entries)
    write_mapping_js(entries)

    covered = len({entry["en"] for entry in entries})
    print(f"覆盖：{covered} / {len(dataset)} 个动作有中文名 "
          f"({covered / len(dataset) * 100:.1f}%)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
