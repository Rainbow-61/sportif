# Sportif 项目开发指南

## 项目概述

**Sportif** 是一个面向运动爱好者和专业运动员的智能训练平台，集成了遗传基因分析功能，帮助用户了解自己的运动天赋和优化训练计划。

**产品规格**: 详见 `SPEC_v0.5.md`

**当前阶段**: Phase 1 与 Phase 2 已完成；Phase 3（基因分析）后端链路完整，**四层规则引擎（基因安全/倾向/恢复 + 训练反馈）已闭环**：基因与每周训练反馈都会改变计划参数，LLM 负责解释与文本信号抽取；基因列表/详情页与训练计划页已接真实数据；`physique.html` 已换成 MuscleMap 身体地图（负荷热力 + 悬停卡片，卡片里带该肌群的相关基因与用户基因型），页面只保留这一块可视化；但**后端 `update_genetic_highlight()` 仍无调用方**，地图上的基因标注只有报告侧生效；Phase 4–5 未开始。

## 技术栈

### 后端
- **框架**: Flask 2.3.3
- **数据库**: SQLite（默认，`.env` 中 `DB_TYPE=sqlite`）/ PostgreSQL 14+
- **ORM**: SQLAlchemy 2.0
- **认证**: Flask-JWT-Extended
- **测试**: pytest

### 前端
- **框架**: 原生 HTML/CSS/JS 多页应用（无打包工具，未使用 React）
- **部署**: 由 Flask 作为静态资源托管（`backend/app.py` 的 `static_folder`）
- **身体地图数据**: `@musclemap/assets` + `@musclemap/core`（锁定 `1.1.0`，见 `frontend/package.json`）。
  这两个包是零依赖纯 ESM，浏览器直接按 `/node_modules/@musclemap/...` 取文件，
  **不要**引入 `@musclemap/react`（需要 React）或改用包入口（会把 4 张图全拉进来）。

## 架构设计

### 核心模块

1. **认证系统** (`auth_service.py`, `routes/auth.py`)
   - 用户注册/登陆
   - JWT Token 管理
   - 密码安全（bcrypt）

2. **权益管理** (`membership_service.py`)
   - Free/Premium/Professional 三层体系
   - 功能权限隔离
   - 自动续期管理

3. **基因文件处理** (`genetic_file_service.py`, `routes/genetic.py`, `routes/genetic_v2.py`)
   - VCF 格式验证（仅 GRCh38/hg38）
   - 文件上传（分块流式落盘）与加密存储（`genetic_file_crypto.py`）
   - 质量评分与分析（按位置单遍流式查找，见下）

3.1 **基因分析链路**（Phase 3 核心，改动前请先读 `backend/GENETIC_ANALYSIS_LOGIC.md` 顶部的变更说明）

   | 文件 | 职责 |
   |------|------|
   | `genes.md` | 基因型判定规格（唯一权威：纯合/杂合/缺失/多 ALT/单倍体/AC-AN 后备） |
   | `gene_panel_v3.json` | 现役面板（28 位点 / 8 类别，**GRCh38 坐标**） |
   | `gene_panel.py` | 面板加载、`(Hom)` 归一化、数据校验（`GenePanel.problems()`） |
   | `genotype_classifier.py` | `genes.md` 实现 + 面板/VCF 等位基因方向判定 |
   | `vcf_parser.py` | 头部解析、`scan_positions()` 单遍流式按位点查找、`VCFQualityChecker` |
   | `genetic_analysis_engine.py` | 分析引擎（`analyze_vcf`、状态机、置信度） |
   | `genetic_analysis_service_v2.py` | 上传 → 质检 → 授权 → 后台分析 → 报告 |
   | `genetic_file_crypto.py` | 分块加解密（v1）/ 旧格式读取（v0） |

   **约定（不得违反）**：
   - 只支持 **GRCh38/hg38**，面板只读 `position_grch38`；GRCh37 文件必须 liftover 后上传。
   - 查找一律按 `(chromosome, position)`，**不要依赖 rsID**：GATK/GIAB hard-filtered VCF 的 ID 列是 `.`。
   - 分析路径必须用 `VCFParser.scan_positions()`（单遍流式）；`parse()` 带 `preview_limit`，只用于预览，绝非查找表。
   - 面板 `ALT(Hom)` 的含义是"该 ALT 等位基因仅在纯合时表现影响"，已剥离为 `alt_requires_homozygous` 字段；杂合携带者 `effect_applies = false`。
   - 面板等位基因可能是转录本链或 REF/ALT 互换写法：`resolve_orientation()` 只接受 一致/互换/反向互补，其余报 `panel_mismatch` 并拒绝解读。
   - 变异型 call set 的缺失位点 = 纯合参考（`inferred_hom_ref`），不得当作"数据缺失"。
   - 上传文件必须流式处理，禁止 `file.read()` 全量入内存；明文不得落盘。
   - 上传模板以 `HG00759.hard-filtered.vcf.gz` 为准：`chr` 前缀、ID 列 `.`、`GT:AD:AF:DP:...:GQ:PL:...`、INFO 含 `AC/AN/AF`、单样本、变异型（无 `0/0`）。
   - ⚠️ **报告是快照，"重新解读"是补这件事的唯一入口**（2026-10-16 实现）：`derived_reports.findings`
     / `summary` 是**分析那一刻**从面板抄出来的，所以面板增删位点或改写文案**不会**回头改已生成的报告。
     真实症状有两个：① 面板从 29 位点收到 28 位点（删除 ACE）之后，`genes.html` 仍显示 `ACE rs1799752`；
     ② 面板文案重写（3.0.2）在旧报告里看不到，页面还是 `"混合特征：…与…"` 那批旧文案。
     补救入口：`POST /api/v1/genetic/reports/<report_id>/reinterpret`（后台线程 + `/genetic/jobs/<id>` 轮询）
     或 `python reinterpret_report.py [--dry-run]`。它用现役面板**就地更新同一份报告**（不新建 —— 新建只会让
     旧报告继续留在列表里），旧 `findings`/`summary` **完整**进 `reinterpret_history`（见
     `docs/DATABASE_MODELS_REFERENCE.md`）。它**不动**已生成计划的 `plan.genetic_adjustment`
     （设计上不可变的快照）与已完成会话，只影响报告页展示与之后新生成的计划。
     · 实现：`GeneticAnalysisServiceV2.reinterpret_report()`；扫描路径与首次分析**共用**
       `_scan_stored_file()` —— 分叉必然导致"重算的报告"与"新生成的报告"不一致（`_prescribe()` 的教训）。
     · ⚠️ fail-closed 护栏：`detect_format()` 对任何不以 `SPT1` 开头的文件都回 `v0`，**损坏的密文**
       会被当 legacy XOR 解出乱码、扫出 **0 个可解析位点**，而分析链路（不像上传链路）不校验 VCF 头 ——
       不拦就会把一份好报告换成空报告。`resolved_snps == 0` 时直接失败并保留原报告。
     · 守门：`tests/test_report_reinterpretation.py`（10 条）+ `tests/test_genetic_api_http.py` 的端点用例。

3.2 **基因 → 训练决策引擎**（四层规则库 + 反馈闭环，改动前必读本节与 `GENETIC_ANALYSIS_LOGIC.md`）

   | 文件 | 职责 |
   |------|------|
   | `training_recommendation/config.py` | 规则库版本 `RULES_VERSION`、数据质量门控阈值、**所有安全边界**（`MAX_*`）与 `clamp_recommendations()` |
   | `training_recommendation/engine.py` | 知识库加载、质量门控、触发判定、动作应用、冲突记录、`problems()` 自检 |
   | `training_recommendation/rules/safety_rules.py` | 8 条安全规则（结缔组织 + **心脏风险 LMNA/KCNQ1**），优先级 90-100 |
   | `training_recommendation/rules/genetic_bias_rules.py` | 6 条占比规则，70-80 |
   | `training_recommendation/rules/recovery_rules.py` | 2 条恢复规则，60 |
   | `training_recommendation/rules/feedback_rules.py` | 7 条反馈规则（Layer 4），45-90 |
   | `training_recommendation/explainer.py` | 解释生成（LLM 优先，模板兜底）；带上反馈与最终数值，口径与数值一致 |
   | `training_recommendation/interpreter.py` | 自由文本反馈 → 结构化**信号**（LLM 优先，关键词兜底，白名单校验） |
   | `training_recommendation/exercise_aliases.py` | 规则动作名 → 动作库名（`腿举`→`腿部下压`），防止替换静默失效 |

   **约定（不得违反）**：
   - **只有规则能决定数值**。LLM 只能做两件事：生成解释、把自由文本反馈转成信号；绝不允许 LLM 直接给出强度/训练量。
   - 命中规则的位点必须通过质量门控：`status ∈ BLOCKED_STATUSES`（`panel_mismatch`/`error`/`not_called`）、`effect_applies=false`、`confidence_score < MIN_CONFIDENCE_FOR_RULES` 的位点不得影响计划。
   - 所有数值最终经过 `clamp_recommendations()`：强度/训练量下界 `1 - MAX_*_REDUCTION`、有氧占比 `[MIN_AEROBIC_RATIO, MAX_AEROBIC_RATIO]`、休息日 ≤ `MAX_REST_DAYS`、每周递增 ≤ `MAX_WEEKLY_*_INCREASE`、不得高于 1.0。
   - 占比类动作是**赋值**：互相覆盖时按优先级降序、最后应用者生效；覆盖过程必须记录进 `conflicts`（不得静默覆盖）。
   - **规则产出必须真的落到训练内容上**（只写进 `plan.*` 供展示不算）。
     · 已接线：`intensity_modifier`（→ 动作组数/次数/RPE）、`exercise_substitutions`、`volume_modifier`。
     · `volume_modifier` 经 `_scale_volume()` 作用在动作的**"组 × 次"总量**上：组数只能是整数，
       只按组数取整会把 `3 组 × 0.85` 圆回 3 组（系数等于没生效），
       而向下取整又会把 -15% 放大成 -33% —— 所以余量必须由每组次数吸收，
       且 `volume=1.0` 时输出与旧实现**逐位一致**（无基因数据的计划不得被改动）。
     · **仍未接线（改之前先补断言）**：`aerobic_ratio` / `strength_ratio`（会话结构来自
       `TRAINING_TEMPLATES`，与占比无关）、`rest_days_per_week`（会话数由 `available_days_per_week` 决定）、
       `warmup_additions`（**无任何消费者**）。
     · ⚠️ 只断言引擎输出是不够的：`volume_modifier` 曾长期"规则算得出、计划里没变化"，
       正是因为测试只断言 `result['volume_modifier'] < 1.0` 而从不断言计划内容。
       新增这类改动必须补一条"计划内容真的变了"的断言，模板见 `tests/test_volume_modifier_applies_to_plan.py`。
   - 新增/修改规则必须：① 递增 `Config.RULES_VERSION`；② 带 `layer`/`source`/`version` 字段；③ 用 `tests/test_rule_registry.py` 的三条守门测试（字段完整、基因型被面板定义、替换目标在动作库）。
   - 反馈量表以 `safety_check_service.validate_feedback_data()` 为准：`fatigue/soreness/pain` 0-10，`completion_rate` 0-100（CLAUDE.md 旧文档写的 1-5/0-1 是错的）。
   - 疼痛 ≥ `PAIN_HALT_THRESHOLD`(8) 或出现心血管红旗症状 → `halt_recommended` + `requires_medical_clearance`，不得继续加量。

4. **同意管理** (`consent_service.py`)
   - 5 种同意类型（保存/分析/升级/重新解读/分享）
   - 同意有效期管理
   - 撤销与追踪

5. **训练计划管理** (`training_plan_service.py`, `routes/training.py`)
   - 训练计划生成与自定义
   - 周期性训练会话分配
   - 计划参数自动调整

6. **训练会话记录** (`training_session_service.py`)
   - 训练会话详细记录
   - 用户反馈提交与分析
   - 周度反馈汇总

