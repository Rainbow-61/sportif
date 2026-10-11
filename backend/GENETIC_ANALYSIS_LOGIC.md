# 基因分析逻辑说明文档

> Sportif 运动基因分析引擎 - 评分算法和数据处理流程完整说明

**版本**: 1.1  
**更新时间**: 2026-10-10  
**维护者**: Sportif 开发团队

---

## ⚠️ 2026-10-10 实现变更（先读这一节）

上一版本文档描述的是"读取 VCF 前 1000 条 → 按 rsID 查表"的实现，该实现**在真实全基因组 VCF 上完全失效**（已上传的 `HG00759.hard-filtered.vcf.gz` 报告覆盖 0/29）。当前实现如下：

| 主题 | 现在的行为 |
|------|-----------|
| 参考基因组 | **仅支持 GRCh38/hg38**。上传/分析都做硬校验；GRCh37 直接拒绝并要求 liftover。面板只使用 `position_grch38` |
| 位点查找 | `VCFParser.scan_positions(targets)` **单遍流式扫描**整个文件，只保留面板位点；不再有 1000 条上限，内存与文件大小无关（428 MB / 507 万条记录实测约 22 s） |
| rsID | 仅作参考。真实 call set（GATK/GIAB hard-filtered）ID 列全是 `.`，因此质量检查与分析**都按染色体位置**匹配 |
| 等位基因方向 | 面板等位基因可能是转录本链或 REF/ALT 互换写法；`resolve_orientation()` 识别 一致 / 互换 / 反向互补 三种兼容关系，其余一律判定 `panel_mismatch` 并**拒绝出结论** |
| `(Hom)` 标记 | 来自源表格，含义是"该 ALT 等位基因仅在纯合时表现影响"。已从等位基因字符串中剥离为 `alt_requires_homozygous` 布尔字段，杂合携带者使用 REF 表型并带 `effect_applies: false` |
| 缺失位点 | 先判断 call set 类型：**全文件**扫描是否存在 `0/0`（`0\|0` 也算，约 0.4s/508万行的廉价字节检测，命中即短路）。变异型（不写 `0/0`）→ 缺失 = 纯合参考，状态 `inferred_hom_ref`（置信度 0.6，非直接观测）；写了 `0/0` 的全位点/gVCF 文件 → 缺失报 `not_called`。**不再抽样前 N 条记录**（那会漏掉靠后的 `0/0`） |
| 基因型判定 | 由 `genotype_classifier.py` 按 `genes.md` 实现：`HOM_REF / HET / HOM_ALT / MISSING / PARTIAL_MISSING / HAPLOID`，多 ALT、`0/.`、单倍体、AC/AN 后备推断均已覆盖 |
| 状态字段 | 每个位点结果都有 `status`: `detected` / `inferred_hom_ref` / `not_called` / `panel_mismatch` / `error` |
| 存储 | 上传分块落盘 + 分块加密（v1，密钥来自 `GENETIC_FILE_KEY`，不再写进文件头），分析时流式解密，明文不落盘 |
| 任务 | 分析在后台线程执行，`AnalysisJob.progress` 上报进度；`POST /files/<id>/analyze` 立即返回 `job_id` |

回归验证：`python verify_hg00759_analysis.py`（真实 428 MB 文件，无需重新上传）。

---

## 基因 → 训练计划对接（2026-10-10 大幅扩展）

报告不是链路终点：`DerivedReport.findings` 会被**四层规则引擎**消费，变成训练计划的参数、动作替换与安全限制；
每周训练反馈也会经同一引擎改变这些参数（Layer 4 闭环）。

```
DerivedReport.findings（29 条位点结论）
   │  _get_latest_genetic_report()                      training_plan_service.py
   ▼
TrainingRecommendationEngine.generate_recommendations(genetic_profile, goal,
                                                      feedback_profile, baseline)
   │  ① 数据质量门控（status/effect_applies/confidence）
   │  ② 23 条规则按 priority 降序应用（4 层）
   │  ③ clamp_recommendations() 夹紧 + 记录 conflicts/clamps_applied
   ▼
recommendations = {aerobic_ratio, strength_ratio, rest_days, intensity_modifier,
                   volume_modifier, exercise_substitutions, support_exercises,
                   training_restrictions, requires_medical_clearance,
                   halt_recommended, notes, conflicts, quality_gate, rules_version}
   ├── TrainingPlan.{aerobic_ratio, strength_ratio, rest_days_per_week,
   │                 intensity_modifier, volume_modifier, genetic_adjustment}
   ├── 会话动作替换（深蹲 → 腿举，经 exercise_aliases 解析）+ 支持肌群动作
   ├── TrainingAdjustmentLog（反馈调整的 previous/new + 触发规则 + 解释）
   └── genetic_adjustment = 解释 dict + 上述元数据
         ▼
GET /api/v1/training/plans/<plan_id> → plan.genetic_optimization / plan.last_adjustment
         ▼
frontend/training-plan-app.js → renderGeneticOptimization() + renderFeedbackAdjustment()
   （占比/强度/休息、安全提示、训练限制、最近一次反馈调整的前后 diff）
```

### 四层知识库（共 23 条规则，`Config.RULES_VERSION = 1.0.0`）

| 层 | 文件 | 条数 | 优先级 | 触发源 |
|---|---|---|---|---|
| safety | `rules/safety_rules.py` | 8 | 90-100 | 基因（结缔组织 + **心脏 LMNA/KCNQ1**） |
| bias | `rules/genetic_bias_rules.py` | 6 | 70-80 | 基因（占比） |
| recovery | `rules/recovery_rules.py` | 2 | 60 | 基因（恢复） |
| feedback | `rules/feedback_rules.py` | 7 | 45-90 | 周度训练反馈（Layer 4） |

规则字段：`{id, name, priority, layer, version, source, trigger, actions}`。
**改动规则必须递增 `Config.RULES_VERSION`**，并由 `tests/test_rule_registry.py` 校验字段完整、
基因型被现役面板定义、替换目标能在动作库解析到。

