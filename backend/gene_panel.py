"""Gene panel loading, normalisation and validation.

The live sports gene panel (``gene_panel_v3.json``) is curated by hand from a
spreadsheet, so it mixes two conventions that used to leak into the analysis:

``REF``/``ALT`` orientation
    Entries may use the transcript-strand letters (``A/G`` where GRCh38 says
    ``T/C``) or label the non-reference allele as ``REF``.  Compatibility with a
    VCF record is decided at analysis time by
    :func:`genotype_classifier.resolve_orientation`; this module only guarantees
    the *stored* alleles are plain nucleotide (or ``I``/``D``) strings.

``ALT(Hom)``
    The ``(Hom)`` marker comes from the source spreadsheet and means "this ALT
    allele only exerts its phenotype when homozygous".  It is stripped from the
    allele string and carried as the boolean ``alt_requires_homozygous`` flag so
    downstream code can treat heterozygous carriers correctly and so genotype
    keys stay valid nucleotide pairs (``A(Hom)G`` -> ``AG``).

Panel positions are GRCh38 only: :mod:`genetic_analysis_engine` looks up
``position_grch38`` and nothing else, so a panel row without a GRCh38 position
is rejected instead of silently never matching.
"""

from __future__ import annotations

import json
import re
from typing import Dict, List, Optional, Sequence, Tuple

from genotype_classifier import sort_genotype

#: The one reference build this project analyses (see CLAUDE.md / SPEC).
SUPPORTED_REFERENCE_GENOME = "GRCh38"

#: ``A(Hom)`` -> base ``A`` plus the "requires homozygosity" flag.
_HOM_MARKER = re.compile(r"^(?P<allele>[^()]+)\((?P<marker>Hom|HOM|hom)\)$")

_VALID_BASES = set("ACGTN")

#: Display names accepted for the supported build.
_GRCH38_ALIASES = {"GRCH38", "HG38", "GRCH38/HG38", "GRCH38.P14", "GRCH38.P13"}

# ---------------------------------------------------------------------------
# 结论倾向（`genotype_effects[X].classification`）
#
# `genes.html` 的位点卡片按**面板类别**分组，卡片底色再标出"这个结果对你意味着
# 什么"。这一层不能由前端从文案里猜，也不能复用雷达图的 0-5 有利度：
# `_score_result()` 只按关键词匹配 6 个类别，会把 `氧化应激敏感` / `炎症标志物
# 水平可能升高` 判成中性（关键词表里没有这两个词），于是"卡片的颜色说没事、
# 卡片上的字说有事"。所以倾向由**面板逐条标注**，与位点同源、可被版本化。
#
# 口径（产品 2026-10-17 确认）：
#   ``risk``      有证据支持的健康/安全风险（损伤、心脏、骨骼、代谢疾病）
#   ``caution``   不利但轻度/不确定，或非健康类的负面倾向（炎症较强、抗氧化敏感）
#   ``advantage`` 文案明确表达正面
#   ``neutral``   常规 / 中等 / 平衡 / 无明确优势 / 无额外风险 / 不适用
#
# ⚠️ **"某一方面不突出"不得进 risk**：ACTN3 TT（慢肌纤维优势）对爆发力维度不占优，
# 但那是另一种天赋、不是健康风险。把它染红会让用户以为自己有毛病。
# ---------------------------------------------------------------------------

#: 允许的倾向取值（顺序即前端展示时的强度顺序）。
CLASSIFICATIONS = ("risk", "caution", "neutral", "advantage")

#: 未检出 / 无法解读的位点用这个值（不进面板，由引擎给出）。
CLASSIFICATION_NOT_TESTED = "not_tested"

