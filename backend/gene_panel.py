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
    if allele in ("I", "D"):
        return True
    return bool(allele) and allele.upper() in _VALID_BASES


def _first_present(effects: Dict, candidates: Sequence[str]) -> Dict:
    """Return the first defined effect among ``candidates``."""
    for key in candidates:
        if key in effects:
            return effects[key]
    return {}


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
            # (Hom): the ALT phenotype only appears in the homozygous state, so a
            # heterozygous carrier must not be told they carry the ALT effect.
            # Fall back to the REF phenotype and say so explicitly.
            carrier = {
                "phenotype": ref_effect.get("phenotype", het_entry.get("phenotype")),
                "interpretation": ref_effect.get(
                    "interpretation", het_entry.get("interpretation")
                ),
                "training_impact": ref_effect.get(
                    "training_impact", het_entry.get("training_impact")
                ),
                "recommendations": list(ref_effect.get("recommendations") or []),
                "effect_applies": False,
                "carrier": True,
                "note": (
                    f"杂合携带，不表现 {alt} 等位基因影响："
                    f"{snp.get('gene')} 的该影响仅在 {alt}{alt} 纯合时出现（Hom）"
                ),
            }
            normalized[sort_genotype(ref, alt)] = carrier
        else:
            normalized[sort_genotype(ref, alt)] = het_entry

    return normalized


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

        for snp in self.snps:
            label = f"{snp.get('gene')} ({snp.get('rsid')})"
            ref = snp["ref_allele"]
            alt = snp["alt_allele"]

            if not snp.get("gene"):
                problems.append(f"{label}: 缺少基因名")
            if snp.get("category") not in self.categories:
                problems.append(f"{label}: 未知类别 {snp.get('category')!r}")
            if not _is_plain_allele(ref) or not _is_plain_allele(alt):
                problems.append(f"{label}: 等位基因不是碱基或 I/D: {ref!r}/{alt!r}")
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