7. **身体地图** (`body_map_service.py`, `routes/training.py`, 前端 `body-map-musclemap.js`)
   - 后端：12 个肌群的基因易损伤标注、训练前目标部位标记、训练后不适区域反馈、热力图数据
   - 前端：`physique.html` 用 **MuscleMap**（`@musclemap/assets` 的 SVG 数据 + 自写 vanilla 渲染器）
     渲染 21 个 MuscleGroup，按近 28 天训练负荷上热力色；悬停卡片显示负荷/趋势/不适/相关基因
   - ℹ️ 卡片里的"**近 28 天负荷分（0-100）**"是正文首行（带标签 + `/100` 量纲 + 一行口径说明），
     **不要**退回成右上角一个没有解释的角标数字 —— 角标天生适合放状态（如风险），不适合放需要解释的连续数值。
     口径：主力动作 ×1、辅助 ×0.5、组数系数 `min(组,6)/3`、半衰期 14 天，`score = min(100, 加权和 × 20)`。
   - ⚠️ 渲染器的三条性能约束（改 `body-map-musclemap.js` 时必须保持，否则整页卡顿）：
     ① 一张图只构建一次（按 性别+视角 缓存 `<svg>`，切视角/换色阶只改属性）；
     ② 悬停不写 DOM（同一肌肉内部移动不回调；卡片按肌群去重 + 延迟收起）；
     ③ 只改属性、不加 `filter` / `transition`（滤镜与描边动画会让整块复杂 SVG 反复重新栅格化）。
     另外 `CROP_VIEWBOX` 把 1024×1536 的 viewBox 裁到内容包围盒，删掉约 40% 的空白宽度，
     同样的高度下身体大约 40%（改 assets 版本后要重新核对，测试里有守门断言）。
   - ⚠️ 只做肌肉，不做关节/韧带（手腕/肘/膝/踝 在 MuscleMap 里没有对应表面）
   - ⚠️ 图的高度用 `clamp(560px, 76vh, 960px)`（2026-10-17 从 600/88vh/1200 收紧：宽屏下原来顶天立地）。
     写法是 **`height: var(--mm-figure-height); width: auto; max-width: 100%`**，让内联 SVG 按
     `viewBox` 比例自己算宽度 —— **不要**退回 `width: min(100%, calc(高度 × 0.4267))`：
     浏览器会把那条 `calc(clamp(...) * k)` 整条丢掉，SVG 退回内联默认的 **300px 宽**、高度只有 703px，
     看起来就是"地图很小"。这个 bug 存在了很久（`#bodyMapContainer` 还必须是 `width: 100%`，
     否则百分比没有参照物），2026-10-17 修好后图从 300×703 变成 410×960。
     容器必须 `align-items: flex-start` + `align-self: start`，否则矮窗口下图形会被垂直居中"压"到卡片下方。
   - ⚠️ 三层配色必须保持可分辨（`body-map-musclemap.js` 的 `BODY_PALETTE` + `EMPTY_MUSCLE_COLOR`）：
     **身体轮廓（暖砂中间调，对纸面 ≥1.5）→ 未训练肌肉（更亮的暖白，对轮廓 ≥1.5）→ 已训练（LOAD 热力色）**。
     2026-10-17 随纸面外壳一起换色（原来冷灰蓝 + 蓝描边，压在暖牛皮纸上"冷暖打架"）：
     轮廓 `#cfc4ad / #b6ab93`、描边 `rgba(43,26,16,.55)`、未训练 `#f4f0e4`、基准纸面 `#fcf6e5`；
     实测 轮廓上/下沿对纸面 **1.60 / 2.11**、未训练对上/下沿 **1.52 / 2.00**，都过 1.5。
     历史坑不变：曾用 `#f4f7fb/#dce3ee`（对卡片底 1.03/1.24 等于隐形）且轮廓**只有 fill 没有 stroke**；
     未训练色 `#dde3ec` 与轮廓下沿 `#dce3ee` 恰好 **1.000** —— "看得见肌肉、看不见人形"。
     `body-map-render.test.mjs` 用对比度断言（**上沿也要查**）+ "轮廓必须有 stroke" 守住。
     ⚠️ 身体**不能**用深色：LOAD 色阶最低端是 `#1e293b`，深色身体会让"低负荷"再次隐形。
   - 🎨 **纸面外壳在 `frontend/css/physique.css`**（2026-10-17，页面样式从 inline `<style>` 抽出来）：
     纸白 `--surface` + 1.5px `--brand-brown` + `4px 4px 0 --overlay-weak`，标题用
     `.archive-eyebrow/--title/--desc` 三件套，正/背面沿用共享的 `.mode-btn`（`styles.css` 里
     `.view-toggle` 与 `.mode-toggle` 本来就是同一套），悬停卡片 = 纸片 + 左上胶带 + 等宽眉标，
     **负荷分改 `--brand-red` + `--font-mono`**（数值位一律等宽），基因行用 `--valence-tint-*`。
     ⚠️ 页面样式搬家后，读 CSS 的守门测试要跟着改读 `css/physique.css`
     （`header-user-and-loading.test.mjs` 的骨架钩子、`body-map-render.test.mjs` 的斜纹样本）。
   - 📊 **图例 = 5 个色块 + 分档数字**（`0–20 / 20–40 / 40–60 / 60–80 / 80–100`，产品 2026-10-17 定稿，
     取代"一条渐变 + 两端文字"）。色块颜色**必须从渲染用的同一个函数取**
     （`body-map-musclemap.js` 的 `state.heatColorFor`，档位取中点 10/30/50/70/90），
     `body-map-render.test.mjs` 会把 5 个色块与 `getMuscleHeatColor` 逐档比对。
     连带删掉 `physique_legend_low_load` / `physique_legend_high_load` 两个键（无死键守门），
     图例文字只剩 HTML 里的 `physique_legend_title`（`data-i18n` 跟着切语言）。
     **LOAD 色阶仍是 core 的 turbo**：产品 2026-10-17 明确"先不换"—— 试过暖色阶，0 分档为了和
     "未训练"区分必须压到墨棕，低负荷肌群会脏成一片，且黄色档对轮廓只有 1.30:1。
   - ℹ️ 雷达图（"综合能力"）与独立的"基因影响"卡片都已移除，整块空间留给身体地图。
     基因信息只出现在 ①悬停卡片（按肌群）②`genes.html`（完整报告）；
     地图上"斜纹填充 = 该部位近期有不适反馈"由图例下方一行说明 + 基因档案入口承担，
     图例与说明放在**图的上方**（身体很高，放下面会被推出首屏）。
     `physique-render.test.mjs` 守着"卡片不再存在、这句说明必须在"。
   - ⚠️ **地图上的空间提示 = 不适反馈，不是基因风险**（2026-10-11 改）：
     · 原实现给描边加 `stroke-dasharray`，但整图按 `CROP_VIEWBOX`(高 1500) 缩放到 600–1200px，
       缩放系数只有 **0.4–0.8**，0.7 的描边在屏幕上仅 0.3–0.5 像素（亚像素，抗锯齿后等于没有）。
     · 改成斜纹后先表示"基因风险"，但**数据源本身不成立**：面板里的风险类基因
       （`injury_risk`）全是胶原/软骨/骨关节（COL12A1 / COL5A1 / GDF5 / MMP3 / COL1A1 / CHST3 / SMOC1），
       结缔组织遍布全身 —— `COL12A1` 一个基因就关联 14 个肌群，用真实报告实测 **21 个肌群里 16 个被标**，
       地图变成一大片斜纹；把结缔组织基因拿掉后则**一个都不剩**（骨骼肌基因 ACTN3/AMPD1 是 power/endurance
       类别，不带 `injury_alert`，永远不触发）。
     · **现在的契约**：`MUSCLE_GENES` 只保留骨骼肌表型基因（ACTN3 快肌/爆发力、AMPD1 耐力代谢），
       结缔组织/骨关节/心肌基因（含误挂在胸大肌上的 MYBPC3）全部移除；
       斜纹改表示**该部位近期有不适反馈**（`avg_discomfort` > `HATCH_MIN_DISCOMFORT`，与悬停卡片同一份数据）。
     · 实现：同一段 `d` 的 45° **双色**斜纹叠加层（`HATCH_*` + `mm-discomfort-hatch` pattern），
       深/浅条纹交替使得无论肌肉底色是近白（未训练）还是近黑（低分位）至少一半可见，
       透明度压得低、底下的负荷色仍读得出；斜纹在**建图时**一次性生成（单独一个 `.mm-discomfort-hatches`
       组叠在所有肌肉之上，避免被相邻肌群盖住），渲染时**只改 `opacity` 属性**。
     · ⚠️ 图例样本（`.risk-sample`）必须与实际渲染一致 —— 它曾经画成"橙色 1.5px 虚线"，
       与地图上真实的"淡蓝 0.7px 虚线"完全对不上，等于骗人。
   - ℹ️ 代价：`MUSCLE_GENES` 收窄后，BACK_UPPER / BACK_LOWER / TRAPEZIUS / RHOMBOIDS / FOREARMS /
     HIP_FLEXORS / ADDUCTORS / ABDUCTORS 这 8 个肌群**没有相关基因**，悬停卡片显示"暂无关联基因"
     （不伪造映射）。若日后要补，候选是肌肉侧的 IGF1 / PPARGC1A / SOD2 等，需产品确认。
   - ⚠️ 悬停卡片里的"相关基因"依赖 `GET /api/v1/genetic/reports`，**列表项字段是 `report_id` / `generated_at`**
     （详情才是 `/reports/<report_id>`）。写成 `.id` 会拼出 `/reports/undefined`，
     结果是所有基因都显示"未检测"而且不报错 —— `physique-render.test.mjs` 用真实字段名守着这一点。
   - ⚠️ `training_session.target_muscle_groups` 里存的是**动作名**（见 `_extract_muscle_groups`），
     不是肌群，前端靠 `data/muscle-map-mapping.js` 的 `EXERCISE_MUSCLE_MAP` 翻译；
     认不出的动作会显示在地图下方的状态行里，不允许静默丢弃。
     · ⚠️ **训练计划页的「目标部位」踩过这条坑**：它曾经直接渲染 `target_muscles`，于是
       「目标部位」显示成「卧推 / 高位下拉 / 侧平举」——字段名说的是部位，看到的是动作，
       还与下方「动作列表」完全重复。现在走 `training-plan-app.js` 的 `targetMuscleLabels()`：
       同一张 `EXERCISE_MUSCLE_MAP`（取**主发力肌群**，主肌群为空才退辅助肌群/肌群名）、
       标签用 `MUSCLE_LABELS` 跟随 zh/en、认不出就显示 **"—"，绝不把动作名当部位**。
     · ⚠️ 那张表是 ESM，`training-plan.html` 是经典脚本页，靠一个 `<script type="module">`
       把它挂到 `window.SportifMuscleMap`（module 是 defer 的，渲染时一定已就绪）。
       **拿不到表宁可显示"—"也不回退动作名**；删掉那段 module 脚本，页面就永远是"—"。
       守门：`frontend/tests/training-plan-target-muscles.test.mjs`（含"模板里每个动作都认得出
       肌群"与"页面真的挂上了映射表"两条）。

8. **安全检查系统** (`safety_check_service.py`)
   - 训练前就绪度评估
   - 过度训练检测
   - 运动损伤风险预警
   - 自动调整建议生成

## 前端 i18n（中英双语）

**约定全文见 `frontend/i18n/README.md`**（写新页面/新文案前先读它）。要点：

- **两层词典**：`i18n/<page>.js`（页面层，`window.SPORTIF_I18N_PAGE`）→ `script.js` 的
  `const translations`（公共层）→ 原样返回 key。最后的"原样返回"是故意的：漏配时页面会直接
  显示 `index_welcome_title` 这种 key，一眼能看见。
- **默认语言 `zh`**（`script.js` 的 `DEFAULT_LANG`）。页面正文以中文撰写，`<html lang="zh-CN">`，
  `t()` / `translateMuscle()` / `translateLevel()` 三处默认值必须一致（曾经前者是 `en`、后两者是 `zh`）。
- **HTML** 用 `data-i18n` / `data-i18n-html` / `data-i18n-placeholder` / `data-i18n-title` /
  `data-i18n-aria-label`；内联中文原文**保留**作 JS 未加载时的兜底。
  ⚠️ 带运行时数字的占位（`动作 1/8`）**不能**挂 `data-i18n` —— `updateI18n()` 是无参调用 `t()`，
  会把 `{current}/{total}` 原样写进页面；这类元素由 JS 用 `t(key, {params})` 渲染。
- **页面 JS**：动态文案走 `t()`；语言切换时 `document` 会派发 `languageChanged`，页面在该事件里重渲染。
  像 `physique-app.js` 这类会被 Node 测试直接 import 的文件，用本地
  `t(key, 内联中文兜底, params)` 转发全局 `t()`、没有词典时插值兜底。
