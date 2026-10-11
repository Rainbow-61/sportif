"""VCF parsing and target-position lookup.

Design notes
------------
A whole-genome call set such as ``HG00759.hard-filtered.vcf.gz`` holds ~5.1
million records spread over every chromosome, so "parse the file and then search
the parsed list" cannot work: keeping every record in memory costs gigabytes and
a 1000-record preview finds nothing (all of those records are on ``chr1`` within
the first megabase).

The parser therefore separates two concerns:

* :meth:`VCFParser.parse_header` - cheap header/metadata pass.
* :meth:`VCFParser.scan_positions` - **one** streaming pass that keeps only the
  records sitting on positions the caller asked for.  Memory stays proportional
  to the number of target positions, not to the file size.

The parser is input-agnostic: a path, a decompressed temp file or any object with
``read()`` (for example a decrypting stream) all work, and gzip is detected from
the magic bytes rather than from the file name.

``parse()`` is kept for backwards compatibility but is explicitly a *preview*
helper; analysis code must use :meth:`scan_positions`.
"""

from __future__ import annotations

import contextlib
import gzip
import hashlib
import io
import os
import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, Iterator, List, Optional, Sequence, Set, Tuple

from gene_panel import normalize_chromosome
from genotype_classifier import classify_genotype, resolve_orientation

#: Chromosomes the legacy preview accepts (kept for backwards compatibility).
VALID_CHROMOSOMES = [str(index) for index in range(1, 23)] + ["X", "Y", "MT"]

#: Gzip magic bytes (the format is detected from content, not from the file name).
GZIP_MAGIC = b"\x1f\x8b"

# GRCh38 / GRCh37 chromosome lengths, used to identify the build from ##contig
# lines when no explicit `##reference=` header is present.
GRCH38_CONTIG_LENGTHS = {
    "1": 248956422,
    "2": 242193529,
    "3": 198295559,
    "7": 159345973,
    "11": 135086622,
    "17": 83257441,
    "X": 156040895,
    "Y": 57227415,
    "MT": 16569,
}
GRCH37_CONTIG_LENGTHS = {
    "1": 249250621,
    "2": 243199373,
    "3": 198022430,
    "7": 159138663,
    "11": 135006516,
    "17": 81195210,
    "X": 155270560,
    "Y": 59373566,
    "MT": 16569,
}


@dataclass
class VariantRecord:
    """One parsed VCF data line (single sample)."""

    chrom: str
    chrom_raw: str
    pos: int
    rsid: Optional[str]
    ref: str
    alt_field: str
    alt_alleles: List[str]
    qual: Optional[float]
    filter: str
    info_raw: str
    info: Dict[str, str]
    format_fields: List[str]
    sample_name: Optional[str]
    sample_data: List[str]
    gt_raw: Optional[str]
    gq: Optional[int]
    dp: Optional[int]
    ac: Optional[List[int]]
    an: Optional[int]
    af: Optional[List[float]]
    line_number: int
    legacy: Dict = field(default_factory=dict, repr=False)

    @property
    def has_genotype(self) -> bool:
        return self.gt_raw is not None

    def call(self):
        """Return the genes.md genotype classification for this record."""
        return classify_genotype(self.gt_raw)

    def to_legacy_dict(self) -> Dict:
        """The dict shape callers used before the streaming rewrite."""
        if self.legacy:
            return self.legacy

        quals: List[Optional[str]] = [self.ref] + list(self.alt_alleles)
        self.legacy = {
            # Legacy keys.
            "chrom": self.chrom,
            "pos": self.pos,
            "rsid": self.rsid,
            "ref": self.ref,
            "alt": self.alt_field,
            "qual": self.qual,
            "filter": self.filter,
            "info": self.info_raw,
            "genotype": self.gt_raw,
            "genotype_quality": self.gq,
            # Added by the streaming rewrite.
            "chrom_raw": self.chrom_raw,
            "alt_alleles": list(self.alt_alleles),
            "alleles": quals,
            "format": list(self.format_fields),
            "sample_name": self.sample_name,
            "depth": self.dp,
            "ac": self.ac,
            "an": self.an,
            "af": self.af,
            "info_fields": dict(self.info),
            "line_number": self.line_number,
        }
        return self.legacy


