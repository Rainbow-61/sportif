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
   | `gene_panel_v3.json` | 现役面板（29 位点 / 8 类别，**GRCh38 坐标**） |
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
   - ⚠️ 图的高度用 `clamp(600px, 88vh, 1200px)`：矮窗口（笔记本 + 高缩放）靠 600px 保底，
     否则纯 `vh` 会小到看不清；宽度按比例 `min(100%, 高度 × 0.4267)` 换算，避免拉伸变形。
     容器必须 `align-items: flex-start` + `align-self: start`，否则矮窗口下图形会被垂直居中"压"到卡片下方。
   - ⚠️ 三层配色必须保持可分辨（`body-map-musclemap.js` 的 `BODY_PALETTE` + `EMPTY_MUSCLE_COLOR`）：
     **身体轮廓（中间调灰蓝，对卡片底 ≥1.5）→ 未训练肌肉（更亮的冷白，对轮廓 ≥1.5）→ 已训练（LOAD 热力色）**。
     曾经轮廓是 `#f4f7fb/#dce3ee`（对卡片底只有 1.03/1.24，等于隐形），而且轮廓**只有 fill 没有 stroke**；
     未训练色 `#dde3ec` 与轮廓下沿 `#dce3ee` 的对比度恰好是 **1.000** —— 结果"看得见肌肉、看不见人形"，
     且"没练到"与"身体"糊在一起。`body-map-render.test.mjs` 用对比度断言 + "轮廓必须有 stroke"守住。
     ⚠️ 身体**不能**用深色：LOAD 色阶最低端是 `#1e293b`，深色身体会让"低负荷"再次隐形。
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
     （不伪造映射）。若日后要补，候选是肌肉侧的 IGF1 / PPARGC1A / ACE / SOD2 等，需产品确认。
   - ⚠️ 悬停卡片里的"相关基因"依赖 `GET /api/v1/genetic/reports`，**列表项字段是 `report_id` / `generated_at`**
     （详情才是 `/reports/<report_id>`）。写成 `.id` 会拼出 `/reports/undefined`，
     结果是所有基因都显示"未检测"而且不报错 —— `physique-render.test.mjs` 用真实字段名守着这一点。
   - ⚠️ `training_session.target_muscle_groups` 里存的是**动作名**（见 `_extract_muscle_groups`），
     不是肌群，前端靠 `data/muscle-map-mapping.js` 的 `EXERCISE_MUSCLE_MAP` 翻译；
     认不出的动作会显示在地图下方的状态行里，不允许静默丢弃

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

**守门测试**（`cd frontend && node --test "tests/*.test.mjs"`，共 86 条）：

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

## 数据库连接

### 本地开发
```bash
# PostgreSQL 连接字符串
postgresql://sportif:sportif_dev@localhost:5432/sportif
```

### 环境变量
```bash
DB_USER=sportif
DB_PASSWORD=sportif_dev
DB_HOST=localhost
DB_PORT=5432
DB_NAME=sportif
JWT_SECRET_KEY=dev-secret-key-change-in-production
```

## 运行与测试

### 启动服务器
```bash
cd backend
python app.py
```

### 运行测试
```bash
cd backend
pytest tests/ -v          # 单元/集成测试（含基因查找与基因型判定回归）
pytest test_phase1.py -v  # Phase 1 测试
pytest test_phase2.py -v  # Phase 2 测试
pytest -v                 # 运行所有测试

cd frontend
npm test                  # = node --test "tests/*.test.mjs"（Node 内置 runner，无需浏览器）
```

> ⚠️ **测试必须从 `backend/` 运行**，且依赖 `backend/conftest.py`：它把 `DB_PATH`
> 指向临时文件，因为 `test_phase1.py` / `test_phase2.py` 会调用 `db.drop_all()`。
> 若绕过 pytest 直接运行这些脚本，会清空正在运行的开发数据库
> （`backend/instance/sportif.db`）。

> 🛡️ **开发库保护**：`database.get_database_url()` 会在"测试模块已加载但没有 `DB_PATH`"
> 时直接抛 `RuntimeError`，拒绝打开 `instance/sportif.db`（该事故已发生两次，第二次是
> `python test_api_integration.py` 绕过 conftest）。`test_phase1.py` / `test_phase2.py`
> 另外显式 `import conftest`，所以即便直接运行脚本也是隔离的。被清空的库可用
> `python recover_sqlite_rows.py instance/sportif.db --json data/recovery/rows.json` 抢救行数据。