- **基因名称一律斜体**：`script.js` 的 `emphasizeGeneNames()` 在渲染后遍历文本节点，把
  `GENE_SYMBOLS`（必须与 `backend/gene_panel_v3.json` 对齐）里的基因符号包成
  `<em class="gene-name">`，并用 `MutationObserver` 覆盖动态渲染与后端返回的解释文本。
  **不要**在模板里手写 `<em>ACTN3</em>`。
- **不翻译**：基因符号、rsID、品牌 `Sportif`、数值与单位、后端返回的自由文本与枚举值
  （展示前用映射表转文案）。

**守门测试**（`cd frontend && node --test "tests/*.test.mjs"`；**不要在这里写死条数**，仓库改动频繁）：

| 测试 | 抓什么 |
|---|---|
| `i18n-smoke.test.mjs` | `initLanguage()` 链路能跑完（曾因它被误删导致全站 i18n 瘫痪）、语言切换真的改文案、两层查找在真实加载顺序下生效 |
| `gene-name-italic.test.mjs` | 词表与面板一致、切词不误伤 `ACETYL`/`TNFalpha`、真实驱动一遍包裹逻辑、CSS 必须 italic、页面里不许手写斜体基因名 |
| `page-integrity.test.mjs` | 页面用到的键必须被**它自己加载的词典**解析、en/zh 键集对齐、内联兜底必须与词典 zh 一字不差、**HTML 里不留未接入 i18n 的中文**、无死键、导航统一、无死链 |


## 开发规范

### 代码风格
- 遵循 PEP 8
- 使用类型提示（type hints）
- 函数和类都需要文档字符串
- 导入按照：标准库 → 第三方库 → 本地模块 排序

### API 设计
- 所有响应使用标准 `APIResponse` 格式
- HTTP 状态码遵循 RESTful 规范
- 错误代码在 `ErrorCode` 中统一定义
- 所有 API 需要 JWT 认证（除了 register/login）

### 数据库
- 所有表都使用 UUID 作为主键
- 必须包含 `created_at`, `updated_at` 时间戳
- 敏感数据（密码）必须加密
- 使用 SQLAlchemy ORM，避免原生 SQL

### 安全要求
- 所有用户输入必须验证
- 密码使用 bcrypt 哈希
- JWT 秘钥在环境变量中设置
- VCF 文件在存储时加密
- 遗传数据需要明确的用户同意

### 测试要求
- 新功能必须包含单元测试
- 测试覆盖率目标 > 80%
- 使用 pytest 框架
- 集成测试使用内存 SQLite

## 安全与数据边界

遗传数据（VCF / 报告）与密钥的硬约束：

- 使用 `ConsentService` 管理用户同意
- 在存储前加密 VCF 文件（`genetic_file_crypto.py`，密钥来自 `GENETIC_FILE_KEY`）
- 上传/分析流式处理，明文不落盘（不要解压成临时明文文件）
- 实现严格的访问控制
- 保留完整的审计日志
- `backend/data/`（加密 VCF、面板备份、PubMed 缓存）与 `instance/` 不得提交

> 🧹 **单点清除（账号保留）用 `backend/purge_genetic_data.py`**。用户注销走
> `AuthService.delete_account()`，但"只删某个人的基因数据"以前没有入口。
> 两条现成的路**都不能用**：
> ① `GeneticFileService.delete_genetic_file()` 只把行标成 `archived`，**密文原样留在磁盘**，
>    而且不动 `analysis_jobs` / `derived_reports` / `genetic_consents`；
> ② 只删行不删文件 —— 用户的基因组还躺在服务器上，这是这个脚本存在的全部意义。
>
> 覆盖：`derived_reports` / `analysis_jobs` / `genetic_consents` / `genetic_files` 四张表
> + `data/genetic_files/<user_id>/` 整目录（含"行早已删、文件还留着"的孤儿密文）
> + `body_map_data` 的基因标记复位。训练计划里的基因快照**默认保留**
> （`--include-plan-snapshots` 才清），因为那是训练数据、且是"不可变快照"设计的一部分。
>
> ⚠️ **JSON 列清空要用 `sqlalchemy.null()`，不能写 Python `None`**：JSON 类型默认
> `none_as_null=False`，写 `None` 会落成 JSON 文本 `null`，行依旧"有值"、`isnot(None)` 还能查出来。
> ⚠️ **`--user-id` 必须先 `UUID(raw)` 再比较**：`User.id` 是 UUID 列，直接拿字符串 filter
> 是抛异常，不是"查不到"。
> 守门：`tests/test_purge_genetic_data.py`（11 条：只删目标用户、dry-run 不动、
> 磁盘密文真的消失、孤儿文件、幂等、非交互必须 `--yes`、`_safe_rmtree` 不出存储根）。

> 🗂️ **只清报告（保留文件与授权）用 `backend/clear_derived_reports.py`**：删 `derived_reports`
> **整表**（所有账号），不动 `genetic_files` / `genetic_consents` / 训练计划里的基因快照；
> `--include-jobs` 才删**已结束**的分析任务（running 的行必须留着，后台线程还在写它）。
> 用途只有一个：报告是快照，面板语义变了（如 v3.1.0 新增 `classification`）旧报告就跟不上，
> 与其让页面显示"未分类"，不如清空后重新分析。
> ⚠️ **刻意不导出明文备份**：报告里是基因型结论，导出成明文 JSON 等于绕过「基因数据必须加密存储」，
> 比删掉更糟。守门：`tests/test_clear_derived_reports.py`（5 条）。

## 运行与测试

命令与脚本清单见 `README.md`。这里只记**会出事的坑**。

> ⚠️ **后端测试必须从 `backend/` 运行**：`conftest.py` 把 `DB_PATH` 指向临时文件；
> `test_phase1.py` / `test_phase2.py` 会调用 `db.drop_all()`，绕过 pytest 直接跑脚本会清空开发库。
> 兜底：`database.get_database_url()` 在"测试模块已加载但没有 `DB_PATH`"时直接抛 `RuntimeError`
> （该事故已发生两次，第二次是 `python test_api_integration.py` 绕过 conftest）。
>
> 🐍 **本机只有一个虚拟环境：`backend/venv`**（`backend/venv/Scripts/python.exe -m pytest`），
> 与 `backend/requirements.txt` 的 Flask 2.3.3 对齐。仓库根曾经有一个 `.venv`，
> `pyvenv.cfg` 里写着 `python -m venv e:\hola\.venv` —— **它是别的项目带过来的**，
> 而且已经漂到 Flask 3.1.3 / pytest 9.1.1，等于"用生产不会用的版本跑测试"。2026-10-17 已删除，
> 别再在根目录建 venv（`README.md` 的安装步骤本来就是 `cd backend && python -m venv venv`）。
> ⚠️ `backend/venv` 里**没有** `openai` / `pandas` / `openpyxl`（前者缺失时 LLM 走模板兜底，
> 后两个只有 `convert_snps_to_gene_panel.py` 需要）；要跑那条转换链先 `pip install -r requirements.txt`。
> 删 venv 前先停掉 `app.py`：`debug=True` 会有父子两个 python 进程，占着 `python.exe` / `.pyd`
> 会让 `Remove-Item` 报"访问被拒绝"。

> 🛡️ 开发库是 **`backend/instance/sportif.db`**（相对路径的 SQLite URL 被 Flask-SQLAlchemy
> 重定位到 `app.instance_path`）；`backend/sportif.db` 是历史遗留文件，已不再使用。
> 误删可用 `python recover_sqlite_rows.py instance/sportif.db --json data/recovery/rows.json` 抢救行数据。

> ⚠️ **本开发环境连不上 PubMed / dbSNP / Ensembl**：`web_fetch` 对 ncbi / ensembl 一律返回
> `resolves to a non-public IP address`，`web_search` 对 `PMID 12879365` 这类查询只返回无关 PDF。
> 文献元数据要用 `fetch_pubmed_citations.py`，但**必须在有外网的机器上跑**。
> 它的契约（`tests/test_pubmed_citations.py`，21 条离线）：缺标题/期刊/年份就返回空串并**中止写盘**，
> **绝不拼一条字段缺失、看起来像样子的引用**；只认 `PMID:` 字段；合并幂等；
> 写盘前跑 `looks_like_citation()` + `GenePanel.problems()` 自检并自动备份。

> ⚠️ `create_all()` **不会给已有表加列**。改 `models.py` 加字段必须自己 `ALTER TABLE`，
> 否则旧库查询直接报 `no such column`（`analysis_jobs.progress` / `current_step` 就这样缺过）。
>
> 🩹 **加列的兜底在启动迁移里**：`migrations._MISSING_COLUMNS` 是一个清单，
> `run_migrations_flask()` 开头调 `ensure_missing_columns()`，对**已存在**的表补 `ALTER TABLE ... ADD COLUMN`
> （幂等，缺表就跳过）。所以**新增列 = 改模型 + 把 `(表, 列, 类型)` 登记进那个清单**，
> 只写 `migrations/add_xxx.py` 脚本**不算**（那个脚本是给"不想重启就补"的场景用的）。
> 2026-10-17 就踩在这里：`profiles.medical_history` 只加了脚本没跑，前端「保存个人资料」全 500，
> 而启动日志一路"迁移完成"——`create_all()` 跳过了已有表，谁都没发现少一列。
> 守门：`tests/test_startup_column_repair.py`（清单完整性 + 造一个缺列的老库再启动自愈 + 接口层回归）。

## 文件组织与"不要复活"清单

目录树见 `README.md`（人面向）；需要改动时以 `git ls-files` 为准。

> 🗑️ **已删除的遗留页面，不得复活**：`body.html`（自写内联 SVG 肌肉图，已被 `physique.html`
> 的 MuscleMap 取代）、`profile.html` / `profile-app.js` / `data/profile-repository.js`
> （只写 localStorage，按钮指向不存在的页面）、`community.html`（空壳）、
> `frontend/Genes/*.html`（5 个静态基因页）。`script.js` 的档案夹/基因卡/gene-modal 与
> `styles.css` 中无人引用的规则也已一并删除。
> **守门**：`frontend/tests/page-integrity.test.mjs` —— 已删页面不得复活、全站无死链、
> 各页导航与 `nav-component.js` 一致、i18n 键必须 en/zh 齐备且无死键。
> ⚠️ 新增页面/键时先跑：`cd frontend && node --test "tests/*.test.mjs"`。

> 🗑️ **`design-refs/` 已删除（2026-10-17）**：那个目录是设计阶段的参考素材（参考照片、
> 可交互 demo、配色稿、各类预览截图），**运行时一个都不引用**，只被文档和代码注释提到。
> 删它时把两件事分开了：
> - **被测试消费的图形来源不算"随手参考"**：`backpack/bicycle/tennis.svg` 是
>   `sports-pegboard.test.mjs` ⑧ 用来比对几何的参考版，已搬到 `frontend/tests/fixtures/`；
> - 其余（参考照片 jpg、demo html、预览 png、那份名叫 `requirements.txt` 的**设计说明**）全部删除。
>   文档里对它们的引用改成"已删除"的结论，不再指向不存在的路径。
> ⚠️ 顺带修掉一个**空跑很久的断言**：那条几何比对原来读的是 `design-refs/x.svg`（相对 `frontend/`），
> 而目录在仓库根 —— `read()` 抛错被 `catch { continue; }` 当成"没有参考版"跳过，从此再没比过。
> 搬进 `frontend/tests/fixtures/` 后它才开始真跑，并暴露出网球的两条绒边曲线在模块里被简化掉
> （用 `ALLOWED_DRIFT` 显式记录，而不是删断言或改参考版）。
> **不要复活 `design-refs/`**：要留证据就贴截图到对话里，别把素材目录塞回仓库。


## Git 工作流

### 提交规范
- `feat:` 新功能
- `fix:` 修复 Bug
- `refactor:` 代码重构
- `test:` 添加/修改测试
- `docs:` 文档更新

示例：
```
git commit -m "feat: 添加 VCF 文件上传功能"
```

### 分支规范
- `main` - 生产就绪代码
- `develop` - 开发分支
- `feature/*` - 功能分支
- `bugfix/*` - 修复分支

## 未完成项（不要把它们当成 bug 重新发现）

**规则与计划**

- `aerobic_ratio` / `strength_ratio` / `rest_days_per_week` / `warmup_additions` **四者仍未接线**：
  会话结构来自 `TRAINING_TEMPLATES`（按 `goal` + `available_days_per_week` 取），`warmup_additions`
  全代码无消费者。它们只写进 `plan.*` 供展示。接线前要先定产品语义，尤其是"反馈改占比要不要同时
  重排未来会话"——物化通道 `rematerialize_future_sessions()` 已就绪，所以这是产品选择，不是技术障碍。
