VCF 基因型判定规则说明
1. 目的
给定一个 VCF 文件，读取每个变异位点的基因型，并正确判定它是纯合、杂合、纯合参考还是缺失。本规则用于指导解析器/分析工具的实现。

2. VCF 基本结构
VCF 每行是一条变异记录，以 TAB 分隔，标准列顺序如下：

列号	名称	含义
1	CHROM	染色体
2	POS	位置（1-based）
3	ID	变异编号，. 表示无
4	REF	参考基因组碱基
5	ALT	样本变异后的碱基，多个用 , 分隔
6	QUAL	质量值
7	FILTER	过滤状态，PASS 表示通过
8	INFO	附加信息，key=value 用 ; 分隔
9	FORMAT	样本字段的格式定义，如 GT:DP:AD
10+	样本列	每个样本的数据，按 FORMAT 顺序排列
注意：第 9 列（FORMAT）和第 10 列起（样本列）是可选的。如果缺失，说明这是 sites-only VCF，没有直接基因型信息。

3. 核心概念：REF、ALT、等位基因编号
REF：参考基因组在该位置的碱基（公共标准）。

ALT：样本在该位置测出的变异碱基。可能有多个，用 , 分隔。

等位基因编号：

0 = REF

1 = ALT 中第 1 个

2 = ALT 中第 2 个

依此类推

REF/ALT 只描述“存在哪些等位基因”，不描述二倍体两条染色体各自是什么。后者由 GT 决定。

4. 关键字段：GT（Genotype）
GT 是 FORMAT 列里的第一个子字段，格式为 A/B 或 A|B：

A、B 是等位基因编号。

/ 表示未定相（unphased），| 表示已定相（phased）。

两个编号通常顺序无关（0/1 等于 1/0）。

4.1 GT 判定表
GT 写法	含义	判定结果
0/0 或 0|0	两条染色体都是 REF	纯合参考（HOM_REF）
0/1 或 1/0	一条 REF，一条 ALT	杂合（HET）
1/1	两条都是 ALT	纯合变异（HOM_ALT）
1/2	两条是不同 ALT	杂合（HET，复合杂合）
0/2	一条 REF，一条第 2 个 ALT	杂合（HET）
2/2	两条都是第 2 个 ALT	纯合变异（HOM_ALT）
./. 或 .|.	无法确定	缺失（MISSING）
./1 或 0/.	部分缺失	部分缺失（PARTIAL_MISSING）
4.2 判定通用逻辑（伪代码）
text
读取 GT 字符串，按 / 或 | 分割得到 alleles 列表
如果任一等位基因是 '.'：
    返回 MISSING 或 PARTIAL_MISSING
去掉重复后：
    如果所有等位基因都是 0：
        返回 HOM_REF
    如果所有等位基因都相同且 != 0：
        返回 HOM_ALT
    否则（等位基因不全相同）：
        返回 HET
注意：判定纯合/杂合时，应先去除重复等位基因。例如 1/1 去重后只剩 1，是纯合；1/2 去重后是 {1,2}，是杂合。

5. 没有 GT 时的推断规则
如果 VCF 没有 FORMAT/样本列（sites-only），或 GT 缺失，可用 INFO 字段推断：

INFO 字段	含义
AC	变异等位基因的拷贝数（Allele Count）
AN	总等位基因数（Allele Number）
AF	等位基因频率 = AC / AN
推断逻辑（假设二倍体、单个 ALT）：

AC == 0 → 纯合参考

AC == AN（即 AF == 1.0）→ 纯合变异

0 < AC < AN（如 AC=1, AN=2）→ 杂合

AC 或 AN 缺失 → 无法推断

重要限制：

多 ALT 位点，AC 是各 ALT 的列表（如 AC=1,2），需按等位基因分别处理。

非二倍体（如肿瘤样本、多倍体）不能用这套简单推断。

有 GT 时永远优先用 GT，INFO 只作后备。

6. 多 ALT 与多等位基因的细节
ALT 多个时，GT 里的数字可指向任意 ALT。

1/2 表示两条染色体分别是 ALT1 和 ALT2，属于杂合（两个等位基因不同）。

判断“纯合”的标准是：去重后等位基因集合大小为 1，且该等位基因不是 REF。

判断“杂合”的标准是：去重后等位基因集合大小 ≥ 2。

7. 特殊符号与边界情况
情况	说明	处理
.	缺失值	按字段类型返回未知/缺失
*	等位基因缺失（spanning deletion）	视为特殊 ALT，参与 GT 判定
<DEL> <INS> 等	符号化 ALT	视为变异等位基因，正常参与 GT
多倍体 GT	如 0/0/1	按相同逻辑：全同且非 0 为纯合，否则杂合
单倍体 GT	如 1	无纯合/杂合之分，报 HAPLOID
已定相 |	不影响纯合/杂合判定	与 / 同等处理
8. 输出建议
工具对每个位点建议输出以下字段：

字段	取值
chrom	染色体
pos	位置
ref	REF
alt	ALT
gt_raw	原始 GT 字符串，如 0/1
genotype_class	HOM_REF / HET / HOM_ALT / MISSING / PARTIAL_MISSING / HAPLOID
alleles	解析后的等位基因列表，如 ["G","C"]
is_hom	布尔，是否纯合（含 HOM_REF 或 HOM_ALT）
is_het	布尔，是否杂合
source	判定来源：GT 或 INFO_INFERRED
9. 一句话总结
REF/ALT 回答“有哪些等位基因”。

GT 回答“二倍体两条染色体各自是哪个等位基因”，从而决定纯合/杂合。

无 GT 时，用 AC/AN/AF 推断，但有 GT 必须优先用 GT。