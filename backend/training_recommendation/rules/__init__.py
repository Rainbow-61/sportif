"""规则定义模块

四层知识库（``layer`` 字段与之一一对应）：
- ``safety``   基因安全规则（结缔组织 / 心脏），优先级 90-100
- ``bias``     基因倾向规则（有氧/无氧占比），优先级 70-80
- ``recovery`` 基因恢复规则，优先级 60
- ``feedback`` 训练反馈规则（Layer 4），优先级 45-90

规则库版本号在 ``Config.RULES_VERSION``；每次增删规则或改动动作语义都要递增，
并被 ``tests/test_rule_registry.py`` 强制校验（含每条规则的 ``version``/``source``）。
"""

from .safety_rules import SAFETY_RULES
from .genetic_bias_rules import GENETIC_BIAS_RULES
from .recovery_rules import RECOVERY_RULES
from .feedback_rules import FEEDBACK_RULES

__all__ = [
    'SAFETY_RULES',
    'GENETIC_BIAS_RULES',
    'RECOVERY_RULES',
    'FEEDBACK_RULES',
]
