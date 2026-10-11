"""训练推荐引擎 - 基于基因与训练反馈的个性化训练建议

四层决策引擎（``layer`` 字段与规则文件一一对应）：

- Layer 1 安全检查（优先级 90-100）：基因（结缔组织/心脏）+ 反馈红旗症状
- Layer 2 基因倾向（70-80）：有氧/无氧占比
- Layer 3 恢复能力（60）：休息日与训练量
- Layer 4 反馈微调（45-55）：由每周训练反馈驱动的增减量

设计约束（改动前必读）：
1. **只有规则能决定数值**。LLM 仅用于生成解释、以及把自由文本反馈转成结构化信号。
2. 命中规则的位点必须通过数据质量门控（``effect_applies`` / ``status`` / ``confidence_score``）；
   报告里"已拒绝解读"的位点绝不允许影响训练计划。
3. 所有数值最终经过 :func:`config.clamp_recommendations` 夹紧（含每周递增上限）。
4. 占比类动作是**赋值**：互相覆盖时按优先级降序、最后应用者生效，覆盖过程记录在 ``conflicts``。
"""

from typing import Dict, List, Optional

from .config import Config, clamp, clamp_recommendations

#: 引擎支持的动作类型。规则里出现未知类型会由 :meth:`problems` 报出来。
SUPPORTED_ACTIONS = frozenset({
    'intensity_reduction',
    'volume_reduction',
    'cardio_ratio',
    'strength_ratio',
    'rest_days',
    'exercise_substitute',
    'add_support_exercises',
    'add_warmup',
    'recovery_techniques',
    # 安全/心脏与反馈层新增
    'intensity_cap',
    'medical_clearance',
    'training_restriction',
    'halt',
    'add_note',
})

#: 反馈触发支持比较符
_FEEDBACK_OPS = frozenset({'gte', 'lte', 'gt', 'lt', 'eq', 'ne', 'in', 'non_empty', 'empty'})

_LAYERS = frozenset({'safety', 'bias', 'recovery', 'feedback'})
_REQUIRED_RULE_FIELDS = ('id', 'name', 'priority', 'layer', 'version', 'source', 'trigger', 'actions')

#: 触发匹配结果里这些字段属于"无法判定的携带信息"，不应因此拦截规则
_QUALITY_UNKNOWN = object()


