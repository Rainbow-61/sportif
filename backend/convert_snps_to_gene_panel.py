"""
将 snps-2.xlsx 转换为 gene_panel_v2.json
运行方法：python convert_snps_to_gene_panel.py
"""
import pandas as pd
import json
from datetime import datetime

def convert_xlsx_to_gene_panel():
    """转换 Excel 到 gene_panel_v2.json"""

    # 读取 Excel
    df = pd.read_excel('../snps-2.xlsx')

    print("=" * 80)
    print("📊 开始转换 snps-2.xlsx → gene_panel_v2.json")
    print("=" * 80)
    print(f"📝 总 SNP 数量: {len(df)}")
    print()

    # 构建 gene_panel 结构
    gene_panel = {
        "panel_name": "Sportif 运动基因面板 v2.0",
        "version": "2.0.0",
        "last_updated": datetime.now().strftime("%Y-%m-%d"),
        "description": "扩展的运动表现、恢复能力、损伤风险、代谢相关基因位点（25个SNP）",
        "total_snps": len(df),
        "snps": []
    }

    # 类别映射
    category_map = {
        "腰椎间盘突出": "injury_risk",
        "膝关节骨关节炎（半月板）": "injury_risk",
        "前交叉韧带损伤（半月板）": "injury_risk",
        "软组织损伤（肌腱/韧带）": "injury_risk",
        "骨密度（骨质疏松）": "injury_risk",
        "快肌纤维": "power",
        "耐力/力量运动员状态": "endurance",
        "无氧效率": "power",
        "有氧耐力（血管生成）": "endurance",
        "运动积极性（业余运动参与）": "motivation",
        "耐力运动员状态": "endurance",
        "力量/爆发力运动员状态": "power",
        "耐力运动员状态/最大摄氧量": "endurance",
        "猝死风险（扩张型心肌病）": "cardiac_risk",
        "猝死风险（长QT综合征）": "cardiac_risk",
        "肌纤维类型/耐力表现": "endurance",
        "线粒体生物合成/耐力适应": "endurance",
        "生长因子/肌肉与骨骼生长": "recovery",
        "炎症反应/恢复": "recovery",
        "炎症因子表达/恢复": "recovery",
        "氧化应激/恢复": "recovery",
        "肥胖易感性/能量代谢": "metabolism",
        "脂解/能量代谢": "metabolism",
        "脂肪细胞分化/胰岛素敏感性": "metabolism",
        "肌腱/韧带损伤": "injury_risk"
    }

    # 证据强度判断
    def assess_evidence_strength(desc, ref):
        """根据描述和参考文献评估证据强度"""
        desc_lower = str(desc).lower()
        ref_str = str(ref).lower()

        # 低证据强度标志
        if '候选基因' in desc or '结果不一致' in desc or '效应小' in desc:
            return "较弱"
        elif '不完全一致' in desc or '有限' in desc or '矛盾' in desc:
            return "较弱"
        elif '充分' in desc or 'gwas' in desc_lower or '显著' in ref_str:
            return "强"
        else:
            return "中等"

    # 转换每一行
    for idx, row in df.iterrows():
        rsid = str(row['rsID']).strip()
        gene = str(row['基因名']).strip()
        phenotype_type = str(row['表型']).strip()
        description = str(row['描述']).strip()
        ref_allele = str(row['REF等位基因']).strip()
        alt_allele = str(row['ALT等位基因']).strip()
        ref_phenotype = str(row['REF表型']).strip()
        alt_phenotype = str(row['ALT表型']).strip()
        training_ref = str(row['训练建议_REF']).strip()
        training_alt = str(row['训练建议_ALT']).strip()
        references = str(row['参考文献']).strip()

        # 确定类别
        category = category_map.get(phenotype_type, "other")

        # 评估证据强度
        evidence_strength = assess_evidence_strength(description, references)

        # 判断是否为损伤预警
        injury_alert = (
            category == "injury_risk" or
            category == "cardiac_risk" or
            "损伤" in phenotype_type or
            "猝死" in phenotype_type
        )

        # 构建基因型效应
        genotype_effects = {}

        # REF/REF (纯合参考)
        ref_ref = f"{ref_allele}{ref_allele}"
        genotype_effects[ref_ref] = {
            "phenotype": ref_phenotype,
            "training_impact": training_ref,
            "recommendations": [training_ref] if training_ref else []
        }

        # REF/ALT (杂合)
        ref_alt = "".join(sorted([ref_allele, alt_allele]))
        genotype_effects[ref_alt] = {
            "phenotype": f"{ref_phenotype}与{alt_phenotype}中间状态",
            "training_impact": f"混合特征：{training_ref[:30]}...与{training_alt[:30]}...",
            "recommendations": [f"{training_ref[:50]}...", f"{training_alt[:50]}..."]
        }

        # ALT/ALT (纯合变异)
        alt_alt = f"{alt_allele}{alt_allele}"
        genotype_effects[alt_alt] = {
            "phenotype": alt_phenotype,
            "training_impact": training_alt,
            "recommendations": [training_alt] if training_alt else []
        }

        snp = {
            "rsid": rsid,
            "gene": gene,
            "chromosome": "unknown",  # Excel 中没有染色体信息
            "position_grch37": 0,     # Excel 中没有位置信息
            "position_grch38": 0,
            "ref_allele": ref_allele,
            "alt_allele": alt_allele,
            "phenotype": phenotype_type,
            "category": category,
            "description": description,
            "genotype_effects": genotype_effects,
            "evidence_strength": evidence_strength,
            "population_frequency_east_asian": {},  # Excel 中没有人群频率
            "references": references
        }

        if injury_alert:
            snp["injury_alert"] = True

        gene_panel["snps"].append(snp)

        print(f"✅ {idx+1:2d}. {rsid:15s} {gene:10s} → {category:15s} (证据: {evidence_strength})")

    print()

    # 保存为 JSON
    output_path = 'gene_panel_v2.json'
    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(gene_panel, f, indent=2, ensure_ascii=False)

    print("=" * 80)
    print(f"✅ 成功转换 {len(gene_panel['snps'])} 个 SNP")
    print(f"📁 输出文件: {output_path}")
    print()

    # 统计各类别 SNP 数量
    from collections import Counter
    category_counts = Counter(snp['category'] for snp in gene_panel['snps'])

    print("📊 类别分布:")
    for cat, count in sorted(category_counts.items(), key=lambda x: -x[1]):
        print(f"  {cat:20s}: {count:2d} 个")

    print()
    print("=" * 80)

if __name__ == '__main__':
    convert_xlsx_to_gene_panel()
