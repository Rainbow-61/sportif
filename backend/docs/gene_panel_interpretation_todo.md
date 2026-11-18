# `interpretation`（机制层）待补清单

`gene_panel_v3.json` 的 `genotype_effects[GT].interpretation` 是**机制层**文案：这个基因型让
**基因产物 / 通路**发生了什么变化。字段职责与守门见 `GENETIC_ANALYSIS_LOGIC.md`
「文案字段契约」；校验用 `pytest tests/test_panel_text_contract.py`（底层是
`gene_panel.text_contract_problems()`）。

**为什么有这么多 `待补充`**：面板自己的 `description` 只给了"与 X 相关"这类**相关性**描述，
没有可复核的分子后果（本环境连不上 dbSNP / Ensembl，写不出能二次核对的机制），
按"不编造机制"的约定统一留成 `待补充`。**它是待办，不是终态。**

## 进度

- ✅ **已补**：ACTN3、SOD2、IL6、ADRB2、COL1A1、AMPD1、PPARD、HIF1A、LMNA、KCNQ1、FTO、PPARG（12 个位点，
  这些的 `description` 里本来就给了变异命名）；CHST3、GDF5、COL12A1（2026-10-16 人工补写）。
- ⏳ **仍待补**：13 个位点 / 39 条 —— 下表。

## 填写注意

- **只改 `interpretation` 这三个字**（`待补充` → 机制文案）。`phenotype` 是雷达图分数的关键词来源
  （power/endurance/recovery 三类按 `快肌`/`爆发`/`慢肌`/`平衡`/`耐力`/`优秀`/`较强`… 判分），
  改它要同步改 `tests/test_panel_text_contract.py` 的 `KEYWORD_SCORE_SNAPSHOT`。
- 长度与 ACTN3 一致即可：**一句话、10-25 字**。不要写训练建议（那是 `training_impact`），
  不要抄表型（那是 `phenotype`），不要追加"表现提升"这类促销词（守门测试会抓）。
- ⚠️ **四个 `(Hom)` 位点的杂合条目（COL12A1 `AG`、MMP3 `CT`、AMPD1 `CT`、MYBPC3 `AG`）：
  正文可以手写，但两个标志由代码强制**（2026-10-16 改）。以前加载器会整段覆盖这四个条目
  （换成参考型文案 + 自动 `note`），手写的内容是**死文字** —— `note` 末尾少一个「（Hom）」
  就被静默改写，一周里踩了两次。现在 `_normalize_genotype_effects()` **保留手写正文**，
  只强制 `effect_applies=false` / `carrier=true`（杂合携带者永远不会被当成纯合变异）。
  两条守门：`test_hand_written_carrier_text_survives_normalization`、
  `test_carrier_must_not_copy_the_alt_phenotype`（**别把 ALT 的 `phenotype` 抄到携带者身上**）。
- ⚠️ 改完面板正文要**递增 `version`**（当前 `3.0.2` → `3.0.3`），并同步
  `frontend/i18n/genes.js` 的 `genes_consent_panel_version`（zh + en）与
  `frontend/genes-app.js` 里那行的内联兜底 —— `consent-gene-accuracy.test.mjs` 与
  `page-integrity.test.mjs` 会同时校验这三处。**`panel_version` 是报告溯源的唯一凭据**
  （报告页显示它，`reinterpret_history` 记录它），不递增就等于两次不同的解读挂同一个版本号。

## 清单（13 个位点 / 39 条）