动作类型：`intensity_reduction` / `volume_reduction`（乘性）、`cardio_ratio` / `strength_ratio`（**赋值**）、
`rest_days`（取最大）、`exercise_substitute`、`add_support_exercises`、`add_warmup`、`recovery_techniques`、
`intensity_cap`、`medical_clearance`、`training_restriction`、`halt`、`add_note`。

### 数据质量门控（2026-10-10 新增，修复了一个真实矛盾）

规则触发前会过滤位点，以下位点**不得影响训练计划**（报告里仍然显示）：

- `status ∈ {panel_mismatch, error, not_called}`——报告已明确"拒绝解读"
- `effect_applies == false`——该位点影响不适用于此基因型（ALT(Hom) 的杂合携带者）
- `confidence_score < Config.MIN_CONFIDENCE_FOR_RULES`（默认 0.6）

修复前：`panel_mismatch` 的位点照样触发"肩关节保护"并下调强度——报告说无法解读、计划却照此调整。
被拦下的位点会随结果返回（`quality_gate.blocked`），前端显示"N 个位点未参与决策"。

### 安全边界（2026-10-10 起真正生效）

所有数值最终经 `config.clamp_recommendations()`：强度/训练量下界 `1 - MAX_*_REDUCTION`（0.7）、
有氧占比 `[0.1, 0.8]`、休息日 ≤ 4、每周递增 ≤ +5% 强度 / +10% 训练量、不得高于 1.0。
被夹紧的项记录在 `clamps_applied`。**注意行为变更**：真实报告场景的强度系数由 0.68（连乘结果）变为 0.70（下界）。

占比类动作仍是赋值语义（最后应用者胜），但覆盖过程会写进 `conflicts`，不再静默。训练目标目前只在没有占比规则命中时生效——
这是已知设计债，见 CLAUDE.md 待办。

### 训练反馈闭环（Layer 4，2026-10-10 新增）

```
submit_feedback（fatigue/soreness/pain/completion_rate/subjective_feedback）
   ▼  analyze_week_feedback()：周度聚合（avg_*、max_pain、pain_sessions、feedback_count、文本）
   ▼  FeedbackInterpreter：自由文本 → 结构化信号（sleep_quality/stress_level/red_flags/pain_mentions）
   ▼  engine + feedback_profile + baseline（上周数值，启用每周递增上限）
   ▼  POST /api/v1/training/plans/<id>/apply-adjustment
      → 更新 TrainingPlan 参数 + 写 TrainingAdjustmentLog（前后值/触发规则/解释/夹紧记录）
```

反馈规则要点：疼痛 ≥ 8 或心血管红旗症状 → `halt_recommended` + `requires_medical_clearance`（不得加量）；
疲劳 ≥ 5 / 酸痛 ≥ 7 / 完成率 < 75% / 睡眠差 → 降量或抑制递增；**只有**"疲劳 ≤ 3 且完成率 ≥ 90 且无痛无红旗"才递增。

量表以 `safety_check_service.validate_feedback_data()` 为准：`fatigue/soreness/pain` 0-10，`completion_rate` 0-100。

### LLM 的角色（两条硬边界）

**LLM 不决定任何数值**，只做两件事：

1. **解释**（`explainer.py`）：把已算出的调整转成自然语言；prompt 里带上最终数值，要求口径一致；失败回退模板。
2. **文本 → 信号**（`interpreter.py`）：把"睡不好/胸口闷"抽成 `sleep_quality` / `red_flags` 等信号，
   严格白名单校验，非法取值丢弃，并用关键词规则补齐红旗症状（保守方向）；失败回退纯关键词。

两个必须记住的坑：

1. `python app.py` **不会**自动读取 `.env`（只有 `flask run` 会）。`app.py` 现在显式 `load_dotenv()`；
   在此之前 LLM 永远是关闭状态，`JWT_SECRET_KEY` / `GENETIC_FILE_KEY` 也一直用开发默认值。
2. `openai==1.12.0` 与 `httpx>=0.28` 不兼容（`TypeError: Client.__init__() got an unexpected keyword
   argument 'proxies'`）。explainer / interpreter 显式传入自建的 `httpx.Client` 绕过，无需改依赖版本。

解释/信号生成与参数计算**相互隔离**：失败只退化为简化说明或关键词模式，不会丢掉已算出的参数。

### 动作替换落不了地的修复（2026-10-10）

规则说"推举 → 哑铃推举"，但动作库里没有该条目时会被静默跳过（动作直接消失）。现在：

- `exercise_aliases.EXERCISE_ALIASES` 处理同义词：`腿举 → 腿部下压`（同为 Leg Press）、`股二头肌弯举 → 腿部弯举`；
- `migrations.EXERCISE_SEED` 补齐 `哑铃推举` 等缺失动作，并成为**唯一**播种来源（此前两份清单内容不同，
  补进了没被使用的那一份）；
- 替换目标仍无法解析时写进 `genetic_adjustment.unresolved_substitutions` 并打日志，不再静默；
- `tests/test_rule_registry.py::test_substitution_targets_exist_in_exercise_library` 守门。

### 验证命令

```bash
cd backend
python -m pytest tests/test_rule_registry.py tests/test_engine_quality_and_limits.py -v   # 知识库 + 质量门控/边界
python -m pytest tests/test_feedback_layer.py -v                                          # Layer 4 规则 + 解释器
python -m pytest tests/test_apply_adjustment_api.py -v                                    # 闭环 API + 审计日志
python -m pytest tests/test_gene_to_training_e2e.py -v                                    # 上传→分析→计划→前端 JSON
python tests/verify_genetic_training_integration.py                                       # 合成数据端到端演示（内存库）
```

---

## 📋 目录

