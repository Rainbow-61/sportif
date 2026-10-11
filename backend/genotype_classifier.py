"""Genotype classification for VCF records.

This module is the single implementation of the rules documented in
``genes.md`` ("VCF 基因型判定规则说明"):

* §4   GT is the first FORMAT sub-field, ``A/B`` (unphased) or ``A|B`` (phased).
* §4.1 the membership table for HOM_REF / HET / HOM_ALT / MISSING / PARTIAL_MISSING.
* §4.2 the normative pseudo code (de-duplicate the alleles before deciding).
* §5   fall back to INFO AC/AN when the record has no GT.
* §6   multi-ALT sites: the allele index points at any ALT.
* §7   edge cases: ``*``, symbolic ALTs, polyploid and haploid genotypes.

The classifier deliberately never looks at the gene panel: it only turns a raw
GT string plus the record's own REF/ALT into a class and a list of allele
strings.  Deciding whether those alleles are *compatible with the panel* is the
job of :mod:`allele_orientation`.
"""

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

# Genotype classes (genes.md §8 `genotype_class`).
HOM_REF = "HOM_REF"
HET = "HET"
HOM_ALT = "HOM_ALT"
MISSING = "MISSING"
PARTIAL_MISSING = "PARTIAL_MISSING"
HAPLOID = "HAPLOID"

# `source` (genes.md §8): where the call came from.
SOURCE_GT = "GT"
SOURCE_INFO_INFERRED = "INFO_INFERRED"

#: The single-character missing value used inside a GT field.
MISSING_ALLELE = "."

_MISSING_TOKENS = ("", ".")


@dataclass(frozen=True)
class GenotypeCall:
    """Result of classifying one raw GT string.

    Attributes:
        gt_raw: the GT string exactly as it appeared in the VCF (``None`` if the
            record carried no GT at all).
        genotype_class: one of the module level class constants.
        allele_indices: allele indices in GT order; ``None`` marks a missing
            allele.  Empty for a record without a GT field.
        ploidy: number of alleles observed (``0`` when GT was absent).
        phased: True when the GT used ``|``.
        source: ``GT`` or ``INFO_INFERRED``.
        notes: human readable remarks (e.g. why a partial call was made).
    """

    gt_raw: Optional[str]
    genotype_class: str
    allele_indices: Tuple[Optional[int], ...] = ()
    ploidy: int = 0
    phased: bool = False
    source: str = SOURCE_GT
    notes: Tuple[str, ...] = ()

    @property
    def is_determinate(self) -> bool:
        """True when a genotype class could be decided from the alleles."""
        return self.genotype_class in (HOM_REF, HET, HOM_ALT, HAPLOID)

    @property
    def is_hom(self) -> bool:
        """genes.md §8: ``is_hom`` covers HOM_REF *and* HOM_ALT."""
        return self.genotype_class in (HOM_REF, HOM_ALT)

    @property
    def is_het(self) -> bool:
        return self.genotype_class == HET

    @property
    def is_missing(self) -> bool:
        return self.genotype_class == MISSING

    @property
    def is_partial_missing(self) -> bool:
        return self.genotype_class == PARTIAL_MISSING

    @property
    def carries_variant(self) -> bool:
        """True when at least one non-reference allele index is present."""
        return any(index not in (None, 0) for index in self.allele_indices)

    @property
    def distinct_indices(self) -> Tuple[int, ...]:
        """De-duplicated, order preserving allele indices (missing dropped)."""
        seen: List[int] = []
        for index in self.allele_indices:
            if index is None:
                continue
            if index not in seen:
                seen.append(index)
        return tuple(seen)

    def to_dict(self) -> Dict:
        """JSON-serialisable view (genes.md §8 output contract)."""
        return {
            "gt_raw": self.gt_raw,
            "genotype_class": self.genotype_class,
            "allele_indices": list(self.allele_indices),
            "ploidy": self.ploidy,
            "phased": self.phased,
            "source": self.source,
            "is_hom": self.is_hom,
            "is_het": self.is_het,
            "notes": list(self.notes),
        }