- 占比规则不区分训练目标：`cardio_ratio` / `strength_ratio` 是赋值动作、最后应用者胜
  （覆盖过程已记进 `conflicts`），尚未改成"目标基线 + 增量"模型。
- `halt_recommended` 只是标记 + 就医提示，不会自动把计划置为 paused / 冻结会话。

**数据**

- 真实人群频率：28 个位点中仅 5 个有 `population_frequency_east_asian`（缺失就明说，不伪造）。
- 文献标准引用：28 个裸 PMID 待在有外网的机器上跑 `fetch_pubmed_citations.py --apply`。
- `update_genetic_highlight()` **无调用方**，身体地图表里的 `genetic_highlight` / `genetic_injury_risk`
  永远为空；地图上的基因风险只来自报告 findings。
- **「重新解读」只有 API 与 CLI，没有 UI 入口**（2026-10-16 实现）：
  `POST /genetic/reports/<report_id>/reinterpret` 与 `python reinterpret_report.py` 都能用，
  但报告页/报告列表上没有按钮 —— 普通用户触发不了。加按钮前要先定：
  是"用户主动重新解读"还是"面板版本变了就提示重新解读"（后者需要一个"报告是否落后于面板"的判据，
  现成的是 `report.panel_version != panel.version`）。
- **面板正文改了要递增 `version`**：`panel_version` 是报告溯源的唯一凭据（报告页显示它、
  `reinterpret_history` 记录它），不递增就等于两次不同的解读挂同一个版本号。递增时要同步
  `frontend/i18n/genes.js` 的 `genes_consent_panel_version`（zh + en）与 `genes-app.js` 的内联兜底，
  否则 `consent-gene-accuracy.test.mjs` / `page-integrity.test.mjs` 会红。

**基建**

- 存储加密是自建 SHAKE256 分块流密码（非 AES-GCM），也没有对象存储。
- 后台分析用 `threading`，多进程部署需换 Celery/RQ。
- 无 Alembic；`create_all()` 不给已有表加列。

**未开始（Phase 4）**：对话式教练（含临床风险拦截）、社区、支付、数据导出与分享。
`community_posts` 表已建但前端未接入。

## 训练计划的参数分层与反馈闭环（不得违反）

### 训练日期（改期）：两个入口，语义不同

产品 2026-10-17：「生成训练计划后无法更改训练日期」。根因是三层的 —— 日期在
`generate_plan` 里一次算死（`session_date = 起点 + (week-1)*7 + session_idx`）、
`PATCH /sessions` 的白名单里**没有** `session_date`、页面上也**没有任何日期控件**。
现在两个入口：

| 入口 | 语义 | 实现 |
|---|---|---|
| `POST /plans/<id>/reschedule` `{start_date?, weekdays?}` | **只给 `start_date`** = 整体**平移**（保持相对间隔与星期几，`plan.started_at` 一起挪）；**给了 `weekdays`** = 把未来的课**重排**到这些星期几上（从锚点往后铺） | `reschedule_plan_sessions()` |
| `PATCH /sessions/<id>` `{session_date}` | 单次改期（只影响那一次） | `update_training_session(..., session_date=...)` |

> ⚠️ **只能动"未完成 + 今天及以后"的会话**。已完成的改期会与训练统计/反馈/周进度
> 全部对不上（服务层直接 `ValueError: 已完成的训练不能改期` → 400）；过去的漏练也
> 不许被挪到未来 —— 那是"补练"，不是"改期"。返回里的 `frozen` 就是没动的条数。
>
> ⚠️ **挪起点必须连 `plan.started_at` 一起挪**：`_session_week()` 用 `started_at` 反推
> 周次，只改会话日期会让整份计划的"第 N 周"整体错一周。改完统一走
> `recompute_plan_current_week()`（`(今天 - 起点)//7 + 1`，夹在 `[1, duration_weeks]`）。
>
> ⚠️ **前端只发"用户真的改过的那部分"**（`lastRenderedWeekdays` 对比）：不管有没有改
> 都把勾选的训练日一起发过去，"只改开始日期"就会走成"按星期几重排"，把课换到别的日子。
>
> ⚠️ **只给日期时保留原时刻**（含微秒）：否则同一天两次训练会被全都压到 00:00，顺序乱掉。
>
> 守门：`backend/tests/test_plan_reschedule.py`（17 条：平移/重排/不动已完成与过去/
> 非法参数/越权/跨周重算/星期几保持）+ `frontend/tests/training-plan-schedule.test.mjs`
> （4 条：面板控件、真接口、只对 pending 开放、词条与内联兜底一致）。

反馈闭环入口是 `POST /plans/<id>/apply-adjustment`：规则引擎重算 → 夹紧 → 改计划参数 +
写 `training_adjustment_logs`。参数是**三层**结构，别只看前两层：

| 层 | 谁能改 | 说明 |
|---|---|---|
| `genetic_adjustment`（基线参数 + 溯源） | 只在生成时 | **不可变** |
| `plan.*`（当前生效值） | 生成 + 每次反馈调整 | 可变、有 `training_adjustment_logs` 审计 |
| `training_sessions.exercises`（**物化结果**） | 必须跟着 `plan.*` 走 | ← 曾经漏掉这层 |

> ⚠️ **数据分离（不得违反）**：反馈调整**不写** `plan.genetic_adjustment`。它只在计划生成时写入，
> 反馈记录只进 `training_adjustment_logs`。以前这里会覆盖它，导致计划页的"基因优化"卡片
> 显示的是反馈解释、与反馈卡片内容重复
> （`test_plan_optimization_api.py::test_genetic_adjustment_stays_genetic_only` 守住）。

> ⚠️ **"不可变"覆盖两样东西，缺一不可**：① 溯源（命中规则 / 质量门控 / 冲突 / 解释）；
> ② **数值基线** `genetic_adjustment.baseline_parameters`（生成时由 `_genetic_baseline_parameters()` 钉下）。
> ② 是补的：在此之前 `genetic_adjustment` **一个数值都没有**，而反馈调整会合法覆盖 `plan.*` 五列，
> 于是"基因当初把强度设成多少"只能靠重跑引擎反推——而重跑依赖规则代码不变，故不可复现。

> ⚠️ **别把两套数值混用**：`plan.<field>`（= `/optimization` 的 `current_parameters`、
> `/plans/<id>` 的 `genetic_optimization`）是**当前生效值**，反馈会改它；基因基线只在
> `genetic_baseline_parameters` / `baseline_parameters` 里。老计划没有快照时，`/optimization`
> 只在"从未有过任何调整日志"这一可证明前提下回退成当前值，否则返回 `null`（**不伪造**）。
> `test_plan_optimization_api.py::test_baseline_is_frozen_while_current_values_move` 守住。

> ⚠️ **第三层：`plan.*` 变了，会话内容必须跟着变**。漏掉这层的症状是"卡片说训练量 0.70，
> 动作列表还是按 0.80 算的"——用户在计划页（`{sets} 组 × {reps} 次`）和训练页
> （"目标: {sets}组 × {reps}次"）看到的正是会话里的值，**那条反馈等于没发生**。
> 现在 `apply_feedback_adjustment()` 会调 `rematerialize_future_sessions()` 重算
> **"未完成 + 今天及以后"**的会话：只重算处方（组数/次数/RPE/强度），保留动作名与已应用的动作替换；
> **已完成与过去日期的一律不动**；处方公式只有一份（`_prescribe()`），生成与重算共用
> ——分叉必然导致"新计划"与"调整后的老计划"算出不同组数。

> **已知未覆盖**（不要当成 bug 重新发现）：`generation_inputs` 存在 `genetic_adjustment` 里，
> 所以**没有基因数据的老计划没有它** → 重算会**显式跳过并回报 `missing_generation_inputs`**，
> 绝不按比例瞎猜（`week_intensity = min(基线 × 强度系数 + (周-1)×0.05, 1.0)` 里的加法项不随系数缩放，
> 拿旧强度按比例缩放在第 2 周之后就是错的）。`test_session_rematerialization.py`（9 条）守住。

> ⚠️ `/optimization` 的时间字段一律带 `Z`（UTC）：naive 字符串会被 `new Date()` 当本地时间，
> "多久之前"会差一个时区。

## 训练执行页（`training-active.html`）：按**处方类型**分界面

产品 2026-10-17：「执行页 UI 和整体不统一，动作和组数还是很像 mock 数据，比如**跑步依旧有重量和组数**」。
这不是一个页面的样式问题，而是三个环节各自成立、串起来就错：

| 环节 | 以前 | 现在 |
|---|---|---|
| 处方 | `_prescribe()` 只会算"组 × 次"，**所有**动作都套它 | 按 `modality` 分：力量 `_prescribe()`；有氧/活动度 `_cardio_prescription()`（时长 + 心率区） |
| 页面 | 只有一套输入（次数 / 重量），没有第二套界面 | `[data-modality]` 切换两套：`strength-only`（组×次+重量）/ `cardio-only`（时长+距离） |
| 图 | `searchByName('run')` 用 `includes`，跑步命中 "band bicycle **cr**un**ch**" | 英文按**单词边界**匹配 + **完全同名排第一** |

**处方分型（`_modality_for`）**：`ExerciseLibrary.category` 的取值是**英文**
（`compound` / `isolation` / `cardio` / `core`），**不是**动作库页面那套中文（器械/自重/有氧）——
两个数据源不同，只匹配中文会全判成力量。认不出的一律按力量（宁可多给组次，别把力量动作变成有氧）。

- 有氧：`modality='cardio'`、`duration_minutes`（36 分钟左右，强度越高越短）、`target_zone`（Z2 / Z2-Z3 / Z3）、
  **`sets`/`reps`/`weight`/`rpe` 全是 `None`** —— 显式 None 而不是缺字段，前端据此不渲染那些输入框。
- 活动度：`modality='mobility'`、只有 `duration_minutes=10`，`target_zone=None`。
- 力量：`sets`/`reps`/`rpe`，**刻意没有 `weight`**：建议重量要 1RM / 体重 / 器械，系统没有这些数据。
  以前页面上那句 `@ 60kg`、输入框里的 `60` 占位会被用户当成系统建议 —— 重量只能用户自己填。

> ⚠️ **页面上不能有写死的示例动作**。原来 `#exerciseName` 写死「卧推」、`#exerciseSpecs` 写死
> 「目标: 4组 × 10次 @ 60kg」、目标肌群写死两个 `muscle-tag`，而且都挂了 `data-i18n` ——
> 于是切一次语言 `updateI18n()` 就把示例写回真实动作的位置。示例文案与对应词条
> （`active_exercise_sample` / `active_target_spec_sample` / `active_muscle_*`）已一并删除，
> `training-active-modality.test.mjs` 断言"页面里不许再出现这些词"。
>
> ⚠️ **完成按钮的文案跟着处方走**：力量「完成本组」、有氧「完成本次」（`active_complete_block`）。
> 有氧只有"一段"，说"本组"会让人以为还要做几组；进度条也改成「第 1/1 段」。
>
> ⚠️ **进度计算必须走 `plannedBlocks()`**：有氧的 `sets` 是 `None`，直接 `sum + ex.sets` 会
> `NaN` 甚至除以 0（进度条 NaN%、完成判断永不触发）。有氧按 1 段算。

- 🎨 页面样式 2026-10-17 从 **269 行内联 `<style>`** 抽成 `frontend/css/training-active.css`，
  并换了纸面外壳（`--surface` 纸白 + 1.5px `--brand-brown` + `4px 4px 0 --overlay-weak`，
  计时器/组数一律 `--font-mono`）—— 它此前是全站唯一还在用旧蓝色 `--accent/--panel` 的页面。
  危险按钮「结束训练」只用红色**描边**、不做红色实心块（离主按钮太近，容易被误点）。
- 守门：`backend/tests/test_training_modality.py`（5 条：有氧/力量处方、英文 category、
  强度→时长/心率区单调、**落库会话里每条动作都带 modality**）+ `frontend/tests/training-active-modality.test.mjs`
  （6 条：内联样式已抽出、两套输入与 CSS 隐藏规则、无写死示例、重量不预填、JS 分支、词条齐备）
  + `exercise-library-data.test.mjs` 里的"run 不匹配 crunch、完全同名排第一"。

