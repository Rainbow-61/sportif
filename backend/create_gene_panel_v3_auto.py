"""
合并 gene_panel.json 和 gene_panel_v2.json，创建 gene_panel_v3.json
自动查询缺失的染色体位置信息（通过 Ensembl REST API）

🛑 **已废弃，不要再运行**（2026-10-16）。
`gene_panel_v3.json` 现在是**人工维护**的现役面板（文案契约见
`GENETIC_ANALYSIS_LOGIC.md`「文案字段契约」）。重跑本脚本会：
  ① 用 `gene_panel.json` + `gene_panel_v2.json` 重新生成整个面板，把人工写好的
     `genotype_effects` 文案（含四层模板文案与 `待补充` 清单）全部覆盖回旧版本
     —— 而 v2 里还留着 `"混合特征：…与…"` 那批机器拼接的残句；
  ② 把 `version` 写回 `3.0.0`（前端同意书的版本号与它对齐，会被守门测试抓）；
  ③ 依赖本开发环境不可达的 Ensembl REST API（见 CLAUDE.md「运行与测试」）。
需要改面板请直接编辑 `gene_panel_v3.json`，或（若确实要重新合并）+ 逐条人工补文案。
"""
import json
import urllib.request
import time
from datetime import datetime
from collections import Counter

def get_hg38_coords(rsid):
    """
    通过 Ensembl REST API 查询 rsID 的 hg38 坐标

    Args:
        rsid: rsID 字符串

    Returns:
        (chromosome, position) 或 None
    """
    url = f"http://rest.ensembl.org/variation/human/{rsid}?content-type=application/json"
    req = urllib.request.Request(url, headers={"Content-Type": "application/json"})

    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            data = json.loads(response.read().decode("utf-8"))
            mappings = data.get("mappings", [])

            for m in mappings:
                # 匹配 GRCh38
                if m.get("assembly_name") == "GRCh38":
                    chrom = m.get('seq_region_name')  # 不加 chr 前缀
                    pos = m.get("start")
                    alleles = m.get("allele_string", "").split("/")

                    return {
                        "chromosome": chrom,
                        "position_grch38": pos,
                        "alleles": alleles
                    }
            return None
    except Exception as e:
        print(f"     ❌ 查询失败: {e}")
        return None

print("=" * 80)
print("🔬 合并基因面板 → gene_panel_v3.json (自动查询染色体位置)")
print("=" * 80)
print()

# 1. 加载旧面板
print("📂 加载 gene_panel.json (v1.0)...")
with open('gene_panel.json', 'r', encoding='utf-8') as f:
    panel_v1 = json.load(f)
print(f"   ✅ v1 包含 {len(panel_v1['snps'])} 个 SNP")

# 2. 加载新面板
print("📂 加载 gene_panel_v2.json (v2.0)...")
with open('gene_panel_v2.json', 'r', encoding='utf-8') as f:
    panel_v2 = json.load(f)
print(f"   ✅ v2 包含 {len(panel_v2['snps'])} 个 SNP")
print()

# 3. 合并 SNP（去重）
print("🔄 合并 SNP（按 rsID 去重）...")
snps_dict = {}

# 先加载 v1（优先，因为有完整的染色体位置）
for snp in panel_v1['snps']:
    rsid = snp['rsid']
    snps_dict[rsid] = snp
    print(f"   [v1] {rsid:15s} chr{snp['chromosome']}:{snp['position_grch38']}")

# 再加载 v2（如果 rsID 不重复则添加）
v2_added = 0
v2_skipped = 0

for snp in panel_v2['snps']:
    rsid = snp['rsid']
    if rsid in snps_dict:
        v2_skipped += 1
        print(f"   [v2] {rsid:15s} 已存在，跳过")
    else:
        snps_dict[rsid] = snp
        v2_added += 1
        if snp['chromosome'] != 'unknown' and snp['position_grch38'] != 0:
            print(f"   [v2] {rsid:15s} chr{snp['chromosome']}:{snp['position_grch38']}")
        else:
            print(f"   [v2] {rsid:15s} ⚠️  缺少位置信息")

print()
print(f"📊 合并统计:")
print(f"   v1 SNP: {len(panel_v1['snps'])} 个")
print(f"   v2 新增: {v2_added} 个")
print(f"   v2 重复: {v2_skipped} 个")
print(f"   合计: {len(snps_dict)} 个")
print()