@dataclass
class VCFIndex:
    """Result of a single target-position pass over a VCF."""

    records: Dict[Tuple[str, int], VariantRecord]
    total_records: int
    chromosomes: List[str]
    reference_genome: Optional[str]
    sample_name: Optional[str]
    callset_kind: str  # 'variant_only' | 'all_sites' | 'sites_only'

    @property
    def is_variant_only(self) -> bool:
        """True when the call set omits homozygous-reference sites."""
        return self.callset_kind == "variant_only"

    def get(self, chrom: str, pos: int) -> Optional[VariantRecord]:
        return self.records.get((normalize_chromosome(chrom), int(pos)))

    def found_positions(self) -> Set[Tuple[str, int]]:
        return set(self.records.keys())


class _PrefixStream(io.RawIOBase):
    """Replay a few already-read bytes in front of an underlying stream."""

    def __init__(self, prefix: bytes, stream):
        self._prefix = prefix
        self._stream = stream
        self._offset = 0

    def readable(self) -> bool:  # pragma: no cover - trivial
        return True

    def seekable(self) -> bool:
        return False

    def _read_prefix(self, size: int) -> bytes:
        if self._offset >= len(self._prefix):
            return b""
        chunk = self._prefix[self._offset:self._offset + size]
        self._offset += len(chunk)
        return chunk

    def read(self, size: int = -1) -> bytes:
        if size is None or size < 0:
            head = self._read_prefix(len(self._prefix))
            return head + self._stream.read()
        head = self._read_prefix(size)
        if len(head) >= size:
            return head
        return head + self._stream.read(size - len(head))

    def readinto(self, buffer) -> int:  # pragma: no cover - used by gzip
        data = self.read(len(buffer))
        buffer[: len(data)] = data
        return len(data)

    def readline(self, size: int = -1) -> bytes:
        if self._offset < len(self._prefix):
            remaining = self._prefix[self._offset:]
            newline = remaining.find(b"\n")
            if newline >= 0:
                line = remaining[: newline + 1]
                self._offset += len(line)
                return line
            self._offset = len(self._prefix)
            tail = self._stream.readline() if size < 0 else self._stream.readline(
                max(size - len(remaining), 0)
            )
            return remaining + tail
        return self._stream.readline() if size < 0 else self._stream.readline(size)

    def __iter__(self):
        return self

    def __next__(self):
        line = self.readline()
        if not line:
            raise StopIteration
        return line


@contextlib.contextmanager
def open_vcf_binary(source):
    """Yield a binary, newline-iterable view of ``source``.

    ``source`` may be a filesystem path or any object exposing ``read()``.
    gzip is detected from the content, not from the file name.
    """
    close_underlying = False
    if isinstance(source, (str, os.PathLike)):
        stream = open(source, "rb")
        close_underlying = True
    elif callable(source):
        # A factory: callers pass one when the underlying stream is not
        # seekable (e.g. a decrypting reader), so every pass starts at byte 0.
        stream = source()
        close_underlying = True
    elif hasattr(source, "read"):
        stream = source
    else:
        raise TypeError(f"无法读取的 VCF 输入: {type(source)!r}")

    prefix = b""
    try:
        prefix = stream.read(2) or b""
    except Exception:  # pragma: no cover - defensive
        prefix = b""

    wrapped = _PrefixStream(prefix, stream)
    if prefix == GZIP_MAGIC:
        gzip_stream = gzip.GzipFile(fileobj=wrapped, mode="rb")
        try:
            yield gzip_stream
        finally:
            gzip_stream.close()
            wrapped.close()
            if close_underlying:
                stream.close()
    else:
        try:
            yield wrapped
        finally:
            wrapped.close()
            if close_underlying:
                stream.close()


