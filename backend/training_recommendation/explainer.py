"""基因优化解释生成器 - 使用 DeepSeek API 或模板 Fallback"""

import json
from typing import Dict, List, Optional
from .config import Config


class GeneticExplainer:
    """使用 LLM 生成基因优化的自然语言解释"""

    #: Meta keys every explanation must provide; a malformed LLM reply is replaced
    #: by the template instead of leaking a half-filled dict to the caller.
    REQUIRED_KEYS = ("summary", "safety", "training_bias", "recovery")

    def __init__(self):
        self.use_llm = Config.USE_LLM_EXPLANATION
        self.client = None
        self.model = Config.DEEPSEEK_MODEL

        if self.use_llm and Config.DEEPSEEK_API_KEY:
            try:
                from openai import OpenAI
                self.client = OpenAI(
                    api_key=Config.DEEPSEEK_API_KEY,
                    base_url=Config.DEEPSEEK_BASE_URL,
                    http_client=self._build_http_client(),
                )
            except ImportError:
                print("⚠️  openai 包未安装，回退到模板模式")
                self.client = None
            except Exception as e:
                # Never let client construction abort the caller: the
                # recommendation engine's numbers are still valid without the
                # prose explanation.
                print(f"⚠️  LLM 客户端初始化失败，回退到模板模式: {e}")
                self.client = None

    @staticmethod
    def _build_http_client():
        """Build the httpx client explicitly.

        ``openai==1.12.0`` forwards a deprecated ``proxies=`` argument to httpx,
        which ``httpx>=0.28`` removed (``TypeError: Client.__init__() got an
        unexpected keyword argument 'proxies'``).  Passing our own client skips
        that code path, so the LLM works without changing pinned dependencies.
        """
        import httpx

        return httpx.Client(timeout=60.0)

    def generate(
        self,
        triggered_rules: List[Dict],
        genetic_profile: Dict,
        feedback_profile: Optional[Dict] = None,
        adjustment: Optional[Dict] = None,
    ) -> Dict:
        """
        生成解释文本

        Args:
            triggered_rules: 命中的规则（基因层 + 反馈层）
            genetic_profile: 报告 findings
            feedback_profile: 周度反馈聚合（可选）；传入后解释里会包含"反馈驱动的调整"
            adjustment: 已算出的调整结果（可选）；只用于让解释口径与数值一致

        Returns:
            {
                'summary': '根据你的 3 个基因特征进行了优化',
                'safety': ['膝关节保护...', '肩关节肩关节保护...'],
                'training_bias': '有氧训练占比调整说明',
                'recovery': '恢复能力调整说明'
            }
        """

        if not triggered_rules:
            return {
                'summary': '未触发基因优化规则',
                'safety': [],
                'training_bias': '',
                'recovery': ''
            }

        if self.use_llm and self.client:
            try:
                return self._normalize(
                    self._generate_with_llm(
                        triggered_rules, genetic_profile, feedback_profile, adjustment
                    ),
                    triggered_rules,
                    feedback_profile,
                )
            except Exception as e:
                print(f"⚠️  LLM 生成失败，回退到模板: {e}")
                return self._generate_with_template(
                    triggered_rules, genetic_profile, feedback_profile
                )
        else:
            return self._generate_with_template(
                triggered_rules, genetic_profile, feedback_profile
            )

    def _normalize(self, explanation, triggered_rules: List[Dict], feedback_profile=None) -> Dict:
        """Keep a usable explanation even if the LLM omits or mistypes fields."""
        if not isinstance(explanation, dict):
            raise ValueError(f"LLM 返回的不是 JSON 对象: {type(explanation).__name__}")

        fallback = self._generate_with_template(triggered_rules, {}, feedback_profile)
        normalized = {}
        for key in self.REQUIRED_KEYS:
            value = explanation.get(key, fallback[key])
            if key == "safety":
                if isinstance(value, str):
                    value = [value] if value else []
                elif not isinstance(value, list):
                    value = fallback["safety"]
            elif not isinstance(value, str):
                value = fallback[key]
            normalized[key] = value
        return normalized

    def _generate_with_llm(
        self,
        triggered_rules: List[Dict],
        genetic_profile: Dict,
        feedback_profile: Optional[Dict] = None,
        adjustment: Optional[Dict] = None,
    ) -> Dict:
        """使用 DeepSeek 生成解释"""

        prompt = self._build_prompt(triggered_rules, genetic_profile, feedback_profile, adjustment)

        response = self.client.chat.completions.create(
            model=self.model,
            messages=[
                {
                    "role": "system",
                    "content": "你是运动基因学专家，擅长将复杂的基因分析转化为通俗易懂的训练建议。"
                },
                {
                    "role": "user",
                    "content": prompt
                }
            ],
            max_tokens=800,
            temperature=0.3,
            response_format={"type": "json_object"}
        )

        text = response.choices[0].message.content
        return json.loads(text)

    def _build_prompt(
        self,
        triggered_rules: List[Dict],
        genetic_profile: Dict,
        feedback_profile: Optional[Dict] = None,
        adjustment: Optional[Dict] = None,
    ) -> str:
        """构建 Prompt"""

        rules_info = [
            {
                'name': r['name'],
                'priority': r['priority'],
                'layer': r.get('layer'),
                'actions': [
                    a.get('reason', '') for a in r.get('actions', [])
                ]
            }
            for r in triggered_rules
        ]

        # 只取前5个SNP，避免prompt太长
        snp_sample = genetic_profile.get('snp_details', [])[:5]

        feedback_section = ""
        if feedback_profile:
            feedback_section = f"""
本周训练反馈（0-10 量表，完成率 0-100）：
- 周均疲劳: {feedback_profile.get('avg_fatigue')}
- 周均酸痛: {feedback_profile.get('avg_soreness')}
- 平均完成率: {feedback_profile.get('avg_completion_rate')}
- 疼痛次数(>=7分): {feedback_profile.get('pain_sessions')}，最高疼痛: {feedback_profile.get('max_pain')}
- 睡眠质量: {feedback_profile.get('sleep_quality') or '未提及'}
- 红旗症状: {feedback_profile.get('red_flags') or '无'}
"""

        numeric_section = ""
        if adjustment:
            numeric_section = f"""
已由规则计算并夹紧的最终数值（**必须与这些数字一致，不得另给数值**）：
- 有氧/力量占比: {adjustment.get('aerobic_ratio')} / {adjustment.get('strength_ratio')}
- 强度系数: {adjustment.get('intensity_modifier')}
- 训练量系数: {adjustment.get('volume_modifier')}
- 每周休息日: {adjustment.get('rest_days')}
- 需要医学评估: {adjustment.get('requires_medical_clearance')}
- 建议暂停: {adjustment.get('halt_recommended')}
"""

        return f"""
根据以下基因分析、本周训练反馈与触发的规则，生成训练计划优化说明：

用户基因样本：
{json.dumps(snp_sample, ensure_ascii=False, indent=2)}

触发的规则：
{json.dumps(rules_info, ensure_ascii=False, indent=2)}
{feedback_section}{numeric_section}
请生成 JSON 格式的优化说明：
{{
  "summary": "一句话总结（20字内）",
  "safety": ["安全建议1（50字内）", "安全建议2"],
  "training_bias": "有氧/无氧调整说明（80字内）",
  "recovery": "恢复能力调整说明（80字内）"
}}

要求：
1. 通俗易懂，避免过多专业术语
2. 每条说明包含基因依据
3. 总字数不超过 300 字
4. 如果某类别无调整，设为空字符串
5. safety 是数组，其他是字符串
        """

    def _generate_with_template(
        self,
        triggered_rules: List[Dict],
        genetic_profile: Dict,
        feedback_profile: Optional[Dict] = None,
    ) -> Dict:
        """使用模板生成解释（Fallback）"""

        explanation = {
            "summary": f"根据你的 {len(triggered_rules)} 个基因特征进行了优化",
            "safety": [],
            "training_bias": "",
            "recovery": ""
        }

        for rule in triggered_rules:
            priority = rule['priority']
            actions = rule.get('actions', [])
            rule_name = rule.get('name', '')

            if priority >= 90:  # 安全规则（基因 + 反馈红旗）
                for action in actions:
                    reason = action.get('reason', '')
                    if reason:
                        # 组合规则名称和原因
                        safety_msg = f"{rule_name}：{reason}"
                        if safety_msg not in explanation['safety']:
                            explanation['safety'].append(safety_msg)

            elif priority >= 75:  # 训练倾向
                for action in actions:
                    if action['type'] in ['cardio_ratio', 'strength_ratio']:
                        reason = action.get('reason', '')
                        if reason and not explanation['training_bias']:
                            explanation['training_bias'] = f"{rule_name}，{reason}"
                        break

            else:  # 恢复能力 + 反馈微调（优先级 <= 70）
                for action in actions:
                    if action['type'] in ['rest_days', 'volume_reduction']:
                        reason = action.get('reason', '')
                        if reason and not explanation['recovery']:
                            explanation['recovery'] = f"{rule_name}，{reason}"
                        break

        # 反馈层命中时，把"本周反馈"写进摘要，避免用户以为参数是凭空变的
        feedback_rules = [r for r in triggered_rules if r.get('layer') == 'feedback']
        if feedback_rules:
            explanation['summary'] = (
                f"结合你的 {len(triggered_rules) - len(feedback_rules)} 个基因特征"
                f"与本周训练反馈（{len(feedback_rules)} 条）进行了优化"
            )
            if not explanation['recovery']:
                explanation['recovery'] = (
                    f"{feedback_rules[0]['name']}，已按本周反馈调整训练量与强度"
                )

        return explanation
