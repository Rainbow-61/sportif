"""安全检查规则 - 优先级最高（100/95/90）

这些规则用于保护用户免受损伤风险与心脏事件，基于结缔组织/心脏相关基因。

规则字段（全部必填，`tests/test_rule_registry.py` 会校验）：
``id / name / priority / layer / version / source / trigger / actions``
- ``layer``: ``safety`` | ``bias`` | ``recovery`` | ``feedback``
- ``version``: 规则库版本（``Config.RULES_VERSION``），改动规则语义时必须递增
- ``source``: 知识来源；基因规则一律指向现役面板文件，便于"面板改了规则没改"被测试发现

动作类型见 ``engine.SUPPORTED_ACTIONS``。
"""

from ..config import Config

_LAYER = "safety"
_VERSION = Config.RULES_VERSION
_SOURCE = "gene_panel_v3.json"

SAFETY_RULES = [
    # Rule 1: 膝关节保护
    {
        'id': 'safety_001',
        'name': '膝关节保护',
        'priority': 100,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['COL1A1'],
            'genotypes': {
                'COL1A1': ['TT', 'GT']
            }
        },
        'actions': [
            {
                'type': 'intensity_reduction',
                'adjustment': -0.20,
                'reason': '韧带强度较低，降低膝关节负荷'
            },
            {
                'type': 'exercise_substitute',
                'from': '深蹲',
                'to': '腿举',
                'reason': '用腿举替代深蹲，减少膝关节剪切力'
            },
            {
                'type': 'add_support_exercises',
                'exercises': ['臀中肌激活', '股二头肌弯举'],
                'reason': '增强膝关节稳定肌群'
            },
            {
                'type': 'add_warmup',
                'duration': 10,
                'focus': 'knee_mobility',
                'reason': '膝关节动态热身和激活'
            }
        ]
    },

    # Rule 2: 肩关节保护
    {
        'id': 'safety_002',
        'name': '肩关节保护',
        'priority': 100,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['COL5A1'],
            'genotypes': {
                'COL5A1': ['TT', 'CT']
            }
        },
        'actions': [
            {
                'type': 'intensity_reduction',
                'adjustment': -0.15,
                'reason': '肩关节结缔组织强度较低'
            },
            {
                'type': 'exercise_substitute',
                'from': '推举',
                'to': '哑铃推举',
                'reason': '降低肩关节活动范围，更可控'
            },
            {
                'type': 'add_support_exercises',
                'exercises': ['肩袖肌群训练'],
                'reason': '强化肩袖肌群'
            }
        ]
    },

    # Rule 3: 增加休息日（恢复能力差）
    {
        'id': 'safety_003',
        'name': '增加休息日',
        'priority': 95,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['SOD2', 'IL6'],
            'genotypes': {
                'SOD2': ['TT'],
                'IL6': ['GG']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'rest_days',
                'per_week': 3,
                'reason': '抗氧化和炎症恢复能力较弱'
            },
            {
                'type': 'volume_reduction',
                'value': -0.15,
                'reason': '降低总训练量，避免过度训练'
            }
        ]
    },

    # Rule 4: 肌腱炎风险
    {
        'id': 'safety_004',
        'name': '肌腱炎风险预防',
        'priority': 95,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['MMP3'],
            'genotypes': {
                'MMP3': ['TT']
            }
        },
        'actions': [
            {
                'type': 'volume_reduction',
                'value': -0.10,
                'reason': 'MMP3 高活性，肌腱炎风险较高'
            },
            {
                'type': 'recovery_techniques',
                'add': ['foam_rolling', 'dynamic_stretching'],
                'reason': '增加恢复手段，保护肌腱'
            }
        ]
    },

    # Rule 5: 骨关节炎风险
    {
        'id': 'safety_005',
        'name': '骨关节炎风险管理',
        'priority': 95,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['GDF5', 'CHST3'],
            'genotypes': {
                'GDF5': ['TT'],
                'CHST3': ['AA']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'intensity_reduction',
                'adjustment': -0.10,
                'reason': '骨关节炎风险较高，降低关节负荷'
            },
            {
                'type': 'recovery_techniques',
                'add': ['low_impact_cardio', 'joint_mobility'],
                'reason': '选择低冲击有氧运动'
            }
        ]
    },

    # Rule 6: 心脏风险 —— 扩张型心肌病（LMNA c.427T>C 纯合）
    {
        'id': 'safety_006',
        'name': '心脏风险：心肌病（LMNA）',
        'priority': 100,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['LMNA'],
            'genotypes': {
                'LMNA': ['CC']
            }
        },
        'actions': [
            {
                'type': 'intensity_cap',
                'value': Config.CARDIAC_INTENSITY_CAP,
                'reason': '扩张型心肌病/猝死风险：高强度训练前必须先经心脏专科评估'
            },
            {
                'type': 'volume_reduction',
                'value': -0.20,
                'reason': '降低总训练量，避免心脏负荷峰值'
            },
            {
                'type': 'medical_clearance',
                'required': True,
                'reason': '请先完成心脏专科评估；未获评估前避免高强度与竞技类训练'
            },
            {
                'type': 'training_restriction',
                'add': ['avoid_high_intensity', 'avoid_competitive', 'stop_if_symptoms'],
                'reason': '出现胸闷、心悸、晕厥立即停止并就医'
            }
        ]
    },

    # Rule 7: 心脏风险 —— 长 QT 综合征（KCNQ1 rs1800171 纯合）
    {
        'id': 'safety_007',
        'name': '心脏风险：长QT综合征（KCNQ1）',
        'priority': 100,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['KCNQ1'],
            'genotypes': {
                'KCNQ1': ['AA']
            }
        },
        'actions': [
            {
                'type': 'intensity_cap',
                'value': Config.CARDIAC_INTENSITY_CAP,
                'reason': 'LQT1：运动可诱发心律失常，需限制强度'
            },
            {
                'type': 'volume_reduction',
                'value': -0.15,
                'reason': '避免长时间高强度耐力负荷'
            },
            {
                'type': 'medical_clearance',
                'required': True,
                'reason': '请先完成心脏专科评估并遵医嘱'
            },
            {
                'type': 'training_restriction',
                'add': ['avoid_vigorous', 'avoid_competitive', 'avoid_solo_swimming', 'stop_if_symptoms'],
                'reason': '避免剧烈/竞技运动及独自游泳，出现晕厥或心悸立即停止并就医'
            }
        ]
    },

    # Rule 8: 心脏风险携带（LMNA CT / KCNQ1 AG）—— 中间状态，按"需评估"处理
    {
        'id': 'safety_008',
        'name': '心脏风险携带（需评估）',
        'priority': 90,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['LMNA', 'KCNQ1'],
            'genotypes': {
                'LMNA': ['CT'],
                'KCNQ1': ['AG']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'intensity_cap',
                'value': 0.85,
                'reason': '携带心脏风险相关变异（中间状态），限制峰值强度'
            },
            {
                'type': 'medical_clearance',
                'required': False,
                'reason': '建议在开始高强度训练前做一次心脏评估'
            },
            {
                'type': 'training_restriction',
                'add': ['stop_if_symptoms'],
                'reason': '出现胸闷、心悸、晕厥立即停止并就医'
            }
        ]
    }
]