def split_gt(gt_raw: Optional[str]) -> Tuple[List[str], bool]:
    """Split a GT string into allele tokens (genes.md §4).

    ``/`` means unphased, ``|`` means phased; both are accepted and treated the
    same way for classification.  A GT that mixes both separators is treated as
    unphased.
    """
    if gt_raw is None:
        return [], False

    text = gt_raw.strip()
    if text == "":
        return [], False

    phased = "|" in text and "/" not in text
    return text.replace("|", "/").split("/"), phased


def classify_genotype(gt_raw: Optional[str]) -> GenotypeCall:
    """Classify a raw GT string following genes.md §4.2 and §7.

    Args:
        gt_raw: e.g. ``"0/1"``, ``"1|1"``, ``"1/2"``, ``"./."``, ``"0/."``, ``"1"``.

    Returns:
        A :class:`GenotypeCall`.  Unparseable GT tokens are treated as missing
        alleles and reported through ``notes`` so a caller can never mistake a
        broken record for a confident call.
    """
    tokens, phased = split_gt(gt_raw)

    if not tokens:
        return GenotypeCall(
            gt_raw=gt_raw,
            genotype_class=MISSING,
            allele_indices=(),
            ploidy=0,
            phased=False,
            notes=("GT 字段缺失",),
        )

    indices: List[Optional[int]] = []
    notes: List[str] = []
    for token in tokens:
        token = token.strip()
        if token in _MISSING_TOKENS:
            indices.append(None)
            continue
        try:
            indices.append(int(token))
        except ValueError:
            indices.append(None)
            notes.append(f"无法解析的等位基因编号: {token!r}")

    ploidy = len(indices)
    missing_count = sum(1 for index in indices if index is None)

    # genes.md §4.1: `./.` (or `.|.`) is MISSING, a partially missing call such
    # as `./1` or `0/.` is PARTIAL_MISSING - never a heterozygous call.
    if missing_count == ploidy:
        return GenotypeCall(
            gt_raw=gt_raw,
            genotype_class=MISSING,
            allele_indices=tuple(indices),
            ploidy=ploidy,
            phased=phased,
            notes=tuple(notes),
        )
    if missing_count:
        return GenotypeCall(
            gt_raw=gt_raw,
            genotype_class=PARTIAL_MISSING,
            allele_indices=tuple(indices),
            ploidy=ploidy,
            phased=phased,
            notes=tuple(notes + ["部分等位基因缺失", ]),
        )

    # genes.md §7: a single allele has no hom/het distinction.
    if ploidy == 1:
        return GenotypeCall(
            gt_raw=gt_raw,
            genotype_class=HAPLOID,
            allele_indices=tuple(indices),
            ploidy=ploidy,
            phased=phased,
            notes=tuple(notes),
        )

    distinct = tuple(dict.fromkeys(indices))
    if distinct == (0,):
        genotype_class = HOM_REF
    elif len(distinct) == 1:
        genotype_class = HOM_ALT
    else:
        # Includes compound heterozygous calls such as `1/2`.
        genotype_class = HET

    return GenotypeCall(
        gt_raw=gt_raw,
        genotype_class=genotype_class,
        allele_indices=tuple(indices),
        ploidy=ploidy,
        phased=phased,
        notes=tuple(notes),
    )


def resolve_alleles(
    allele_indices: Sequence[Optional[int]],
    ref: str,
    alt_alleles: Sequence[str],
) -> Optional[List[Optional[str]]]:
    """Map allele indices onto the record's own REF/ALT strings (genes.md §6).

    Returns ``None`` when an index points outside the record's allele table,
    which means the GT cannot be trusted.
    """
    table = [ref] + list(alt_alleles)
    resolved: List[Optional[str]] = []
    for index in allele_indices:
        if index is None:
            resolved.append(None)
            continue
        if index < 0 or index >= len(table):
            return None
        resolved.append(table[index])
    return resolved