## 三个页面的分工（不要互相取代）

| 页面 | 定位 | 展示内容 |
|------|------|----------|
| `training-plan.html` | **现状与决策**（一屏看懂） | 最终数值 + "最后微调：<多久之前> · 原因：练后反馈/基因优化"+前后 diff + 安全限制/就医提示 + 命中规则摘要 + "查看完整优化原因与科学依据 →"（`genes.html#training-advice`） |
| `genes.html` | **依据与知识** | 完整"训练建议"：按层级列出命中规则、你的基因型、证据强度、PMID 链接、这条规则具体改了什么；**没有计划时**回退到报告级建议（按位点），不显示空白 |
| `gene-detail.html` | **单个位点**（这个位点是什么、对你意味着什么） | 见下节"基因详情页的信息层级" |

> 🧬 **基因详情页的信息层级（2026-10-11 收敛，"一页只回答三个问题"）**：页面结构曾经是
> "报告字段平铺"，于是 ① 你的位点在「这意味着什么」和「所有可能的基因型」里各渲染一遍
> （同一份面板文本出现两次，`recommended_actions` 还与 `training_impact` 说同一件事）；
> ② `genotype_class`（`HOM_REF`）与 `genotype_source`（`INFERRED_VARIANT_ONLY_CALLSET`）
> 这类后端枚举直接显示给用户，且与"检测方式"那句人话重复；③ GQ/DP/FILTER 与结论抢位置。
> 现在的骨架（**改 `gene-detail-app.js` 前先读它文件头的注释**）：
>
> | 区块 | 内容 | 硬约束 |
> |---|---|---|
> | ① 你的结果 | 基因型大字 + 一句话结论（`phenotype_conclusion`）+ 检测方式 + **可信度分级** | 不再显示"判定/来源"枚举；分级阈值 0.6 与 `MIN_CONFIDENCE_FOR_RULES` 对齐（"低" = 不足以影响计划）；**不再解释"参考/变异等位基因"**（直接看基因型字符串即可） |
> | ② 这说明什么 | 只讲**你这一种**基因型的 `interpretation` / `training_impact` / 基因功能 | 不得再列面板全员文本 |
> | ③ 对你的训练意味着什么 | `GET /plans/<id>/optimization` 里 **`rsid` 命中本页位点**且 `layer ∈ {safety,bias,recovery}` 的规则 | **`feedback` 层不得出现在本页**（练后反馈属于计划页/反馈页）；必须写明"练后反馈带来的调整不在这里" |
> | ④ 科学依据 | 文献（**只出示文献，不出示证据强度**）、证据说明、`source_label`、人群频率（降级成一个区块） | **不得展示面板 `evidence_strength`**（强/中等/较弱是面板自定的文献支持程度标注，不是临床分级、也不代表效应大小，展示出来会被当成置信度读数）；面板没文献时必须写明"该位点面板未提供文献"；`source_label`（如 `万因`）必须标注"数据来源体系名，不是文献"；**只有真正的 PMID 才生成链接** |
> | ⑤ 技术细节 | `<details>` 默认折叠：置信度百分比、判定枚举、`genotype_source`、坐标、质量分/GQ/DP/FILTER、`notes` | 是**降级不是删除**（它是"我能不能复核这个结果"的唯一依据）；判定枚举必须映射成人话 |
>
> 删掉的第三条建议通道：`finding.recommended_actions`（= 面板 `genotype_effects[X].recommendations`，
> "力量训练/爆发力训练/短距离冲刺"）**没有任何消费者、不接计划、与 `training_impact` 重复**，
> 已不再渲染 —— 训练影响一律来自规则引擎（与"只有规则能决定数值"一致）。
>
> **同时按产品决定删除的**：「面板定义的其他基因型」整节（页面只讲用户自己那一种）、
> 等位基因构成解释（"一个参考等位基因 G + 一个变异等位基因 A"）、证据强度分档。
> 连带回滚：面板 API 的 `ref_allele` / `alt_allele` 因此**没有任何消费者**，已从
> `GET /api/v1/genetic/panel/<rsid>` 移除（曾经加它是为了讲清"C/T 里哪个是变异型"，
> 而产品决定不出示这句话）。**不要只加回字段而不想清楚它要在哪展示。**
>
> ⚠️ **② 现在是"机制层 + 训练影响"两行，不再是①的复制**（2026-10-16 面板文案重写，
> `gene_panel_v3.json` → 3.0.2）：`解读` 这一行取面板的 `interpretation`，口径是**机制层**
> （"正常 ACTN3 表达" / "AMPD1 酶活性降低或缺乏" / "携带 LMNA c.427T>C（p.Ser143Pro）杂合"）。
> 此前 23 个位点的 `interpretation` 是 `phenotype` 的整列拷贝（COL12A1 GG 两者一字不差）。
> · **没有依据的位点写 `待补充`**（唯一占位符；只有面板自己的 `description` 给出变异命名
>   ——c.34C>T/Q12X、P582S、Pro12Ala、T294C、R577X、p.Ser143Pro、c.1032G>A——才写真实机制，
>   查不到就不编造）。⚠️ **进度与逐条清单见 `backend/docs/gene_panel_interpretation_todo.md`
>   （不要在这里写死还剩多少条）**；补的时候直接改 `gene_panel_v3.json` 的 `interpretation`，
>   并递增面板 `version`。
> · 契约（四层文案各自的职责 + `phenotype` 与雷达图分数的耦合）见
>   `backend/GENETIC_ANALYSIS_LOGIC.md`「文案字段契约」，机器守门在
>   `backend/gene_panel.text_contract_problems()` + `backend/tests/test_panel_text_contract.py`。
> · ℹ️ 早期这里写过"要把机制写进面板**新字段**，否则规则引擎的解释文本会跟着漂移" ——
>   **该担心不成立**：`training_recommendation/` 全目录不读面板的任何文本字段（只读基因型键、
>   `category`、`injury_alert`、`evidence_strength`），改写 `interpretation` 不会动规则解释。
>   真正会被文案影响的是**雷达图分数**（`_score_result()` 的关键词分支），那条有快照守门。
>
> ⚠️ **文献的两种形态，前端都要认**：面板 `references` 里可能是
> ① 裸 `PMID: 12345`（尚未补元数据）→ 只出 `PubMed: 12345` 链接；
> ② 标准引用 `作者. 标题[J]. 期刊, 年;卷(期):页. PMID: 12345`（`fetch_pubmed_citations.py` 的产物）
>    → **引用正文 + PubMed 链接**一起出（`.reference-entry` 内联排列）。
> 还有两类非 PMID 条目（IL6 的 Naval 2014、MMP3 rs679620 的 `J Sci Med Sport 2025;28(9)（无PMID）`）
> 原样显示、不生成链接。
> ⚠️ **只有位于末尾的 `PMID:` 字段才生成链接**：旧实现用 `/(\d+)/` 抓第一个数字，把
> `（无PMID）` 那条里的 `2025` 链到了 `pubmed/2025`（不存在的条目）；认不出就按纯文本输出（fail closed）。
> 元数据的来源与获取方式见「运行与测试」里那段外网限制说明（本环境连不上 PubMed，脚本要在有外网的机器上跑）。
>
> 另修掉一个潜伏 bug：`Number.isFinite(Number(sample_count))` 对 `null` 也成立
> （`Number(null) === 0`），人群分布会留下"· 样本数 "空尾巴，现在改用 `formatSampleCount()`。
> 守门：`frontend/tests/gene-detail-render.test.mjs`（14 条）。

> 🪗 **"当前计划为何是这样"卡片可折叠（2026-10-11）**：`#planRationaleCard` 的头部
> （图标 + 标题 + `#rationaleFineTune` 最后微调一行 + 参数行）**始终可见**，
> 其余（`#rationaleBody`：来源标签 / 反馈信号 / 前后变化 / 安全提示 / 命中规则 / 可追溯行 /
> 调整按钮 / 科学依据链接）可收起 —— 卡片的作用是"一屏看懂现状与决策"，
> **整个收起来会让这页丢掉它唯一的结论面**，所以别把结论行也塞进折叠区。
> 状态存 `localStorage.sportif-rationale-collapsed`（跨刷新保持）；
> 切换只改 `hidden` / `aria-expanded` / `is-collapsed` 与按钮文案。
> ⚠️ 按钮文案切换时必须**同时改 `data-i18n`**，否则切语言时 `updateI18n()` 会把它改回相反的那一个
> （`training-plan-feedback.test.mjs` 守住交互与跨刷新保持）。

> 📊 **类别得分（`report.summary`）的约定（2026-10-11）**：
> - 只输出**真正有可评分位点**的类别。空类别曾以 `other: {score: 0.0, count: 0}` 恒存在，
>   页面上渲染成 `🧬 其他 ☆☆☆☆☆ 0.0` —— 没有证据支撑、还会被读成"这一维只有 0 分"。
>   参与评分的位点必须 `status ∈ {detected, inferred_hom_ref}` 且 `effect_applies ≠ false`。
> - 每个位点先得 0-5 的"有利度"（风险类按 `genotype_class`：HOM_REF 4.5 / HET 3.0 / HOM_ALT 2.0；
>   power/endurance/recovery 按表型关键词；metabolism 中性 3.0），
>   再按 `score × confidence + 2.5 × (1 − confidence)` 折向中性，其中
>   `confidence = 数据质量 × 0.6 + 证据强度权重 × 0.4`；类别分是算术平均并带 `count`。
> - **页面用多维雷达图呈现**（`renderCategoryRadar()`，取代星级）：**轴上只放短维度名 + 得分两行**，
>   `count`（N 个位点）与 emoji 留在右侧图例；`5 分/0 分`刻度改成图下一行图注
>   （`getCategoryShortLabel()` 供轴标签，`getCategoryLabel()` 带 emoji 供图例）。
>   ⚠️ **不要**把「维度名 + 得分 + (N 位点)」塞进轴标签一行 —— 7 维时相邻标签互相压字、
>   盖住刻度、还侵入右侧图例（`genes-radar-render.test.mjs` 用**几何断言**守住：
>   标签两两不重叠且都在画布内；画布尺寸变更会先撞这个断言）。
>   维度 < 3 时退化为条形列表、全空时给空态文案；图下必须写明"0-5 启发式有利度、不是临床或统计评分"。
> - 前端**必须过滤 `count === 0` 的历史数据**：库里已存的旧报告仍带着 `other` 空桶，
>   不过滤就会重新出现"其他 0.0"（`genes-radar-render.test.mjs` + `test_analysis_pipeline.py` 守住）。