### 数据库初始化
```bash
cd backend
python -c "from migrations import init_db; init_db()"
```

### 基因分析回归验证（真实上传文件）
```bash
cd backend
python generate_test_panel_vcf.py             # 生成 29 位点测试 VCF（输出到 ../test_panel_29_hg38.vcf，含自检）
python verify_hg00759_analysis.py             # 扫描已加密的 HG00759 上传文件
python verify_hg00759_analysis.py --update-db # 顺带刷新 genetic_files 的质量字段
```
> 测试 VCF 用 `--decoys 0` 可生成 29 行精简版；默认 1000 条诱饵记录会让面板位点落在第 1000 行之后，
> 因此"只读前 1000 行"的旧缺陷在这个文件上会直接暴露为 0/29。

## 文件组织

```
sportif/
├── backend/
│   ├── app.py                   # Flask 主应用（托管 frontend/ 静态资源，端口 8000）
│   ├── models.py                # 数据库模型（16 张表）
│   ├── database.py              # 数据库配置（DB_TYPE 决定 sqlite/postgresql）
│   ├── migrations.py            # 初始数据与迁移
│   ├── api_response.py          # API 响应工具
│   ├── auth_service.py          # 认证业务逻辑
│   ├── membership_service.py    # 权益管理
│   ├── genetic_file_service.py  # 基因文件上传与存储
│   ├── consent_service.py       # 同意管理
│   ├── training_plan_service.py # 训练计划管理（接入基因优化）
│   ├── training_session_service.py # 训练会话记录
│   ├── body_map_service.py      # 身体地图管理
│   ├── safety_check_service.py  # 安全检查系统
│   ├── vcf_parser.py            # VCF 解析与按位点单遍流式查找 + 质量检查
│   ├── gene_panel.py            # 面板加载/(Hom) 归一化/数据校验
│   ├── genotype_classifier.py   # genes.md 基因型判定 + 等位基因方向判定
│   ├── genetic_analysis_engine.py      # 基因分析引擎（现役面板入口）
│   ├── genetic_analysis_service_v2.py  # 基因分析服务编排（流式上传/后台任务）
│   ├── genetic_file_crypto.py   # 存储加密（v1 分块；兼容 v0 旧格式）
│   ├── gene_panel_v3.json       # 现役基因面板（29 位点 / 8 类别）
│   ├── genes.md                 # 基因型判定规格（权威）
│   ├── normalize_gene_panel.py  # 面板数据修复脚本（坐标/等位基因归一化）
│   ├── generate_test_panel_vcf.py # 生成 29 位点测试 VCF（含自检）
│   ├── verify_hg00759_analysis.py # 真实全基因组端到端验证脚本
│   ├── recover_sqlite_rows.py   # SQLite 误删表后的行恢复工具
│   ├── conftest.py              # 测试用临时数据库（保护开发库，勿删）
│   ├── training_recommendation/ # 基因→训练决策引擎（四层 23 条规则）+ LLM 解释/反馈信号
│   │   ├── config.py            # 规则库版本 + 数据质量门控 + 全部安全边界与 clamp
│   │   ├── engine.py            # 推理机（触发/动作/冲突/夹紧/problems 自检）
│   │   ├── explainer.py         # 解释生成（LLM 优先，模板兜底）
│   │   ├── interpreter.py       # 自由文本反馈 → 结构化信号（LLM 优先，关键词兜底）
│   │   ├── exercise_aliases.py  # 规则动作名 → 动作库名
│   │   └── rules/               # safety(8) / genetic_bias(6) / recovery(2) / feedback(7)
│   ├── routes/
│   │   ├── auth.py              # 认证端点
│   │   ├── profiles.py          # 档案端点
│   │   ├── genetic.py           # 基因文件端点（旧版）
│   │   ├── genetic_v2.py        # 基因分析与报告端点（现役）
│   │   └── training.py          # 训练与身体地图端点
│   ├── tests/                   # pytest 测试（基因查找/基因型/面板一致性 + 基因→训练全链路）
│   ├── test_phase1.py           # Phase 1 测试
│   ├── test_phase2.py           # Phase 2 测试
│   ├── test_phase3.py           # Phase 3 测试（用 gene_panel.json 做确定性单测）
│   ├── data/                    # 加密后的 VCF（勿提交）、面板备份、恢复数据
│   ├── instance/sportif.db      # 应用实际使用的 SQLite 库（Flask-SQLAlchemy）
│   └── requirements.txt         # 依赖清单
├── frontend/
│   ├── index.html               # 主页
│   ├── script.js                # 主应用脚本（i18n、导航）
│   ├── physique.html            # 体质画像页（身体地图；整块宽度与空间都给地图）
│   ├── physique-app.js          # 体质画像页逻辑（ES module：数据装配 + 悬停卡片）
│   ├── body-map-musclemap.js    # 身体地图渲染器（MuscleMap 的 vanilla 适配层）
│   ├── nav-component.js         # 统一左侧主导航（文案走公共词典 nav_* 键）
│   ├── i18n/                    # 页面级词典（中英双语），约定见 i18n/README.md
│   │   ├── README.md            # ⚠️ 写新页面/新文案前先读
│   │   ├── index.js / my.js / physique.js / genes.js / gene-detail.js
│   │   ├── training-plan.js / training-active.js / training-feedback.js
│   │   └── exercise-library.js / auth.js
│   ├── data/
│   │   ├── storage.js           # 本地存储工具
│   │   ├── models.js            # 数据模型定义
│   │   ├── api-client.js        # 统一 API 客户端（同源 /api/v1）
│   │   ├── genetic-repository.js # 基因分析数据仓库
│   │   ├── workout-repository.js # 训练数据仓库
│   │   ├── plan-repository.js   # 计划数据仓库
│   │   ├── muscle-map-mapping.js # 肌群/动作/基因 → MuscleMap 的映射与负荷模型（纯函数）
│   │   └── body-map-repository.js # 身体地图仓库
│   ├── tests/                   # 前端回归（node --test，无浏览器：DOM/fetch 桩）
│   │   ├── helpers/dom-stub.mjs         # 沙箱 + DOM/localStorage/fetch 桩（含 innerHTML 按钮解析、alert/confirm 记录）
│   │   ├── helpers/svg-dom-stub.mjs     # SVG DOM 桩（身体地图渲染用）
│   │   ├── muscle-map-mapping.test.mjs  # 映射表/负荷模型/基因门控
│   │   ├── body-map-render.test.mjs     # 身体地图渲染（左右表面/配色/视角切换）
│   │   ├── physique-render.test.mjs     # 体质画像页交互（悬停卡片/点击高亮/切换）
│   │   ├── gene-detail-render.test.mjs  # 基因详情页渲染（真实 API 形状/转义/错误态）
│   │   ├── genes-advice-render.test.mjs # 基因页"训练建议"（规则/层级/证据/PMID/无计划回退）
│   │   ├── genes-radar-render.test.mjs  # 基因页类别雷达图（丢弃空类别/证据量/口径说明/降级）
│   │   ├── training-plan-feedback.test.mjs # 计划页"当前计划为何是这样"（最后微调/来源/安全/依据）
│   │   ├── training-session-flow.test.mjs  # 练完写入链路（PATCH 完成+时长、反馈 0-10、跳过也算完成）
│   │   ├── my-membership-marker.test.mjs   # 「我的」页"当前"标记按 tier 显隐
│   │   ├── i18n-smoke.test.mjs          # initLanguage 链路 / 语言切换 / 两层词典查找
│   │   ├── gene-name-italic.test.mjs    # 基因名斜体（词表与面板对齐 + 真实包裹逻辑）
│   │   ├── page-integrity.test.mjs      # 页面完整性（已删页面/死链/导航统一/i18n 完整性/无死键）
│   │   └── frontend-syntax.test.mjs     # 全部 .js 语法（含 ES module）
│   └── ...
├── SPEC_v0.5.md                 # 产品规格文档
└── CLAUDE.md                    # 本文件
```