# 4. 自动查询缺失的染色体位置
print("🔍 自动查询缺失的染色体位置（Ensembl REST API）...")
print()

missing_count = 0
queried_count = 0
failed_count = 0

for rsid, snp in snps_dict.items():
    if snp['chromosome'] == 'unknown' or snp['position_grch38'] == 0:
        missing_count += 1
        print(f"   🔎 查询 {rsid:15s} ...", end=" ")

        coords = get_hg38_coords(rsid)

        if coords:
            snp['chromosome'] = coords['chromosome']
            snp['position_grch38'] = coords['position_grch38']
            snp['position_grch37'] = 0  # 需要另外查询，暂设为 0

            # 更新等位基因信息（如果 API 返回了）
            if coords['alleles']:
                print(f"✅ chr{coords['chromosome']}:{coords['position_grch38']} ({'/'.join(coords['alleles'])})")
            else:
                print(f"✅ chr{coords['chromosome']}:{coords['position_grch38']}")

            queried_count += 1
        else:
            print(f"❌ 未找到")
            failed_count += 1

        # 避免请求过快被限流
        time.sleep(0.5)

print()
print(f"📊 查询统计:")
print(f"   需要查询: {missing_count} 个")
print(f"   查询成功: {queried_count} 个")
print(f"   查询失败: {failed_count} 个")
print()

# 5. 构建 v3 面板
#
# 注意：生成的位点必须带规范化的证据字段，否则又要靠 normalize_gene_panel.py 补：
#   references     : 只放文献（PMID 或期刊引用），必须是数组
#   evidence_note  : 证据说明（"候选基因研究，结果不一致"）与来源标注说明
#   source_label   : 来源体系（万因 / gnomAD / BGE；`万因` 是体系名，不是文献）
panel_v3 = {
    "panel_name": "Sportif 运动基因面板 v3.0",
    "version": "3.0.0",
    "evidence_schema_version": 2,
    "last_updated": datetime.now().strftime("%Y-%m-%d"),
    "description": f"合并面板：运动表现、恢复、损伤、代谢相关基因位点（{len(snps_dict)}个SNP）",
    "total_snps": len(snps_dict),
    "lookup_method": "position_based",
    "reference_genome": "GRCh38/hg38",
    "snps": list(snps_dict.values()),
    "categories": panel_v2['categories']  # 使用 v2 的类别定义（包含新类别）
}

# 证据字段规范化（与 normalize_gene_panel.py 同一实现，避免两套逻辑）
from gene_panel import normalize_evidence_fields  # noqa: E402

for _snp in panel_v3["snps"]:
    normalize_evidence_fields(_snp)

# 6. 保存为 JSON
output_path = 'gene_panel_v3.json'
with open(output_path, 'w', encoding='utf-8') as f:
    json.dump(panel_v3, f, indent=2, ensure_ascii=False)

print("=" * 80)
print(f"✅ 成功创建 {output_path}")
print("=" * 80)
print()

# 统计各类别
categories = Counter(snp['category'] for snp in panel_v3['snps'])
print("📂 类别分布:")
for cat, count in sorted(categories.items(), key=lambda x: -x[1]):
    cat_name = panel_v3['categories'][cat]['name_zh']
    print(f"   {cat:20s} ({cat_name:10s}): {count:2d} 个")
print()

# 统计位置信息完整性
complete = sum(1 for snp in panel_v3['snps'] if snp['chromosome'] != 'unknown' and snp['position_grch38'] != 0)
incomplete = len(panel_v3['snps']) - complete

print("🗺️  染色体位置信息:")
print(f"   完整: {complete} 个 ({complete/len(panel_v3['snps'])*100:.1f}%)")
print(f"   缺失: {incomplete} 个 ({incomplete/len(panel_v3['snps'])*100:.1f}%)")
print()

if incomplete > 0:
    print("⚠️  以下 SNP 仍缺少位置信息:")
    for snp in panel_v3['snps']:
        if snp['chromosome'] == 'unknown' or snp['position_grch38'] == 0:
            print(f"   ❌ {snp['rsid']:15s} {snp['gene']}")
    print()

print("=" * 80)
