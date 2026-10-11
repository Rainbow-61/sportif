"""生成覆盖现役面板全部位点的 GRCh38 测试 VCF。

用法（在 ``backend/`` 下执行）::

    python generate_test_panel_vcf.py                    # 输出到 ../test_panel_29_hg38.vcf
    python generate_test_panel_vcf.py --output D:/x.vcf  # 指定输出路径
    python generate_test_panel_vcf.py --decoys 0         # 不掺诱饵记录（29 行精简版）

生成的文件刻意模仿真实上传模板 ``HG00759.hard-filtered.vcf.gz``：

* ``chr`` 前缀的染色体名；
* ``##reference=GRCh38`` + 完整的 ``##contig`` 长度（上传时的版本校验依赖它们）；
* ID 列是 ``.``——查找必须靠 (染色体, 位置)，不能靠 rsID；
* INFO 带 ``AC/AN/AF/DP``，FORMAT 与真实文件同构；
* 单样本。

与面板的一致性由脚本自己保证，并在写完后**自检**（重新解析 + 质量检查 + 分析，
要求 29/29 全部可解读，否则以非零码退出）：

* REF/ALT：已从真实 callset / Ensembl 核对过的位点使用**真实 GRCh38 等位基因**
  （因此会出现 forward / swapped / reverse_complement 三种方向，真实覆盖方向判定）；
  其余位点沿用面板等位基因，并在 INFO 里标 ``SRC=PANEL`` 以便区分；
* 默认插入 ``--decoys`` 条（1000）诱饵记录，使面板位点落在第 1000 行之后——
  旧实现"只读前 1000 行"的缺陷会因此直接暴露成 0/29。
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import date
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
DEFAULT_PANEL = BACKEND_DIR / "gene_panel_v3.json"
DEFAULT_OUTPUT = BACKEND_DIR.parent / "test_panel_29_hg38.vcf"

#: 默认诱饵记录数：足以让面板位点落在第 1000 行之后。
DEFAULT_DECOYS = 1000

SAMPLE_NAME = "TEST_SAMPLE"

#: 真实 GRCh38 染色体长度（只列本面板用到的）。
CONTIG_LENGTHS = {
    "1": 248956422,
    "3": 198295559,
    "4": 190214555,
    "5": 181538259,
    "6": 170805979,
    "7": 159345973,
    "8": 145138636,
    "9": 138394717,
    "10": 133797422,
    "11": 135086622,
    "12": 133275309,
    "14": 107043718,
    "16": 90338345,
    "17": 83257441,
    "20": 64444167,
    "22": 50818468,
}

#: 已在真实数据中核对过的 GRCh38 REF/ALT。
#: 来源：``HG00759.hard-filtered.vcf.gz`` 中该位点的记录（染色体、位置、REF/ALT 一致），
#: 其中 rs4880 / rs8192678 / rs1815739 另经 Ensembl GRCh38 复核。
REAL_GRCH38_ALLELES = {
    "rs8192678": ("C", "T"),    # 4:23814039   Ensembl GRCh38 C/T
    "rs2016520": ("C", "T"),    # 6:35411001
    "rs2010963": ("C", "G"),    # 6:43770613
    "rs970547": ("C", "T"),     # 6:75087586
    "rs4880": ("A", "G"),       # 6:159692840  Ensembl GRCh38 A/G（面板写作 T/C，转录本链）
    "rs1800795": ("G", "C"),    # 7:22726627
    "rs1208": ("G", "A"),       # 8:18400806
    "rs10887741": ("T", "C"),   # 10:87683553
    "rs1052373": ("C", "T"),    # 11:47333236
    "rs1815739": ("C", "T"),    # 11:66560624  GRCh38；66,328,095 是 GRCh37 坐标
    "rs679620": ("T", "C"),     # 11:102842889
    "rs35767": ("A", "G"),      # 12:102481791
    "rs143383": ("G", "A"),     # 20:35438203
}

#: 每个位点的基因型（相对该行自己的 REF/ALT）。三种类型都覆盖到，
#: 且 ACTN3=0/0 + ACE=1/1 会触发"超级爆发力型"规则，便于肉眼确认下游联通。
GENOTYPES = {
    "rs17602729": "0/1",   # AMPD1
    "c.427T>C": "0/0",     # LMNA
    "rs1130864": "0/1",    # CRP
    "rs1801282": "0/1",    # PPARG
    "rs8192678": "0/0",    # PPARGC1A
    "rs1042713": "0/1",    # ADRB2
    "rs1800629": "0/1",    # TNF
    "rs2016520": "0/0",    # PPARD
    "rs2010963": "0/1",    # VEGFA
    "rs970547": "0/1",     # COL12A1（Hom 位点，杂合携带不表现 ALT 影响）
    "rs4880": "1/1",       # SOD2
    "rs1800795": "0/0",    # IL6
    "rs1208": "1/1",       # NAT2
    "rs4994": "0/1",       # ADRB3
    "rs12722": "1/1",      # COL5A1
    "rs4148941": "0/1",    # CHST3
    "rs10887741": "0/0",   # PAPSS2
    "rs1800171": "0/1",    # KCNQ1
    "rs1052373": "1/1",    # MYBPC3
    "rs1815739": "0/0",    # ACTN3 -> 面板 CC（爆发力倾向）
    "rs679620": "0/1",     # MMP3
    "rs35767": "0/1",      # IGF1
    "rs11549465": "0/1",   # HIF1A
    "rs227425": "0/0",     # SMOC1
    "rs1421085": "1/1",    # FTO（GRCh38 chr16:53,767,042 T>C；旧面板位点是 rs9939609）
    "rs1800012": "0/1",    # COL1A1
    "rs1799752": "1/1",    # ACE -> 面板 DD
    "rs143383": "0/0",     # GDF5
    "rs4253778": "1/1",    # PPARA
}

#: GT -> (AC, AF, AD, 深度, GQ 基准, PL)
GT_PROFILE = {
    "0/0": (0, "0.000", "32,0", 32, 60, "0,90,900"),
    "0/1": (1, "0.500", "15,16", 31, 55, "85,0,50"),
    "1/1": (2, "1.000", "0,25", 25, 72, "160,75,0"),
}

DECOY_REF = "A"
DECOY_ALT = "G"
DECOY_START = 10000


def build_header(chromosomes) -> str:
    lines = [
        "##fileformat=VCFv4.2",
        f"##fileDate={date.today().strftime('%Y%m%d')}",
        "##source=Sportif_generate_test_panel_vcf",
        "##reference=GRCh38",
        "##sportifTestNote=面板全部位点测试文件；ID 列有意为 '.'，查找只按染色体位置；"
        "前部诱饵记录用于确保必须全量扫描",
    ]
    for chrom in chromosomes:
        length = CONTIG_LENGTHS.get(chrom)
        if length:
            lines.append(f"##contig=<ID=chr{chrom},length={length}>")
    lines += [
        '##FILTER=<ID=PASS,Description="All filters passed">',
        '##INFO=<ID=AC,Number=A,Type=Integer,Description="Allele count in genotypes">',
        '##INFO=<ID=AN,Number=1,Type=Integer,Description="Total number of alleles in called genotypes">',
        '##INFO=<ID=AF,Number=A,Type=Float,Description="Allele Frequency">',
        '##INFO=<ID=DP,Number=1,Type=Integer,Description="Approximate read depth">',
        '##INFO=<ID=MQ,Number=1,Type=Float,Description="RMS Mapping Quality">',
        '##INFO=<ID=GENE,Number=1,Type=String,Description="Sportif panel gene (test fixture)">',
        '##INFO=<ID=SRC,Number=1,Type=String,Description="GIAB=真实GRCh38等位基因, PANEL=面板等位基因, DECOY=诱饵">',
        '##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">',
        '##FORMAT=<ID=AD,Number=R,Type=Integer,Description="Allelic depths">',
        '##FORMAT=<ID=AF,Number=A,Type=Float,Description="Allele fraction">',
        '##FORMAT=<ID=DP,Number=1,Type=Integer,Description="Read depth">',
        '##FORMAT=<ID=F1R2,Number=R,Type=Integer,Description="Reads supporting alt in.fwd/rev">',
        '##FORMAT=<ID=F2R1,Number=R,Type=Integer,Description="Reads supporting ref in.fwd/rev">',
        '##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">',
        '##FORMAT=<ID=PL,Number=G,Type=Integer,Description="Phred-scaled likelihoods">',
        f"#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\t{SAMPLE_NAME}",
    ]
    return "\n".join(lines) + "\n"


def decoy_line(index: int) -> str:
    pos = DECOY_START + index
    ac, af, ad, dp, gq, pl = GT_PROFILE["0/1"]
    info = f"AC={ac};AN=2;AF={af};DP={dp};MQ=250.00;SRC=DECOY"
    sample = f"0/1:{ad}:{af}:{dp}:8,7:8,8:{45 + index % 40}:{pl}"
    return f"chr1\t{pos}\t.\t{DECOY_REF}\t{DECOY_ALT}\t99\tPASS\t{info}\tGT:AD:AF:DP:F1R2:F2R1:GQ:PL\t{sample}"


def panel_line(snp: dict, genotype: str, index: int) -> str:
    chrom = snp["chromosome"]
    pos = snp["position_grch38"]
    if snp["rsid"] in REAL_GRCH38_ALLELES:
        ref, alt = REAL_GRCH38_ALLELES[snp["rsid"]]
        source = "GIAB"
    else:
        ref, alt = snp["ref_allele"], snp["alt_allele"]
        source = "PANEL"

    ac, af, ad, base_dp, base_gq, pl = GT_PROFILE[genotype]
    dp = base_dp + index % 5
    gq = base_gq + (index * 3) % 25
    info = (
        f"AC={ac};AN=2;AF={af};DP={dp};MQ=250.00"
        f";GENE={snp['gene']};SRC={source}"
    )
    sample = f"{genotype}:{ad}:{af}:{dp}:0,0:0,0:{gq}:{pl}"
    return (
        f"chr{chrom}\t{pos}\t.\t{ref}\t{alt}\t99\tPASS\t{info}"
        f"\tGT:AD:AF:DP:F1R2:F2R1:GQ:PL\t{sample}"
    )


def load_panel(path: Path):
    sys.path.insert(0, str(BACKEND_DIR))
    from gene_panel import load_gene_panel

    panel = load_gene_panel(str(path))
    problems = panel.problems()
    if problems:
        raise SystemExit("面板数据校验未通过:\n  " + "\n  ".join(problems))
    return panel


def sort_key(chrom: str, pos: int):
    number = int(chrom) if chrom.isdigit() else 99
    return (number, pos)


def generate(panel, decoys: int) -> tuple[str, list[tuple[dict, str]]]:
    missing = [snp["rsid"] for snp in panel.snps if snp["rsid"] not in GENOTYPES]
    if missing:
        raise SystemExit(f"以下位点缺少测试基因型定义: {missing}")
    if not panel.is_grch38:
        raise SystemExit(f"面板参考基因组不是 GRCh38: {panel.reference_genome}")

    chromosomes = sorted(
        {snp["chromosome"] for snp in panel.snps},
        key=lambda c: int(c) if c.isdigit() else 99,
    )
    unknown = [c for c in chromosomes if c not in CONTIG_LENGTHS]
    if unknown:
        raise SystemExit(f"缺少染色体长度定义: {unknown}")

    entries = sorted(
        ((snp, GENOTYPES[snp["rsid"]]) for snp in panel.snps),
        key=lambda item: sort_key(item[0]["chromosome"], item[0]["position_grch38"]),
    )

    parts = [build_header(chromosomes)]
    # 诱饵在前：面板位点因此落在第 1000 行之后，旧实现会 0 命中。
    for index in range(decoys):
        parts.append(decoy_line(index))
    for index, (snp, genotype) in enumerate(entries):
        parts.append(panel_line(snp, genotype, index))

    return "\n".join(parts) + "\n", entries


def self_check(path: Path, expected: int) -> None:
    """写完立刻验证：必须是 29/29 可解读，且面板位点在 1000 行之后。"""
    sys.path.insert(0, str(BACKEND_DIR))
    from genetic_analysis_engine import GeneticAnalysisEngine
    from vcf_parser import VCFParser

    parser = VCFParser(str(path))
    header = parser.parse_header()
    valid, errors = parser.validate()
    engine = GeneticAnalysisEngine(str(DEFAULT_PANEL))
    analysis = engine.analyze_vcf(parser, header["reference_genome"])

    statuses = Counter(r["status"] for r in analysis["snp_results"])
    coverage = analysis["overall_coverage"]

    print(f"   参考基因组      : {header['reference_genome']}")
    print(f"   validate()      : {'通过' if valid else errors}")
    print(f"   样本            : {header['samples']}")
    print(f"   callset_kind    : {analysis['callset_kind']}")
    print(f"   状态分布        : {dict(statuses)}")
    print(f"   可解读比例      : {coverage['coverage_rate']:.3f} "
          f"({coverage['resolved_snps']}/{coverage['total_snps']})")

    orientations = Counter(
        (r.get("allele_orientation") or {}).get("orientation", "-")
        for r in analysis["snp_results"]
    )
    print(f"   等位基因方向    : {dict(orientations)}")

    if not valid:
        raise SystemExit("❌ 自检失败：validate() 未通过")
    if coverage["resolved_snps"] != expected:
        raise SystemExit(f"❌ 自检失败：只解读了 {coverage['resolved_snps']}/{expected} 个位点")


def main() -> int:
    argument_parser = argparse.ArgumentParser(description=__doc__)
    argument_parser.add_argument("--output", default=str(DEFAULT_OUTPUT))
    argument_parser.add_argument("--panel", default=str(DEFAULT_PANEL))
    argument_parser.add_argument("--decoys", type=int, default=DEFAULT_DECOYS,
                                help="插在面板位点之前的诱饵记录数（默认 1000）")
    args = argument_parser.parse_args()

    panel = load_panel(Path(args.panel))
    content, entries = generate(panel, max(args.decoys, 0))

    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(content, encoding="utf-8")

    data_lines = sum(1 for line in content.splitlines() if line and not line.startswith("#"))
    header_lines = sum(1 for line in content.splitlines() if line.startswith("#"))
    print(f"✅ 已生成 {output}")
    print(f"   面板版本        : {panel.panel_name} v{panel.version}")
    print(f"   位点数          : {len(entries)}")
    print(f"   头部行/数据行   : {header_lines} / {data_lines}")
    print(f"   文件大小        : {output.stat().st_size / 1024:.1f} KB")
    print(f"   面板位点起始行  : 第 {header_lines + max(args.decoys, 0) + 1} 行")
    print()
    print("   自检：")
    self_check(output, len(entries))

    print()
    print("   位点明细：")
    for index, (snp, genotype) in enumerate(entries):
        source = "GIAB " if snp["rsid"] in REAL_GRCH38_ALLELES else "PANEL"
        ref, alt = REAL_GRCH38_ALLELES.get(snp["rsid"], (snp["ref_allele"], snp["alt_allele"]))
        print(f"     chr{snp['chromosome']:>2}:{snp['position_grch38']:<11} {genotype} "
              f"{snp['gene']:<9} {snp['rsid']:<11} {source} {ref}>{alt}")
    print()
    print(f"   基因型分布: {dict(Counter(gt for _, gt in entries))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