> 🎨 **位点卡片的分组与结论倾向（2026-10-17，面板 v3.1.0）**：`genes.html` 的「基因位点详情」层
> 从"按面板顺序平铺"改成**按面板类别分组**（心脏风险 → 损伤风险 → 爆发力 → 耐力 → 恢复 →
> 代谢 → 运动动机，安全类置顶；组内按倾向排序），每张卡用**极浅底色 + 左侧 3px 色条 +
> 角标**标出这个结果对用户的结论。完整口径见 `GENETIC_ANALYSIS_LOGIC.md` 的「结论倾向」一节。
> - 倾向是**面板逐条标注**的 `genotype_effects[X].classification`
>   （`risk`/`caution`/`neutral`/`advantage`，未得出基因型时引擎给 `not_tested`），
>   引擎抄进 findings，前端只做映射。**不要在前端从文案推断**，也**不要复用雷达图的
>   `_score_result()`**：那套关键词只覆盖 6 个类别，SOD2 `TT`「氧化应激敏感」、CRP `TT`
>   「炎症标志物可能升高」都命中不到 → 被判 2.5 中性，于是"颜色说没事、文字说有事"。
> - ⚠️ **`risk` 只指健康/安全风险**（损伤、心脏、骨与关节、代谢疾病）。**"某方面不突出"
>   是 `neutral`** —— ACTN3 `TT`（慢肌纤维优势）对爆发力维度不占优，但那是另一种天赋；
>   染红会让用户以为自己有毛病。页面图例必须写明这条边界。
> - ⚠️ **"未检出"与"中性"分开**（`not_tested`）：findings 恒含全部 28 个位点，
>   把 `not_called` 算中性等于告诉用户"测过了、没事"。
> - 三条不变式在 `GenePanel.problems()`（`_classification_problems`）：标注必须齐备；
>   `effect_applies=false` 的携带者必须中性（归一化时强制，策展错误回到**面板原文**报出来，
>   否则改正会被静默吞掉）；纯合参考型不得是 `risk`。
> - 老报告没有这个字段 → 前端显示为"未分类"且**不加角标**（不猜）。历史报告已用
>   `backend/clear_derived_reports.py` 清空（只删 `derived_reports`，保留加密文件/授权/计划快照），
>   用户重新分析即得带标签的报告。
> - **卡片排布逐行一致**（产品 2026-10-17）：第一行「基因名（左）+ 基因型（右）」，第二行「rsid」，
>   之后才是角标 → 状态 → 结论。整张卡就是一个 `<a href="gene-detail.html?rsid=…&report=…">`，
>   **没有"查看详情 →"按钮**（那个 `.btn-link` 与 `genes_report_view_detail` 键已删除）。
>   ⚠️ 去掉按钮 = 去掉唯一的键盘入口，所以卡片本身是**真链接**（可 Tab/回车/新开标签页），
>   不是"卡片 + 绑定 click"；`.gene-card.snp-card` 需要 `text-decoration: none` + `:focus-visible`
>   焦点环。⚠️ `.snp-header` 必须 `width: 100%`（卡片是 flex column + `align-items: flex-start`，
>   否则 `space-between` 无处可推，基因型会紧贴基因名）；列宽 `minmax(150px, 1fr)`、
>   基因名 16px —— 再窄/再大就会换行，28 张卡的排布就不再一致。
> - 🎨 **这一层的台面是米黄实色 `#F1E4D1`**（`--stage-sand`，`folder.css` 的 `.folder--loci`），
>   卡片底色是**实色**的 `--valence-tint-*`（风险 `#f5cfc9` / 需留意 `#fadfa0` /
>   有优势 `#cfe4bf` / 未检出 `#e6ebf2` / 中性 `#fffdf7`）。
>   ⚠️ **底色必须实色，不许用半透明叠色**：第一版是 `--accent-3`（蓝 16% alpha），
>   会和底下的牛皮纸外皮叠成灰橄榄，28 张卡片压上去整体发脏（产品 2026-10-17 否掉）。
>   ⚠️ 台面是浅色，**文字一律用原来的棕色墨**（`--ink` 压台面 9.4:1，`--ink-faint` 4.6:1）。
>   曾经为了一个蓝色台面（#2563EB）加过一整套 `--on-stage*` 覆盖（白字 / 白冲孔 / 关纸纹 /
>   半透明图例 / 基因型实色蓝签 / 加重投影），**那套已随蓝底一起删干净** ——
>   这套纸面语言里台面永远是浅纸，不要再引入"深色台面 + 白字"的分支。
>   卡片与台面的明度差很小（1.04–1.23:1），边界靠 **1.5px 深棕描边 + 硬投影**：
>   这是本项目的纸张语言，不要靠压暗台面或改模糊阴影来"提高对比"。
> - 守门：`backend/tests/test_gene_classification.py`（12 条）+ `frontend/tests/genes-loci-grouping.test.mjs`（13 条）。

> ⚠️ **面板证据字段的坑与约定（2026-10-11 事故 + 迁移）**：`gene_panel_v3.json` 的
> `references` 曾经**类型不一致**（6 个位点是数组、23 个是字符串），字符串里还混装三类东西：
> 真引用（`PMID: x / PMID: y`）、证据说明（`候选基因研究，结果不一致`）、来源标注（`万因`）。
> 前端 `(item.references || []).map(...)` 直接抛 `TypeError`，异常又冒泡到分析轮询的 catch →
> 页面弹出**"分析失败"**（实际分析已成功、报告已入库）。
>
> 现在字段职责固定（`evidence_schema_version: 2`，迁移脚本 `normalize_gene_panel.py`，幂等）：
> | 字段 | 含义 | 约束 |
> |---|---|---|
> | `references` | **只放文献** | `list[str]`，每项要么是 `PMID: …`，要么是期刊引用（含年份+卷期或 `[J]`/`et al`） |
> | `evidence_note` | 证据说明 / 来源标注说明 | `str`（可为空），**不得含可解析的 PMID** |
> | `source_label` | 来源体系 | `万因` / `gnomAD` / `BGE` / `null` |
>
> **`万因` 不是文献**：在《万因趣享版-报告结构与内容总表V1.15》里它是「所属体系 / 人群频率数据来源」的
> 名称（该列取值为 `gnomAD` 85 / `BGE` 20 / `万因` 3）。该总表的「6. 位点列表详情 → 备注」列
> 全表只有 6 处非空、其中 4 处是文献，**唯一落在本面板的是 IL6 rs1800795**
> （Naval J 等 2014，已由 `MASTER_TABLE_CITATIONS` 合入）；被标 `万因` 的 6 个位点
> （NAT2/VEGFA/PAPSS2/PPARD/HIF1A/MMP3）在该总表里**没有**对应文献 →
> 保持 `references: []`，只记 `source_label`，**绝不编造引用**。
>
> 三道防线：① `GenePanel.problems()` 校验字段类型与"引用/说明/来源"是否各就各位；
> ② `looks_like_citation()` 同时接受 PMID 与期刊引用、拒绝说明性文字；
> ③ 前端一律 `toArray()` 兜底，且渲染异常走 `renderReportViewSafely()`
> 只能提示"报告已生成但渲染出错"，**不得谎报分析失败**。
> （`tests/test_reference_field_normalization.py` + `genes-advice-render.test.mjs` 守住）

> 🧬 **FTO 位点更换（2026-10-11，`RULES_VERSION` → 1.0.1）**：
> `rs9939609`(GRCh38 chr16:53,786,615 T>A) → **`rs1421085`(GRCh38.p14 chr16:53,767,042 T>C；
> GRCh37 chr16:53,800,954)**，风险等位基因为 **C**；`bias_006 肥胖风险管理` 的触发基因型
> `AA` → `CC`（`TT` 低风险不触发）。同步改了 `generate_test_panel_vcf.py` 的位点映射与相关测试的种子基因型。
> ⚠️ 与上面的证据字段教训同源：**改 rsID 必须连坐标/等位基因/基因型键一起改**，
> 否则引擎会拿错误坐标去查 VCF，查不到就**静默**判成"纯合参考"。
> 坐标来源：产品方按 GRCh38.p14 提供（本环境 Ensembl/dbSNP/UCSC 均不可达，无法二次复核）。
> CRP 保持 `rs1130864`（总表里的 rs1800947 不采用）。

## 「我的」页会员标记（`my.html` + `my-app.js`）
三张卡片各有 `#<tier>TierMarker` 与 `#<tier>UpgradeBtn`（Free / Premium / Professional），
`updateMembershipDisplay()` 按当前 tier **幂等地**显隐，**不嗅探文本、不插入节点**。

> ⚠️ **同一张卡片上"当前"只能出现一次**。这个症状修过两次：
> ① Free 卡片的"当前"曾是写死的静态标记，升级到 Premium 后 Free 上仍有"当前"、Premium 又加一个；
> ② 改成 `#<tier>TierMarker` 之后，当前等级的**升级按钮文案**也被写成"当前"，于是同一张 Premium 卡上
> 出现两个"当前"（用户截图）。
> **现在的契约**：唯一的标记是 `#<tier>TierMarker`（当前等级显示，其余隐藏）；
> 当前等级的 `#<tier>UpgradeBtn` **整体收起**（`style.display = 'none'`，没有可升级的目标，
> 按钮与它右边的标记不该同时说"当前"），其余等级恢复"升级"文案与可点状态。
> `tests/my-membership-marker.test.mjs` 守住两者。

> ⚠️ **权益管理 Tab 里没有小标题**（原来的"当前权益"/"升级权益"两个 `h3` 已按产品要求删除）：
> 卡片自己已经说清等级、价格与功能，两个标题只是把同一块内容切成两半。
> 连带删掉公共词典里的 `my_membership_title` / `my_upgrade_title`（守门测试查死键）。

> 🎨 **三张权益卡的主题色 = 首页四张小卡片的黄 / 蓝 / 绿**（`frontend/css/membership-tiers.css`，独立文件、只作用这三张卡）：
> Free `--brand-yellow` / Premium `--brand-blue` / Professional `--brand-green`（与首页 01/02/03 同序），
> 每套 5 个值（`--t-surface` / `--t-text` / `--t-muted` / `--t-line` / `--t-accent`），
> 卡片内部（说明、列表、短横线、价格、角标、按钮、左上角胶带）全部跟着走。
>
> - ⚠️ **文字一律深墨 `--brand-ink`**（与首页卡片同一套"块面 + 按面选字色"规则）：
>   黄 9.50 / 蓝 5.57 / 绿 4.90:1。产品 2026-10-17 二次定稿从"浅纸面"改成这套品牌实色，
>   因为要和首页的四张卡视觉连成一套；**不要再退回"深色块面 + 米白字"**。
> - ⚠️ **`--t-muted` 必须等于正文色**：辅助信息本来靠"同色降透明度"，但绿卡 4.90 是天花板 ——
>   ink@0.85 只剩 4.02（蓝 4.50 卡在线上），层级只能靠字号/字重/位置做。
> - ⚠️ **颜色只能有一处定义**：`membership-stack.css` 曾自己又定义一套 `--tier-*` + `--t-surface`，
>   注释还写着"本块是唯一生效值" → 改 tiers 等于白改。现在 stack 只负责堆叠几何。
>   `membership-tiers-colors.test.mjs` 守这一点。
> - ⚠️ **对比度硬约束**：正文 ≥4.5:1、描边/大号字 ≥3:1。改色要重算
>   （sRGB 线性化 → `L=0.2126R+0.7152G+0.0722B` → `(L亮+.05)/(L暗+.05)`），
>   文件注释里每套都记了实测值。
> - ⚠️ **三处 `!important` 是必要的**，因为 `my.html` 用了内联样式：professional 卡的
>   `border: 2px solid var(--accent)`、列表与说明的 `color: var(--muted)`。
> - ⚠️ **说明文字的选择器只能写 `.membership-card p`**：Free 卡的说明外层是**没有类名**的
>   `<div style="display:flex…">`，只有 Premium / Professional 用了 `.membership-header`；
>   写成 `.membership-header p` 会漏掉 Free 那张。
> - ⚠️ 左上角把 `styles.css` 的 4px 五色 `--brand-stripe` 换成了**主题色胶带**（逐卡错开位置），
>   同一张卡上**不再加**第二个装饰（一张纸一个固定件）。
> - 🔴 **"当前" = 一枚复古橡皮图章**（右下角，绝对定位 110px），不用绿色/主题色（"当前"是状态不是身份）：
>   · 外圈：**不规则波浪边**（基圆 r=38，三段正弦 9/5/21 波叠加 → 手工刻的抖动感），线宽 1.3，
>     刻意比内圈细一档，不跟文字抢；**不是几何正圆**。
>   · 环绕文字：`<textPath>` 上弧 `CURRENT` + 下弧 `SPORTIF`（r=27，7px 无衬线、`letter-spacing 2.4`）。
>   · 中央：粗衬线「当前」+ 上下各一颗小十字星；全部米白 `#f7f2e6`、`opacity .92`。
>   · 全线稿、**无填充 / 无渐变 / 无阴影 / 无发光**（产品明确要求）。
>   · 全部画在**一个 data URI SVG** 里（CSS 背景图）：不加 DOM、不引图片文件、不动 `data-i18n` ——
>     元素里原有的"当前"用 `color: transparent` 隐去（字形由 SVG 负责），读屏与无样式时仍可读。
>   · ⚠️ **几何自检**：环绕文字字母顶（y≈11.6）与波浪谷底（y≈8.4）必须留净空 >1.5px。
>     上一版外圈 r=29.4 就**压住了字**；改半径后要重算，别只看截图。
>   · ℹ️ **可读性（2026-10-17 已解决）**：米白线稿原本压在浅纸底上只有 ~1.0–1.2:1，
>     当时产品选了"纯米白"并接受代价（当时还有备选方案：
>     0.35px `rgba(43,26,16,.5)` 底描边）。块面改成品牌黄/蓝/绿之后，整枚印章改为
>     `filter: invert(1)` 翻成近黑墨（11.05 / 6.48 / 5.70:1），这个代价不再存在；
>     **不要**再按"浅底"的思路给它加底描边。
> - ℹ️ 效果图与可交互预览曾放在 `design-refs/`，2026-10-17 已随该目录一起删除（只留结论）。

## 「我的」页的真实数据（不得再退回 mock）
页面上的**账户信息与四个统计数字全部来自后端**，任何一层都不允许有假数据兜底：