def infer_from_info(
    ac: Optional[Sequence[int]],
    an: Optional[int],
) -> Optional[Tuple[str, Tuple[str, ...]]]:
    """Infer a genotype class from INFO AC/AN (genes.md §5).

    Only valid for a diploid single sample where AC counts the ALT copies of
    that one sample.  Returns ``(genotype_class, notes)`` or ``None`` when the
    INFO fields cannot support an inference.
    """
    if an is None or an <= 0:
        return None
    if ac is None:
        return None

    counts = [int(value) for value in ac if value is not None]
    if not counts:
        return None

    total = sum(counts)
    notes = [
        f"由 INFO AC={counts}/AN={an} 推断（假定该 INFO 描述单样本等位基因计数）",
        "INFO 推断不区分复合杂合与单杂合",
    ]

    if total == 0:
        return HOM_REF, ("由 INFO AC=0 推断为纯合参考",)
    if total > an:
        return None
    if total == an:
        non_zero = [value for value in counts if value > 0]
        if len(non_zero) > 1:
            # All copies are ALT but spread over several ALT alleles: 1/2.
            return HET, tuple(notes)
        return HOM_ALT, tuple(notes)
    return HET, tuple(notes)


# Standard nucleotide complement, used to recognise a panel written on the
# opposite (transcript) strand.  Non-nucleotide alleles such as I/D or a
# symbolic ALT map to themselves.
COMPLEMENT: Dict[str, str] = {
    "A": "T",
    "T": "A",
    "C": "G",
    "G": "C",
    "N": "N",
    "a": "t",
    "t": "a",
    "c": "g",
    "g": "c",
    "n": "n",
}


def complement_allele(allele: Optional[str]) -> Optional[str]:
    """Return the complement of a single allele (unknown alleles unchanged)."""
    if allele is None:
        return None
    if len(allele) == 1:
        return COMPLEMENT.get(allele, allele)
    return allele


def is_nucleotide(allele: Optional[str]) -> bool:
    """True when the allele is a plain A/C/G/T/N base."""
    return bool(allele) and len(allele) == 1 and allele.upper() in "ACGTN"


def sort_genotype(allele_a: str, allele_b: str) -> str:
    """Build the canonical two-allele key used by the gene panel.

    Indels (the ACE I/D polymorphism) keep their GT order because sorting
    ``D``/``I`` would silently turn ``ID`` into ``DI``, a key the panel does not
    define.
    """
    if allele_a in ("I", "D") or allele_b in ("I", "D"):
        return allele_a + allele_b
    return "".join(sorted([allele_a, allele_b]))


@dataclass
class AlleleOrientation:
    """How the gene panel's alleles relate to the VCF record's REF/ALT."""

    orientation: str
    panel_ref: str
    panel_alt: str
    vcf_ref: str
    vcf_alt: Optional[str]
    notes: Tuple[str, ...] = field(default_factory=tuple)

    @property
    def is_compatible(self) -> bool:
        return self.orientation != ORIENTATION_MISMATCH

    def translate(self, vcf_allele: Optional[str]) -> Optional[str]:
        """Translate a VCF allele into the panel's allele alphabet."""
        if vcf_allele is None:
            return None
        if self.orientation == ORIENTATION_REVERSE:
            return complement_allele(vcf_allele)
        return vcf_allele

    def to_dict(self) -> Dict:
        return {
            "orientation": self.orientation,
            "panel_ref": self.panel_ref,
            "panel_alt": self.panel_alt,
            "vcf_ref": self.vcf_ref,
            "vcf_alt": self.vcf_alt,
            "compatible": self.is_compatible,
            "notes": list(self.notes),
        }


ORIENTATION_FORWARD = "forward"
ORIENTATION_SWAPPED = "swapped"
ORIENTATION_REVERSE = "reverse_complement"
ORIENTATION_MISMATCH = "mismatch"
ORIENTATION_ID_POLYMORPHISM = "id_polymorphism"