> 🗑️ **已删除的遗留页面（2026-10-11）**：`body.html`（自写内联 SVG 肌肉图 + `homepage-map.js`，
> 已被 `physique.html` 的 MuscleMap 取代）、`profile.html` + `profile-app.js` +
> `data/profile-repository.js`（只写 localStorage、且"计划/训练详情"按钮指向不存在的页面）、
> `community.html`（只有骨架卡片的空壳）、`frontend/Genes/*.html`（5 个静态基因页）。
> 同时删掉 `script.js` 里的档案夹（binder）/基因卡/gene-modal 代码与 `styles.css` 中
> 选择器已无人引用的规则（84484 → 48154 字节）。
> **守门测试**：`frontend/tests/page-integrity.test.mjs`（已删页面不得复活、全站无死链、
> 各页导航与 `nav-component.js` 一致、i18n 键必须 en/zh 齐备且不得有死键）。
> ⚠️ 新增页面/键时先跑它：`cd frontend && node --test "tests/*.test.mjs"`。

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

## 下一步计划

### Phase 2（已完成）
- [x] 训练计划管理系统
- [x] 训练数据记录
- [x] 身体地图可视化
- [x] 安全检查与过度训练预警
- [x] 自动调整建议生成
- [x] 前端UI组件与状态管理
- [x] 集成测试