class VCFParser:
    """Parse VCF files and look up genotypes at panel positions."""

    SUPPORTED_FORMATS = [".vcf", ".vcf.gz", ".gz"]

    def __init__(self, source):
        """
        Args:
            source: path to a ``.vcf`` / ``.vcf.gz`` file, or a readable binary
                stream (e.g. a decrypting stream).
        """
        self.source = source
        self.header_lines: List[str] = []
        self.samples: List[str] = []
        self.reference_genome: Optional[str] = None
        self.contig_info: Dict[str, str] = {}
        self.contig_lengths: Dict[str, int] = {}
        #: Preview records only - never use this for analysis.
        self.variants: List[Dict] = []
        self.preview_limit: Optional[int] = 1000
        self._header_parsed = False
        self._variant_count: Optional[int] = None
        self._chromosomes: Set[str] = set()
        self._callset_kind: Optional[str] = None
        self._index: Optional[VCFIndex] = None

    # ------------------------------------------------------------------ header

    def parse_header(self) -> Dict:
        """Read only the header block (cheap for huge files)."""
        self.header_lines = []
        self.samples = []
        self.contig_info = {}
        self.contig_lengths = {}
        explicit_reference: Optional[str] = None

        with open_vcf_binary(self.source) as stream:
            for raw_line in stream:
                line = raw_line.decode("utf-8", "replace").rstrip("\n")
                if line.startswith("##"):
                    self.header_lines.append(line)
                    explicit_reference = self._parse_header_line(line) or explicit_reference
                elif line.startswith("#CHROM"):
                    columns = line.split("\t")
                    if len(columns) > 9:
                        self.samples = [name.strip() for name in columns[9:]]
                    break
                elif line.strip() == "":
                    continue
                else:
                    break

        self.reference_genome = explicit_reference or self._detect_reference_genome()
        self._header_parsed = True
        return {
            "reference_genome": self.reference_genome,
            "sample_count": len(self.samples),
            "samples": self.samples,
            "header_lines": len(self.header_lines),
            "contigs": len(self.contig_info),
        }

    def _parse_header_line(self, line: str) -> Optional[str]:
        """Extract contig info and any explicitly declared reference build."""
        if line.startswith("##contig="):
            contig_id = re.search(r"ID=([^,>]+)", line)
            if contig_id:
                raw_id = contig_id.group(1)
                self.contig_info[raw_id] = line
                length = re.search(r"length=(\d+)", line)
                if length:
                    self.contig_lengths[normalize_chromosome(raw_id)] = int(length.group(1))

        lowered = line.lower()
        if line.startswith("##reference=") or line.startswith("##assembly="):
            if "grch38" in lowered or "hg38" in lowered:
                return "GRCh38"
            if "grch37" in lowered or "hg19" in lowered or "b37" in lowered:
                return "GRCh37"
        return None

    def _detect_reference_genome(self) -> Optional[str]:
        """Identify the build from ##contig lengths (more reliable than a name)."""
        if not self.contig_lengths:
            return None
        grch38_hits = 0
        grch37_hits = 0
        for chrom, length in self.contig_lengths.items():
            if GRCH38_CONTIG_LENGTHS.get(chrom) == length:
                grch38_hits += 1
            if GRCH37_CONTIG_LENGTHS.get(chrom) == length:
                grch37_hits += 1
        if grch38_hits and grch38_hits >= grch37_hits:
            return "GRCh38"
        if grch37_hits:
            return "GRCh37"
        return None

    # ------------------------------------------------------------------- scan

    @staticmethod
    def _chrom_byte_aliases(chrom: str) -> Set[bytes]:
        aliases = {chrom.encode(), b"chr" + chrom.encode()}
        if chrom == "MT":
            aliases |= {b"M", b"chrM", b"chrMT", b"MT"}
        return aliases

    def _build_target_map(
        self, targets: Iterable[Tuple[str, int]]
    ) -> Dict[bytes, Dict[bytes, List[Tuple[str, int]]]]:
        target_map: Dict[bytes, Dict[bytes, List[Tuple[str, int]]]] = {}
        for chrom, pos in targets:
            canonical = normalize_chromosome(chrom)
            position_key = str(int(pos)).encode()
            for alias in self._chrom_byte_aliases(canonical):
                target_map.setdefault(alias, {}).setdefault(position_key, []).append(
                    (canonical, int(pos))
                )
        return target_map

    def scan_positions(
        self,
        targets: Iterable[Tuple[str, int]],
        *,
        count_all_records: bool = True,
    ) -> VCFIndex:
        """Stream the whole file once and keep only ``targets``.

        Args:
            targets: iterable of ``(chromosome, position)`` in GRCh38 coordinates.
                ``chr`` prefixes and ``MT``/``M`` spellings are accepted.
            count_all_records: also count every data line and collect the set of
                chromosomes (needed for the upload report).

        Returns:
            A :class:`VCFIndex` with the matched records.
        """
        if not self._header_parsed:
            self.parse_header()

        target_map = self._build_target_map(targets)
        records: Dict[Tuple[str, int], VariantRecord] = {}
        chromosomes: Set[str] = set()
        total_records = 0
        saw_hom_ref = False
        line_number = 0

        with open_vcf_binary(self.source) as stream:
            for raw_line in stream:
                if raw_line[:1] == b"#":
                    continue
                line_number += 1
                if len(raw_line) < 4:
                    continue

                if count_all_records:
                    total_records += 1

                tab1 = raw_line.find(b"\t")
                if tab1 <= 0:
                    continue

                # Whole-file check (the first hit short-circuits): a variant-only
                # call set never writes 0/0, an all-sites/gVCF one does.
                if not saw_hom_ref and self.samples and self._line_is_hom_ref(raw_line):
                    saw_hom_ref = True

                positions = target_map.get(raw_line[:tab1])
                if positions is None:
                    if count_all_records:
                        chromosomes.add(normalize_chromosome(raw_line[:tab1].decode("ascii", "replace")))
                    continue

                if count_all_records:
                    chromosomes.add(normalize_chromosome(raw_line[:tab1].decode("ascii", "replace")))

                tab2 = raw_line.find(b"\t", tab1 + 1)
                if tab2 <= 0:
                    continue
                matched = positions.get(raw_line[tab1 + 1:tab2])
                if not matched:
                    continue

                record = self._parse_record(raw_line, line_number)
                if record is None:
                    continue
                for key in matched:
                    records[key] = record

        if not self.samples:
            callset_kind = "sites_only"
        elif saw_hom_ref:
            callset_kind = "all_sites"
        else:
            callset_kind = "variant_only"

        self._callset_kind = callset_kind
        self._chromosomes = chromosomes
        if count_all_records:
            self._variant_count = total_records

        index = VCFIndex(
            records=records,
            total_records=total_records,
            chromosomes=sorted(chromosomes),
            reference_genome=self.reference_genome,
            sample_name=self.samples[0] if self.samples else None,
            callset_kind=callset_kind,
        )
        self._index = index
        return index

    @staticmethod
    def _line_is_hom_ref(raw_line: bytes) -> bool:
        """True when this data line explicitly calls ``0/0``.

        Deliberately cheap: the scan runs over **every** record (a variant-only
        call set never writes ``0/0``, so the first hit settles the question, and
        a miss must be trustworthy).  Measured at ~0.4 s per 5 million records,
        versus ~2.9 s for a full field split - sampling only the first N lines
        used to miss ``0/0`` records that appear late and then mislabel the call
        set as variant-only.

        The GT value is located by looking for ``0/0``/``0|0`` preceded by a GT
        field separator (TAB when GT is the first FORMAT sub-field, ``:``
        otherwise).  No other VCF field uses a ``/``-separated pair, so this
        cannot match an AD/PL/INFO value.
        """
        for pattern in (b"0/0", b"0|0"):
            index = raw_line.find(pattern)
            while index != -1:
                if raw_line[index - 1:index] in (b"\t", b":"):
                    return True
                index = raw_line.find(pattern, index + 1)
        return False

    # ---------------------------------------------------------------- records

    def iter_records(self) -> Iterator[VariantRecord]:
        """Yield every data line as a :class:`VariantRecord` (streaming)."""
        if not self._header_parsed:
            self.parse_header()
        line_number = 0
        with open_vcf_binary(self.source) as stream:
            for raw_line in stream:
                if raw_line[:1] == b"#":
                    continue
                line_number += 1
                record = self._parse_record(raw_line, line_number)
                if record is not None:
                    yield record

    def _parse_record(self, raw_line: bytes, line_number: int) -> Optional[VariantRecord]:
        parts = raw_line.rstrip(b"\r\n").split(b"\t")
        if len(parts) < 8:
            return None

        chrom_raw = parts[0].decode("utf-8", "replace")
        chrom = normalize_chromosome(chrom_raw)
        try:
            pos = int(parts[1])
        except ValueError:
            return None

        rsid = parts[2].decode("utf-8", "replace")
        if rsid in (".", ""):
            rsid = None

        ref = parts[3].decode("utf-8", "replace")
        alt_field = parts[4].decode("utf-8", "replace")
        alt_alleles = [allele for allele in alt_field.split(",") if allele not in ("", ".")]

        qual: Optional[float]
        try:
            qual = float(parts[5])
        except ValueError:
            qual = None

        filter_status = parts[6].decode("utf-8", "replace")
        info_raw = parts[7].decode("utf-8", "replace")
        info = self._parse_info(info_raw)

        format_fields: List[str] = []
        sample_data: List[str] = []
        sample_name: Optional[str] = None
        gt_raw: Optional[str] = None
        gq: Optional[int] = None
        dp: Optional[int] = None

        if len(parts) >= 10:
            format_fields = parts[8].decode("utf-8", "replace").split(":")
            sample_data = parts[9].decode("utf-8", "replace").rstrip("\n").split(":")
            sample_name = self.samples[0] if self.samples else None
            if "GT" in format_fields:
                gt_index = format_fields.index("GT")
                if gt_index < len(sample_data):
                    gt_raw = sample_data[gt_index]
            if "GQ" in format_fields:
                gq_index = format_fields.index("GQ")
                if gq_index < len(sample_data):
                    try:
                        gq = int(sample_data[gq_index])
                    except ValueError:
                        gq = None
            if "DP" in format_fields:
                dp_index = format_fields.index("DP")
                if dp_index < len(sample_data):
                    try:
                        dp = int(sample_data[dp_index])
                    except ValueError:
                        dp = None

        record = VariantRecord(
            chrom=chrom,
            chrom_raw=chrom_raw,
            pos=pos,
            rsid=rsid,
            ref=ref,
            alt_field=alt_field,
            alt_alleles=alt_alleles,
            qual=qual,
            filter=filter_status,
            info_raw=info_raw,
            info=info,
            format_fields=format_fields,
            sample_name=sample_name,
            sample_data=sample_data,
            gt_raw=gt_raw,
            gq=gq,
            dp=dp,
            ac=_parse_int_list(info.get("AC")),
            an=_parse_int(info.get("AN")),
            af=_parse_float_list(info.get("AF")),
            line_number=line_number,
        )
        return record

    @staticmethod
    def _parse_info(info_raw: str) -> Dict[str, str]:
        info: Dict[str, str] = {}
        if not info_raw or info_raw == ".":
            return info
        for item in info_raw.split(";"):
            if not item:
                continue
            if "=" in item:
                key, value = item.split("=", 1)
                info[key] = value
            else:
                info[item] = "True"
        return info

    # ------------------------------------------------------- legacy/preview API

    def parse(
        self,
        preview_limit: Optional[int] = 1000,
        count_variants: bool = True,
    ) -> Dict:
        """Parse metadata and (optionally) a small preview window.

        .. warning::
            ``preview_limit`` exists for validation/quality display only.  The
            preview is *not* a lookup table - use :meth:`scan_positions` for
            analysis.  Leaving this limit in place is what made every real
            whole-genome upload report 0/29 panel sites.

        Returns:
            dict with ``file_hash``, ``reference_genome``, ``sample_count``,
            ``variant_count``, ``chromosomes``, ``header_lines``, ``samples``.
        """
        self.parse_header()

        self.variants = []
        self.preview_limit = preview_limit
        line_number = 0
        total_records = 0
        chromosomes: Set[str] = set()
        saw_hom_ref = False

        with open_vcf_binary(self.source) as stream:
            for raw_line in stream:
                if raw_line[:1] == b"#":
                    continue
                if len(raw_line) < 4:
                    continue
                line_number += 1
                total_records += 1

                if not saw_hom_ref and self.samples and self._line_is_hom_ref(raw_line):
                    saw_hom_ref = True

                parts = raw_line.rstrip(b"\r\n").split(b"\t")
                chrom = normalize_chromosome(parts[0].decode("utf-8", "replace"))
                chromosomes.add(chrom)

                if preview_limit is None or len(self.variants) < preview_limit:
                    record = self._parse_record(raw_line, line_number)
                    if record is not None:
                        self.variants.append(record.to_legacy_dict())

        self._variant_count = total_records if count_variants else None
        self._chromosomes = chromosomes
        self._callset_kind = (
            "sites_only" if not self.samples else ("all_sites" if saw_hom_ref else "variant_only")
        )

        return {
            "file_hash": self._calculate_hash(),
            "reference_genome": self.reference_genome,
            "sample_count": len(self.samples),
            "variant_count": total_records,
            "chromosomes": sorted(chromosomes),
            "header_lines": len(self.header_lines),
            "samples": self.samples,
            "callset_kind": self._callset_kind,
            "preview_records": len(self.variants),
        }

    def _calculate_hash(self) -> Optional[str]:
        """SHA256 of the raw file bytes (``None`` for stream sources)."""
        if not isinstance(self.source, (str, os.PathLike)):
            return None
        sha256_hash = hashlib.sha256()
        with open(self.source, "rb") as handle:
            for block in iter(lambda: handle.read(1024 * 1024), b""):
                sha256_hash.update(block)
        return sha256_hash.hexdigest()

    def get_genotype_at_position(self, chrom: str, pos: int) -> Optional[Dict]:
        """Legacy lookup against the preview window (and the last scan index)."""
        canonical = normalize_chromosome(chrom)
        if self._index is not None:
            record = self._index.get(canonical, pos)
            if record is not None:
                return record.to_legacy_dict()
        for variant in self.variants:
            if variant["chrom"] == canonical and variant["pos"] == int(pos):
                return variant
        return None

    def get_genotype_by_rsid(self, rsid: str) -> Optional[Dict]:
        """Legacy lookup by rsID (preview window only)."""
        for variant in self.variants:
            if variant.get("rsid") == rsid:
                return variant
        return None

    # -------------------------------------------------------------- validate

    def validate(self) -> Tuple[bool, List[str]]:
        """Validate VCF format and content for single-sample analysis."""
        errors: List[str] = []

        if not self._header_parsed:
            self.parse_header()

        if not self.header_lines:
            errors.append("No header lines found")

        if not self.samples:
            errors.append("No samples found: 需要单样本 VCF")
        elif len(self.samples) > 1:
            errors.append(
                f"Multiple samples found ({len(self.samples)}). Only single-sample VCFs are supported."
            )

        if not self.reference_genome:
            errors.append("Reference genome version could not be detected. Manual selection required.")

        return (len(errors) == 0, errors)