# ---------------------------------------------------------------------------
# 证据字段（references / evidence_note / source_label）
#
# 2026-10-11 事故：面板的 `references` 曾把三类内容混在一个字段里，而且类型不一致
# （6 个位点是数组、23 个是字符串）：
#   ① 真引用      ``'PMID: 42076899 / PMID: 32239963'``
#   ② 证据说明    ``'候选基因研究，结果不一致'``、``'效应小且复制不稳定'``
#   ③ 来源标注    ``'万因'``（《万因趣享版-报告结构与内容总表V1.15》里 `万因` 是
#                  「所属体系/人群频率数据来源」的名称，**不是文献**）
# 前端拿着字符串调 `.map()` 直接崩，异常又被分析轮询的 catch 误报成"分析失败"。
# 现在字段职责固定为：
#   ``references``     : List[str] 真实文献（PMID 或期刊引用）
#   ``evidence_note``  : str       证据说明 / 来源标注说明（不含引用）
#   ``source_label``   : str|None  来源体系名（万因 / gnomAD / BGE）
# ---------------------------------------------------------------------------

#: ``PMID: 12345678`` / ``PMID 12345678``
PMID_PATTERN = re.compile(r"PMID[:\s]*(\d+)", re.IGNORECASE)

#: 已知的人群频率/证据来源体系（来自总表「所属体系」与「人群频率数据来源」列）
SOURCE_LABELS = ("万因", "gnomAD", "BGE")

#: 只在 `evidence_note` 里出现的说明性文字特征（不得混进 references）
_NOTE_MARKERS = (
    "候选基因研究", "研究结果不一致", "效应小", "证据强", "证据中等",
    "不等同于", "生物标志物", "人群差异",
)

#: 期刊引用特征（总表「备注」列给的就是这种格式，例如
#: ``Naval J, ... [J]. Clinical, cosmetic and investigational dermatology, 2014: 207-214.``）
_JOURNAL_MARKERS = ("[J]", "et al", "Journal", "journal")
_YEAR_PATTERN = re.compile(r"\b(19|20)\d{2}\b")
_VOLUME_PATTERN = re.compile(r"\d+\s*[(:]\s*\d")


def looks_like_citation(text: str) -> bool:
    """判断一段文字是不是文献引用（PMID 或期刊引用）。

    真实的期刊引用没有 PMID，例如总表里 IL6 rs1800795 的
    ``Naval J, Alonso V, Herranz M A. ...[J]. Clinical, cosmetic and
    investigational dermatology, 2014: 207-214.``，必须被接受；
    而"候选基因研究，结果不一致"这类说明必须被拒绝。
    """
    if not text:
        return False
    if any(marker in text for marker in _NOTE_MARKERS):
        return False
    if PMID_PATTERN.search(text):
        return True
    if any(marker in text for marker in _JOURNAL_MARKERS):
        return True
    return bool(_YEAR_PATTERN.search(text)) and bool(_VOLUME_PATTERN.search(text))


def split_references(value) -> Tuple[List[str], str]:
    """把面板里历史形态的 `references` 归一化成 ``(引用列表, 证据说明)``。

    兼容旧数据（字符串/数组混合）与总表导入：
      · ``['PMID: 12879365', 'PMID: 18043716']`` → 原样
      · ``'PMID: 42076899 / PMID: 32239963'``    → 两条引用
      · ``'候选基因研究，结果不一致'``            → 无引用 + 证据说明
      · ``'万因 / PMID: 36326960'``              → 一条引用 + 说明"万因"
      · ``'万因 / J Sci Med Sport 2025;28(9)（无PMID）'`` → 期刊引用算说明（含"无PMID"）

    Args:
        value: 面板字段原值（list / str / None）

    Returns:
        (list[str], str)：可点击的引用清单、以及不属于引用的说明文字
    """
    if not value:
        return [], ""

    if isinstance(value, list):
        items = [str(item).strip() for item in value]
    else:
        # 只按 `/` 与中文分号切：英文分号会出现在期刊引用里（`2025;28(9)`）
        items = [part.strip() for part in re.split(r"\s*/\s*|；", str(value))]

    citations: List[str] = []
    notes: List[str] = []
    for item in items:
        if not item:
            continue
        if looks_like_citation(item):
            citations.append(item)
        else:
            notes.append(item)
    return citations, "；".join(notes)


def detect_source_label(value) -> Optional[str]:
    """从原始字段里认出「来源体系」标注（万因 / gnomAD / BGE）。"""
    if not value:
        return None
    parts = value if isinstance(value, list) else re.split(r"\s*/\s*|；", str(value))
    for part in parts:
        text = str(part).strip()
        if text in SOURCE_LABELS:
            return text
    return None