### Phase 3（后端已完成；四层规则引擎 + 反馈闭环已落地）
- [x] VCF 解析与质量检查（`vcf_parser.py`，按位置单遍流式查找）
- [x] 基因分析引擎与报告生成（`genetic_analysis_engine.py`）
- [x] 基因面板扩展至 29 个位点 / 8 个类别（`gene_panel_v3.json`）
- [x] 基因型判定按 `genes.md` 实现（`genotype_classifier.py`，含缺失/多 ALT/单倍体）
- [x] 面板与 VCF 等位基因一致性校验（一致/互换/反向互补，否则拒绝解读）
- [x] 面板坐标数据修复（ACTN3 rs1815739 的 GRCh37/38 字段曾互换）
- [x] 变异型 call set 的缺失位点按纯合参考处理（`inferred_hom_ref`）
- [x] 上传/分析全程流式；存储加密 v1（密钥不入文件头；明文只在请求期间的临时文件里）
- [x] 分析异步化（后台线程 + `AnalysisJob.progress`）
- [x] 真实全基因组回归（`HG00759.hard-filtered.vcf.gz` 覆盖 0/29 → 13 直接观测 + 16 推定参考）
- [x] 基因 → 训练计划对接（规则引擎 → 计划参数/动作替换）
- [x] LLM 解释真正可用（`USE_LLM_EXPLANATION=true` 时必须显式加载 `.env`）
- [x] 基因详情页改为读取报告 + 面板 API（`GET /api/v1/genetic/panel/<rsid>`），不再硬编码面板或伪造人群频率
- [x] **数据质量门控**：`panel_mismatch` / `error` / `not_called` / `effect_applies=false` / 低置信度位点不再影响计划
- [x] **安全边界真正生效**：`Config.MAX_*`（强度/训练量下界、占比区间、休息日上限、每周递增上限）由 `clamp_recommendations()` 强制
- [x] **占比覆盖显式记录**：`conflicts` 随结果返回（不再静默覆盖、训练目标被架空）
- [x] **心脏风险规则**（`cardiac_risk` 从 0/2 覆盖到 3 条）：LMNA CC / KCNQ1 AA 限强度并要求医学评估，CT/AG 给出警示
- [x] **规则库版本与溯源**：`Config.RULES_VERSION` + 每条规则 `layer/version/source`，`engine.problems()` 自检 + 守门测试
- [x] **动作替换落地**：`exercise_aliases` 解决同名不同叫法（腿举→腿部下压），补 `哑铃推举` 进动作库，替换目标缺失会写进计划而不是静默消失
- [x] **Layer 4 反馈闭环**：7 条反馈规则 + `POST /plans/<id>/apply-adjustment` 真正改参数并写审计日志
- [x] **LLM 只做两件事**：解释生成 + 自由文本反馈 → 结构化信号（白名单校验 + 关键词兜底），数值一律由规则与夹紧决定
- [x] **练完写入链路打通**：`PATCH /training/sessions/<id>`（完成状态 + 时长）、反馈页接真实 API 且量表统一 0-10、跳过反馈也算完成（以前 `completeTrainingSession` 从未定义、反馈只写 localStorage → 进度永远不动）
- [x] **数据分离**：`plan.genetic_adjustment` 只在生成时写入（基因基线不可变），反馈调整只进 `training_adjustment_logs`
- [x] **统一"优化说明"数据源**：`GET /plans/<id>/optimization`（来源/最后微调时间与原因/参数前后值/安全项/证据与 PMID），计划页与基因页共用
- [x] **计划页合并卡片**：删掉互相重复的"基因优化"+"训练反馈调整"，改为一句"最后微调：<多久之前> · 原因：练后反馈/基因优化"+ diff + 安全限制 + 科学依据锚点
- [x] **基因页"训练建议"不再是空壳**：以前渲染的 `report.recommendations` 后端根本没有该字段（永远"暂无建议"），现在按层级列出命中规则、基因型、证据强度、PMID 与对训练的影响；没有计划时回退报告级建议
- [x] **`my.html` 会员标记**：三张卡片按 tier 幂等显隐"当前"（以前 Free 的"当前"写死，升级后出现两个"当前"）
- [x] **面板证据字段规范化（`evidence_schema_version: 2`）**：`references` 只放文献（`list[str]`，PMID 或期刊引用）、`evidence_note` 放证据说明与来源标注、`source_label` 记来源体系；迁移走 `normalize_gene_panel.py`（幂等 + 备份），`GenePanel.problems()` + `looks_like_citation()` 守门。**`万因` 是体系名不是文献**，《万因趣享版-报告结构与内容总表V1.15》对 6 个 `万因` 位点没有文献，因此保持空引用而不编造；总表唯一可用文献（IL6 rs1800795 的 Naval 2014）已合入
- [ ] 真实人群频率数据（面板 29 个位点中仅 6 个有 `population_frequency_east_asian`；报告不伪造缺失值）
- [ ] 对象存储 + AES-GCM（当前本地磁盘 + `SHAKE256` 分块流密码，格式已版本化便于替换）
- [ ] 独立任务队列（当前 `threading`，多进程部署需换 Celery/RQ）
- [x] `physique.html` 的"基因影响"卡片改为读报告 findings（不再写死 ACTN3/AMPD1/COL5A1 结论）
- [x] **身体地图换成 MuscleMap**（`@musclemap/assets` + 自写 vanilla 渲染器）：正/背切换、悬停卡片（负荷/趋势/不适/相关基因）、点击高亮并固定卡片、**不适反馈双色斜纹叠加层**（曾经的"基因风险细虚线描边"在 0.4–0.8 倍缩放下不可见，且结缔组织类基因会点亮 16/21 个肌群，已改为不适反馈并收窄 `MUSCLE_GENES`）；地图下方的状态行会列出认不出的动作
- [x] 身体地图开始消费 `/api/v1/body-map/*`（muscle + heatmap）；单条接口失败只降级、不影响出图
- [ ] 后端仍然没有 `update_genetic_highlight()` 的调用方，所以 `genetic_highlight` / `genetic_injury_risk` 永远为空 —— 地图上的基因风险目前只来自报告 findings，不来自身体地图表
- [ ] 占比规则仍不区分训练目标（`cardio_ratio`/`strength_ratio` 为赋值动作，最后应用者胜；已记录 `conflicts`，但尚未改成"目标基线 + 增量"模型）
- [ ] 暂停建议目前只是标记（`halt_recommended` + 就医提示），尚未自动把计划置为 paused/冻结会话

