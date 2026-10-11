"""规则动作名 → 动作库名的解析（别名表）。

规则里的动作名是"运动科学叫法"，``exercise_library`` 里是产品用的叫法，两者并不总一致。
例如 ``腿举`` 与库中的 ``腿部下压`` 是同一个动作（都是 Leg Press，名字不同），
``股二头肌弯举`` 与 ``腿部弯举`` 同理（Leg Curl / 腘绳肌）。

**为什么需要这一层**：动作替换是按名字查库的（``_build_exercises_data``），
名字对不上就会被静默跳过——规则说"用腿举替代深蹲"，结果深蹲直接消失。
真正的同义词走别名，真正缺的动作补进 ``migrations`` 的播种数据；
``tests/test_rule_registry.py`` 会强制校验"每条规则的替换目标都能解析到库里"。
"""

from typing import Dict, Iterable, Optional

#: 规则用名 -> 动作库用名（同义词）
EXERCISE_ALIASES: Dict[str, str] = {
    '腿举': '腿部下压',          # Leg Press
    '股二头肌弯举': '腿部弯举',   # Leg Curl（腘绳肌）
    '哑铃推举': '哑铃推举',       # Dumbbell Shoulder Press：已补进动作库，保留映射便于阅读
}


def resolve_exercise_name(name: Optional[str]) -> Optional[str]:
    """把规则里的动作名解析为动作库用名（没有别名时原样返回）。"""
    if not name:
        return name
    return EXERCISE_ALIASES.get(name, name)


def resolve_all(names: Iterable[str]) -> Dict[str, str]:
    """批量解析，返回 ``{原名: 解析后名}``（仅包含真的发生映射的项）。"""
    resolved = {}
    for name in names:
        target = resolve_exercise_name(name)
        if target != name:
            resolved[name] = target
    return resolved