def normalize_evidence_fields(snp: Dict) -> Tuple[Dict, List[str]]:
    """把单个位点的证据字段整理成规范形状（就地修改并返回变更说明）。

    幂等：已经是规范形状时，第二次运行不产生任何变化。

    注意：**必须保留已有的 ``evidence_note``**。旧数据里"候选基因研究，结果不一致"
    这类说明只存在于 ``references`` 字符串里，但一旦归一化后它就只能从
    ``evidence_note`` 读到——如果只按 ``references`` 推导，第二遍会把它抹成空。
    """
    changes: List[str] = []
    raw = snp.get("references")

    citations, notes = split_references(raw)
    source_label = detect_source_label(raw) or snp.get("source_label")

    note_parts = [part for part in notes.split("；") if part]
    for part in (piece.strip() for piece in str(snp.get("evidence_note") or "").split("；")):
        if part and part not in note_parts:
            note_parts.append(part)
    if source_label:
        # 说明文字要讲清楚"万因是体系名、不是文献"，不能只留一个 `万因` 字；
        # 已经有来源标注说明时不重复追加（保证幂等）。
        expanded = f"来源标注：{source_label}（所属体系/人群频率来源；总表未提供对应文献）"
        if not any("来源标注：" in part for part in note_parts):
            bare = [index for index, part in enumerate(note_parts) if part.strip() == source_label]
            if bare:
                note_parts[bare[0]] = expanded
            else:
                note_parts.append(expanded)
    evidence_note = "；".join(note_parts)

    if snp.get("references") != citations:
        snp["references"] = citations
        changes.append("references → 引用列表")
    if snp.get("evidence_note") != evidence_note:
        snp["evidence_note"] = evidence_note
        changes.append("evidence_note 已整理")
    if snp.get("source_label") != source_label:
        snp["source_label"] = source_label
        changes.append(f"source_label={source_label}")

    return snp, changes


# ---------------------------------------------------------------------------
# 文案字段契约（ACTN3 模板）
#
# `genotype_effects[GT]` 的四行文案是**从分子到动作**的一条链，各自回答一个不同
# 的问题，不得互相复述（契约全文见 GENETIC_ANALYSIS_LOGIC.md「文案字段契约」）：
#
#   interpretation   机制层：这个基因型让基因产物/通路发生了什么变化
#   phenotype        表型层：由此形成的生理特征（详情页①的一句话结论、雷达图关键词）
#   training_impact  训练含义：这对训练意味着什么
#   recommendations  具体动作：2-3 条短项（genes.html 无计划时渲染成"建议：…"）
#
# 为什么要机器守门：面板曾经由 `convert_snps_to_gene_panel.py` 批量拼装，于是
#   · 杂合条目一律是 `"A与B中间状态"` + `"混合特征：X...与Y..."`（带省略号）；
#   · `interpretation` 被整列复制成 `phenotype`（详情页"解读"与"结论"一字不差）；
#   · `recommendations` 被填成 `training_impact` 的整句拷贝；
#   · "表现提升" 被追加到风险位点的 `interpretation` 尾部
#     （SMOC1 GG 曾写成"骨密度降低倾向…，表现提升"）。
# 这些症状都只靠人工看不出来，所以做成函数 + `tests/test_panel_text_contract.py`。
# ---------------------------------------------------------------------------

#: 机制层文案尚未补齐时的**唯一**占位符（人补；不得用 TODO/待定/TBD 等变体）。
INTERPRETATION_PLACEHOLDER = "待补充"

#: 机器拼装留下的痕迹，出现即视为文案未重写。
_MACHINE_TEXT_MARKERS = ("中间状态", "混合特征", "表现提升", "...", "…", "TODO", "TBD")

#: 单条建议的上限（ACTN3 模板是 2-4 字的名词短语："力量训练"、"短距离冲刺"）。
MAX_RECOMMENDATION_LENGTH = 24