def _parse_int(value: Optional[str]) -> Optional[int]:
    if value is None:
        return None
    try:
        return int(value)
    except ValueError:
        return None


def _parse_int_list(value: Optional[str]) -> Optional[List[int]]:
    if value is None:
        return None
    parsed: List[int] = []
    for item in value.split(","):
        try:
            parsed.append(int(item))
        except ValueError:
            return None
    return parsed or None


def _parse_float_list(value: Optional[str]) -> Optional[List[float]]:
    if value is None:
        return None
    parsed: List[float] = []
    for item in value.split(","):
        try:
            parsed.append(float(item))
        except ValueError:
            return None
    return parsed or None


class VCFQualityChecker:
    """Assess how well a VCF covers the gene panel.

    Lookup is **position based** and validates the record's REF/ALT against the
    panel, because real call sets (GATK hard-filtered, GIAB, 1000G) usually leave
    the ID column as ``.`` - an rsID lookup reports 0 % coverage on a perfectly
    good whole-genome file.
    """

    HIGH_QUALITY_GQ = 20

    def __init__(self, parser: VCFParser, target_snps: Sequence[Dict], panel=None):
        """
        Args:
            parser: a :class:`VCFParser` (its source must still be readable).
            target_snps: panel entries (normalised or raw).
            panel: optional :class:`gene_panel.GenePanel` used to normalise raw
                entries; when omitted the entries are used as given.
        """
        self.parser = parser
        self.target_snps = list(target_snps)
        self.panel = panel
        self.index: Optional[VCFIndex] = None

        if panel is not None:
            self.entries = list(panel.snps)
        else:
            from gene_panel import normalize_snp

            self.entries = [normalize_snp(snp) for snp in self.target_snps]

    def assess_quality(self) -> Dict:
        """Scan once and report coverage, quality and allele compatibility."""
        targets = [
            (entry["chromosome"], entry["position_grch38"])
            for entry in self.entries
            if entry.get("position_grch38")
        ]
        self.index = self.parser.scan_positions(targets)

        total_targets = len(self.entries)
        covered_targets = 0
        high_quality_targets = 0
        inferred_hom_ref_targets = 0
        low_quality_targets: List[Dict] = []
        missing_targets: List[Dict] = []
        mismatch_targets: List[Dict] = []

        for entry in self.entries:
            label = {
                "rsid": entry.get("rsid"),
                "gene": entry.get("gene"),
                "chromosome": entry.get("chromosome"),
                "position_grch38": entry.get("position_grch38"),
            }
            position = entry.get("position_grch38") or 0
            if position <= 0:
                missing_targets.append({**label, "reason": "panel_missing_position"})
                continue

            record = self.index.get(entry["chromosome"], position)
            if record is None:
                if self.index.is_variant_only:
                    # A variant-only call set never writes 0/0: the site simply
                    # matches the reference.  Count it as resolved, not missing.
                    inferred_hom_ref_targets += 1
                else:
                    missing_targets.append({**label, "reason": "not_called"})
                continue

            covered_targets += 1
            orientation = resolve_orientation(
                entry.get("ref_allele", ""),
                entry.get("alt_allele", ""),
                record.ref,
                _called_alt(record),
            )
            if not orientation.is_compatible:
                mismatch_targets.append(
                    {**label, "vcf_ref": record.ref, "vcf_alt": record.alt_field,
                     "notes": list(orientation.notes)}
                )
                continue

            call = record.call()
            if not call.is_determinate:
                low_quality_targets.append(
                    {**label, "gq": record.gq, "reason": call.genotype_class}
                )
                continue

            gq = record.gq
            filter_ok = record.filter in ("PASS", ".")
            if filter_ok and (gq is None or gq >= self.HIGH_QUALITY_GQ):
                high_quality_targets += 1
            else:
                low_quality_targets.append(
                    {**label, "gq": gq, "filter": record.filter,
                     "reason": "low_gq" if gq is not None else "no_gq"}
                )

        resolved_targets = covered_targets - len(mismatch_targets) + inferred_hom_ref_targets
        coverage_rate = resolved_targets / total_targets if total_targets else 0.0
        quality_rate = high_quality_targets / total_targets if total_targets else 0.0
        quality_score = (coverage_rate * 0.7) + (quality_rate * 0.3)

        return {
            "total_targets": total_targets,
            "covered_targets": covered_targets,
            "high_quality_targets": high_quality_targets,
            "inferred_hom_ref_targets": inferred_hom_ref_targets,
            "resolved_targets": resolved_targets,
            "coverage_rate": coverage_rate,
            "quality_rate": quality_rate,
            "quality_score": quality_score,
            "callset_kind": self.index.callset_kind,
            "panel_mismatch_targets": mismatch_targets,
            "low_quality_snps": low_quality_targets,
            "missing_snps": missing_targets,
            "panel_mismatch_snps": mismatch_targets,
            "is_sufficient": coverage_rate >= 0.6,
            "confidence_level": self._get_confidence_level(quality_score),
        }

    @staticmethod
    def _get_confidence_level(score: float) -> str:
        if score >= 0.9:
            return "高"
        if score >= 0.7:
            return "中等"
        if score >= 0.5:
            return "较低"
        return "不足"


def _called_alt(record: VariantRecord) -> Optional[str]:
    """The ALT allele actually present in this sample (single-ALT records)."""
    if not record.alt_alleles:
        return None
    if len(record.alt_alleles) == 1:
        return record.alt_alleles[0]
    call = record.call()
    for index in call.distinct_indices:
        if index and index <= len(record.alt_alleles):
            return record.alt_alleles[index - 1]
    return record.alt_alleles[0]
