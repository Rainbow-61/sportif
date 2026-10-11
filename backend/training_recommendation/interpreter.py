"""自由文本训练反馈 → 结构化信号。

分工（**硬约束**）：LLM 只负责把"睡不好/膝盖有点疼"这类文本变成**信号**，
数值一律由规则引擎计算并夹紧。这样即使模型胡写，最坏结果也只是规则少触发/多触发一条，
而不会凭空改出训练强度。

输出字段（缺失即 ``None``，规则层按"未知"处理）：

- ``sleep_quality``: ``'good' | 'fair' | 'poor'``
- ``stress_level``:  ``'low' | 'medium' | 'high'``
- ``red_flags``:    心血管红旗症状代码列表（``chest_pain`` / ``palpitations`` /
  ``syncope`` / ``dyspnea``）；命中即触发反馈层安全规则，建议暂停并就医
- ``pain_mentions``: 文本里提到的疼痛部位（自由文本，仅用于展示）
- ``mood``:         ``'positive' | 'neutral' | 'negative'``
- ``notes``:        一句摘要

``source`` 标明信号来自 ``llm`` 还是 ``rules``（关键词回退），便于排查与前端提示。
"""

from __future__ import annotations

import json
import re
from typing import Dict, List, Optional

from .config import Config

#: 关键词回退表（离线可用，也是 LLM 不可用时的唯一来源）
_RED_FLAG_PATTERNS = {
    'chest_pain': ('胸痛', '胸闷', '胸口', '心口', '心绞痛', 'chest pain'),
    'palpitations': ('心悸', '心慌', '心跳很快', '心跳加速', 'palpitation'),
    'syncope': ('晕厥', '晕倒', '眼前发黑', 'blackout', 'fainted'),
    'dyspnea': ('喘不上气', '呼吸困难', '气短', 'shortness of breath'),
}

_SLEEP_POOR = ('失眠', '睡不着', '睡眠差', '睡得不好', '睡不好', '熬夜', 'poor sleep', 'insomnia')
_SLEEP_GOOD = ('睡得很好', '睡眠充足', '睡得好', 'good sleep')

_STRESS_HIGH = ('压力大', '很焦虑', '焦虑', '工作累', 'stress', 'burnout')

_PAIN_PATTERNS = {
    'knee': ('膝盖', '膝关节'),
    'shoulder': ('肩膀', '肩关节', '肩部'),
    'lower_back': ('腰', '下背'),
    'elbow': ('肘',),
    'wrist': ('手腕',),
    'ankle': ('脚踝', '踝'),
    'hip': ('髋', '屁股'),
}

_ALLOWED = {
    'sleep_quality': {'good', 'fair', 'poor'},
    'stress_level': {'low', 'medium', 'high'},
    'mood': {'positive', 'neutral', 'negative'},
}

_RED_FLAG_CODES = frozenset(_RED_FLAG_PATTERNS)