def text_contract_problems(snp: Dict) -> List[str]:
    """检查一个位点的文案是否符合 ACTN3 模板契约。

    Args:
        snp: 面板位点（原始 JSON 形状即可，不要求已归一化）。

    Returns:
        list[str]：人类可读的问题清单（空列表 = 通过）。
    """
    problems: List[str] = []
    gene = snp.get("gene")
    label = f"{gene} ({snp.get('rsid')})"
    ref = str(snp.get("ref_allele", "")).strip()
    alt = str(snp.get("alt_allele", "")).strip()
    effects = snp.get("genotype_effects") or {}

    for genotype, effect in effects.items():
        spot = f"{label} {genotype}"
        interpretation = effect.get("interpretation", "")
        phenotype = effect.get("phenotype", "")
        impact = effect.get("training_impact", "")
        recommendations = effect.get("recommendations")

        for field in ("interpretation", "phenotype", "training_impact"):
            value = effect.get(field)
            if not isinstance(value, str) or not value.strip():
                problems.append(f"{spot}: {field} 为空")
                continue
            for marker in _MACHINE_TEXT_MARKERS:
                if marker in value:
                    problems.append(f"{spot}: {field} 残留机器拼装痕迹 {marker!r}")

        if isinstance(interpretation, str) and isinstance(phenotype, str):
            if (
                interpretation == phenotype
                and interpretation != INTERPRETATION_PLACEHOLDER
            ):
                problems.append(
                    f"{spot}: interpretation 与 phenotype 逐字相同"
                    "（机制层与表型层必须是两句话）"
                )
        if isinstance(interpretation, str) and interpretation != INTERPRETATION_PLACEHOLDER:
            if interpretation.strip().startswith("待补"):
                problems.append(
                    f"{spot}: 占位符写法不统一，应为 {INTERPRETATION_PLACEHOLDER!r}"
                )
        if isinstance(phenotype, str) and gene and gene in phenotype:
            problems.append(f"{spot}: phenotype 里出现了基因符号 {gene}（应放在 interpretation）")
        if (
            isinstance(phenotype, str)
            and phenotype == impact
            and phenotype != INTERPRETATION_PLACEHOLDER
        ):
            problems.append(f"{spot}: phenotype 与 training_impact 逐字相同")

        if not isinstance(recommendations, list) or not recommendations:
            problems.append(f"{spot}: recommendations 必须是 1-3 条短项")
        else:
            if len(recommendations) > 3:
                problems.append(f"{spot}: recommendations 超过 3 条")
            for item in recommendations:
                if not isinstance(item, str) or not item.strip():
                    problems.append(f"{spot}: recommendations 含空项")
                    continue
                if item == impact and item != INTERPRETATION_PLACEHOLDER:
                    problems.append(f"{spot}: 建议项是 training_impact 的整句拷贝")
                if len(item) > MAX_RECOMMENDATION_LENGTH:
                    problems.append(
                        f"{spot}: 建议项过长（{len(item)} 字），应拆成动作短语"
                    )

    note = snp.get("evidence_note", "")
    if isinstance(note, str) and note:
        if "\n" in note:
            problems.append(f"{label}: evidence_note 必须是单行")
        if note.endswith(("。", "，")):
            problems.append(f"{label}: evidence_note 结尾标点不统一")
    source_label = snp.get("source_label")
    if source_label and isinstance(note, str) and f"来源标注：{source_label}" not in note:
        problems.append(
            f"{label}: 有 source_label={source_label}，evidence_note 里必须写明"
            "「来源标注：…（所属体系，不是文献）」"
        )

    # `(Hom)` 位点的杂合条目：正文现在是**手写有效**的（`_normalize_genotype_effects()`
    # 保留它，只强制两个安全标志），所以这里要守的不是"文本与生成结果一致"，而是：
    #   · 归一化必须幂等（否则跑一次 normalize_gene_panel.py 就改写文件）；
    #   · 携带者不能把 ALT 的表型抄过来（复制粘贴时最容易犯的错，语义上天差地别）。
    if snp.get("alt_requires_homozygous") and ref and alt:
        het = "".join(sorted([ref, alt]))
        if het in effects:
            normalized = normalize_snp(snp)["genotype_effects"].get(het)
            if normalized != effects[het]:
                problems.append(
                    f"{label}: {het} 条目在 normalize_snp() 后发生了变化"
                    "（跑一次 normalize_gene_panel.py 就会改写它）"
                )
            carrier_effect = effects[het]
            alt_effect = effects.get(alt + alt) or {}
            if carrier_effect.get("phenotype") == alt_effect.get("phenotype"):
                problems.append(
                    f"{label}: {het} 是杂合携带（effect_applies=false），"
                    f"phenotype 却与 {alt}{alt} 纯合型完全相同"
                    "（那是 ALT 的结论，不能写在携带者身上）"
                )

    return problems


