"""
生成包含所有 29 个 SNP 的 GRCh38 测试 VCF 文件
"""
import json

print("=" * 80)
print("📝 生成完整的 GRCh38 测试 VCF 文件（29 个 SNP）")
print("=" * 80)
print()

# 加载 v3 面板
with open('gene_panel_v3.json', 'r', encoding='utf-8') as f:
    panel = json.load(f)

print(f"📂 加载 {len(panel['snps'])} 个 SNP")
print()

# 为每个 SNP 生成模拟基因型
# 这里使用随机但合理的基因型分布
import random
random.seed(42)  # 固定种子确保可重复

def generate_genotype(snp):
    """为每个 SNP 生成一个合理的基因型"""
    ref = snp['ref_allele']
    alt = snp['alt_allele']

    # 随机选择基因型（0/0, 0/1, 1/1）
    gt_choice = random.choices(['0/0', '0/1', '1/1'], weights=[0.3, 0.5, 0.2])[0]

    return gt_choice

# VCF 头部
vcf_header = """##fileformat=VCFv4.2
##fileDate=20261006
##source=TestGenerator_Full
##reference=GRCh38
##contig=<ID=1,length=248956422>
##contig=<ID=2,length=242193529>
##contig=<ID=3,length=198295559>
##contig=<ID=4,length=190214555>
##contig=<ID=5,length=181538259>
##contig=<ID=6,length=170805979>
##contig=<ID=7,length=159345973>
##contig=<ID=8,length=145138636>
##contig=<ID=9,length=138394717>
##contig=<ID=10,length=133797422>
##contig=<ID=11,length=135086622>
##contig=<ID=12,length=133275309>
##contig=<ID=13,length=114364328>
##contig=<ID=14,length=107043718>
##contig=<ID=15,length=101991189>
##contig=<ID=16,length=90338345>
##contig=<ID=17,length=83257441>
##contig=<ID=18,length=80373285>
##contig=<ID=19,length=58617616>
##contig=<ID=20,length=64444167>
##contig=<ID=21,length=46709983>
##contig=<ID=22,length=50818468>
##INFO=<ID=DP,Number=1,Type=Integer,Description="Total Depth">
##FORMAT=<ID=GT,Number=1,Type=String,Description="Genotype">
##FORMAT=<ID=GQ,Number=1,Type=Integer,Description="Genotype Quality">
##FORMAT=<ID=DP,Number=1,Type=Integer,Description="Read Depth">
#CHROM	POS	ID	REF	ALT	QUAL	FILTER	INFO	FORMAT	SAMPLE1
"""

vcf_content = vcf_header

# 按染色体和位置排序 SNP
sorted_snps = sorted(panel['snps'], key=lambda x: (int(x['chromosome']) if x['chromosome'].isdigit() else 99, x['position_grch38']))

print("🧬 生成基因型:")
for snp in sorted_snps:
    chrom = snp['chromosome']
    pos = snp['position_grch38']
    rsid = snp['rsid']
    ref = snp['ref_allele']
    alt = snp['alt_allele']

    gt = generate_genotype(snp)
    gq = random.randint(25, 99)  # 基因型质量
    dp = random.randint(40, 60)  # 读取深度

    # 生成 VCF 行
    vcf_line = f"{chrom}\t{pos}\t{rsid}\t{ref}\t{alt}\t99\tPASS\tDP={dp}\tGT:GQ:DP\t{gt}:{gq}:{dp}\n"
    vcf_content += vcf_line

    print(f"   {rsid:15s} chr{chrom:3s}:{pos:>10d}  {gt:3s}  GQ={gq:2d}  {snp['gene']:10s}")

print()

# 保存文件
output_path = 'test_sample_full_hg38.vcf'
with open(output_path, 'w') as f:
    f.write(vcf_content)

print(f"✅ 已生成 {output_path}")

# 生成压缩版本
import gzip
gz_path = 'test_sample_full_hg38.vcf.gz'
with gzip.open(gz_path, 'wt') as f:
    f.write(vcf_content)

print(f"✅ 已生成 {gz_path}")
print()

print("=" * 80)
print("✅ 完整测试文件生成完成！")
print("=" * 80)
print()
print("📊 文件信息:")
print(f"   参考基因组: GRCh38")
print(f"   SNP 数量: {len(sorted_snps)}")
print(f"   文件: {output_path}")
print(f"   压缩文件: {gz_path}")
print()
print("📂 类别分布:")
from collections import Counter
categories = Counter(snp['category'] for snp in panel['snps'])
for cat, count in sorted(categories.items(), key=lambda x: -x[1]):
    cat_name = panel['categories'][cat]['name_zh']
    print(f"   {cat:20s} ({cat_name:10s}): {count:2d} 个")
print()
print("=" * 80)
