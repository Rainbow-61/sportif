"""训练推荐引擎 - 知识库（规则）、推理机与解释/信号设施。

- :class:`TrainingRecommendationEngine` 知识库 + 推理机（唯一决定数值的地方）
- :class:`GeneticExplainer` 把已算出的调整转成自然语言（LLM 或模板）
- :class:`FeedbackInterpreter` 把自由文本训练反馈转成结构化**信号**（不决定数值）
"""

from .engine import TrainingRecommendationEngine
from .explainer import GeneticExplainer
from .interpreter import FeedbackInterpreter, merge_signals

__all__ = [
    'TrainingRecommendationEngine',
    'GeneticExplainer',
    'FeedbackInterpreter',
    'merge_signals',
]