def parse_allele(raw_allele: Optional[str]) -> Tuple[str, bool]:
    """Split a panel allele into ``(allele, requires_homozygous)``.

    ``"A(Hom)"`` -> ``("A", True)``; ``"A"`` -> ``("A", False)``.
    """
    if raw_allele is None:
        return "", False
    value = str(raw_allele).strip()
    match = _HOM_MARKER.match(value)
    if match:
        return match.group("allele").strip(), True
    return value, False


def normalize_chromosome(chrom: Optional[str]) -> str:
    """Normalise a panel chromosome to the canonical ``1``/``X``/``MT`` form."""
    if chrom is None:
        return ""
    value = str(chrom).strip()
    if value.lower().startswith("chr"):
        value = value[3:]
    if value.upper() in ("M", "MT"):
        return "MT"
    return value


def _is_plain_allele(allele: str) -> bool:
    """面板等位基因必须是单个碱基（``ACGTN``）。

    面板不支持插入/缺失记法：``problems()`` 会把非碱基等位基因直接报出来，
    而不是静默接受。
    """
    return bool(allele) and allele.upper() in _VALID_BASES


def _first_present(effects: Dict, candidates: Sequence[str]) -> Dict:
    """Return the first defined effect among ``candidates``."""
    for key in candidates:
        if key in effects:
            return effects[key]
    return {}


def _raw_het_effect(raw_snp: Optional[Dict], snp: Dict) -> Optional[Dict]:
    """The panel's **authored** heterozygous entry for a ``(Hom)`` locus.

    ``_normalize_genotype_effects`` rebuilds carrier entries with
    ``effect_applies=False`` and ``classification="neutral"`` forced in, so a
    curator who labels a carrier as a risk would otherwise be silently corrected
    and never told. Reading the raw panel data is the only way to notice it.
    """
    effects = (raw_snp or {}).get("genotype_effects") or {}
    ref_raw, _ = parse_allele(snp.get("ref_allele_raw") or snp.get("ref_allele"))
    alt_raw, _ = parse_allele(snp.get("alt_allele_raw") or snp.get("alt_allele"))
    ref = snp.get("ref_allele", "")
    alt = snp.get("alt_allele", "")
    for candidate in (
        "".join(sorted([ref_raw, alt_raw])),
        "".join(sorted([ref_raw, alt_raw], reverse=True)),
        "".join(sorted([ref, alt])),
        "".join(sorted([ref, alt], reverse=True)),
    ):
        if candidate in effects:
            return effects[candidate]
    return None


def _carrier_field(het_entry: Dict, ref_effect: Dict, field: str) -> str:
    """Pick one text field for a ``(Hom)`` carrier entry (hand-written first).

    面板里已经写好的携带者正文优先；为空或是 `待补充` 占位符时退回参考型文案
    （转换脚本产出的面板就属于后者）。这样"手写的四行"既不会变成死文字，
    也不会因为漏填而空着。
    """
    own = str(het_entry.get(field) or "").strip()
    if own and own != INTERPRETATION_PLACEHOLDER:
        return own
    return str(ref_effect.get(field) or own)