class FeedbackInterpreter:
    """把训练反馈的自由文本转成结构化信号（LLM 优先，关键词回退）。"""

    def __init__(self, use_llm: Optional[bool] = None):
        self.use_llm = Config.USE_LLM_FEEDBACK_INTERPRETATION if use_llm is None else use_llm
        self.client = None
        self.model = Config.DEEPSEEK_MODEL

        if self.use_llm and Config.DEEPSEEK_API_KEY:
            try:
                from openai import OpenAI

                from .explainer import GeneticExplainer

                self.client = OpenAI(
                    api_key=Config.DEEPSEEK_API_KEY,
                    base_url=Config.DEEPSEEK_BASE_URL,
                    http_client=GeneticExplainer._build_http_client(),
                )
            except Exception as exc:  # pragma: no cover - 依赖/网络问题
                print(f"⚠️  反馈解释器 LLM 初始化失败，回退关键词模式: {exc}")
                self.client = None

    # ------------------------------------------------------------------ public

    def interpret(self, text: Optional[str]) -> Dict:
        """解析单条反馈文本。"""
        return self.interpret_many([text] if text else [])

    def interpret_many(self, texts: List[str]) -> Dict:
        """解析一批反馈文本（本周所有主观反馈）。"""
        clean = [str(t).strip() for t in (texts or []) if t and str(t).strip()]
        if not clean:
            return self._empty('none')

        if self.client:
            try:
                signals = self._interpret_with_llm(clean)
                return self._validate(signals, source='llm', texts=clean)
            except Exception as exc:
                print(f"⚠️  LLM 反馈解析失败，回退关键词模式: {exc}")

        return self._validate(self._interpret_with_keywords(clean), source='rules', texts=clean)

    # --------------------------------------------------------------------- LLM

    def _interpret_with_llm(self, texts: List[str]) -> Dict:
        prompt = (
            "把下面的运动训练反馈转成 JSON 信号。只输出 JSON，不要解释。\n"
            "字段与取值：\n"
            '{"sleep_quality":"good|fair|poor|null","stress_level":"low|medium|high|null",'
            '"red_flags":["chest_pain|palpitations|syncope|dyspnea"],'
            '"pain_mentions":["部位"],"mood":"positive|neutral|negative","notes":"一句话摘要"}\n'
            "规则：\n"
            "- 只根据文本判断，不要推测没写的内容；不确定就填 null 或空数组\n"
            "- red_flags 只在出现 胸痛/胸闷/心悸/晕厥/呼吸困难 时填写\n"
            "- notes 不超过 30 字\n\n"
            "反馈：\n" + "\n".join(f"- {text}" for text in texts)
        )

        response = self.client.chat.completions.create(
            model=self.model,
            messages=[
                {"role": "system",
                 "content": "你是运动康复助手，只做信息抽取，不给出训练强度建议。"},
                {"role": "user", "content": prompt},
            ],
            max_tokens=400,
            temperature=0.0,
            response_format={"type": "json_object"},
        )
        return json.loads(response.choices[0].message.content)

    # ---------------------------------------------------------------- 关键词回退

    def _interpret_with_keywords(self, texts: List[str]) -> Dict:
        joined = " ".join(texts)
        lowered = joined.lower()

        red_flags = [
            code for code, patterns in _RED_FLAG_PATTERNS.items()
            if any(pattern.lower() in lowered for pattern in patterns)
        ]

        if any(token in joined for token in _SLEEP_POOR):
            sleep_quality = 'poor'
        elif any(token in joined for token in _SLEEP_GOOD):
            sleep_quality = 'good'
        else:
            sleep_quality = None

        stress_level = 'high' if any(token in joined for token in _STRESS_HIGH) else None

        pain_mentions = [
            part for part, patterns in _PAIN_PATTERNS.items()
            if any(pattern in joined for pattern in patterns)
        ]

        notes = "关键词解析：" + "、".join(
            filter(None, [sleep_quality and f"睡眠{sleep_quality}", stress_level and f"压力{stress_level}"]
                   + ([f"红旗症状 {','.join(red_flags)}"] if red_flags else []))
        ) if (sleep_quality or stress_level or red_flags) else "未识别到特殊信号"

        return {
            'sleep_quality': sleep_quality,
            'stress_level': stress_level,
            'red_flags': red_flags,
            'pain_mentions': pain_mentions,
            'mood': None,
            'notes': notes,
        }

    # ------------------------------------------------------------------ 校验

    @staticmethod
    def _empty(source: str) -> Dict:
        return {
            'sleep_quality': None,
            'stress_level': None,
            'red_flags': [],
            'pain_mentions': [],
            'mood': None,
            'notes': '',
            'source': source,
        }

    def _validate(self, signals: Dict, source: str, texts: List[str]) -> Dict:
        """严格校验 LLM 输出：未知取值一律丢弃，红旗症状代码白名单化。"""
        result = self._empty(source)
        if not isinstance(signals, dict):
            return self._validate(self._interpret_with_keywords(texts), 'rules', texts)

        for field, allowed in _ALLOWED.items():
            value = signals.get(field)
            if isinstance(value, str) and value.lower() in allowed:
                result[field] = value.lower()

        raw_flags = signals.get('red_flags') or []
        if isinstance(raw_flags, str):
            raw_flags = [raw_flags]
        flags = [str(flag).strip().lower() for flag in raw_flags if flag]
        result['red_flags'] = [flag for flag in flags if flag in _RED_FLAG_CODES]

        mentions = signals.get('pain_mentions') or []
        if isinstance(mentions, str):
            mentions = [mentions]
        result['pain_mentions'] = [str(item).strip()[:40] for item in mentions if item][:6]

        notes = signals.get('notes')
        if isinstance(notes, str):
            result['notes'] = notes.strip()[:120]

        # 关键词回退兜底：LLM 漏掉的明显红旗症状由规则补齐（保守方向）
        keyword_result = self._interpret_with_keywords(texts)
        for flag in keyword_result['red_flags']:
            if flag not in result['red_flags']:
                result['red_flags'].append(flag)
        if result['sleep_quality'] is None:
            result['sleep_quality'] = keyword_result['sleep_quality']

        return result


def merge_signals(signals: List[Dict]) -> Dict:
    """合并多条反馈的信号：红旗取并集，睡眠/压力取下限（取更差的那个）。"""
    merged = {
        'sleep_quality': None,
        'stress_level': None,
        'red_flags': [],
        'pain_mentions': [],
        'notes': [],
        'source': 'rules',
    }
    sleep_order = ['poor', 'fair', 'good']
    stress_order = ['high', 'medium', 'low']

    for item in signals or []:
        if not item:
            continue
        for flag in item.get('red_flags') or []:
            if flag not in merged['red_flags']:
                merged['red_flags'].append(flag)
        for mention in item.get('pain_mentions') or []:
            if mention not in merged['pain_mentions']:
                merged['pain_mentions'].append(mention)

        sleep = item.get('sleep_quality')
        if sleep in sleep_order:
            current = merged['sleep_quality']
            if current is None or sleep_order.index(sleep) < sleep_order.index(current):
                merged['sleep_quality'] = sleep

        stress = item.get('stress_level')
        if stress in stress_order:
            current = merged['stress_level']
            if current is None or stress_order.index(stress) < stress_order.index(current):
                merged['stress_level'] = stress

        if item.get('notes'):
            merged['notes'].append(item['notes'])
        if item.get('source') == 'llm':
            merged['source'] = 'llm'

    return merged


__all__ = ['FeedbackInterpreter', 'merge_signals']