| 基因 (rsID) | 类别 | 面板 `description`（现有唯一依据） | 待补基因型 | 这些基因型的表型 |
|---|---|---|---|---|
| MMP3 (rs679620) | injury_risk | 与肌腱/韧带损伤风险相关，不同研究的风险等位基因方向不一致 | CC / TT / CT ⚠️ | CC：软组织损伤风险无额外升高；TT：韧带损伤风险较高；CT：同 CC（会被生成覆盖） |
| SMOC1 (rs227425) | injury_risk | 全基因组显著的骨密度位点（14q24.2），G等位基因倾向降低骨密度 | TT / GG / GT | TT：骨密度相对较高；GG：骨密度降低倾向，骨质疏松易发；GT：骨密度处于中等水平 |
| NAT2 (rs1208) | power | 与无氧效率较高相关 | GG / AA / AG | GG：无氧效率处于常规水平；AA：无氧效率高；AG：无氧效率中等偏高 |
| VEGFA (rs2010963) | endurance | C等位基因与耐力表现相关 | GG / CC / CG | GG：抗阻训练的适应优于耐力训练；CC：有氧耐力训练反应潜力较好；CG：有氧耐力训练反应潜力中等 |
| PAPSS2 (rs10887741) | motivation | 与成年人业余时间运动参与相关 | CC / TT / CT | CC：运动参与倾向处于常规水平；TT：运动参与倾向较高；CT：运动参与倾向中等偏高 |
| MYBPC3 (rs1052373) | endurance | GG基因型与耐力运动员状态相关（OR约2.2） | AA / GG / AG ⚠️ | AA：最大摄氧量处于常规水平；GG：耐力潜质与最大摄氧量提升倾向；AG：同 AA（会被生成覆盖） |
| PPARA (rs4253778) | endurance | 与肌纤维类型及耐力/力量表型有关，研究结果不完全一致 | CC / GG / CG | CC：无明确优势；GG：耐力/氧化型表型倾向；CG：耐力/氧化型表型倾向中等 |
| PPARGC1A (rs8192678) | endurance | 与线粒体功能、耐力表现及训练适应有关，效应较小 | GG / AA / AG | GG：无明确优势；AA：耐力适应潜力倾向；AG：耐力适应潜力中等 |
| IGF1 (rs35767) | recovery | 与IGF-1水平及部分生长表型有关，运动性能证据有限 | TT / CC / CT | TT：无明确优势；CC：IGF-1相关表型倾向；CT：IGF-1相关表型倾向中等 |
| CRP (rs1130864) | recovery | 对CRP浓度的关联较有重复性，但不等同于运动恢复能力 | CC / TT / CT | CC：炎症水平常规倾向；TT：炎症标志物水平可能升高倾向；CT：炎症水平处于中等倾向 |
| TNF (rs1800629) | recovery | 与TNF表达和炎症表型有关，运动恢复结果矛盾 | GG / AA / AG | GG：无明确炎症优势；AA：炎症反应可能增强；AG：炎症反应增强倾向中等 |
| ADRB3 (rs4994) | metabolism | 与肥胖、静息代谢和脂解表型有一定关联 | TT / CC / CT | TT：无明确代谢优势；CC：脂解/肥胖表型可能受影响；CT：脂解/肥胖表型影响程度中等 |
| COL5A1 (rs12722) | injury_risk | 运动损伤遗传学中研究较多，涉及胶原结构和软组织风险 | CC / TT / CT | CC：软组织风险常规倾向；TT：肌腱/韧带风险可能升高；CT：肌腱/韧带风险轻度升高倾向 |

> ⚠️ 标记位点是 `alt_requires_homozygous`（`(Hom)`）：杂合条目由 `gene_panel.py` 生成，手写不生效。

## 补完之后

```bash
cd backend
# 还剩多少「待补充」（改完应该变小；0 就是全部补完）
python -c "import json;d=json.load(open('gene_panel_v3.json',encoding='utf-8'));print(sum(e['interpretation']=='待补充' for s in d['snps'] for e in s['genotype_effects'].values()))"

python -m pytest tests/test_panel_text_contract.py -q

# 面板文案改了，已经生成的报告不会自己变（报告是快照）——重跑用：
python reinterpret_report.py --dry-run --latest   # 先看差异
python reinterpret_report.py --latest             # 真正重跑（就地更新，旧内容进 reinterpret_history）
```

> 以前这里提到的 `_validate_panel_text.py` / `_panel_audit.py` 两个一次性诊断脚本**已删除**：
> 契约校验的权威版本就是 `tests/test_panel_text_contract.py`，别再造第二套。