def _normalize_genotype_effects(
    snp: Dict,
    ref: str,
    alt: str,
    raw_ref: str,
    raw_alt: str,
    requires_hom: bool,
) -> Dict:
    """Re-key ``genotype_effects`` onto plain nucleotide genotypes.

    The old keys embedded the ``(Hom)`` marker (``"A(Hom)G"``), which made them
    unmatchable by the training rules and unusable against a real VCF.  Keys are
    rebuilt as ``REF/REF``, ``REF/ALT`` and ``ALT/ALT``.  Both the raw and the
    already-normalised spellings are accepted, so the function is idempotent.
    """
    effects = snp.get("genotype_effects") or {}

    ref_effect = _first_present(effects, [raw_ref + raw_ref, ref + ref])
    alt_effect = _first_present(effects, [raw_alt + raw_alt, alt + alt])
    het_effect = _first_present(
        effects,
        [
            "".join(sorted([raw_ref, raw_alt])),
            "".join(sorted([raw_ref, raw_alt], reverse=True)),
            "".join(sorted([ref, alt])),
            "".join(sorted([ref, alt], reverse=True)),
        ],
    )

    normalized: Dict[str, Dict] = {}

    if ref_effect:
        normalized[sort_genotype(ref, ref)] = dict(ref_effect)

    if alt_effect:
        normalized[sort_genotype(alt, alt)] = dict(alt_effect)

    if het_effect:
        het_entry = dict(het_effect)
        if requires_hom:
            # (Hom)：ALT 影响只在纯合时出现，所以杂合携带者**不能**被告知自己带了
            # ALT 的表型 —— 两个安全标志（`effect_applies=False` / `carrier=True`）
            # 无论如何都强制。
            #
            # 2026-10-16：面板是人工维护的，所以**已有手写携带者正文时保留它**，
            # 只用参考型文案补它缺的字段。旧实现在这里整段重写成"参考型文案 + 自动
            # note"，于是手改的那四行是**死文字**：`note` 末尾少一个「（Hom）」就会被
            # 静默覆盖（同一个坑一周内踩了两次），而且改的人看不到任何反馈。
            carrier = {
                field: _carrier_field(het_entry, ref_effect, field)
                for field in ("phenotype", "interpretation", "training_impact")
            }
            carrier["recommendations"] = list(
                het_entry.get("recommendations")
                or ref_effect.get("recommendations")
                or []
            )
            carrier["effect_applies"] = False
            carrier["carrier"] = True
            # 携带者永远不是 risk：该 ALT 的影响在杂合状态不表现（口径见模块顶部
            # 的 CLASSIFICATIONS 说明）。这里**强制**而不是照抄面板值 —— 抄错一格就会让一个
            # "不适用"的位点在页面上变成红色风险。`problems()` 会另外把面板里
            # 写错的携带者条目标出来，所以不会静默吞掉策展错误。
            carrier["classification"] = "neutral"
            carrier["note"] = str(het_entry.get("note") or "").strip() or (
                f"杂合携带，不表现 {alt} 等位基因影响："
                f"{snp.get('gene')} 的该影响仅在 {alt}{alt} 纯合时出现（Hom）"
            )
            normalized[sort_genotype(ref, alt)] = carrier
        else:
            normalized[sort_genotype(ref, alt)] = het_entry

    return normalized


def _classification_problems(
    snp: Dict, genotype: str, effect: Dict, ref_hom: str
) -> List[str]:
    """Validate one genotype effect's ``classification`` (结论倾向).

    Three invariants, each of which has a visible failure mode on `genes.html`:

    * 每个基因型都必须标注（缺失 = 卡片没有颜色，用户不知道该怎么读）；
    * ``effect_applies=False``（`ALT(Hom)` 的杂合携带者）必须是 ``neutral``：
      把"不适用"染成红色风险，等于告诉用户他有一个并不生效的风险；
    * 纯合参考型不得是 ``risk``：面板里参考型一律是"无额外升高"的基线，
      写反了就会出现"你没有变异，但你有风险"。
    """
    label = f"{snp.get('gene')} ({snp.get('rsid')})"
    classification = effect.get("classification")
    problems: List[str] = []

    if classification not in CLASSIFICATIONS:
        problems.append(
            f"{label}: {genotype} 的 classification 必须是 "
            f"{'/'.join(CLASSIFICATIONS)} 之一（当前 {classification!r}）"
        )
        return problems

    if effect.get("effect_applies") is False and classification != "neutral":
        problems.append(
            f"{label}: {genotype} 标了 effect_applies=false（不适用），"
            f"classification 却是 {classification!r}（必须是 neutral）"
        )

    if genotype == ref_hom and classification == "risk":
        problems.append(
            f"{label}: {genotype} 是纯合参考型，不能标 risk"
            "（参考型 = 无额外风险，写反会出现「你没有变异但有风险」）"
        )

    return problems