### Phase 4（计划中）
- [ ] 对话式教练（LLM 会话管理 + 临床风险拦截）
- [ ] 社区功能
- [ ] 支付集成
- [ ] 数据导出与分享

## 常见问题

### Q: 如何添加新的 API 端点？
A: 
1. 在 `routes/` 中创建新的蓝图文件
2. 在 `app.py` 中注册蓝图
3. 添加相应的业务逻辑文件
4. 编写测试用例

### Q: 如何修改数据库模型？
A:
1. 修改 `models.py`
2. **注意**：`create_all()` 不会给已存在的表加列。若新增列，需自行 `ALTER TABLE`
   （例如 `analysis_jobs.progress` / `current_step` 在旧的 `sportif.db` 中缺失，
   查询会直接报 `no such column`）
3. 运行 `python -c "from migrations import init_db; init_db()"` 建表
4. 编写测试验证更改

### Q: 开发数据库到底在哪？
A: 相对路径的 SQLite URL 会被 Flask-SQLAlchemy 重定位到 `app.instance_path`，
所以应用使用的是 `backend/instance/sportif.db`。`database.get_database_url()`
已按同样规则解析，保证 ORM/后台任务与应用操作同一个文件。
（`backend/sportif.db` 是历史遗留文件，已不再被使用。）