| 数据 | 来源 | 约定 |
|---|---|---|
| 昵称 / 邮箱 / 等级 | `GET /auth/me` | 昵称改 `PATCH /auth/me`（`users.nickname`，VARCHAR(40)，**可空**） |
| 训练天数 / 完成训练 / 累计时长 / 连续天数 | `GET /training/stats` | 只聚合**已完成**会话；零训练 = 全 0 |

- ⚠️ **`my-app.js` 里不许再有 `getMockUser()` / `getMockUserStats()`**。它们的危害不是"是假的"，
  而是**看起来完全正常**：`Alex / alex@example.com / free` + `45/68/82/7` 会让
  "登录态失效"和"升级没生效"都伪装成正常页面 —— 用户报告的"升级后当前权益还是 Free"
  正是这条链路（接口一失败就渲染一个 mock 的 free 账户）。现在拿不到用户就**回登录页**，
  统计读不到就**保持 0 + 明确提示**（`#statsError`），宁可空着也不编。
- ⚠️ 昵称 `NULL` = "用户还没设过"，页面**在渲染时**回退显示邮箱前缀（`SportifAccount.getDisplayNickname`），
  **不回写数据库**；否则一个从未被确认过的猜测就变成用户资料。`my.html` 的输入框不得写死 `value="Alex"`。
- ⚠️ **注册时填的昵称同样要落库**（2026-10-17 修）：这条链路原来断在两处 ——
  `api-client.register(email, password, name)` 收下 `name` 却只发 `email/password`，
  而 `POST /auth/register` 又**根本没读** `nickname`。现在请求体带 `nickname`、后端复用
  `normalize_nickname()`（与 `PATCH /auth/me` 同一个函数，≤40 字、去首尾空白）写进 `users.nickname`，
  并在注册响应里带回；空/纯空白 → NULL（不是空串）。
  守门：`backend/tests/test_my_account_data.py` 的 4 条（落库、缺省为 NULL、超长被拒且不留半截账号）。
- ⚠️ 等级一律走 `SportifAccount.getMembershipTier(user)`（`data/membership.tier` → 小写归一 → 白名单校验，
  认不出回 `free`）。后端 `_serialize_me()` 同时收紧口径：**会员过期或非 active 时 `tier` 回 `free`**，
  不能因为库里留着一行 `premium` 就继续显示 PREMIUM。
- ⚠️ 页面上的升级按钮**没有订单流程**（Phase 4 未开始），改等级目前只能走
  `python grant_membership.py`（见 `backend/tests/test_grant_membership.py`）；
  改完刷新页面即可，`/auth/me` 每次都重新查库，不需要重登。
- 守门：`backend/tests/test_my_account_data.py`（22 条）+ `frontend/tests/my-account-data.test.mjs`（15 条）。
- ⚠️ `users.nickname` 是**后加的列**，`create_all()` 不会给已有表加列：
  已部署的库要先跑 `cd backend && python migrations/add_user_nickname.py`（幂等），
  否则 `users` 的查询会直接 `no such column: users.nickname`。

## 「我的」→ 个人资料（**默认 tab**，`profile_service.py`）

产品 2026-10-17 决定：点「我的」**先看到身体档案**（tab 顺序 资料 → 权益 → 账户 → 隐私）。
这块之前不是"少一个页面"，而是三层都缺：`profiles` 表与 `GET/POST /profiles/` 从 Phase 1 就在，
但**前端一次都没调用过**（`profile.html` 早已删除），`POST` 又没有任何校验，且没有病史字段。

| 区块 | 内容 | 硬约束 |
|---|---|---|
| 身体基本信息 | 身高 cm / 体重 kg / **BMI（只读，自动算）** / 年龄 / 性别 / 训练水平 / 目标（多选）/ 运动经历 | 全部可空；**缺身高或体重就不显示 BMI**，绝不拿默认身高凑一个假数字 |
| 健康与伤病史 | 伤病史/手术（部位 + `YYYY`/`YYYY-MM` + 是否手术 + 是否恢复，≤10 条）、心血管（确诊 / 家族史 / 医生限制）、呼吸（哮喘 / 运动诱发）、自由备注 | ⚠️ **不收集用药**（产品明确）。前端守门会拦住"以后顺手加一个用药框" |
| 横幅 | `requires_medical_clearance` 为真时显示"需要先获得医生许可" | 判据只在服务端算；前端**不重算**，勾了「已获医生许可」立刻收起 |

**病史怎么拦住计划**（不是提示，是硬拦）：

- `profile_service.medical_risk_flags()` 现算旗标：`cardiovascular`（确诊 **或** 医生限制运动）/
  `recent_surgery`（手术且日期空或 12 个月内）/ `surgery_history` / `respiratory` /
  `cardiovascular_family_history`（只提示）/ `injury_history`；
- 前两个 + 未勾 `clearance_confirmed` → `POST /plans` 返回 **409 `MEDICAL_CLEARANCE_REQUIRED`**，
  而且是在**生成之前**拦（生成会写计划 + 会话，事后再拦就要回滚两处）；
- 用户勾「已获医生许可」后放行，但旗标**照旧返回**（页面上仍看得到自己是风险人群）；
- 手术日期**只有年份或没填**时按"不能排除近期"算 —— 宁可让用户去确认一次，不猜。

**接口契约**（`routes/profiles.py`）：`GET/POST /api/v1/profiles/`（**带尾斜杠**，走 308 会丢
`Authorization`）。`GET` 永远 200：没有资料行时返回 `exists:false` 的空契约（404 会被前端当成
"接口坏了"，而"还没填过"是正常状态）。`POST` 是**局部更新**，校验失败 400 + `details.field`，
前端据此把光标送到那个输入框 —— 为此 `api-client.js` 的 `request()` 改成解析
`error.error.message`（原来只读 `error.detail`，所有校验提示都变成没用的 "Request failed"）。

- 派生值（`bmi` / `bmi_category` / `risk_flags` / `requires_medical_clearance`）**只在服务端算**，
  前端另有一份 BMI **输入时预览**（口径相同，四舍五入 1 位）—— 那是即时反馈，不是权威值。
- 资料里的训练水平/目标会**预填**创建计划弹窗（`beginner/intermediate/advanced` →
  `初级/中级/高级`；目标取 `增肌/减脂/力量` 里的第一个）。**只预填不锁定**：这次想练减脂，用户照样能改。
- ⚠️ `profiles.medical_history` 是**后加的列**，`create_all()` 不给已有表加列：
  已部署的库先跑 `cd backend && python migrations/add_profile_medical_history.py`（幂等），
  否则 `profiles` 的查询会直接 `no such column: profiles.medical_history`。
- ⚠️ 测试夹具的 teardown 必须删 `Profile`：漏了它，上一个用例留下的资料行会活到下一个用例，
  `db.session.query(Profile).first()` 拿到的是**别人**的资料（这次的 409 用例就这样假失败过）。
- 守门：`backend/tests/test_profile_medical_history.py`（24 条：校验范围、BMI 缺值、旗标、
  许可放行、409 且不留计划、越权隔离）+ `frontend/tests/my-profile-tab.test.mjs`
  （7 条：默认 tab 与面板显隐、控件范围与只读 BMI、尾斜杠、无用药字段、词条兜底一致）。

## 首页（`index.html`）：纸面海报首屏 + 四张长卡片

产品 2026-10-17 定稿（参考图是"深绿全幅 hero + 彩色长卡片 + 黑白照片浮层"）。**照结构，不照配色/素材**：

| 区块 | 内容 | 硬约束 |
|---|---|---|
| 首屏 `.home-hero` | 巨型衬线字标 `sportif`（`sport` 用**加载页同一个棕色** `--ink`、`if` 用蓝色文字档 `--accent-2-text`）→ **绿色**宣言「基因组学，让运动健康进入个性化时代」→ 定位 + 品牌释义 + 黄色圆形印章（同一行，`.home-hero__claim`）→ **红色** `30–80%` 数据带，**三条文献紧贴数据下方** | **纸白实色**海报压在 kraft 底上（半透明叠色会发脏）；字标按**海报宽度**（`cqw`）缩放，必须带 `vw` 回退；文献是产品给的真实出处（Bouchard 1998 / de Geus 2023 / Pitsiladis 2016），**不许改写、不许编造**，且**必须跟着数字走**（在 `.home-hero__facts` 里，不许飘回宣言区）；印章必须在**文档流**里（不许绝对定位，会压住左边那行文字）；红只留给那条硬数据 —— 配色是产品 2026-10-17 定稿：主体棕、if 蓝、宣言绿、数据红，且**块面色（黄/蓝/绿）不得当文字**（`home-landing.test.mjs` 会按真实 token 重算对比度） |
| 首屏与区块都**没有眉标小字**（`基因组学 × 训练` / `我们有什么不一样` 已删，产品 2026-10-17 二次定稿） | 页面上只剩字标 / 宣言 / 定位 / 数据，以及区块标题「平台特色」直接起头 | 旧键 `index_hero_eyebrow` / `index_features_eyebrow` 与两条 `.home-*-eyebrow` CSS 必须一起删（无死键守门 + `home-landing.test.mjs` 专门断言"不得复活"） |
| 平台特色 `.home-features` | 01 个性化训练（黄）/ 02 基因优化（蓝）/ 03 数据驱动（绿）/ 04 伤病预防（红）；每张 = 序号 + 衬线大标题 + 一句说明 + 右侧关键词 + CTA，**整张卡是链接** | 四块实色只能用 `--brand-*`，**块面文字按面选色**（黄/蓝/绿 = `--text-on-block` 深墨；红 = `--text-inverse` 纸白）；顺序与配色固定（`home-landing.test.mjs` 用真实 token 算对比度，四对全部 ≥4.5:1） |
| 动效 | 卡片滚到**屏幕中部** → `scale(1.025)`，**同一时刻只有离视口中心最近的那一张**；`js/home-landing.js` 按滚动位置重算（`scroll` passive / `resize` / `visibilitychange` → 同步 `sync()`） | **不引 GSAP**（无构建、零依赖）；只动 `transform`（悬停只 `translate` 抬起，**不再 scale** —— 两个缩放源会让卡片看起来"放大后缩不回去"）；减少动效 / 触屏静态；JS 只切 class、不写内联样式。⚠️ **不要退回 IntersectionObserver 的窄带判定，也不要给更新循环加 rAF 帧 id 守卫**：前者只报"相交变没变"、在页面底部/视口变化后与实际位置脱节，后者一旦丢帧就永久吞掉后续更新 —— 两者都曾造成"卡片卡在放大态" |
| 字体 | `--font-serif` = `"Playfair Display", "Noto Serif SC", …`（**全局**标题都用这套：拉丁 Playfair、中文逐字回落宋体） | 顺序不能反（反了拉丁字排不到 Playfair）；Playfair 由**15 个页面**的第二个 Google Fonts link 加载（`splash-brand.test.mjs` ⑧ 现在逐页比对**全部** css2 link）。⚠️ **不要换回 Bodoni Moda**：带 `opsz` 轴的变量实例在 Chrome 大字号下会切字、并在字腰多出一道细线（1x / 2x 截图比对过） |
| 已删除 | 原「欢迎使用 Sportif」欢迎区 + 「快速开始」四张入口卡；参考设计里的**黑白照片浮层**（产品决定只留基础卡片） | 旧键 `index_welcome_title` / `index_welcome_desc` / `index_quick_start` / `index_card_*` 必须一起删（无死键守门）；`i18n-smoke.test.mjs` 的首页采样键已换成 `index_hero_statement` |

> ⚠️ 首页**只有一个"登录后首跳"的 splash**（`data-splash="after-login"`，平时不显示，见「页头用户资料」那一节），
> 也**不请求任何接口**（纯静态文案）；页头 `.profile-pill` 仍靠 `data/api-client.js` 的 `sportif:user` 事件刷新昵称。
> ⚠️ **截图核对要注意登录守卫**：`api-client.js` 会把未登录的 `index.html` 直接弹回 `login.html`（首页不是 publicPage）。核对版式的做法是复制一份**去掉 `api-client.js`** 的副本、用 `python -m http.server` 起静态服务、再用无头 Chrome 截图：`--headless=new --no-sandbox --disable-gpu --hide-scrollbars --virtual-time-budget=15000 --window-size=1440,1500 --screenshot=...`。
> ⚠️ **量窄屏不要信 `--window-size=390`**：Chrome 有最小窗口宽（约 500px），截图会被裁成 390 但布局是 500 —— 会误判成"横向溢出"。用 iframe 定宽 390 读 `documentElement.scrollWidth` 才准（实测 390/390，无溢出）。
> 守门：`frontend/tests/home-landing.test.mjs`（历史设计快照随 `design-refs/` 一起删除，2026-10-17）。