def normalize_snp(snp: Dict) -> Dict:
    """Return a normalised copy of one panel entry (idempotent).

    The ``ref_allele``/``alt_allele`` columns are authoritative - editing them is
    how a curator fixes an entry - while ``*_allele_raw`` only preserves the
    source spreadsheet spelling (including the ``(Hom)`` marker) and contributes
    the ``alt_requires_homozygous`` flag.
    """
    normalized = dict(snp)

    normalized_ref = str(snp.get("ref_allele", "")).strip()
    normalized_alt = str(snp.get("alt_allele", "")).strip()
    raw_ref = str(snp.get("ref_allele_raw") or normalized_ref).strip()
    raw_alt = str(snp.get("alt_allele_raw") or normalized_alt).strip()

    ref_from_column, ref_hom_column = parse_allele(normalized_ref)
    alt_from_column, alt_hom_column = parse_allele(normalized_alt)
    ref_from_raw, ref_hom_raw = parse_allele(raw_ref)
    alt_from_raw, alt_hom_raw = parse_allele(raw_alt)

    ref = ref_from_column or ref_from_raw
    alt = alt_from_column or alt_from_raw

    requires_hom = bool(
        alt_hom_column
        or alt_hom_raw
        or ref_hom_column
        or ref_hom_raw
        or snp.get("alt_requires_homozygous")
    )

    normalized["chromosome"] = normalize_chromosome(snp.get("chromosome"))
    normalized["ref_allele"] = ref
    normalized["alt_allele"] = alt
    normalized["ref_allele_raw"] = raw_ref
    normalized["alt_allele_raw"] = raw_alt
    normalized["alt_requires_homozygous"] = requires_hom
    normalized["position_grch38"] = int(snp.get("position_grch38") or 0)
    normalized["position_grch37"] = int(snp.get("position_grch37") or 0)
    normalized["genotype_effects"] = _normalize_genotype_effects(
        snp, ref, alt, raw_ref, raw_alt, requires_hom
    )
    return normalized