### Q: 如何处理遗传数据安全？
A:
- 使用 `ConsentService` 管理用户同意
- 在存储前加密 VCF 文件（`genetic_file_crypto.py`，密钥来自 `GENETIC_FILE_KEY`）
- 上传/分析流式处理，明文不落盘（不要解压成临时明文文件）
- 实现严格的访问控制
- 保留完整的审计日志
- `backend/data/`（加密 VCF、面板备份、恢复数据）与 `instance/` 不得提交

## Phase 2 API 文档

### 训练计划相关

#### POST /api/v1/training/plans
创建新的训练计划
```json
{
  "goal": "增肌|减脂|力量",
  "duration_weeks": 12,
  "available_days_per_week": 3,
  "fitness_level": "初级|中级|高级"
}
```

#### GET /api/v1/training/plans/<plan_id>
获取训练计划详情及其会话列表

#### GET /api/v1/training/plans/<plan_id>/next-week
获取下一周的训练计划

### 训练会话相关

#### PATCH /api/v1/training/sessions/<session_id>（同时接受 PUT）
**练完写入结果**：完成状态、训练时长、动作完成明细。`training-active.html` 结束训练时调用
（`apiClient.completeTrainingSession`）；反馈页的"跳过反馈"也会幂等地补一次，因此
**跳过反馈同样算完成**。
```json
{ "completed": true, "duration_minutes": 42, "exercises": [ ... ], "notes": "可选" }
```
`duration` 与 `duration_minutes` 都接受（兼容旧前端）；时长 0-1440，越界 400；只能改自己的会话（否则 404）。
返回会话条目 `{id, date, type, status, duration, target_muscles, exercises}`。

> 2026-10-10 修复的真实 bug：此前前端调用的 `completeTrainingSession` **从未定义**、后端也**没有会话更新路由**，
> 异常被 try/catch 吞掉（只写 localStorage 后照样跳转）→ `completed` 永远 0、`duration_minutes` 永远 NULL，
> 计划页的"已完成 / 时长 / 进度"永远不动，反馈层也拿不到数据。

#### POST /api/v1/training/sessions/<session_id>/feedback
提交训练反馈（量表以 `safety_check_service.validate_feedback_data()` 为准，越界会 400）。
`completion_rate` 是**必填**（0-100）；可选带 `duration_minutes`（先反馈、后补时长的路径）。
提交反馈同样会把会话标记为完成；返回体的 `warnings` 携带红旗症状提示（如"建议暂停并就医"）。
```json
{
  "fatigue_level": 0-10,
  "soreness_level": 0-10,
  "pain_presence": true|false,
  "pain_level": 0-10,
  "completion_rate": 0-100,
  "subjective_feedback": "文字反馈（会被 LLM/关键词解析成信号）",
  "duration_minutes": 42,
  "feedback_regions": ["chest", "quads"]
}
```

> 计划页的**进度分母固定为整个计划**的会话数（产品决定）；"跳过反馈"不影响完成状态。

#### GET /api/v1/training/history
获取用户训练历史记录

#### GET /api/v1/training/plans/<plan_id>/analysis/week-<week_num>
获取特定周的反馈分析与调整建议（未应用，仅建议）

#### POST /api/v1/training/plans/<plan_id>/apply-adjustment
**应用**本周反馈带来的计划调整（Layer 4 闭环）：规则引擎重算 → 夹紧 → 改计划参数 + 写 `training_adjustment_logs`。
```json
{ "week_num": 2, "feedback_text": "这周膝盖有点疼", "use_llm": true }
```
返回 `applied` / `previous_parameters` / `new_parameters` / `triggered_rules` / `explanation` /
`halt_recommended` / `requires_medical_clearance` / `training_restrictions` / `clamps_applied` / `conflicts`；
该周没有反馈时返回 `applied: false` 且不改动任何数据。