## 动作教学库（`exercise-library.html`）

数据 = 公开数据集（1324 条，**全英文**）+ 人手维护的中文名表。2026-10-17 拆成 5 个文件：

| 文件 | 作用 | 体积 |
|---|---|---|
| `frontend/data/exercises.json` | 原始数据集，**只读**（唯一来源） | 17.5 MB |
| `frontend/data/exercises-index.json` | 列表页索引：id / 名称 / 部位 / 器械 / 目标 / gif / 分类 | 302 KB |
| `frontend/data/exercises-detail.json` | 分步说明，**只在打开动作详情时**才拉 | 712 KB |
| `frontend/data/exercise-names-zh.js` | 高频动作中文名 + 搜索别名（142 条） | — |
| `frontend/data/exercise-name-mapping.js` | 计划里的中文动作名 → 数据集英文名（训练页取 gif） | 27 条 |

生成/校验：`python backend/build_exercise_library_data.py [--check]`，
源表是 `backend/exercise-names-zh.json`（`--check` 只校验、不写文件）。

- ⚠️ **列表页不许再直接读 17.5 MB 的 `exercises.json`**：`instructions` + `instruction_steps` 就占 15 MB，
  每次进页面整个读一遍，首屏要等好几秒（看起来像"页面坏了"）。现在首屏只取 302 KB 索引，
  详情走 `loadDetails()`（空闲时 `prefetchDetails()` 预取，点开第一张卡就不用等）。
- ⚠️ **中文名只覆盖高频 142 条，其余保留英文**（产品 2026-10-17 拍板）：
  卡片主标题 = 中文名（没有中文名就英文），副标题 = 另一种语言。**不伪造**翻译 ——
  数据集里 1324 条一条中文都没有，机翻名字只会让"计划里的卧推"和"库里的任意中文"对不上。
  新增中文名 → 改 `backend/exercise-names-zh.json` 再跑生成器（脚本逐条校验对得上数据集）。
- ⚠️ **搜索**：`ExerciseDataset.normalize()` + `matches()` —— 归一化（小写/去标点）+ 多词 AND +
  覆盖中英名/别名/部位/器械/目标肌群。旧实现只 `exercise.name.toLowerCase().includes()`，
  **输入中文必然 0 结果**；排序也要按当前语言的显示名（否则中文列表按英文名乱序）。
- ⚠️ **筛选 chip 曾经"点了没反应"**：只有 `isSearchActive === true` 时才 `applyFilters()`，
  也就是必须先搜索一次、筛选才生效。现在点 chip 无条件应用（`hasQuery()` 决定清空后回推荐页）。
- ⚠️ **旧映射表 46 条里 26 条指向数据集里不存在的名字**（训练页按中文名反查 gif 必然失败）。
  现在 `exercise-name-mapping.js` 由生成器从中文名表推导，**每条目标都校验存在**。
- ⚠️ 器械/部位/目标肌群的中文名在 `data/exercise-categories.js`：数据集里出现的**每个取值都必须有中文**
  （`band` / `hammer` / `olympic barbell` / `roller` / `stepmill machine` / `tire` / `abductors` 曾缺），
  否则筛选 chip 直接显示英文。
- ⚠️ 资源路径一律**相对**（`data/…`、`assets/exercises/…`）：换静态根目录（本地预览、子路径部署）不会 404。
- 说明文本目前只有**英文原文**，详情卡片底部会明确写出来（不假装有中文翻译）。
- 守门：`frontend/tests/exercise-library-data.test.mjs`（7 条：索引体积与字段、详情对齐、
  中文名对得上数据集、计划名可反查、筛选维度全中文、搜索中英多词）。

## 页头用户资料（`.profile-pill`）与加载骨架

### 转场 splash：**只在两处播**（登录后首跳 + 「我的」），其余页面一律没有

产品 2026-10-17 收敛（原话："其他时候不要都出现过场动画，这样有点冗杂"）。
那个 `sport → sportif` 的品牌转场现在只有两个落点：

| 页面 | 触发 | 标记 |
|---|---|---|
| `index.html` | **只有登录成功后的第一跳**（`login-app.js` 写 `sessionStorage['sportif-splash-after-login']='1'`，`script.js` 读到就清） | `data-splash="after-login"` |
| `my.html` | **每次进入「我的」都播**（这是"回到自己"的动作，值得） | `data-splash="always"` |

> ⚠️ 标记仍然**硬编码在 HTML 里**（不能改成 JS 注入：等脚本下载执行完才出现，页面早就白闪一次了）。
>
> ⚠️ **`after-login` 那块在 CSS 里默认 `display: none`**，只有 `script.js` 判定"确实刚登录"后
> 加 `.is-visible` 才显形。不这么写的话，脚本一旦没跑（出错/被拦），首页就会**停在遮罩后面**
> 等一个永远不会到来的 `remove()`。`my.html` 的 `always` 不做这个隐藏 —— 它是遮罩本体。
>
> ⚠️ **其余 8 个应用页（`sports` / `exercise-library` / `training-plan` / `genes` /
> `gene-detail` / `physique` / `training-active` / `training-feedback`）整块删掉了**，
> 加页面时**不要**再抄那段 splash；要新增落点，先想清楚"这个页面是不是值得盖 2.9 秒"。
> 5 个认证页同样没有（短暂跳转，不值得盖住内容）。
>
> `tests/splash-brand.test.mjs` 的第 ⑦ 条现在的契约是：**只有这两页有**（且 `data-splash` 取值正确）、
> **两块标记逐字节一致**（只允许缩进差异）、**`script.js` 的闸门与 `login-app.js` 的写标记都在**、
> **不该播时必须 `splash.remove()`**（不能只靠 CSS 藏）。第 ⑧ 条负责"每页都引同一套 Google Fonts"。
>
> ⚠️ **"字体和大小统一"的两个前提，缺一个就会看起来不一样**：
> ① **字体得先加载**：splash 的 CSS 一直是一致的，但曾经只有 5 个页面引了 Google Fonts，
>    其余页面回退到系统字体 —— 同一个转场在"运动库"上是 Space Grotesk、在"我的"上是微软雅黑。
>    现在 15 个页面全部引同一套（`Space Grotesk / IBM Plex Mono / Noto Serif SC`）。
> ② **加载文案（`.loading-state` 里的"加载中…"）必须显式写 `font-family` + `font-size`**，
>    不能靠继承：继承链终点是各页自己的 `<body>`/容器，字号各不相同。
>    现在统一成"标签档"：`--font-mono` + `--text-sm`（与 splash 眉标同一套语言）。
>
> ⚠️ **字标字号（2026-10-15 定稿）**：`font-size: clamp(8.5rem, 17vw, 18.7rem)`。
> 调过四轮，**别再凭感觉改，先算**：`sportif` 在 Space Grotesk 700 下宽 **3.328em**
> （canvas `measureText` 量的），所以
> **"占视口多宽" = 3.328 × 字号 ÷ 窗口宽**：
>
> | 中值 | 占宽 | 备注 |
> |---|---|---|
> | `12vw` | 40% | 偏小 |
> | **`17vw`（现用）** | **57%** | 由 20vw × 0.85 得来；1024 宽 2.2×／1440 宽 3.1×／1920 宽 3.8×（相对最初 78px） |
> | `20vw` | 67% | 上一版，产品反馈"再小 15%" |
> | `27vw` | 90% | 顶到边，产品反馈"太大了" |
>
> 下限 `8.5rem`（窄窗口也不至于看不出是品牌转场）、上限 `18.7rem`（超宽屏别失控）。
> `.splash-screen__inner` 有 `overflow: hidden`：万一比窗口宽是出血，不会换行/出横向滚动条。
> 眉标同比：`clamp(0.85rem, 2vw, 2rem)`（约字标高 1/12）。
>
> ℹ️ 验证手法（本次排查用的）：起一个把 token 注入 `<head>`、并按需延迟 js/css 的
> 静态服务器，再用 headless 截图看"脚本还没跑完时页面长什么样" ——
> 纯 curl/直接看源码都看不出来（静态文件都是对的）。

### 页头用户名：靠事件刷新，不靠时序巧合

`data/api-client.js` 的 `getCurrentUser()` 拿到用户后会广播 `document` 上的
**`sportif:user`** 事件，`updateUserDisplay()` 监听它刷新所有 `.profile-pill`。

> ⚠️ **有 `.profile-pill` 的页面必须引入 `data/api-client.js`**（放在 `<head>`）。
> 这是"昵称不显示"里最隐蔽的一种：标记、CSS、更新逻辑全都对，但页面**压根没引 api-client.js**，
> 于是没有 `window.apiClient`、没人取 `/auth/me`、页头永远停在占位符 `—`。
> `sports.html` / `exercise-library.html` 就这样漏了很久 —— 排查时一路以为是自己改坏了
> CSS/JS，实际是少了一行 `<script>`。`tests/header-user-and-loading.test.mjs` 现在有一条
> 专门扫"有 .profile-pill 但没引 api-client.js"的页面。

> ⚠️ **不要退回"只在自己 DOMContentLoaded 里 await 一下"**：那依赖
> 「api-client 的监听器一定先注册、且 `/auth/me` 一定先返回」两个巧合 ——
> 实测 `sports.html` / `exercise-library.html` 的页头会一直停在占位名字（曾经写死 `Alex`）。
> 事件是确定的，时序是巧合。`tests/header-user-and-loading.test.mjs` 用"接口比页面慢"的时序守住。
>
> ⚠️ **名字节点靠 `.profile-pill__name` 定位**，不要用 `querySelectorAll('span')[1]`：
> 后者依赖"pill 里恰好两个 span"，加个图标就静默取错节点（而且标签选择器在测试桩里选不中，
> 等于这条路径永远没被测过）。
>
> ⚠️ HTML 里的占位是**中性的 `—`**（不是 `Alex`/`User`）：接口失败时不能再显示一个假名字。
> `updateUserDisplay` 只在 `/auth/me` 成功后写入，昵称没设过时回退邮箱前缀。

### 加载骨架（基因档案 / 体质画像）

两页以前"没有加载动画"：`genes.html` 只有一行静态"加载中…"，
`physique.html` 的身体地图区**整块空白**（要等 `/training/history` + `/body-map/<view>`
+ `/genetic/reports` 三个接口），看着像坏了。

现在的契约（样式在 `styles.css` 的 `.loading-state--animated` / `.skeleton-block`）：

| 位置 | 骨架 | 收起方式 |
|---|---|---|
| `genes.html` 的 `#genes-main` | 呼吸点 + `skeleton-line` + `skeleton-card--figure/--panel` | `genes-app.js` 的 `watchLoadingState()` 用 `MutationObserver`：内容一变就摘 `aria-busy`（不在 5 个渲染函数里各写一遍） |
| `physique.html` 的 `#bodyMapLoading` | 同样一套，占住地图高度 | `hideBodyMapSkeleton()` 给 `.body-map-stage` 加 `is-ready`，CSS 负责隐藏 |

> ⚠️ **骨架必须在所有分支被收掉**：地图渲染成功、地图模块没起来（`!bodyMap`）、未登录
> —— 三条都要。少收一条就是一块"永远在加载"的骨架，比没有骨架更像坏了
> （测试断言 `hideBodyMapSkeleton` 至少 4 个调用点）。
> ⚠️ 骨架块要**显式给宽度**（`width: 100%; max-width: 720px`）：它在 flex column 里，
> 弹性项目的默认宽度是内容宽度，没有内容就塌成十几像素的竖条（实测过）。
> ⚠️ `styles.css` 里**不要**用 `var(--skeu-*)`：那些 token 来自 `css/variables-skeu.css`，
> 这两页不一定加载它（`plan-tokens.test.mjs` 会抓）。
> 动效遵守 `prefers-reduced-motion`。

## 联系与支持

如有问题，请参考：
- 项目总览与运行方式：`README.md`
- 产品规格：`SPEC_v0.5.md`
- 基因分析算法：`backend/GENETIC_ANALYSIS_LOGIC.md`
- 数据表字段：`backend/docs/DATABASE_MODELS_REFERENCE.md`
- 字段命名规范：`backend/docs/FIELD_NAMING_CONVENTIONS.md`
- 代码注释和文档字符串