class TrainingRecommendationEngine:
    """规则引擎（知识库 + 推理机）。"""

    def __init__(self):
        self.rules: List[Dict] = []
        self._load_rules()

    # ------------------------------------------------------------------ 知识库

    def _load_rules(self):
        """加载所有规则并按优先级排序。"""
        from .rules import (
            FEEDBACK_RULES,
            GENETIC_BIAS_RULES,
            RECOVERY_RULES,
            SAFETY_RULES,
        )

        groups: List[Dict] = []
        if Config.ENABLE_SAFETY_RULES:
            groups.extend(SAFETY_RULES)
        if Config.ENABLE_BIAS_RULES:
            groups.extend(GENETIC_BIAS_RULES)
        if Config.ENABLE_RECOVERY_RULES:
            groups.extend(RECOVERY_RULES)
        if Config.ENABLE_FEEDBACK_RULES:
            groups.extend(FEEDBACK_RULES)

        self.rules = sorted(groups, key=lambda rule: rule['priority'], reverse=True)

    @property
    def rules_version(self) -> str:
        """知识库版本（写进计划/日志，便于追溯"这条建议是哪版规则给的"）。"""
        return Config.RULES_VERSION

    def problems(self) -> List[str]:
        """返回知识库自身的问题（供测试/启动自检使用，空列表表示健康）。"""
        problems: List[str] = []
        seen_ids = set()

        for rule in self.rules:
            rule_id = rule.get('id', '<无 id>')
            for field in _REQUIRED_RULE_FIELDS:
                if field not in rule:
                    problems.append(f"{rule_id}: 缺少字段 {field}")

            if rule.get('layer') not in _LAYERS:
                problems.append(f"{rule_id}: 未知 layer {rule.get('layer')!r}")

            if rule.get('version') != Config.RULES_VERSION:
                problems.append(
                    f"{rule_id}: version={rule.get('version')!r} 与 Config.RULES_VERSION="
                    f"{Config.RULES_VERSION!r} 不一致"
                )

            if rule_id in seen_ids:
                problems.append(f"{rule_id}: 规则 id 重复")
            seen_ids.add(rule_id)

            trigger = rule.get('trigger', {})
            if 'feedback' not in trigger and 'genes' not in trigger:
                problems.append(f"{rule_id}: trigger 既没有 genes 也没有 feedback")

            for condition in trigger.get('feedback', []):
                if condition.get('op') not in _FEEDBACK_OPS:
                    problems.append(f"{rule_id}: 未知比较符 {condition.get('op')!r}")

            if not rule.get('actions'):
                problems.append(f"{rule_id}: 没有 actions")

            for action in rule.get('actions', []):
                if action.get('type') not in SUPPORTED_ACTIONS:
                    problems.append(f"{rule_id}: 未知动作类型 {action.get('type')!r}")

        return problems

    def describe_rules(self) -> List[Dict]:
        """规则的只读摘要（API/前端展示用）。"""
        return [
            {
                'id': rule['id'],
                'name': rule['name'],
                'priority': rule['priority'],
                'layer': rule['layer'],
                'source': rule['source'],
                'version': rule['version'],
            }
            for rule in self.rules
        ]

    # -------------------------------------------------------------------- 推理

    def generate_recommendations(
        self,
        genetic_profile: Dict,
        training_goal: str,
        physique_profile: Optional[Dict] = None,
        feedback_profile: Optional[Dict] = None,
        baseline: Optional[Dict] = None,
    ) -> Dict:
        """生成个性化训练建议。

        Args:
            genetic_profile: ``{'category_scores': {...}, 'snp_details': [...]}``（报告 findings）
            training_goal: ``'增肌' | '减脂' | '力量' | '耐力'``
            physique_profile: 体质档案（预留，当前未使用）
            feedback_profile: 周度反馈聚合（``avg_fatigue`` / ``avg_soreness`` /
                ``avg_completion_rate`` / ``pain_sessions`` / ``max_pain`` /
                ``feedback_count`` / ``red_flags`` / ``sleep_quality`` ...）。
                为 ``None`` 时反馈层规则不触发。
            baseline: 上一周的数值（计划的当前值）。传入后启用**每周递增上限**。

        Returns:
            推荐 dict；除数值外还包含 ``triggered_rules``、``conflicts``、
            ``clamps_applied``、``quality_gate``、``notes``、
            ``training_restrictions``、``requires_medical_clearance``、
            ``halt_recommended``、``explanation``（由调用方填充）。
        """
        recommendations = self._init_recommendations(training_goal)
        quality = self._quality_gate(genetic_profile)
        recommendations['quality_gate'] = quality

        triggered_rules: List[Dict] = []
        for rule in self.rules:
            if not self._check_trigger(rule, genetic_profile, quality, feedback_profile):
                continue
            self._apply_rule(rule, recommendations)
            triggered_rules.append(rule)

        recommendations['triggered_rules'] = [
            {
                'id': rule['id'],
                'name': rule['name'],
                'priority': rule['priority'],
                'layer': rule['layer'],
                'source': rule['source'],
            }
            for rule in triggered_rules
        ]
        recommendations['rules_version'] = self.rules_version

        clamp_recommendations(recommendations, baseline=baseline)
        return recommendations

    def _init_recommendations(self, goal: str) -> Dict:
        """初始化推荐（默认值）。"""
        base_ratios = {
            '增肌': {'aerobic': 0.3, 'strength': 0.7},
            '减脂': {'aerobic': 0.6, 'strength': 0.4},
            '力量': {'aerobic': 0.2, 'strength': 0.8},
            '耐力': {'aerobic': 0.8, 'strength': 0.2},
        }

        ratios = base_ratios.get(goal, {'aerobic': 0.4, 'strength': 0.6})

        return {
            'aerobic_ratio': ratios['aerobic'],
            'strength_ratio': ratios['strength'],
            'rest_days': 2,
            'intensity_modifier': 1.0,
            'volume_modifier': 1.0,
            'exercise_substitutions': [],
            'support_exercises': [],
            'warmup_additions': [],
            'recovery_techniques': [],
            'training_restrictions': [],
            'notes': [],
            'requires_medical_clearance': False,
            'medical_notes': [],
            'halt_recommended': False,
            'conflicts': [],
            'clamps_applied': [],
        }

    # ------------------------------------------------------- 数据质量门控

    def _quality_gate(self, genetic_profile: Dict) -> Dict:
        """判断哪些位点允许影响决策。

        报告里可能包含"已拒绝解读"或低置信度的位点；这些位点**不得**进入推理，
        否则会出现"报告说无法解读、训练计划却照此调整"的矛盾。
        字段缺失时按"未知但可用"处理，保持对最小输入的兼容。
        """
        usable: Dict[str, Dict] = {}
        blocked: List[Dict] = []

        for snp in (genetic_profile or {}).get('snp_details', []) or []:
            gene = snp.get('gene')
            genotype = snp.get('user_genotype')
            if not gene or not genotype:
                continue

            status = snp.get('status')
            if status in Config.BLOCKED_STATUSES:
                blocked.append({'gene': gene, 'rsid': snp.get('rsid'),
                                'reason': f'状态 {status}（引擎已拒绝解读）'})
                continue

            if snp.get('effect_applies') is False:
                blocked.append({'gene': gene, 'rsid': snp.get('rsid'),
                                'reason': '该位点影响不适用于此基因型（effect_applies=false）'})
                continue

            confidence = snp.get('confidence_score')
            if confidence is not None and confidence < Config.MIN_CONFIDENCE_FOR_RULES:
                blocked.append({'gene': gene, 'rsid': snp.get('rsid'),
                                'reason': f'置信度 {confidence} 低于阈值 '
                                          f'{Config.MIN_CONFIDENCE_FOR_RULES}'})
                continue

            usable[gene] = genotype

        return {
            'usable_genes': len(usable),
            'blocked': blocked,
            'min_confidence': Config.MIN_CONFIDENCE_FOR_RULES,
            'blocked_statuses': list(Config.BLOCKED_STATUSES),
        }

    # ------------------------------------------------------------- 触发判定

    def _check_trigger(
        self,
        rule: Dict,
        genetic_profile: Dict,
        quality: Dict,
        feedback_profile: Optional[Dict],
    ) -> bool:
        """检查规则是否触发（基因型匹配 / 反馈条件匹配）。"""
        trigger = rule['trigger']

        if 'feedback' in trigger:
            return self._check_feedback_trigger(trigger, feedback_profile)

        genes_required = trigger.get('genes', [])
        genotypes_required = trigger.get('genotypes', {})

        # 只用通过质量门控的位点
        usable = {}
        for snp in (genetic_profile or {}).get('snp_details', []) or []:
            gene = snp.get('gene')
            genotype = snp.get('user_genotype')
            if not gene or not genotype:
                continue
            if any(item['gene'] == gene for item in quality.get('blocked', [])):
                continue
            usable[gene] = genotype

        matches = 0
        for gene in genes_required:
            if gene in usable and usable[gene] in genotypes_required.get(gene, []):
                matches += 1

        if trigger.get('and_logic'):
            return matches == len(genes_required)
        if trigger.get('or_logic'):
            return matches > 0
        if 'threshold' in trigger:
            return matches >= trigger['threshold']

        return matches > 0

    def _check_feedback_trigger(self, trigger: Dict, feedback_profile: Optional[Dict]) -> bool:
        """反馈触发：默认所有条件都要满足（AND）。"""
        if not feedback_profile:
            return False

        conditions = trigger.get('feedback', [])
        if not conditions:
            return False

        results = [
            self._evaluate_feedback_condition(condition, feedback_profile)
            for condition in conditions
        ]
        if trigger.get('or_logic'):
            return any(results)
        return all(results)

    @staticmethod
    def _evaluate_feedback_condition(condition: Dict, profile: Dict) -> bool:
        field = condition.get('field')
        op = condition.get('op')
        expected = condition.get('value')
        actual = profile.get(field)

        if op == 'non_empty':
            return bool(actual)
        if op == 'empty':
            return not actual

        if actual is None:
            # 没有该项反馈时，除了"不等于某值/为空"之外的比较都不成立
            if op == 'ne':
                return True
            return False

        try:
            if op == 'gte':
                return actual >= expected
            if op == 'lte':
                return actual <= expected
            if op == 'gt':
                return actual > expected
            if op == 'lt':
                return actual < expected
            if op == 'eq':
                return actual == expected
            if op == 'ne':
                return actual != expected
            if op == 'in':
                return actual in (expected or [])
        except TypeError:
            return False

        return False

    # ------------------------------------------------------------- 动作应用

    def _apply_rule(self, rule: Dict, recommendations: Dict):
        """把规则的动作应用到推荐结果（记录覆盖冲突）。"""
        for action in rule['actions']:
            action_type = action['type']

            if action_type == 'intensity_reduction':
                recommendations['intensity_modifier'] *= (1 + action['adjustment'])

            elif action_type == 'intensity_cap':
                current = recommendations['intensity_modifier']
                if action['value'] < current:
                    recommendations['intensity_modifier'] = action['value']

            elif action_type == 'volume_reduction':
                recommendations['volume_modifier'] *= (1 + action['value'])

            elif action_type in ('cardio_ratio', 'strength_ratio'):
                field = 'aerobic_ratio' if action_type == 'cardio_ratio' else 'strength_ratio'
                self._set_ratio(recommendations, rule, field, action['value'])

            elif action_type == 'rest_days':
                recommendations['rest_days'] = max(
                    recommendations['rest_days'],
                    action['per_week']
                )

            elif action_type == 'exercise_substitute':
                recommendations['exercise_substitutions'].append({
                    'from': action.get('from'),
                    'to': action.get('to'),
                    'reason': action['reason'],
                    'rule_id': rule['id'],
                })

            elif action_type == 'add_support_exercises':
                for exercise in action.get('exercises', []):
                    if exercise not in recommendations['support_exercises']:
                        recommendations['support_exercises'].append(exercise)

            elif action_type == 'add_warmup':
                recommendations['warmup_additions'].append({
                    'duration': action['duration'],
                    'focus': action['focus'],
                    'reason': action['reason'],
                })

            elif action_type == 'recovery_techniques':
                for technique in action.get('add', []):
                    if technique not in recommendations['recovery_techniques']:
                        recommendations['recovery_techniques'].append(technique)

            elif action_type == 'medical_clearance':
                if action.get('required'):
                    recommendations['requires_medical_clearance'] = True
                recommendations['medical_notes'].append({
                    'rule_id': rule['id'],
                    'required': bool(action.get('required')),
                    'reason': action.get('reason', ''),
                })

            elif action_type == 'training_restriction':
                for restriction in action.get('add', []):
                    if restriction not in recommendations['training_restrictions']:
                        recommendations['training_restrictions'].append(restriction)

            elif action_type == 'halt':
                recommendations['halt_recommended'] = True
                recommendations['notes'].append(action.get('reason', '建议暂停训练'))

            elif action_type == 'add_note':
                recommendations['notes'].append(action.get('text', ''))

    @staticmethod
    def _set_ratio(recommendations: Dict, rule: Dict, field: str, value: float):
        """设置有氧/力量占比；覆盖已有取值时记录冲突（不再静默覆盖）。"""
        other = 'strength_ratio' if field == 'aerobic_ratio' else 'aerobic_ratio'
        previous = recommendations.get(field)

        if previous is not None and abs(previous - value) > 1e-9:
            recommendations['conflicts'].append({
                'field': field,
                'from': previous,
                'to': value,
                'resolved_by': rule['id'],
                'note': '占比类动作是赋值，优先级更低者最后应用并生效',
            })

        recommendations[field] = value
        recommendations[other] = 1 - value