> **数据分离（不得违反）**：反馈调整**不写** `plan.genetic_adjustment`。
> 它只在计划生成时写入（基因基线，之后不可变），反馈记录只进 `training_adjustment_logs`。
> 以前这里会覆盖它，导致计划页的"基因优化"卡片显示的是反馈解释、与反馈卡片内容重复
> （`tests/test_plan_optimization_api.py::test_genetic_adjustment_stays_genetic_only` 守住）。

#### GET /api/v1/training/plans/<plan_id>/optimization
**"当前计划为什么长这样"** —— 训练计划页与基因页**共用**的单一数据源（避免两页各自拼文案、口径漂移）。
返回：`generated_at` / `rules_version` / `origins`（`genetic` 与 `feedback` 两个来源，各带时间与命中条数）/
`last_fine_tune`（`at`、中文化 `reason`（`week_1_feedback` → "第 1 周练后反馈"）、`signals`（疲劳/睡眠/疼痛…）、
`changes`（字段 + 前后展示值））/ `current_parameters(_display)` / `safety`（暂停、就医、训练限制、恢复手段，
**最近一次反馈优先、否则基因基线**）/ `quality_gate` / `conflicts` / `clamps_applied` /
`science`（每条命中规则：角色层级、基因、rsid、你的基因型与是否命中、证据强度、PMID、对训练的影响）。

> 时间字段一律带 `Z`（UTC）：naive 字符串会被 `new Date()` 当本地时间，"多久之前"会差一个时区。

#### GET /api/v1/training/plans/<plan_id>/adjustment-preview
只预览反馈聚合（`feedback_profile`），不落库。

#### GET /api/v1/training/rules
暴露知识库：`rules_version` / `rule_count` / `problems`（自检）/ `limits`（全部安全边界）/ `rules`（清单）。

### 两个页面的分工（不要互相取代）

| 页面 | 定位 | 展示内容 |
|------|------|----------|
| `training-plan.html` | **现状与决策**（一屏看懂） | 最终数值 + "最后微调：<多久之前> · 原因：练后反馈/基因优化"+前后 diff + 安全限制/就医提示 + 命中规则摘要 + "查看完整优化原因与科学依据 →"（`genes.html#training-advice`） |
| `genes.html` | **依据与知识** | 完整"训练建议"：按层级列出命中规则、你的基因型、证据强度、PMID 链接、这条规则具体改了什么；**没有计划时**回退到报告级建议（按位点），不显示空白 |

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

### 「我的」页会员标记（`my.html` + `my-app.js`）
三张卡片各有 `#<tier>TierMarker` 与 `#<tier>UpgradeBtn`（Free / Premium / Professional），
`updateMembershipDisplay()` 按当前 tier **幂等地**显隐，**不嗅探文本、不插入节点**。
以前 Free 卡片的"当前"是写死的静态标记，用户升级到 Premium 后 Free 上仍显示"当前"、Premium 又加一个 → 两个"当前"
（`tests/my-membership-marker.test.mjs` 守住）。

### 身体地图相关

#### POST /api/v1/body-map/initialize
初始化用户身体地图

#### GET /api/v1/body-map/<view_type>
获取身体地图数据（muscle|joint|ability）

#### POST /api/v1/body-map/training-focus
标记训练焦点肌群
```json
{
  "muscle_group_id": "uuid",
  "focus": true|false
}
```

#### POST /api/v1/body-map/feedback-regions
记录反馈区域
```json
{
  "training_session_id": "uuid",
  "regions": ["chest", "shoulders"]
}
```

#### GET /api/v1/body-map/heatmap
获取热力图数据（支持weeks参数：?weeks=4）

## 联系与支持

如有问题，请参考：
- 项目总览与运行方式：`README.md`
- 产品规格：`SPEC_v0.5.md`
- 基因分析算法：`backend/GENETIC_ANALYSIS_LOGIC.md`
- 数据表字段：`backend/docs/DATABASE_MODELS_REFERENCE.md`
- 字段命名规范：`backend/docs/FIELD_NAMING_CONVENTIONS.md`
- 代码注释和文档字符串