1. [概述](#概述)
2. [核心架构](#核心架构)
3. [基因面板](#基因面板)
4. [分析流程](#分析流程)
5. [评分算法](#评分算法)
6. [数据质量评估](#数据质量评估)
7. [实际示例](#实际示例)
8. [改进方向](#改进方向)
9. [代码索引](#代码索引)

---

## 概述

### 目标

从用户上传的 VCF 基因数据中提取运动相关 SNP 位点，分析其对运动表现的影响，并生成 **0-5 的类别有利度评分**（页面用多维雷达图呈现，详见"评分规则（启发式算法）"），用于：

- 个性化训练计划推荐
- 损伤风险预警
- 恢复能力评估
- 代谢特征分析

### 技术栈

- **VCF 解析**: `vcf_parser.py` (VCFParser, VCFQualityChecker)
- **分析引擎**: `genetic_analysis_engine.py` (GeneticAnalysisEngine)
- **服务层**: `genetic_analysis_service_v2.py` (GeneticAnalysisServiceV2)
- **基因面板**: `gene_panel_v3.json` (**29 个 SNP 位点 / 8 个类别**)

> 面板路径只在 `genetic_analysis_engine.DEFAULT_GENE_PANEL_PATH` 一处定义，
> 服务层与测试都从它取值，避免"报告用一个面板、测试验证另一个面板"。
> 下文的算法讲解以最初的 6 个位点举例，规则本身对全部位点通用。

---

## 核心架构

```
┌─────────────────────────────────────────────────────────────┐
│                    用户上传 VCF 文件                          │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  VCFParser (vcf_parser.py)                                  │
│  • 解析 VCF 格式                                             │
│  • 提取基因型 (GT 字段)                                      │
│  • 质量检查 (GQ, FILTER)                                    │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  GeneticAnalysisEngine (genetic_analysis_engine.py)         │
│  • 匹配 gene_panel_v3.json 中的 29 个 SNP                  │
│  • 基因型转换 (0/1 → CT)                                    │
│  • 表型解读 (phenotype, training_impact)                    │
│  • 数据质量评估 (quality_score)                             │
│  • 置信度计算 (confidence_score)                            │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  _calculate_category_scores (genetic_analysis_service_v2.py)│
│  • 启发式评分规则 (2.0-4.5 分)                              │
│  • 置信度加权调整                                            │
│  • 类别平均分计算                                            │
│  • 输出: 各类别（现为 7 个）的 0-5 有利度评分              │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  DerivedReport (models.py)                                  │
│  • summary: 类别评分 JSON                                   │
│  • findings: 详细 SNP 结果 JSON                             │
│  • 保存到数据库                                              │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  API 响应 (routes/genetic_v2.py)                            │
│  • GET /api/v1/genetic/reports/{id}                         │
│  • 返回 summary 和 findings                                 │
└─────────────────────┬───────────────────────────────────────┘
                      ↓
┌─────────────────────────────────────────────────────────────┐
│  前端显示 (genes-app.js)                                    │
│  • 星级可视化 (⭐⭐⭐⭐☆)                                     │
│  • 数字评分 (3.8)                                           │
└─────────────────────────────────────────────────────────────┘
```

---

## 基因面板

### SNP 位点列表

当前面板包含 **29 个 SNP 位点**，覆盖 **8 个运动能力类别**：

> 下表列出面板中最核心的 6 个位点用于说明数据结构；完整定义见 `gene_panel_v3.json`。
> v3 还包含 `cardiac_risk`（LMNA、KCNQ1）与 `motivation`（PAPSS2）等类别。

| 基因 | rsID | 染色体 | 类别 | 表型 | 证据强度 | 损伤预警 |
|------|------|--------|------|------|----------|----------|
| **ACTN3** | rs1815739 | 11 | power | 快肌纤维功能 | 中等 | ❌ |
| **ACE** | rs1799752 | 17 | endurance | 心血管适应能力 | 强 | ❌ |
| **SOD2** | rs4880 | 6 | recovery | 抗氧化能力 | 中等 | ❌ |
| **IL6** | rs1800795 | 7 | recovery | 炎症反应 | 中等 | ❌ |
| **ADRB2** | rs1042713 | 5 | metabolism | 代谢效率 | 中等 | ❌ |
| **COL1A1** | rs1800012 | 17 | injury_risk | 韧带肌腱强度 | 中等 | ✅ |

> **FTO 位点已于 2026-10-11 更换**（`RULES_VERSION` 1.0.0 → 1.0.1）：
> `rs9939609`(GRCh38 chr16:53,786,615 T>A) → **`rs1421085`(GRCh38.p14 chr16:53,767,042 T>C，GRCh37 chr16:53,800,954)**，
> 风险等位基因为 **C**；`bias_006 肥胖风险管理` 的触发基因型随之由 `AA` 改为 `CC`，
> `TT`（低风险纯合）不触发。坐标由产品方按 GRCh38.p14 提供（本环境无法访问 Ensembl/dbSNP 复核）。
> 注意两者是**不同位点**：只改 rsID 而不改坐标/等位基因会让查找静默失效。

### 类别定义

```json
{
  "power": "爆发力 - 影响快肌纤维功能和短时间高强度输出",
  "endurance": "耐力 - 影响有氧能力和长时间运动表现",
  "recovery": "恢复能力 - 影响运动后炎症反应和恢复速度",
  "metabolism": "代谢 - 影响能量代谢和体重管理",
  "injury_risk": "损伤风险 - 影响软组织强度和损伤易感性"
}
```

### 证据字段（`evidence_schema_version: 2`，2026-10-11 规范化）

面板里每个位点的证据信息分三个字段，各有明确职责（曾经三类内容混在一个字段里且类型不一致，
直接导致前端 `.map()` 崩溃、并被误报成"分析失败"）：

| 字段 | 含义 | 约束 | 校验 |
|------|------|------|------|
| `references` | **只放文献** | `list[str]`；每项要么 `PMID: 12345678`，要么期刊引用（含年份+卷期，或 `[J]`/`et al`） | `GenePanel.problems()` + `looks_like_citation()` |
| `evidence_note` | 证据说明 / 来源标注说明 | `str`（可为空）；**不得含可解析的 PMID** | 同上 |
| `source_label` | 来源体系 | `万因` / `gnomAD` / `BGE` / `null` | 同上 |

- 归一化实现：`gene_panel.split_references()`（兼容旧的字符串/数组混合）、
  `gene_panel.normalize_evidence_fields()`（幂等）；批量迁移走 `normalize_gene_panel.py`（含备份）。
- **`万因` 是体系名，不是文献**：在《万因趣享版-报告结构与内容总表V1.15》里它是
  「所属体系 / 人群频率数据来源」的名称（该列取值 `gnomAD` 85 / `BGE` 20 / `万因` 3）。
  总表「6. 位点列表详情 → 备注」列全表仅 6 处非空、其中 4 处是文献，**唯一落在本面板的是
  IL6 rs1800795**（Naval J 等 2014，已由 `normalize_gene_panel.MASTER_TABLE_CITATIONS` 合入）；
  被标 `万因` 的 6 个位点在总表里**没有**文献 → 保持空引用，只记 `source_label`，不编造。
- 面板当前分布：29 个位点中 19 个有引用（含 1 条期刊引用）、15 个有证据说明、6 个带 `source_label=万因`。

### 基因型定义示例

**ACTN3 (rs1815739)**

```json
{
  "ref_allele": "C",
  "alt_allele": "T",
  "genotype_effects": {
    "CC": {
      "phenotype": "快肌纤维优势，爆发力倾向",
      "training_impact": "适合短跑、举重等爆发力项目",
      "recommendations": ["力量训练", "爆发力训练", "短距离冲刺"]
    },
    "CT": {
      "phenotype": "快慢肌纤维平衡",
      "training_impact": "全能型，适应多种运动模式",
      "recommendations": ["混合训练", "中长距离项目", "综合体能"]
    },
    "TT": {
      "phenotype": "慢肌纤维优势，耐力倾向",
      "training_impact": "适合长跑、自行车等耐力项目",
      "recommendations": ["耐力训练", "有氧运动", "长距离项目"]
    }
  }
}
```

---

## 分析流程

### 1. VCF 解析

**文件**: `vcf_parser.py`  
**类**: `VCFParser`

```python
# 单遍流式扫描：只保留面板位点（v3.1 起）
parser = VCFParser('user_genome.vcf.gz')   # 路径 / 流 / 工厂函数均可
parser.parse_header()                      # 只读头部，代价极低
index = parser.scan_positions([('11', 66560624), ('6', 159692840)])

record = index.get('11', 66560624)
# 返回:
{
    'chrom': '11',                  # 'chr11' 会被规范化
    'pos': 66560624,
    'rsid': None,                   # GATK/GIAB call set 的 ID 列通常是 '.'
    'ref': 'C', 'alt': 'T',
    'genotype': '1/1',              # 原始 GT
    'genotype_quality': 114,        # GQ
    'filter': 'PASS',
    'alleles': ['C', 'T'],          # 该记录的 REF/ALT 表
    'ac': [2], 'an': 2,             # INFO 原始值，供 §5 后备推断
}
```

**注意**：`parse()` 只用于预览/校验（`preview_limit` 默认 1000 条）。它**不是**查找表——早期版本用预览结果做分析，导致所有全基因组上传都查不到位点。

### 2. 基因型转换

**文件**: `genetic_analysis_engine.py`  
**方法**: `_parse_genotype()`

将 VCF 数字编码转换为字母基因型（实现见 `genotype_classifier.py`，规格见 `genes.md`）：

```python
# 规则（先按 GT 编号取该记录自己的 REF/ALT 碱基）
'0/0' + ref='C', alt='T' → 'CC'  # 纯合参考
'0/1' + ref='C', alt='T' → 'CT'  # 杂合
'1/1' + ref='C', alt='T' → 'TT'  # 纯合变异
'1/2' + alt=['T','A']    → 'AT'  # 复合杂合（多 ALT 按编号取碱基）
'0/.'  → PARTIAL_MISSING         # 不是杂合！旧实现会误判为杂合
'./.'  → MISSING
'1'    → HAPLOID                 # 单倍体（男性 X/Y），不判纯合/杂合

# 字母排序（除 I/D 外）
allele1='T', allele2='C' → sorted → 'CT'

# 特殊处理: ACE I/D 插入缺失
'0/1' + ref='I', alt='D' → 'ID'  # 保持原始顺序（排序会得到面板未定义的 'DI'）
```

面板等位基因与记录不一致时（既不是相同、互换，也不是反向互补），
`resolve_orientation()` 返回 `panel_mismatch`，该位点直接拒绝解读。

### 3. 表型解读

**文件**: `genetic_analysis_engine.py`  
**方法**: `_analyze_snp()`

根据面板（现役 `gene_panel_v3.json`）查找对应表型：

```python
genotype = 'CT'  # 面板方向上的基因型
snp = panel['snps'][0]  # ACTN3

# 查找解读
effect = snp['genotype_effects']['CT']
# 返回:
{
    'phenotype': '快慢肌纤维平衡',
    'interpretation': '部分 ACTN3 表达',
    'training_impact': '全能型，适应多种运动模式',
    'recommendations': ['混合训练', '中长距离项目']
}
```

结果里同时给出 `vcf_genotype`（hg38 正向链原始基因型，如 `G/G`）与
`allele_orientation`（面板与该记录的关系），便于前端/审计核对。

`alt_requires_homozygous: true` 的位点（源表格写作 `ALT(Hom)`）在杂合时
`effect_applies = false`，表型取 REF 表型，训练建议也不会被该 ALT 影响触发。

### 4. 数据质量评估

**文件**: `genetic_analysis_engine.py`  
**方法**: `_assess_snp_quality()`

基于 VCF 的 **GQ (Genotype Quality)** 字段评分：

```python
def _assess_snp_quality(variant):
    gq = variant.get('genotype_quality')
    
    # 质量分级
    if gq >= 30:
        quality_score = 1.0   # 高质量 (99.9% 准确)
    elif gq >= 20:
        quality_score = 0.8   # 良好 (99% 准确)
    elif gq >= 10:
        quality_score = 0.6   # 中等 (90% 准确)
    elif gq is not None:
        quality_score = 0.3   # 低质量
    else:
        quality_score = 0.5   # 未知质量
    
    # FILTER 惩罚
    if variant['filter'] not in ['PASS', '.']:
        quality_score *= 0.7  # 降低 30%
    
    return {
        'quality_score': quality_score,
        'genotype_quality': gq,
        'filter_status': variant['filter']
    }
```

### 5. 置信度计算

**文件**: `genetic_analysis_engine.py`  
**方法**: `_calculate_confidence()`

结合 **数据质量** 和 **文献证据强度**：

```python
def _calculate_confidence(data_quality, evidence_strength):
    quality_score = data_quality['quality_score']
    
    # 证据权重
    evidence_weights = {
        '强': 1.0,      # 多项大规模研究支持
        '中等': 0.85,    # 有一定研究支持
        '较弱': 0.7      # 初步研究证据
    }
    evidence_weight = evidence_weights.get(evidence_strength, 0.7)
    
    # 加权平均 (数据质量 60%, 证据强度 40%)
    confidence = quality_score * 0.6 + evidence_weight * 0.4
    
    return round(confidence, 2)
```

**示例**：

```python
# ACE 基因 (强证据)
quality_score = 1.0  # GQ=30
evidence_weight = 1.0  # 强证据
confidence = 1.0 × 0.6 + 1.0 × 0.4 = 1.00

# ACTN3 基因 (中等证据)
quality_score = 0.8  # GQ=25
evidence_weight = 0.85  # 中等证据
confidence = 0.8 × 0.6 + 0.85 × 0.4 = 0.82
```

---

## 评分算法

### 核心方法

**文件**: `genetic_analysis_service_v2.py`  
**方法**: `_calculate_category_scores()`  
**行号**: 475-559

### 算法流程

```python
def _calculate_category_scores(snp_results):
    """
    将 SNP 分析结果转换为各类别的 0-5 有利度评分（前端用雷达图呈现）
    
    Args:
        snp_results: List[Dict] - 每个 SNP 的分析结果
    
    Returns:
        Dict - 每个类别的平均评分
        {
            'power': {'score': 3.5, 'count': 1},
            'endurance': {'score': 4.0, 'count': 1},
            ...
        }
    """
```

### 评分规则（启发式算法）

> ✅ **当前实现（权威，2026-10-11 校准）**：`genetic_analysis_service_v2._calculate_category_scores()`
> / `_score_result()`。要点：
>
> 1. **只有这些位点参与评分**：`status ∈ {detected, inferred_hom_ref}` 且
>    `effect_applies ≠ false`。`panel_mismatch` / `error` / `not_called` / 影响不适用的位点
>    **不进分子也不进分母**（否则"拒绝解读"会变成扣分）。
> 2. **每个位点先得一个 0-5 的"有利度"**：
>    | 类别 | 依据 |
>    |---|---|
>    | `injury_risk` / `cardiac_risk` | 按 `genotype_class`：`HOM_REF` 4.5 / `HET` 3.0 / `HOM_ALT` 2.0（面板文案把参考型描述为"无额外风险"） |
>    | `power` | 表型含"快肌/爆发"→4.0；"慢肌"→2.0；"平衡"→3.0 |
>    | `endurance` | 表型含"耐力"→4.0；"平衡"→3.0 |
>    | `recovery` | 表型含"优秀/较强/良好"→4.0；"较弱/不足/较慢"→2.5 |
>    | `metabolism` | 3.0（该维度面板文案不足以判定优劣，保持中性） |
>    | 其它 | 2.5（中性） |
> 3. **再按置信度折向中性**：`score × confidence + 2.5 × (1 - confidence)`，
>    其中 `confidence = 数据质量 × 0.6 + 文献证据强度权重 × 0.4`
>    （证据强度：强 1.0 / 中等 0.85 / 较弱 0.7）。**低置信度的位点拉不动分数**。
> 4. **类别分 = 该类别所有可评分位点的算术平均**（保留 1 位小数），并带上 `count`（参与评分的位点数）。
>    `count` 就是"这个分基于几个位点"的答案，前端会显示出来。
> 5. **没有可评分位点的类别不出现在报告里**（历史遗留的 `other: {score: 0.0, count: 0}` 已移除）——
>    空类别会被误读成"这一维只有 0 分"。
> 6. **这不是临床或统计评分**：它只是把面板里"该基因型的表型/训练影响"文案映射成数字后取平均，
>    不预测运动成绩，也不能用于诊断。前端在雷达图下方明确写出这一点。
>
> 页面表现：`genes.html` 用**多维雷达图**呈现（取代原来的星级），每根轴标注「维度 / 得分 / 位点数」；
> 维度不足 3 个时退化成条形列表。

#### 1. **爆发力 (Power)**（示例实现）

```python
category = 'power'
score = 2.5  # 默认中性

# 基于表型关键词
phenotype = result['phenotype_conclusion'].lower()

if '快肌' in phenotype or '爆发' in phenotype:
    score = 4.0  # 快肌优势 → 高爆发力
elif '慢肌' in phenotype:
    score = 2.0  # 慢肌优势 → 低爆发力
```

**映射表**：

| ACTN3 基因型 | 表型 | 原始分数 |
|-------------|------|---------|
| CC | 快肌纤维优势 | 4.0 |
| CT | 快慢肌平衡 | 2.5 |
| TT | 慢肌纤维优势 | 2.0 |

#### 2. **耐力 (Endurance)**

```python
category = 'endurance'
genotype = result['user_genotype'].lower()

if 'ii' in genotype:  # ACE II
    score = 4.5  # 最佳耐力基因型
elif 'dd' in genotype:  # ACE DD
    score = 4.0  # 爆发力型
else:  # ID
    score = 3.0  # 平衡型

# 或基于关键词
if '耐力' in phenotype:
    score = 4.5
```

**映射表**：

| ACE 基因型 | 表型 | 原始分数 |
|-----------|------|---------|
| II | 耐力优势型 | 4.5 |
| ID | 平衡型 | 3.0 |
| DD | 爆发力优势型 | 4.0 |

#### 3. **恢复能力 (Recovery)**

```python
category = 'recovery'

if '恢复' in phenotype or '抗氧化' in phenotype:
    if 'tt' in genotype:  # SOD2 TT (低活性)
        score = 4.5  # 注意: 这里有误，应该是较低分
    else:
        score = 3.5
```

**映射表**：

| 基因 | 基因型 | 表型 | 原始分数 |
|------|-------|------|---------|
| SOD2 | TT | 氧化应激敏感 | 2.0* |
| SOD2 | TC | 正常抗氧化 | 3.0 |
| SOD2 | CC | 优秀抗氧化 | 4.5 |
| IL6 | GG | 炎症反应强 | 2.5 |
| IL6 | GC | 正常炎症 | 3.0 |
| IL6 | CC | 炎症反应弱 | 3.5 |

*注意: 当前代码对 SOD2 TT 的评分可能有误（第 525 行），需要修正。

#### 4. **代谢 (Metabolism)**

```python
category = 'metabolism'
score = 3.0  # 大多数代谢变异为中性表型
```

**映射表**：

| ADRB2 基因型 | 表型 | 原始分数 |
|-------------|------|---------|
| AA | 较低脂肪代谢 | 2.5 |
| AG | 中等脂肪代谢 | 3.0 |
| GG | 较高脂肪代谢 | 3.5 |

#### 5. **损伤风险 (Injury Risk)**

```python
category = 'injury_risk'

# 注意: 风险越高，分数越低
if '风险' in phenotype or 'risk' in phenotype.lower():
    score = 2.0  # 高风险 = 低分
else:
    score = 4.0  # 低风险 = 高分
```

**映射表**：

| COL1A1 基因型 | 表型 | 损伤风险 | 原始分数 |
|--------------|------|---------|---------|
| GG | 正常结缔组织 | 正常 | 4.0 |
| GT | 略低结缔组织 | 略高 | 3.0 |
| TT | 较低结缔组织 | 高 | 2.0 |

### 置信度加权

```python
# 根据置信度调整分数（回归到中性值 2.5）
confidence = result['confidence_score']  # 0-1
adjusted_score = score * confidence + 2.5 * (1 - confidence)
```

**示例**：

```python
# 高置信度
original_score = 4.5
confidence = 0.9
adjusted = 4.5 * 0.9 + 2.5 * 0.1 = 4.05 + 0.25 = 4.30

# 低置信度
original_score = 4.5
confidence = 0.5
adjusted = 4.5 * 0.5 + 2.5 * 0.5 = 2.25 + 1.25 = 3.50
```

### 类别平均分

```python
# 每个类别可能有多个 SNP
# 例如 recovery 有 SOD2 和 IL6

scores = [4.3, 3.0]  # 两个 SNP 的调整后分数
avg_score = sum(scores) / len(scores)
final_score = round(avg_score, 1)

# (4.3 + 3.0) / 2 = 3.65 → 3.7
```

### 缺失位点处理

```python
# 变异型 call set（不写 0/0）：缺失 = 纯合参考，参与评分
if status == 'inferred_hom_ref':
    score = _score_result(result)      # quality_score = 0.6，非直接观测

# 全位点/gVCF 或位点确实无法判定：不计分，但保留 count=0 以便前端提示
if count == 0:
    result[category] = {
        'score': 0.0,
        'count': 0
    }
```

`overall_coverage.coverage_rate = (detected + inferred_hom_ref) / total`，
因此一份正常的全基因组 VCF 覆盖率接近 1.0，而不是旧实现的 0.0。

---

## 数据质量评估

### GQ (Genotype Quality) 标准

| GQ 值 | 准确率 | quality_score | 评级 |
|-------|--------|---------------|------|
| ≥ 30 | 99.9% | 1.0 | 高质量 ⭐⭐⭐⭐⭐ |
| 20-29 | 99% | 0.8 | 良好 ⭐⭐⭐⭐ |
| 10-19 | 90% | 0.6 | 中等 ⭐⭐⭐ |
| 1-9 | <90% | 0.3 | 低质量 ⭐⭐ |
| None | 未知 | 0.5 | 未知 ⭐⭐⭐ |

### FILTER 状态

| FILTER | 含义 | 质量影响 |
|--------|------|---------|
| PASS | 通过质控 | 无影响 |
| . | 未过滤 | 无影响 |
| LowQual | 低质量 | -30% |
| 其他 | 未通过质控 | -30% |

### 置信度分级

| confidence_score | 可信度 | 建议 |
|-----------------|--------|------|
| ≥ 0.8 | 高 | 可直接应用于训练建议 |
| 0.6-0.79 | 中等 | 结合实际表现验证 |
| < 0.6 | 低 | 仅供参考 |

---

## 实际示例

### 输入数据

**用户 VCF 基因型**：

```
ACTN3 (rs1815739): 0/1 → CT
ACE (rs1799752): I/D → ID
SOD2 (rs4880): 0/0 → TT
IL6 (rs1800795): 0/1 → GC
ADRB2 (rs1042713): 0/1 → AG
COL1A1 (rs1800012): 0/0 → GG
```

### 处理过程

#### 步骤 1: 提取基因型和质量

| 基因 | 基因型 | GQ | FILTER | quality_score |
|------|-------|----|--------|---------------|
| ACTN3 | CT | 30 | PASS | 1.0 |
| ACE | ID | 35 | PASS | 1.0 |
| SOD2 | TT | 28 | PASS | 0.8 |
| IL6 | GC | 32 | PASS | 1.0 |
| ADRB2 | AG | 30 | PASS | 1.0 |
| COL1A1 | GG | 25 | PASS | 0.8 |

#### 步骤 2: 计算置信度

| 基因 | quality_score | evidence_strength | confidence |
|------|---------------|-------------------|------------|
| ACTN3 | 1.0 | 中等 (0.85) | 1.0×0.6 + 0.85×0.4 = 0.94 |
| ACE | 1.0 | 强 (1.0) | 1.0×0.6 + 1.0×0.4 = 1.00 |
| SOD2 | 0.8 | 中等 (0.85) | 0.8×0.6 + 0.85×0.4 = 0.82 |
| IL6 | 1.0 | 中等 (0.85) | 1.0×0.6 + 0.85×0.4 = 0.94 |
| ADRB2 | 1.0 | 中等 (0.85) | 1.0×0.6 + 0.85×0.4 = 0.94 |
| COL1A1 | 0.8 | 中等 (0.85) | 0.8×0.6 + 0.85×0.4 = 0.82 |

#### 步骤 3: 应用评分规则

| 基因 | 类别 | 基因型 | 表型 | 原始分数 | confidence | 调整后分数 |
|------|------|--------|------|----------|-----------|------------|
| ACTN3 | power | CT | 快慢肌平衡 | 2.5 | 0.94 | 2.5×0.94 + 2.5×0.06 = 2.5 |
| ACE | endurance | ID | 平衡型 | 3.0 | 1.00 | 3.0×1.0 + 2.5×0.0 = 3.0 |
| SOD2 | recovery | TT | 氧化应激敏感 | 2.0 | 0.82 | 2.0×0.82 + 2.5×0.18 = 2.09 |
| IL6 | recovery | GC | 正常炎症 | 3.0 | 0.94 | 3.0×0.94 + 2.5×0.06 = 2.97 |
| ADRB2 | metabolism | AG | 中等代谢 | 3.0 | 0.94 | 3.0×0.94 + 2.5×0.06 = 2.97 |
| COL1A1 | injury_risk | GG | 正常强度 | 4.0 | 0.82 | 4.0×0.82 + 2.5×0.18 = 3.73 |

#### 步骤 4: 类别汇总

```json
{
  "power": {
    "score": 2.5,
    "count": 1
  },
  "endurance": {
    "score": 3.0,
    "count": 1
  },
  "recovery": {
    "score": 2.5,  // (2.09 + 2.97) / 2 = 2.53 → 2.5
    "count": 2
  },
  "metabolism": {
    "score": 3.0,
    "count": 1
  },
  "injury_risk": {
    "score": 3.7,
    "count": 1
  }
}
```

### 输出显示

#### API 响应

```json
{
  "code": 0,
  "message": "success",
  "data": {
    "report_id": "uuid-xxx",
    "summary": {
      "power": {"score": 2.5, "count": 1},
      "endurance": {"score": 3.0, "count": 1},
      "recovery": {"score": 2.5, "count": 2},
      "metabolism": {"score": 3.0, "count": 1},
      "injury_risk": {"score": 3.7, "count": 1}
    }
  }
}
```

#### 前端显示

```
📊 你的运动基因概览

爆发力    ⭐⭐☆☆☆ 2.5
耐力      ⭐⭐⭐☆☆ 3.0
恢复能力  ⭐⭐☆☆☆ 2.5
代谢效率  ⭐⭐⭐☆☆ 3.0
损伤风险  ⭐⭐⭐⭐☆ 3.7
```

---

## 改进方向

### 当前问题

#### 1. **评分算法过于简单**

```python
# 当前: 关键词匹配 + 硬编码规则
if '快肌' in phenotype:
    score = 4.0
```

**问题**：
- 没有考虑基因间相互作用
- 缺乏人群分布校准
- 评分标准不够精细

**改进方案**：
- 建立更精细的基因型-分数映射表
- 引入多基因加权模型
- 使用人群百分位数校准

#### 2. **SOD2 TT 评分错误**

```python
# 第 525 行 - 当前代码
if 'tt' in genotype:  # SOD2 TT
    score = 4.5  # ❌ 错误: TT 是低活性，应该是低分
```

**修正**：

```python
if gene == 'SOD2':
    if 'cc' in genotype:  # CC = 高活性
        score = 4.5
    elif 'tc' in genotype:  # TC = 中等
        score = 3.0
    else:  # TT = 低活性
        score = 2.0
```

#### 3. **缺失位点处理**（已于 2026-10-10 修复）

```python
# 旧实现: 缺失位点 → 0.0 分，并计入质量失败
if count == 0:
    result[category] = {'score': 0.0, 'count': 0}
```

**问题**：
- 0 分给人"没有这个能力"的错误印象
- 变异型 call set 中缺失其实等于纯合参考，直接丢弃浪费了可用信息

**现状**：变异型 VCF 的缺失位点按纯合参考解读（`inferred_hom_ref`，
`quality_score = 0.6`，报告中标明为推定值），质量检查也不再把它算作失败。
`HG00759.hard-filtered.vcf.gz` 因此从 0/29 变成 13 个直接观测 + 16 个推定参考，
覆盖率 1.0。

**仍待改进**：类别内全部位点都无法判定时，用人群平均值（2.5）而非 0 填充：

```python
if count == 0:
    result[category] = {
        'score': 2.5,  # 人群平均值
        'count': 0,
        'imputed': True  # 标记为推算值
    }
```

#### 4. **类别权重未考虑**

```python
# 当前: 所有基因贡献相同
avg_score = sum(scores) / len(scores)
```

**改进方案**：

```python
# 根据证据强度加权
weights = []
for result in snp_results:
    weight = evidence_weights[result['evidence']['strength']]
    weights.append(weight)

weighted_avg = sum(s*w for s,w in zip(scores, weights)) / sum(weights)
```

#### 5. **缺少多基因相互作用**

当前评分独立计算每个 SNP，未考虑：

- ACTN3 TT + ACE II = 超级耐力型
- ACTN3 CC + ACE DD = 超级爆发力型
- SOD2 TT + IL6 GG = 恢复困难型

**改进方案**：

```python
def _apply_interaction_effects(category_scores, snp_results):
    """应用多基因相互作用调整"""
    
    # 超级耐力组合
    actn3 = get_genotype(snp_results, 'ACTN3')
    ace = get_genotype(snp_results, 'ACE')
    
    if actn3 == 'TT' and ace == 'II':
        category_scores['endurance']['score'] += 0.5  # 加成
        category_scores['power']['score'] -= 0.3  # 惩罚
    
    # 超级爆发力组合
    if actn3 == 'CC' and ace == 'DD':
        category_scores['power']['score'] += 0.5
        category_scores['endurance']['score'] -= 0.3
    
    return category_scores
```

### 未来优化方向

1. **引入机器学习模型**
   - 训练多基因-表型预测模型
   - 使用实际运动表现数据校准

2. **人群分布校准**
   - 使用 1000 Genomes 东亚人群数据
   - 将评分转换为百分位数

3. **置信区间**
   - 提供评分范围 (2.5-3.5)
   - 显示不确定性

4. **动态更新**
   - 根据用户训练数据反馈调整
   - 个性化校准

---

## 代码索引

### 核心文件

| 文件 | 功能 | 优先级 |
|------|------|--------|
| `genes.md` | 基因型判定规格（纯合/杂合/缺失/多 ALT/单倍体） | P0 |
| `gene_panel_v3.json` | 现役基因面板（29 位点 / 8 类别，GRCh38 坐标） | P0 |
| `gene_panel.py` | 面板加载、`(Hom)` 归一化、数据校验 | P0 |
| `genotype_classifier.py` | `genes.md` 实现 + 等位基因方向判定 | P0 |
| `vcf_parser.py` | 头部解析、单遍流式按位点扫描、质量检查 | P0 |
| `genetic_analysis_engine.py` | 分析入口（`analyze_vcf`）与单个位点解读 | P0 |
| `genetic_analysis_service_v2.py` | 上传、加密存储、分析任务编排、类别评分 | P0 |
| `genetic_file_crypto.py` | 分块加解密（v1）与旧 XOR 格式（v0）读取 | P0 |
| `routes/genetic_v2.py` | 基因分析 API | P1 |
| `normalize_gene_panel.py` | 面板数据修复脚本（坐标修正 + 归一化） | P1 |
| `verify_hg00759_analysis.py` | 真实全基因组文件端到端验证脚本 | P1 |
| `recover_sqlite_rows.py` | 误删表后的 SQLite 行恢复工具 | P2 |

### 关键函数

```python
# VCF 解析（位置查找，单遍流式）
VCFParser.parse_header()                     # vcf_parser.py
VCFParser.scan_positions(targets)            # vcf_parser.py  ← 分析用查找
VCFQualityChecker.assess_quality()           # vcf_parser.py

# 基因型判定
classify_genotype(gt_raw)                    # genotype_classifier.py
resolve_orientation(panel_ref, panel_alt, vcf_ref, vcf_alt)   # genotype_classifier.py
infer_from_info(ac, an)                      # genotype_classifier.py (genes.md §5)

# 基因分析
GeneticAnalysisEngine.analyze_vcf(parser, genome)  # genetic_analysis_engine.py
GeneticAnalysisEngine._analyze_snp(...)            # genetic_analysis_engine.py
GeneticAnalysisEngine._assess_record_quality(...)  # genetic_analysis_engine.py
GeneticAnalysisEngine._calculate_confidence(...)   # genetic_analysis_engine.py

# 服务层
GeneticAnalysisServiceV2.upload_vcf_file(...)             # 流式落盘 + 加密
GeneticAnalysisServiceV2.start_analysis(..., background=) # 后台线程
GeneticAnalysisServiceV2._calculate_category_scores(...)  # 评分
GeneticAnalysisServiceV2._run_analysis_v2(...)            # 流程编排
```

### 数据模型

```python
# models.py
GeneticFile       # VCF 文件元数据
AnalysisJob       # 分析任务
DerivedReport     # 分析报告
  - summary       # JSON: 类别评分
  - findings      # JSON: 详细 SNP 结果
```

### API 端点

```python
# routes/genetic_v2.py
POST   /api/v1/genetic/files/upload              # 上传 VCF
POST   /api/v1/genetic/files/{id}/analyze        # 开始分析
GET    /api/v1/genetic/jobs/{id}                 # 查询状态
GET    /api/v1/genetic/reports/{id}              # 获取报告
```

---

## 附录

### 参考文献

- ACTN3: PMID 12879365, 18043716
- ACE: PMID 9856948, 10731132
- SOD2: PMID 16400617, 19299006
- IL6: PMID 17476112, 18974721
- ADRB2: PMID 11893776, 16926246
- COL1A1: PMID 19193041, 23821469

### 术语表

- **SNP**: Single Nucleotide Polymorphism，单核苷酸多态性
- **rsID**: Reference SNP cluster ID，dbSNP 数据库编号
- **VCF**: Variant Call Format，变异调用格式
- **GT**: Genotype，基因型字段
- **GQ**: Genotype Quality，基因型质量分数
- **I/D**: Insertion/Deletion，插入/缺失多态性
- **GRCh37/38**: Genome Reference Consortium Human Build，参考基因组版本

### 联系方式

如有疑问或建议，请联系：
- GitHub Issues: https://github.com/sportif/sportif
- Email: dev@sportif.com

---

**文档结束**
