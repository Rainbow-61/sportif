"""恢复能力规则（优先级 60）

基于 SOD2、IL6 等基因调整休息日和训练量。
"""

from ..config import Config

_LAYER = "recovery"
_VERSION = Config.RULES_VERSION
_SOURCE = "gene_panel_v3.json"

RECOVERY_RULES = [
    # Rule 15: 恢复能力强
    {
        'id': 'recovery_001',
        'name': '恢复能力强',
        'priority': 60,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['SOD2', 'IL6'],
            'genotypes': {
                'SOD2': ['CC'],
                'IL6': ['CC']
            },
            'and_logic': True
        },
        'actions': [
            {
                'type': 'volume_reduction',
                'value': 0.10,  # 增加 10% 训练量
                'reason': '恢复能力强，可承受更高训练量'
            }
        ]
    },

    # Rule 16: 炎症反应强
    {
        'id': 'recovery_002',
        'name': '炎症反应强',
        'priority': 60,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['IL6', 'TNF'],
            'genotypes': {
                'IL6': ['GG'],
                'TNF': ['AA']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'rest_days',
                'per_week': 3,
                'reason': '炎症反应强，需要更多恢复时间'
            },
            {
                'type': 'recovery_techniques',
                'add': ['anti_inflammatory_diet', 'ice_bath'],
                'reason': '抗炎饮食和冷水浴'
            }
        ]
    }
]
