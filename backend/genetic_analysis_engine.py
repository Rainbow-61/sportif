"""Genetic analysis engine.

Analyses a VCF against the live sport gene panel (GRCh38/hg38 only) and
produces the per-SNP findings that feed the report and the training rules.

Lookup model
------------
``analyze_vcf`` asks the parser for **one streaming pass** over the target
positions of the panel (``VCFParser.scan_positions``).  Nothing else is parsed,
so a 5-million-record whole-genome call set costs the same memory as a
29-record one.

Call semantics
--------------
* ``detected`` - the call set contains the panel position and the genotype was
  classified with the record's own REF/ALT.
* ``inferred_hom_ref`` - the position is absent from a **variant-only** call set
  (GATK/GIAB style: homozygous-reference sites are never written), so the sample
  is reported as homozygous reference for that panel entry.  This is an
  inference, not an observation, and carries a reduced confidence.
* ``not_called`` - the position is absent from an all-sites/gVCF call set (or
  from a sites-only VCF), so no genotype can be claimed.
* ``panel_mismatch`` - the panel's alleles are incompatible with the VCF record
  at that position; the engine refuses to interpret instead of inventing a
  genotype.
* ``error`` - the record could not be interpreted (e.g. unusable GT).

Findings
--------
Every finding carries ``category`` (what the locus is about) **and**
``classification`` (what the result means *for this user*):
``risk`` / ``caution`` / ``neutral`` / ``advantage``, or ``not_tested`` when no
genotype could be established.  The value is copied from the panel's
``genotype_effects[X].classification`` - never recomputed here or in the
frontend - and `genes.html` uses the pair to group cards by category and colour
them by outcome.  See :data:`gene_panel.CLASSIFICATIONS` for the wording contract.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Dict, List, Optional

from gene_panel import (
    CLASSIFICATION_NOT_TESTED,
    GenePanel,
    SUPPORTED_REFERENCE_GENOME,
    load_gene_panel,
)
from genotype_classifier import (
    HAPLOID,
    HOM_ALT,
    HOM_REF,
    MISSING,
    PARTIAL_MISSING,
    classify_genotype,
    genotype_key_from_alleles,
    infer_from_info,
    resolve_alleles,
    resolve_orientation,
)
from vcf_parser import VCFParser, VariantRecord

#: The live sport gene panel. Single source of truth: the API service and the
#: test suite must load the same panel, or a report can silently be produced and
#: validated against a different set of SNPs.
DEFAULT_GENE_PANEL_PATH = "gene_panel_v3.json"

#: Status values (see the module docstring).
STATUS_DETECTED = "detected"
STATUS_INFERRED_HOM_REF = "inferred_hom_ref"
STATUS_NOT_CALLED = "not_called"
STATUS_PANEL_MISMATCH = "panel_mismatch"
STATUS_ERROR = "error"

#: Quality assigned to an inferred homozygous-reference call.  It is a
#: reasonable inference, but not an observed genotype.
INFERRED_HOM_REF_QUALITY = 0.6


class ReferenceGenomeError(ValueError):
    """Raised when a VCF/panel is not on the supported GRCh38 assembly."""


class GeneticAnalysisEngine:
    """Core engine for genetic analysis (GRCh38/hg38)."""

    def __init__(self, gene_panel_path: str = DEFAULT_GENE_PANEL_PATH):
        """
        Args:
            gene_panel_path: Path to the gene panel JSON file.
        """
        self.panel: GenePanel = load_gene_panel(gene_panel_path)
        self.gene_panel_path = gene_panel_path
        # Backwards compatible attributes.
        self.gene_panel = self.panel.raw
        self.snps = self.panel.snps
        self.categories = self.panel.categories

    # ------------------------------------------------------------- analysis

    def analyze_vcf(
        self,
        vcf_parser: VCFParser,
        reference_genome: Optional[str] = None,
    ) -> Dict:
        """Analyse the target positions of the panel in a single VCF pass.

        Args:
            vcf_parser: parser whose source is still readable.
            reference_genome: declared build; the parser's own detection wins.

        Returns:
            Analysis results dictionary.

        Raises:
            ReferenceGenomeError: when the VCF is not GRCh38 or the build cannot
                be determined (the panel only stores GRCh38 coordinates).
        """
        detected = vcf_parser.reference_genome or reference_genome
        if detected is None:
            raise ReferenceGenomeError(
                "无法识别 VCF 的参考基因组版本；本面板仅支持 GRCh38/hg38，请提供带 "
                "##reference=GRCh38 或 ##contig 长度的 VCF"
            )
        if str(detected).upper() not in ("GRCH38", "HG38", "GRCH38/HG38"):
            raise ReferenceGenomeError(
                f"仅支持 GRCh38/hg38 参考基因组，检测到 {detected}；"
                "面板坐标为 GRCh38，直接按 GRCh37 查找会得到错误结果"
            )
        if not self.panel.is_grch38:
            raise ReferenceGenomeError(
                f"面板 {self.panel.version} 声明的参考基因组为 "
                f"{self.panel.reference_genome}，仅支持 {SUPPORTED_REFERENCE_GENOME}"
            )

        index = vcf_parser.scan_positions(self.panel.target_positions())

        results: List[Dict] = []
        category_summary: Dict[str, Dict] = {}

        for snp in self.snps:
            result = self._analyze_snp(snp, index)
            results.append(result)

            category = snp.get("category", "other")
            summary = category_summary.setdefault(
                category, {"total": 0, "detected": 0, "high_quality": 0, "inferred_hom_ref": 0}
            )
            summary["total"] += 1
            if result["status"] == STATUS_DETECTED:
                summary["detected"] += 1
                if result["data_quality"]["quality_score"] >= 0.8:
                    summary["high_quality"] += 1
            elif result["status"] == STATUS_INFERRED_HOM_REF:
                summary["inferred_hom_ref"] += 1

        return {
            "snp_results": results,
            "category_summary": category_summary,
            "overall_coverage": self._calculate_coverage(results),
            "callset_kind": index.callset_kind,
            "reference_genome": detected,
            "panel_version": self.panel.version,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    def _analyze_snp(self, snp: Dict, index) -> Dict:
        """Analyse a single panel entry against the scanned index."""
        position = snp.get("position_grch38") or 0
        if position <= 0:
            return self._unresolved_result(
                snp,
                STATUS_ERROR,
                "面板缺少 GRCh38 染色体位置",
                position=None,
            )

        record = index.get(snp["chromosome"], position)
        if record is None:
            if index.is_variant_only:
                return self._hom_ref_result(snp, position)
            return self._unresolved_result(
                snp,
                STATUS_NOT_CALLED,
                "该位点未在 VCF 中检出（无法判定基因型）",
                position=position,
            )

        call = record.call()

        # Determine how the panel's alleles relate to this record before
        # interpreting anything: a wrong panel row must never be silently
        # translated into a confident genotype.
        orientation = resolve_orientation(
            snp.get("ref_allele", ""),
            snp.get("alt_allele", ""),
            record.ref,
            _primary_alt(record),
        )

        resolved = resolve_alleles(call.allele_indices, record.ref, record.alt_alleles)
        if resolved is None:
            return self._unresolved_result(
                snp, STATUS_ERROR, "GT 的等位基因编号超出记录 REF/ALT 范围",
                position=position, record=record, call=call, orientation=orientation,
            )
        resolved = [orientation.translate(allele) for allele in resolved]

        genotype_key = genotype_key_from_alleles(resolved) if orientation.is_compatible else None
        if genotype_key is None and call.is_determinate and orientation.is_compatible:
            # Haploid or polyploid call: the panel only defines diploid genotypes.
            return self._unresolved_result(
                snp,
                STATUS_ERROR if not orientation.is_compatible else STATUS_NOT_CALLED,
                f"无法映射为面板双等位基因型（{call.genotype_class}）",
                position=position, record=record, call=call, orientation=orientation,
            )

        if not orientation.is_compatible:
            result = self._unresolved_result(
                snp,
                STATUS_PANEL_MISMATCH,
                "面板等位基因与 VCF 记录不一致，已拒绝解读",
                position=position, record=record, call=call, orientation=orientation,
            )
            result["panel_mismatch"] = orientation.to_dict()
            return result

        if not call.is_determinate:
            # MISSING / PARTIAL_MISSING: fall back to INFO AC/AN (genes.md §5),
            # then to a "no call" result.
            inferred = infer_from_info(record.ac, record.an)
            if inferred is None:
                return self._unresolved_result(
                    snp,
                    STATUS_NOT_CALLED,
                    f"GT={call.gt_raw or '缺失'}，无法判定基因型",
                    position=position, record=record, call=call, orientation=orientation,
                )
            inferred_class, notes = inferred
            inferred_key = self._genotype_key_for_class(inferred_class, snp)
            if inferred_key is None:
                return self._unresolved_result(
                    snp, STATUS_NOT_CALLED, "INFO 推断结果无法映射到面板基因型",
                    position=position, record=record, call=call, orientation=orientation,
                )
            genotype_key = inferred_key
            call = classify_genotype(_gt_for_key(inferred_key, snp))

            result = self._detected_result(
                snp, position, record, call, orientation, inferred_key,
                source="INFO_INFERRED",
                extra_notes=list(notes),
            )
            return result

        effects = snp["genotype_effects"]
        effect = effects.get(genotype_key)
        if effect is None:
            return self._unresolved_result(
                snp,
                STATUS_ERROR,
                f"面板未定义基因型 {genotype_key}",
                position=position, record=record, call=call, orientation=orientation,
            )

        return self._detected_result(snp, position, record, call, orientation, genotype_key)

    @staticmethod
    def _genotype_key_for_class(genotype_class: str, snp: Dict) -> Optional[str]:
        ref = snp["ref_allele"]
        alt = snp["alt_allele"]
        if genotype_class == HOM_REF:
            return ref + ref
        if genotype_class == HOM_ALT:
            return alt + alt
        if genotype_class == "HET":
            from genotype_classifier import sort_genotype

            return sort_genotype(ref, alt)
        return None

    # ------------------------------------------------------------ results

    def _detected_result(
        self,
        snp: Dict,
        position: int,
        record: VariantRecord,
        call,
        orientation,
        genotype_key: str,
        source: str = "VCF_genotyping",
        extra_notes: Optional[List[str]] = None,
    ) -> Dict:
        effects = snp["genotype_effects"]
        effect = effects[genotype_key]
        quality = self._assess_record_quality(record, call, genotype_key, snp)
        confidence = self._calculate_confidence(quality, snp.get("evidence_strength", "中等"))

        codes = _display_genotype(genotype_key, snp)
        notes = list(extra_notes or [])
        if orientation.orientation != "forward":
            notes.append("；".join(orientation.notes))
        if snp.get("alt_requires_homozygous") and call.is_het:
            notes.append(
                "该位点 ALT 等位基因仅在纯合时表现影响（Hom），杂合携带不表现"
            )

        return {
            "gene": snp["gene"],
            "rsid": snp["rsid"],
            "chromosome": snp["chromosome"],
            "position": position,
            "status": STATUS_DETECTED,
            "user_genotype": genotype_key,
            "display_genotype": codes,
            "vcf_genotype": _vcf_genotype(call, record),
            "genotype_class": call.genotype_class,
            "classification": _classification(effect),
            "allele_orientation": orientation.to_dict(),
            "alt_requires_homozygous": bool(snp.get("alt_requires_homozygous")),
            "effect_applies": effect.get("effect_applies", True),
            "genotype_source": source,
            "phenotype_conclusion": effect["phenotype"],
            "interpretation": effect.get("interpretation", effect["phenotype"]),
            "training_impact": effect["training_impact"],
            "recommended_actions": list(effect.get("recommendations") or []),
            "population_reference": self._population_reference(snp),
            "confidence_score": confidence,
            "data_quality": quality,
            "evidence": {
                "strength": snp.get("evidence_strength"),
                "relevant_studies": snp.get("references", []),
            },
            "category": snp.get("category", "other"),
            "injury_alert": bool(snp.get("injury_alert", False)),
            "notes": notes,
        }

    def _hom_ref_result(self, snp: Dict, position: int) -> Dict:
        """Infer a homozygous-reference call for a variant-only call set."""
        genotype_key = snp["ref_allele"] + snp["ref_allele"]
        effect = snp["genotype_effects"].get(genotype_key)
        if effect is None:
            return self._unresolved_result(
                snp, STATUS_NOT_CALLED, "面板缺少纯合参考基因型定义", position=position
            )

        quality = {
            "quality_score": INFERRED_HOM_REF_QUALITY,
            "genotype_quality": None,
            "filter_status": None,
            "depth": None,
            "source": "inferred_hom_ref",
        }
        confidence = self._calculate_confidence(quality, snp.get("evidence_strength", "中等"))

        return {
            "gene": snp["gene"],
            "rsid": snp["rsid"],
            "chromosome": snp["chromosome"],
            "position": position,
            "status": STATUS_INFERRED_HOM_REF,
            "user_genotype": genotype_key,
            "display_genotype": _display_genotype(genotype_key, snp),
            "vcf_genotype": f"{snp['ref_allele']}/{snp['ref_allele']} (推定)",
            "genotype_class": HOM_REF,
            "classification": _classification(effect),
            "allele_orientation": None,
            "alt_requires_homozygous": bool(snp.get("alt_requires_homozygous")),
            "effect_applies": effect.get("effect_applies", True),
            "genotype_source": "INFERRED_VARIANT_ONLY_CALLSET",
            "phenotype_conclusion": effect["phenotype"],
            "interpretation": effect.get("interpretation", effect["phenotype"]),
            "training_impact": effect["training_impact"],
            "recommended_actions": list(effect.get("recommendations") or []),
            "population_reference": self._population_reference(snp),
            "confidence_score": confidence,
            "data_quality": quality,
            "evidence": {
                "strength": snp.get("evidence_strength"),
                "relevant_studies": snp.get("references", []),
            },
            "category": snp.get("category", "other"),
            "injury_alert": False,
            "notes": [
                "该位点在变异型（variant-only）VCF 中无记录，按纯合参考处理；"
                "若原始数据为 gVCF/全位点，请改用 not_called 语义"
            ],
        }

    def _unresolved_result(
        self,
        snp: Dict,
        status: str,
        message: str,
        position: Optional[int] = None,
        record: Optional[VariantRecord] = None,
        call=None,
        orientation=None,
    ) -> Dict:
        quality = {
            "quality_score": 0.0,
            "genotype_quality": record.gq if record is not None else None,
            "filter_status": record.filter if record is not None else None,
            "depth": record.dp if record is not None else None,
            "source": "not_resolved",
        }
        return {
            "gene": snp["gene"],
            "rsid": snp["rsid"],
            "chromosome": snp["chromosome"],
            "position": position if position is not None else snp.get("position_grch38", 0),
            "status": status,
            "user_genotype": None,
            "display_genotype": None,
            "vcf_genotype": _vcf_genotype(call, record) if call is not None else None,
            "genotype_class": call.genotype_class if call is not None else None,
            "classification": CLASSIFICATION_NOT_TESTED,
            "allele_orientation": orientation.to_dict() if orientation is not None else None,
            "alt_requires_homozygous": bool(snp.get("alt_requires_homozygous")),
            "effect_applies": False,
            "genotype_source": None,
            "phenotype_conclusion": "该位点未检出" if status == STATUS_NOT_CALLED else "无法提供解读",
            "interpretation": message,
            "training_impact": None,
            "recommended_actions": [],
            "population_reference": self._population_reference(snp),
            "confidence_score": 0.0,
            "data_quality": quality,
            "evidence": {
                "strength": snp.get("evidence_strength"),
                "relevant_studies": snp.get("references", []),
            },
            "category": snp.get("category", "other"),
            "injury_alert": False,
            "notes": [message],
        }

    @staticmethod
    def _population_reference(snp: Dict) -> Dict:
        """Report only the population data the panel actually carries.

        The previous implementation hard-coded "1000 Genomes East Asian, 504
        samples, is_estimated: False" while the panel's frequency field was
        empty, i.e. the report stated a reference it did not have.
        """
        frequencies = snp.get("population_frequency_east_asian") or {}
        if frequencies:
            return {
                "allele_frequency": frequencies,
                "database": "panel:population_frequency_east_asian",
                "sample_count": snp.get("population_sample_count"),
                "is_estimated": False,
            }
        return {
            "allele_frequency": None,
            "database": None,
            "sample_count": None,
            "is_estimated": None,
            "note": "面板未提供东亚人群频率数据",
        }

    # ------------------------------------------------------------ quality

    def _assess_record_quality(
        self, record: VariantRecord, call, genotype_key: str, snp: Dict
    ) -> Dict:
        gq = record.gq
        filter_status = record.filter or "PASS"

        if gq is None:
            quality_score = 0.5  # Unknown quality
        elif gq >= 30:
            quality_score = 1.0
        elif gq >= 20:
            quality_score = 0.8
        elif gq >= 10:
            quality_score = 0.6
        else:
            quality_score = 0.3

        if filter_status not in ("PASS", "."):
            quality_score *= 0.7

        # Partial/missing calls and haploid calls carry less certainty.
        if call.genotype_class in (PARTIAL_MISSING, MISSING):
            quality_score *= 0.5
        elif call.genotype_class == HAPLOID:
            quality_score *= 0.8

        return {
            "quality_score": round(quality_score, 3),
            "genotype_quality": gq,
            "filter_status": filter_status,
            "depth": record.dp,
            "source": "VCF_genotyping",
        }

    def _calculate_confidence(self, data_quality: Dict, evidence_strength: str) -> float:
        """Combine data quality with literature evidence strength."""
        quality_score = data_quality["quality_score"]
        evidence_weights = {"强": 1.0, "strong": 1.0, "中等": 0.85, "medium": 0.85, "较弱": 0.7, "weak": 0.7}
        evidence_weight = evidence_weights.get(evidence_strength, 0.7)
        return round(quality_score * 0.6 + evidence_weight * 0.4, 2)

    def _calculate_coverage(self, results: List[Dict]) -> Dict:
        """Coverage statistics; inferred reference calls are *resolved* calls."""
        total = len(results)
        detected = sum(1 for r in results if r["status"] == STATUS_DETECTED)
        inferred = sum(1 for r in results if r["status"] == STATUS_INFERRED_HOM_REF)
        mismatched = sum(1 for r in results if r["status"] == STATUS_PANEL_MISMATCH)
        not_called = sum(1 for r in results if r["status"] == STATUS_NOT_CALLED)
        errors = sum(1 for r in results if r["status"] == STATUS_ERROR)
        high_quality = sum(
            1
            for r in results
            if r["status"] == STATUS_DETECTED and r["confidence_score"] >= 0.8
        )
        resolved = detected + inferred

        return {
            "total_snps": total,
            "detected_snps": detected,
            "inferred_hom_ref_snps": inferred,
            "resolved_snps": resolved,
            "panel_mismatch_snps": mismatched,
            "not_called_snps": not_called,
            "error_snps": errors,
            "high_quality_snps": high_quality,
            "coverage_rate": resolved / total if total else 0.0,
            "quality_rate": high_quality / total if total else 0.0,
        }

    def generate_training_recommendations(self, analysis_results: Dict) -> Dict:
        """Aggregate the resolved findings into training recommendations."""
        snp_results = analysis_results["snp_results"]

        category_traits: Dict[str, List[Dict]] = {}
        injury_alerts: List[Dict] = []

        for result in snp_results:
            if result["status"] not in (STATUS_DETECTED, STATUS_INFERRED_HOM_REF):
                continue
            if not result.get("effect_applies", True):
                # (Hom) allele carried heterozygously: the ALT effect does not
                # apply, so it must not drive a training recommendation either.
                continue

            category = result.get("category", "other")
            category_traits.setdefault(category, []).append(
                {
                    "gene": result["gene"],
                    "phenotype": result["phenotype_conclusion"],
                    "impact": result["training_impact"],
                    "recommendations": result["recommended_actions"],
                    "confidence": result["confidence_score"],
                }
            )

            if result.get("injury_alert") and result["confidence_score"] >= 0.7:
                injury_alerts.append(
                    {
                        "gene": result["gene"],
                        "genotype": result["user_genotype"],
                        "risk": result["training_impact"],
                    }
                )

        return {
            "category_traits": category_traits,
            "injury_alerts": injury_alerts,
            "overall_profile": self._generate_profile_summary(category_traits),
        }

    def _generate_profile_summary(self, category_traits: Dict) -> Dict:
        """Generate the overall athletic profile summary."""
        profile = {"strengths": [], "considerations": [], "training_focus": []}

        for trait in category_traits.get("power", []):
            if any(token in trait["phenotype"] for token in ("快肌", "爆发")):
                profile["strengths"].append("爆发力与力量")
                profile["training_focus"].append("力量训练与爆发力训练")
                break

        for trait in category_traits.get("endurance", []):
            if "耐力" in trait["phenotype"]:
                profile["strengths"].append("有氧耐力")
                profile["training_focus"].append("耐力训练与有氧运动")
                break

        for trait in category_traits.get("recovery", []):
            if any(token in trait["phenotype"] for token in ("敏感", "较强")):
                profile["considerations"].append("恢复能力需特别关注")
                profile["training_focus"].append("充分的恢复时间与营养补充")
                break

        return profile


def _primary_alt(record: VariantRecord) -> Optional[str]:
    """The ALT allele this sample actually carries (single-ALT records)."""
    if not record.alt_alleles:
        return None
    if len(record.alt_alleles) == 1:
        return record.alt_alleles[0]
    call = record.call()
    for index in call.distinct_indices:
        if index and index <= len(record.alt_alleles):
            return record.alt_alleles[index - 1]
    return record.alt_alleles[0]


def _vcf_genotype(call, record: Optional[VariantRecord]) -> Optional[str]:
    """The genotype as it appears in the VCF, e.g. ``G/G`` (hg38 plus strand)."""
    if call is None or record is None:
        return None
    alleles = resolve_alleles(call.allele_indices, record.ref, record.alt_alleles)
    if alleles is None:
        return None
    return "/".join(allele if allele is not None else "." for allele in alleles)


def _display_genotype(genotype_key: Optional[str], snp: Dict) -> Optional[str]:
    """``TT`` -> ``T/T`` for display."""
    if not genotype_key or len(genotype_key) != 2:
        return genotype_key
    return f"{genotype_key[0]}/{genotype_key[1]}"


def _classification(effect: Dict) -> str:
    """Read the panel's per-genotype 结论倾向 (``risk``/``caution``/``neutral``/``advantage``).

    The panel is the only authority for this value: `genes.html` groups the locus
    cards by category and then colours each card from this field, so recomputing
    it on the frontend (keyword matching, or the 0-5 favourability used by the
    radar) would let the card's colour disagree with its own text.

    Missing values fall back to ``neutral`` rather than raising: the surface that
    guards curation quality is :meth:`gene_panel.GenePanel.problems`, which every
    panel-touching test asserts is empty, and a report must never be lost over a
    presentation field.
    """
    value = (effect or {}).get("classification")
    return value if value in ("risk", "caution", "neutral", "advantage") else "neutral"


def _gt_for_key(genotype_key: str, snp: Dict) -> str:
    """Rebuild a GT-like string for an INFO-inferred genotype key."""
    ref = snp["ref_allele"]
    alt = snp["alt_allele"]
    first, second = genotype_key[0], genotype_key[1]
    index = {ref: "0", alt: "1"}
    return f"{index.get(first, '0')}/{index.get(second, '0')}"


def create_analysis_report(analysis_results: Dict, recommendations: Dict, user_info: Dict) -> Dict:
    """Create the comprehensive analysis report."""
    return {
        "report_id": None,
        "user_id": user_info.get("user_id"),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "panel_version": analysis_results.get("panel_version", "unknown"),
        "reference_genome": user_info.get("reference_genome") or analysis_results.get("reference_genome"),
        "callset_kind": analysis_results.get("callset_kind"),
        "summary": {
            "total_snps_analyzed": analysis_results["overall_coverage"]["total_snps"],
            "snps_detected": analysis_results["overall_coverage"]["detected_snps"],
            "snps_inferred_hom_ref": analysis_results["overall_coverage"]["inferred_hom_ref_snps"],
            "high_quality_snps": analysis_results["overall_coverage"]["high_quality_snps"],
            "coverage_rate": analysis_results["overall_coverage"]["coverage_rate"],
            "quality_rate": analysis_results["overall_coverage"]["quality_rate"],
        },
        "snp_results": analysis_results["snp_results"],
        "category_summary": analysis_results["category_summary"],
        "training_recommendations": recommendations,
        "limitations": [
            "基因分析结果受限于当前科学证据水平",
            "表型受多基因和环境因素共同影响",
            "个体差异较大，结果仅供参考",
            "不能替代专业医学诊断",
            "需结合实际训练反馈调整",
            "变异型 VCF 中未出现的位点按纯合参考推定，非直接观测结果",
        ],
    }