def resolve_orientation(
    panel_ref: str,
    panel_alt: str,
    vcf_ref: str,
    vcf_alt: Optional[str],
) -> AlleleOrientation:
    """Decide whether panel and VCF describe the same variant.

    The gene panel was curated from the literature and mixes strands: some
    entries use the transcript-strand letters (``A/G`` where GRCh38 says
    ``T/C``), others simply label the non-reference allele as "ref".  This
    function recognises the three compatible relations and refuses everything
    else, so a genuinely wrong panel row can no longer be interpreted silently.

    Args:
        panel_ref: panel ``ref_allele``.
        panel_alt: panel ``alt_allele``.
        vcf_ref: the record's REF.
        vcf_alt: the record's ALT for the called allele (``None`` for a
            reference-only call).
    """
    if panel_ref in ("I", "D") or panel_alt in ("I", "D"):
        return AlleleOrientation(
            orientation=ORIENTATION_ID_POLYMORPHISM,
            panel_ref=panel_ref,
            panel_alt=panel_alt,
            vcf_ref=vcf_ref,
            vcf_alt=vcf_alt,
            notes=("面板使用 I/D 插入缺失记法，跳过 REF/ALT 一致性校验",),
        )

    if vcf_alt is None:
        # No ALT allele in the record: only the REF can be compared.
        if panel_ref == vcf_ref:
            return AlleleOrientation(
                orientation=ORIENTATION_FORWARD,
                panel_ref=panel_ref,
                panel_alt=panel_alt,
                vcf_ref=vcf_ref,
                vcf_alt=vcf_alt,
            )
        if complement_allele(panel_ref) == vcf_ref:
            return AlleleOrientation(
                orientation=ORIENTATION_REVERSE,
                panel_ref=panel_ref,
                panel_alt=panel_alt,
                vcf_ref=vcf_ref,
                vcf_alt=vcf_alt,
                notes=("面板 REF 为 VCF REF 的互补碱基（反向链）",),
            )
        return AlleleOrientation(
            orientation=ORIENTATION_MISMATCH,
            panel_ref=panel_ref,
            panel_alt=panel_alt,
            vcf_ref=vcf_ref,
            vcf_alt=vcf_alt,
            notes=(f"面板 REF={panel_ref} 与 VCF REF={vcf_ref} 不一致",),
        )

    panel_set = {panel_ref, panel_alt}
    vcf_set = {vcf_ref, vcf_alt}
    complement_set = {complement_allele(vcf_ref), complement_allele(vcf_alt)}

    if panel_set == vcf_set:
        if panel_ref == vcf_ref:
            return AlleleOrientation(
                orientation=ORIENTATION_FORWARD,
                panel_ref=panel_ref,
                panel_alt=panel_alt,
                vcf_ref=vcf_ref,
                vcf_alt=vcf_alt,
            )
        return AlleleOrientation(
            orientation=ORIENTATION_SWAPPED,
            panel_ref=panel_ref,
            panel_alt=panel_alt,
            vcf_ref=vcf_ref,
            vcf_alt=vcf_alt,
            notes=("面板 REF/ALT 与 VCF 互换（面板把非参考等位基因写作 REF）",),
        )

    if panel_set == complement_set:
        return AlleleOrientation(
            orientation=ORIENTATION_REVERSE,
            panel_ref=panel_ref,
            panel_alt=panel_alt,
            vcf_ref=vcf_ref,
            vcf_alt=vcf_alt,
            notes=("面板等位基因为 VCF 的反向互补链（转录本链记法）",),
        )

    return AlleleOrientation(
        orientation=ORIENTATION_MISMATCH,
        panel_ref=panel_ref,
        panel_alt=panel_alt,
        vcf_ref=vcf_ref,
        vcf_alt=vcf_alt,
        notes=(
            f"面板等位基因 {panel_ref}/{panel_alt} 与 VCF {vcf_ref}/{vcf_alt} 不一致",
        ),
    )


def genotype_key_from_alleles(alleles: Sequence[Optional[str]]) -> Optional[str]:
    """Build the panel lookup key from resolved alleles.

    Only diploid two-allele calls produce a key; haploid, missing and polyploid
    calls return ``None`` because the panel only defines diploid genotypes.
    """
    if len(alleles) != 2:
        return None
    first, second = alleles
    if first is None or second is None:
        return None
    return sort_genotype(first, second)


def genotype_key_from_call(
    call: GenotypeCall,
    vcf_ref: str,
    vcf_alt_alleles: Sequence[str],
    orientation: Optional[AlleleOrientation] = None,
) -> Optional[str]:
    """Convenience wrapper: classify -> resolve alleles -> panel key."""
    resolved = resolve_alleles(call.allele_indices, vcf_ref, vcf_alt_alleles)
    if resolved is None:
        return None
    if orientation is not None:
        resolved = [orientation.translate(allele) for allele in resolved]
    return genotype_key_from_alleles(resolved)
