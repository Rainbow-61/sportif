"""推荐引擎配置：规则库版本、数据质量门控与安全边界。

这里的所有上限都是**强制**的：`engine._apply_rule()` 会调用 :func:`clamp_recommendations`
把结果夹回区间。以前这些常量只有定义、没有任何调用点，规则可以连乘到任意低强度。
"""

import os


def get_env(key: str, default: str = "") -> str:
    """获取环境变量"""
    return os.getenv(key, default)


class Config:
    """推荐引擎配置类"""

    # ---------------------------------------------------------------- 规则库版本
    #: 规则库（知识库）版本。每次增删规则或改动动作语义都必须递增，
    #: 并且与面板版本分开记录：报告用哪个面板、计划用哪版规则都要可追溯。
    #: 1.0.1：FTO 位点由 rs9939609 换成 rs1421085（GRCh38 chr16:53,767,042 T>C），
    #:        bias_006 的触发基因型随之从 AA 改为 CC。
    RULES_VERSION = "1.0.1"

    # LLM 配置
    LLM_PROVIDER = get_env('LLM_PROVIDER', 'deepseek')
    DEEPSEEK_API_KEY = get_env('DEEPSEEK_API_KEY', '')
    DEEPSEEK_BASE_URL = get_env('DEEPSEEK_BASE_URL', 'https://api.deepseek.com')
    DEEPSEEK_MODEL = get_env('DEEPSEEK_MODEL', 'deepseek-chat')
    USE_LLM_EXPLANATION = get_env('USE_LLM_EXPLANATION', 'false').lower() == 'true'
    #: 自由文本训练反馈 -> 结构化信号。与解释分开开关：它会影响计划数值所依据的信号。
    USE_LLM_FEEDBACK_INTERPRETATION = get_env(
        'USE_LLM_FEEDBACK_INTERPRETATION', 'false'
    ).lower() == 'true'

    # Fallback
    EXPLANATION_FALLBACK = 'template'  # 'template' | 'none'

    # 规则引擎配置
    ENABLE_SAFETY_RULES = True
    ENABLE_BIAS_RULES = True
    ENABLE_RECOVERY_RULES = True
    ENABLE_FEEDBACK_RULES = True

    # ------------------------------------------------------- 数据质量门控（触发前）
    #: 低于该置信度的位点不参与决策（报告里仍会显示，只是不影响计划）。
    MIN_CONFIDENCE_FOR_RULES = 0.6
    #: 这些状态下引擎已经明确拒绝解读，规则不得使用。
    BLOCKED_STATUSES = ("panel_mismatch", "error", "not_called")

    # ------------------------------------------------------------ 调整幅度上限
    #: 相对"基因基线的 1.0"最多累计降低 30%（即强度系数、训练量系数下界 0.7）。
    MAX_INTENSITY_REDUCTION = 0.3
    MAX_VOLUME_REDUCTION = 0.3
    #: 每周最多递增 5% 强度 / 10% 训练量（渐进式超负荷的安全边界）。
    MAX_WEEKLY_INTENSITY_INCREASE = 0.05
    MAX_WEEKLY_VOLUME_INCREASE = 0.10
    #: 有氧占比上限；下界保证任何目标下都保留力量训练。
    MAX_AEROBIC_RATIO = 0.8
    MIN_AEROBIC_RATIO = 0.1
    #: 每周休息日上限。
    MAX_REST_DAYS = 4

    #: 疼痛（0-10）达到该值即建议暂停并就医，不再自动加量。
    PAIN_HALT_THRESHOLD = 7
    #: 高强度训练的心脏禁忌：命中即把强度系数压到该上限并要求医学评估。
    CARDIAC_INTENSITY_CAP = 0.7


def clamp(value: float, low: float, high: float) -> float:
    """把 ``value`` 夹到 ``[low, high]``。"""
    return max(low, min(high, value))


def clamp_recommendations(recommendations: dict, *, baseline: dict = None) -> dict:
    """把规则算出的推荐值夹回安全区间（原地修改并返回）。

    Args:
        recommendations: ``engine.generate_recommendations()`` 的返回值。
        baseline: 上一次的数值（反馈调整时传入计划当前值），用于限制**每周增幅**。
            缺省时增幅上限不生效（首次生成计划没有"上周"可比）。

    Returns:
        同一个 dict，附带 ``clamps_applied``（被夹紧的字段与前后值）。
    """
    limits = {
        'intensity_modifier': (1 - Config.MAX_INTENSITY_REDUCTION, None),
        'volume_modifier': (1 - Config.MAX_VOLUME_REDUCTION, None),
        'aerobic_ratio': (Config.MIN_AEROBIC_RATIO, Config.MAX_AEROBIC_RATIO),
        'strength_ratio': (Config.MIN_AEROBIC_RATIO, Config.MAX_AEROBIC_RATIO),
        'rest_days': (0, Config.MAX_REST_DAYS),
    }

    applied = []
    for field, (low, high) in limits.items():
        if field not in recommendations or recommendations[field] is None:
            continue
        original = recommendations[field]
        value = clamp(original, low, high if high is not None else float('inf'))

        # 每周增幅上限（渐进式超负荷）：只约束"变大"的方向。
        if baseline and baseline.get(field) is not None:
            previous = baseline[field]
            if field == 'intensity_modifier':
                value = min(value, previous + Config.MAX_WEEKLY_INTENSITY_INCREASE)
            elif field == 'volume_modifier':
                value = min(value, previous + Config.MAX_WEEKLY_VOLUME_INCREASE)
            elif field in ('aerobic_ratio', 'strength_ratio'):
                value = min(value, previous + Config.MAX_WEEKLY_VOLUME_INCREASE)

        value = round(value, 4)
        if value != original:
            applied.append({
                'field': field,
                'from': round(original, 4),
                'to': value,
                'reason': '安全边界' if high is None else f'允许区间 [{low}, {high}]',
            })
        recommendations[field] = value

    # 占比必须互补
    if 'aerobic_ratio' in recommendations and 'strength_ratio' in recommendations:
        total = recommendations['aerobic_ratio'] + recommendations['strength_ratio']
        if total:
            aerobic = round(recommendations['aerobic_ratio'] / total, 4)
            recommendations['aerobic_ratio'] = aerobic
            recommendations['strength_ratio'] = round(1 - aerobic, 4)

    # 强度/训练量有下界，就必须有上界的对称表达：不允许高于基线的 1.0 之上叠加
    for field in ('intensity_modifier', 'volume_modifier'):
        if field in recommendations and recommendations[field] is not None:
            value = min(recommendations[field], 1.0)
            if value != recommendations[field]:
                applied.append({
                    'field': field,
                    'from': round(recommendations[field], 4),
                    'to': round(value, 4),
                    'reason': '不高于基因基线 1.0',
                })
            recommendations[field] = round(value, 4)

    recommendations['clamps_applied'] = applied
    return recommendations
