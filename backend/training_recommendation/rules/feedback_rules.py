"""训练反馈规则（Layer 4）—— 让"练完的反馈"真正改变计划参数。

这是原设计里声明了但**从未实现**的一层（引擎 docstring：``Layer 4: 反馈微调（优先级 40，暂未实现）``）。

数据来源：``training_session_service.analyze_week_feedback()`` 的周度聚合，加上
``FeedbackInterpreter`` 从自由文本里抽取的信号（睡眠/压力/红旗症状）。
量表以 ``safety_check_service.validate_feedback_data()`` 为准：
``fatigue/soreness/pain`` 0-10，``completion_rate`` 0-100。

设计原则（与基因规则一致）：**只有规则能决定数值**，LLM 只负责把文本变成这里能读的信号。
所有增幅/降幅都会经过 ``config.clamp_recommendations()`` 夹紧（含每周递增上限）。
"""

from ..config import Config

_LAYER = "feedback"
_VERSION = Config.RULES_VERSION
_SOURCE = "training_feedback"

FEEDBACK_RULES = [
    # 反馈层安全规则：疼痛红旗（优先级与基因安全规则同级）
    {
        'id': 'fb_safety_001',
        'name': '疼痛红旗（暂停并就医）',
        'priority': 90,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'max_pain', 'op': 'gte', 'value': Config.PAIN_HALT_THRESHOLD},
            ]
        },
        'actions': [
            {'type': 'halt', 'reason': '出现 8 分以上疼痛，本周不建议继续加量'},
            {
                'type': 'intensity_cap',
                'value': 0.7,
                'reason': '疼痛期间限制强度峰值',
            },
            {'type': 'volume_reduction', 'value': -0.2, 'reason': '疼痛期间降低总训练量'},
            {'type': 'rest_days', 'per_week': 3, 'reason': '增加休息日，优先恢复'},
            {
                'type': 'medical_clearance',
                'required': True,
                'reason': '持续疼痛建议先就诊（骨科/运动医学），排除结构性损伤',
            },
            {
                'type': 'training_restriction',
                'add': ['stop_if_pain', 'avoid_loading_painful_area'],
                'reason': '疼痛部位停止负重训练',
            },
        ]
    },

    # 反馈层安全规则：红旗症状（文本抽取）
    {
        'id': 'fb_safety_002',
        'name': '红旗症状（胸闷/心悸/晕厥）',
        'priority': 90,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'red_flags', 'op': 'non_empty'},
            ]
        },
        'actions': [
            {'type': 'halt', 'reason': '反馈中出现心血管红旗症状'},
            {'type': 'intensity_cap', 'value': 0.7, 'reason': '症状未评估前限制强度'},
            {
                'type': 'medical_clearance',
                'required': True,
                'reason': '胸闷/心悸/晕厥等症状需先经心脏专科评估',
            },
            {
                'type': 'training_restriction',
                'add': ['stop_if_symptoms', 'no_vigorous_until_cleared'],
                'reason': '未获医学评估前避免剧烈运动',
            },
        ]
    },

    # 恢复不足：疲劳偏高
    {
        'id': 'fb_001',
        'name': '疲劳偏高',
        'priority': 55,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'avg_fatigue', 'op': 'gte', 'value': 5},
            ]
        },
        'actions': [
            {'type': 'intensity_reduction', 'adjustment': -0.10, 'reason': '周均疲劳偏高，降低强度'},
            {'type': 'volume_reduction', 'value': -0.10, 'reason': '周均疲劳偏高，降低训练量'},
            {'type': 'rest_days', 'per_week': 3, 'reason': '增加休息日'},
            {
                'type': 'recovery_techniques',
                'add': ['sleep_hygiene', 'deload_week'],
                'reason': '安排减载与睡眠管理',
            },
        ]
    },

    # 恢复不足：酸痛过高
    {
        'id': 'fb_002',
        'name': '酸痛过高',
        'priority': 55,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'avg_soreness', 'op': 'gte', 'value': 7},
            ]
        },
        'actions': [
            {'type': 'volume_reduction', 'value': -0.10, 'reason': '肌肉酸痛偏高，降低训练量'},
            {
                'type': 'recovery_techniques',
                'add': ['foam_rolling', 'active_recovery'],
                'reason': '增加主动恢复',
            },
        ]
    },

    # 依从性不足：完成率偏低（不惩罚强度，先保证练完）
    {
        'id': 'fb_003',
        'name': '完成率不足',
        'priority': 50,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'avg_completion_rate', 'op': 'lt', 'value': 75},
            ]
        },
        'actions': [
            {'type': 'volume_reduction', 'value': -0.10, 'reason': '完成率偏低，精简训练量以保证练完'},
            {
                'type': 'add_note',
                'text': '本周不提高强度，优先把训练完整做完（可减少辅助动作）',
            },
        ]
    },

    # 睡眠不足：抑制递增
    {
        'id': 'fb_004',
        'name': '睡眠不足（抑制递增）',
        'priority': 50,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'sleep_quality', 'op': 'eq', 'value': 'poor'},
            ]
        },
        'actions': [
            {'type': 'volume_reduction', 'value': -0.05, 'reason': '睡眠质量差，暂不递增训练量'},
            {'type': 'add_note', 'text': '睡眠不足期间维持现有强度，不安排递增'},
        ]
    },

    # 恢复良好：渐进式超负荷（会被 MAX_WEEKLY_* 与 1.0 上限夹紧）
    {
        'id': 'fb_005',
        'name': '恢复良好（递增）',
        'priority': 45,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'feedback': [
                {'field': 'feedback_count', 'op': 'gte', 'value': 2},
                {'field': 'avg_fatigue', 'op': 'lte', 'value': 3},
                {'field': 'avg_completion_rate', 'op': 'gte', 'value': 90},
                {'field': 'pain_sessions', 'op': 'eq', 'value': 0},
                {'field': 'red_flags', 'op': 'empty'},
                {'field': 'sleep_quality', 'op': 'ne', 'value': 'poor'},
            ]
        },
        'actions': [
            {'type': 'intensity_reduction', 'adjustment': 0.05, 'reason': '恢复良好，可小幅加量'},
            {'type': 'volume_reduction', 'value': 0.05, 'reason': '恢复良好，可小幅增加训练量'},
            {'type': 'add_note', 'text': '体能反馈良好：本周强度 +5%、训练量 +5%（渐进式超负荷）'},
        ]
    },
]