class GenePanel:
    """A validated, normalised gene panel."""

    def __init__(self, data: Dict, source_path: Optional[str] = None):
        self.source_path = source_path
        self.raw = data
        self.panel_name = data.get("panel_name", "gene panel")
        self.version = str(data.get("version", "unknown"))
        self.reference_genome = data.get("reference_genome", SUPPORTED_REFERENCE_GENOME)
        self.categories: Dict = data.get("categories", {}) or {}
        self.snps: List[Dict] = [normalize_snp(snp) for snp in data.get("snps", [])]

        self.by_rsid: Dict[str, Dict] = {}
        for snp in self.snps:
            rsid = snp.get("rsid")
            if rsid:
                self.by_rsid.setdefault(str(rsid), snp)

        #: ``(chromosome, position_grch38)`` -> list of panel entries.
        self.targets: Dict[Tuple[str, int], List[Dict]] = {}
        for snp in self.snps:
            position = snp["position_grch38"]
            if position <= 0:
                continue
            self.targets.setdefault((snp["chromosome"], position), []).append(snp)

    @property
    def is_grch38(self) -> bool:
        return str(self.reference_genome).strip().upper() in _GRCH38_ALIASES

    def target_positions(self) -> List[Tuple[str, int]]:
        """Positions to look up, deduplicated and sorted for deterministic scans."""
        return sorted(self.targets.keys())

    def problems(self, strict: bool = True) -> List[str]:
        """Return data problems found in the panel.

        Args:
            strict: when True, a missing GRCh38 position or a genotype effect
                that cannot be interpreted counts as a problem.
        """
        problems: List[str] = []
        seen_positions: Dict[Tuple[str, int], str] = {}

        # 归一化会重建 `(Hom)` 位点的杂合条目（强制"不适用 + 中性"），
        # 所以策展错误要回到面板文件本身去找。
        raw_by_position: Dict[int, Dict] = {}
        for raw_snp in self.raw.get("snps") or []:
            raw_by_position.setdefault(int(raw_snp.get("position_grch38") or 0), raw_snp)

        for snp in self.snps:
            label = f"{snp.get('gene')} ({snp.get('rsid')})"
            ref = snp["ref_allele"]
            alt = snp["alt_allele"]

            if not snp.get("gene"):
                problems.append(f"{label}: 缺少基因名")
            if snp.get("category") not in self.categories:
                problems.append(f"{label}: 未知类别 {snp.get('category')!r}")
            if not _is_plain_allele(ref) or not _is_plain_allele(alt):
                problems.append(f"{label}: 等位基因不是碱基: {ref!r}/{alt!r}")
            if ref == alt:
                problems.append(f"{label}: REF 与 ALT 相同 ({ref})")

            position = snp["position_grch38"]
            if position <= 0:
                if strict:
                    problems.append(f"{label}: 缺少 position_grch38，无法查找")
                continue

            key = (snp["chromosome"], position)
            if key in seen_positions:
                problems.append(
                    f"{label}: 与 {seen_positions[key]} 共用同一 GRCh38 坐标 {key}"
                )
            else:
                seen_positions[key] = label

            # A swapped pair is the exact failure mode that hid ACTN3 rs1815739:
            # the field labelled `position_grch38` held the GRCh37 coordinate.
            grch37 = snp["position_grch37"]
            if grch37 and grch37 == position:
                problems.append(f"{label}: position_grch37 与 position_grch38 相同")

            effects = snp["genotype_effects"]
            for genotype in (ref + ref, sort_genotype(ref, alt), alt + alt):
                if genotype not in effects:
                    problems.append(f"{label}: genotype_effects 缺少 {genotype}")
            for genotype, effect in effects.items():
                if not effect.get("phenotype") or not effect.get("training_impact"):
                    problems.append(f"{label}: {genotype} 缺少 phenotype/training_impact")
                problems.extend(
                    _classification_problems(snp, genotype, effect, ref_hom=ref + ref)
                )

            # `(Hom)` 的携带者条目在归一化时被强制成"不适用 + 中性"；面板文件里写错
            # 的话用户不会看到错误结论，但策展的人也不会知道（改的人看不到反馈）。
            if snp.get("alt_requires_homozygous"):
                authored = _raw_het_effect(raw_by_position.get(position), snp) or {}
                claimed = authored.get("classification")
                if claimed is not None and claimed != "neutral":
                    het = sort_genotype(ref, alt)
                    problems.append(
                        f"{label}: {het} 是杂合携带者，面板却写了 classification={claimed!r}"
                        "（携带者不表现该影响，必须 neutral）"
                    )

            # 证据字段必须各就各位：引用只放引用，说明只放说明，来源单独标注。
            # （2026-10-11：这三类混在一个字段且类型不一致，直接把前端渲染搞崩）
            references = snp.get("references")
            if not isinstance(references, list):
                problems.append(
                    f"{label}: references 必须是数组（当前 {type(references).__name__}）"
                )
            else:
                for reference in references:
                    if not isinstance(reference, str):
                        problems.append(f"{label}: references 含非字符串 {reference!r}")
                    elif not looks_like_citation(reference):
                        problems.append(
                            f"{label}: references 里的 {reference[:40]!r} 不是文献"
                            "（证据说明请放 evidence_note，来源体系请放 source_label）"
                        )

            evidence_note = snp.get("evidence_note")
            if evidence_note is not None and not isinstance(evidence_note, str):
                problems.append(
                    f"{label}: evidence_note 必须是字符串或 null"
                    f"（当前 {type(evidence_note).__name__}）"
                )
            elif evidence_note and PMID_PATTERN.search(evidence_note) and "无PMID" not in evidence_note:
                # 说明里带可解析 PMID 说明引用放错了地方
                problems.append(f"{label}: evidence_note 里出现了 PMID，应移到 references")

            source_label = snp.get("source_label")
            if source_label is not None and source_label not in SOURCE_LABELS:
                problems.append(
                    f"{label}: 未知来源体系 source_label={source_label!r}"
                    f"（已知：{'/'.join(SOURCE_LABELS)}）"
                )

        return problems


def load_gene_panel(path: str) -> GenePanel:
    """Load and normalise a gene panel JSON file."""
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    return GenePanel(data, source_path=path)
