"""基因倾向规则 - 有氧/无氧占比调整（优先级 80/75/70）

基于 ACTN3、ACE 等基因调整训练类型占比。

注意（已知语义，见 CLAUDE.md 待办）：``cardio_ratio`` / ``strength_ratio`` 是**赋值**动作，
多条规则命中时按优先级降序应用 → **最后应用（优先级最低）者生效**，因此训练目标只在没有
占比规则触发时才有效。引擎会把互相覆盖的规则记录进 ``conflicts`` 返回，便于前端/日志察觉。
"""

from ..config import Config

_LAYER = "bias"
_VERSION = Config.RULES_VERSION
_SOURCE = "gene_panel_v3.json"

GENETIC_BIAS_RULES = [
    # Rule 9: 超级耐力型
    {
        'id': 'bias_001',
        'name': '超级耐力型',
        'priority': 80,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['ACTN3', 'ACE'],
            'genotypes': {
                'ACTN3': ['TT'],
                'ACE': ['II']
            },
            'and_logic': True
        },
        'actions': [
            {
                'type': 'cardio_ratio',
                'value': 0.70,
                'reason': '慢肌纤维优势 + 最佳心血管适应能力'
            }
        ]
    },

    # Rule 10: 超级爆发力型
    {
        'id': 'bias_002',
        'name': '超级爆发力型',
        'priority': 80,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['ACTN3', 'ACE'],
            'genotypes': {
                'ACTN3': ['CC'],
                'ACE': ['DD']
            },
            'and_logic': True
        },
        'actions': [
            {
                'type': 'strength_ratio',
                'value': 0.70,
                'reason': '快肌纤维优势，爆发力倾向'
            }
        ]
    },

    # Rule 11: 单独耐力倾向
    {
        'id': 'bias_003',
        'name': '耐力倾向',
        'priority': 75,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['ACTN3', 'ACE'],
            'genotypes': {
                'ACTN3': ['TT'],
                'ACE': ['II']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'cardio_ratio',
                'value': 0.55,
                'reason': '耐力基因优势'
            }
        ]
    },

    # Rule 12: 单独爆发力倾向
    {
        'id': 'bias_004',
        'name': '爆发力倾向',
        'priority': 75,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['ACTN3', 'ACE'],
            'genotypes': {
                'ACTN3': ['CC'],
                'ACE': ['DD']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'strength_ratio',
                'value': 0.55,
                'reason': '爆发力基因优势'
            }
        ]
    },

    # Rule 13: 代谢效率高
    {
        'id': 'bias_005',
        'name': '代谢效率高',
        'priority': 75,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['PPARGC1A', 'PPARA'],
            'genotypes': {
                'PPARGC1A': ['AA'],
                'PPARA': ['GG']
            },
            'threshold': 1  # 至少1个匹配
        },
        'actions': [
            {
                'type': 'cardio_ratio',
                'value': 0.60,
                'reason': '线粒体生成和脂肪氧化能力强'
            }
        ]
    },

    # Rule 14: 肥胖风险高
    {
        'id': 'bias_006',
        'name': '肥胖风险管理',
        'priority': 70,
        'layer': _LAYER,
        'version': _VERSION,
        'source': _SOURCE,
        'trigger': {
            'genes': ['FTO', 'PPARG'],
            'genotypes': {
                'FTO': ['CC'],
                'PPARG': ['GG']
            },
            'or_logic': True
        },
        'actions': [
            {
                'type': 'cardio_ratio',
                'value': 0.65,
                'reason': '肥胖基因风险，增加有氧训练'
            }
        ]
    }
]
