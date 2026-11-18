# 🏅 Sportif — 智能运动训练平台

> 面向运动爱好者与运动员的训练平台：在「生成计划 → 执行训练 → 练后反馈 → 计划微调」的闭环之外，
> 提供**运动相关基因解读**——把 VCF 里的运动位点翻译成可执行的训练处方。

本 README 描述**代码当前的真实状态**（2026-10-12 核对）。

> ⚠️ 本文**刻意不写死测试条数**：这个仓库改动频繁，写死的数字（旧版曾写"40 个端点""13 条规则""16 张表"）
> 一旦过时就会误导读者。请以命令输出与代码为准：
> `cd backend && python -m pytest -q`、`cd frontend && npm test`。

---

## 快速开始

需要 Python 3.10+（本机 3.15）与 Node 18+（仅前端测试用，本机 24）。

```bash
cd backend
python -m venv venv
venv\Scripts\activate                 # Windows；Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
python -c "from migrations import init_db; init_db()"   # 首次：建表 + 灌初始数据（动作库等）
python app.py
```

> ⚠️ **已有数据库必须再跑补列脚本**：`create_all()` 不会给已存在的表加列。拉取新代码后先执行
> （两个都幂等，可重复运行），否则相关查询会直接报 `no such column`：
>
> ```bash
> cd backend
> python migrations/add_user_nickname.py             # users.nickname
> python migrations/add_account_lifecycle_fields.py  # users.email_verified_at / password_changed_at + auth_tokens
> ```

服务启动在 **<http://127.0.0.1:8000>**。

后端同时把 `frontend/` 作为静态资源提供（`backend/app.py` 的 `static_folder`），
所以访问 `http://127.0.0.1:8000/` 就是前端首页，**不需要另外启动前端服务器**。
前端所有请求都走同源 `/api/v1`，端口只在 `app.py` 里定义一次。

### 数据库

默认 SQLite（`.env` 的 `DB_TYPE=sqlite`）。**实际使用的文件是 `backend/instance/sportif.db`**：
Flask-SQLAlchemy 会把相对路径的 SQLite URL 重定位到 `app.instance_path`。
`backend/sportif.db` 是历史遗留文件，已不再被使用。
改用 PostgreSQL 需要 `DB_TYPE=postgresql` + `DB_*` 连接信息，并安装 `psycopg2-binary`。

### 环境变量（仓库根目录的 `.env`）

`.env` **不在版本控制里**（已列入 `.gitignore`），需要自行创建。位置是**仓库根目录**、
不是 `backend/` —— `app.py` 用 `PROJECT_DIR / ".env"` 加载（早期文档写 `backend/.env` 是错的）：

| 键 | 用途 |
| --- | --- |
| `DB_TYPE` / `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` | 数据库连接 |
| `JWT_SECRET_KEY` | JWT 签名密钥。**上生产前必须换掉**当前开发值 |
| `GENETIC_FILE_KEY` | VCF 存储加密密钥（`genetic_file_crypto.py`） |
| `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` / `LLM_PROVIDER` | LLM 解释与反馈信号抽取 |
| `USE_LLM_EXPLANATION` | 是否启用 LLM 解释（关闭则走模板兜底） |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` / `SMTP_USE_TLS` / `SMTP_USE_SSL` | 邮件通道（找回密码 / 邮箱验证）。**不配也能跑**：重置链接会写进服务端日志而不是真发信 |
| `APP_BASE_URL` | 邮件里链接的对外地址，如 `https://sportif.example.com`（默认 `http://127.0.0.1:8000`） |

> ⚠️ LLM 相关配置**必须显式加载 `.env`**，否则 `USE_LLM_EXPLANATION=true` 也不会生效。

### 运行测试

```bash
cd backend  && python -m pytest -q          # 后端：单元 + 集成（含基因查找、基因型判定、基因→训练全链路）
cd frontend && npm install && npm test      # 前端：Node 内置 test runner，无需浏览器
```

> ⚠️ **后端测试必须从 `backend/` 运行**：`conftest.py` 会把 `DB_PATH` 指向临时文件。
> `test_phase1.py` / `test_phase2.py` 会调用 `drop_all()`，绕过 pytest 直接运行脚本会清空开发库
> （该事故已发生两次）。`database.get_database_url()` 现在会在"测试模块已加载但没有 `DB_PATH`"
> 时直接抛 `RuntimeError` 作为兜底。被清空的库可用 `recover_sqlite_rows.py` 抢救行数据。

### 常用脚本（均在 `backend/` 下运行）

| 脚本 | 用途 |
| --- | --- |
| `generate_test_panel_vcf.py` | 生成覆盖**全部面板位点**的测试 VCF（含自检）。产物 `../test_panel_hg38.vcf` 是**派生文件、不入库**：`tests/test_gene_to_training_e2e.py` 缺了会自己现场生成（与 CLI 默认同样 1000 条诱饵） |
| `verify_hg00759_analysis.py` | 用真实全基因组文件跑端到端回归 |
| `normalize_gene_panel.py` | 面板数据修复（坐标/等位基因/证据字段），幂等 + 自动备份 |
| `reinterpret_report.py` | 用**现役面板**重新解读已有报告（就地更新，旧内容进 `reinterpret_history`） |
| `purge_genetic_data.py` | 彻底清除**某个用户**的 VCF 密文与分析内容（不可撤销，见下文） |
| `clear_derived_reports.py` | 只删**所有账号**的 `derived_reports`（保留密文/授权/计划快照），面板语义变更后重算前用 |
| `fetch_pubmed_citations.py` | 裸 PMID → 标准引用（**需要外网**，见"已知问题"） |
| `recover_sqlite_rows.py` | SQLite 误删表后的行数据恢复 |
| `migrations/add_user_nickname.py` | 给已有库补 `users.nickname`（幂等） |
| `migrations/add_account_lifecycle_fields.py` | 补 `users.email_verified_at` / `password_changed_at` 并建 `auth_tokens`（幂等） |

**清除单个用户的遗传数据**（账号保留）：

```bash
cd backend
python purge_genetic_data.py --email a@b.com --dry-run   # 先看会删什么
python purge_genetic_data.py --email a@b.com --yes       # 真正执行
```

删除的是**行 + 磁盘密文**：`derived_reports` / `analysis_jobs` / `genetic_consents` /
`genetic_files`，以及 `data/genetic_files/<user_id>/` 整个目录（含"行早已删、文件还留着"
的孤儿密文）。身体地图上的基因标记会复位。训练计划里的基因快照默认**保留**（那是训练数据），
要清就加 `--include-plan-snapshots`。不可撤销；非交互环境必须显式 `--yes`。

**只清报告、保留文件与授权**（比如面板升到 v3.1.0 加了结论倾向，旧报告跟不上）：

```bash
cd backend
python clear_derived_reports.py --dry-run   # 先看会删多少
python clear_derived_reports.py --yes       # 执行（不可撤销，刻意不导出明文备份）
```

删的是 `derived_reports` **整表**（所有账号）。`genetic_files` / `genetic_consents` /
训练计划里的基因快照都不动，所以已有加密 VCF 的账号会看到知情同意页、同意后按现役面板重算。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| Web 框架 | Flask 2.3.3（Werkzeug 开发服务器；生产见 `DEPLOY.md`） |
| ORM | SQLAlchemy 2.0.54 + Flask-SQLAlchemy 3.1.1 |
| 认证 | Flask-JWT-Extended 4.5.2（口令哈希用 Werkzeug `pbkdf2:sha256`，**不是 bcrypt**） |
| 数据库 | SQLite（默认）/ PostgreSQL 14+ |
| 后端测试 | pytest 7.4.3 + pytest-flask |
| 前端 | 原生 HTML/CSS/JS 多页应用（无打包工具、无框架） |
| 前端测试 | Node 内置 test runner（`node --test`，DOM/fetch 桩，无浏览器） |
| 身体地图 | `@musclemap/assets` + `@musclemap/core` 1.1.0（纯 ESM，浏览器直接加载） |
| LLM | DeepSeek（`openai` SDK）——**只生成解释、抽取反馈信号**，不决定任何数值 |

### 数据表（17 张）

| 域 | 表 |
| --- | --- |
| 用户与权益 | `users`、`profiles`、`memberships`、`auth_tokens` |
| 基因 | `genetic_files`、`genetic_consents`、`derived_reports`、`analysis_jobs` |
| 训练 | `training_plans`、`training_sessions`、`training_feedback`、`training_adjustment_logs`、`exercise_library`、`exercise_muscle_mappings` |
| 身体地图 | `body_map_data`、`muscle_groups` |
| 社区 | `community_posts`（Phase 4，尚未接入前端） |

---

## 架构

```
backend/
├── app.py                        Flask 主应用：托管 frontend/ + 注册 6 个蓝图
├── models.py                     17 张表（UUID 主键 + created_at/updated_at）
├── database.py                   DB_URL 解析（DB_TYPE 决定 sqlite/postgresql）
├── migrations.py                 初始数据与迁移
├── api_response.py               统一响应 APIResponse / ErrorCode
│
├── 业务服务
│   ├── auth_service.py               注册 / 登录 / JWT / 口令重置 / 邮箱验证 / 注销
│   ├── mailer.py                     出站邮件（可插拔 SMTP；未配置则把正文写进日志，不抛异常）
│   ├── membership_service.py         Free / Premium / Professional
│   ├── consent_service.py            知情同意（5 种类型，含有效期与撤销）
│   ├── genetic_file_service.py       VCF 上传与加密存储
│   ├── genetic_analysis_service_v2.py 上传→质检→同意→后台分析→报告的编排
│   ├── training_plan_service.py      计划生成、反馈调整、优化说明（`/optimization`）
│   ├── training_session_service.py   会话记录、反馈提交、周度聚合
│   ├── body_map_service.py           肌群标注、焦点、不适反馈、热力图
│   └── safety_check_service.py       就绪度 / 过度训练 / 损伤风险
│
├── 基因分析链路
│   ├── genes.md                      基因型判定规格（权威定义）
│   ├── gene_panel.py                 面板加载 / (Hom) 归一化 / 数据校验
│   ├── genotype_classifier.py        基因型判定 + 面板与 VCF 的等位基因方向判定
│   ├── vcf_parser.py                 头部解析、按位点单遍流式查找、质量检查
│   ├── genetic_analysis_engine.py    分析引擎（状态机 / 置信度 / 报告）
│   ├── genetic_file_crypto.py        存储加密（v1 分块；兼容 v0 旧格式）
│   ├── gene_panel_v3.json            **现役面板：28 位点 / 8 类别**
│   └── training_recommendation/      基因→训练决策引擎（四层 23 条规则）
│       ├── config.py                 规则库版本、质量门控阈值、全部安全边界与 clamp
│       ├── engine.py                 触发 / 动作应用 / 冲突记录 / problems() 自检
│       ├── explainer.py              解释生成（LLM 优先，模板兜底）
│       ├── interpreter.py            自由文本反馈 → 结构化信号（LLM 优先，关键词兜底）
│       ├── exercise_aliases.py       规则动作名 → 动作库名，防止替换静默失效
│       └── rules/                     safety(8) / genetic_bias(6) / recovery(2) / feedback(7)
│
├── routes/                       auth(12) / profiles(3) / genetic-files(6)
│                                 / genetic(10) / training(18) / body-map(5) + /health
├── tests/                        后端回归（基因查找、基因型判定、面板一致性、基因→训练全链路）
├── data/                         加密 VCF、面板备份、PubMed 缓存（**不入库**）
└── docs/                         数据表与字段命名参考

frontend/
├── *.html                        15 个页面（见"前端页面"）
├── *-app.js                      各页面逻辑（原生 JS，无打包）
├── body-map-musclemap.js         身体地图渲染器（MuscleMap 的 vanilla 适配层）
├── nav-component.js              统一左侧主导航
├── data/                         API 客户端与各数据仓库（同源 /api/v1）
├── i18n/                         页面级中英词典（约定见 i18n/README.md）
└── tests/                        前端回归（node --test + DOM/fetch 桩）

backend/instance/sportif.db       应用实际使用的 SQLite 库
DEPLOY.md                         生产部署说明
```

---

## 基因分析

### 面板版本

| 文件 | 内容 | 状态 |
| --- | --- | --- |
| `gene_panel.json` | 6 位点 / 5 类别 | 仅供 `test_phase3.py` 做确定性单测 |
| `gene_panel_v2.json` | 由 `snps-2.xlsx` 转换而来 | 中间产物 |
| **`gene_panel_v3.json`** | **28 位点 / 8 类别（v3.0.1）** | **现役**，路径由 `DEFAULT_GENE_PANEL_PATH` 单点定义 |

8 个类别：`power`、`endurance`、`recovery`、`metabolism`、`injury_risk`、`cardiac_risk`、`motivation`、`other`。

### 从 VCF 到报告

1. **只接受 GRCh38/hg38**；GRCh37 文件必须先 liftover。
2. 查找一律按 `(chromosome, position_grch38)`，**不依赖 rsID**——GATK/GIAB hard-filtered VCF 的 ID 列是 `.`。
3. 分析路径使用 `VCFParser.scan_positions()` 单遍流式扫描；上传分块落盘并加密，**明文不落盘**。
4. 面板等位基因可能是转录本链或 REF/ALT 互换写法：`resolve_orientation()` 只接受 一致/互换/反向互补，
   其余报 `panel_mismatch` 并**拒绝解读**（而不是猜）。
5. 变异型（variant-only）call set 中缺失的位点按**纯合参考**处理（`inferred_hom_ref`），不算"数据缺失"。
6. 分析在**后台线程**执行，进度写入 `AnalysisJob.progress`，前端轮询。

### 基因 → 训练决策（四层 23 条规则，`RULES_VERSION = 1.0.1`）

| 层 | 条数 | 优先级 | 作用 |
| --- | --- | --- | --- |
| 安全层 `safety` | 8 | 90–100 | 结缔组织/关节保护 + **心脏风险（LMNA、KCNQ1）**限强度并要求医学评估 |
| 倾向层 `bias` | 6 | 70–80 | 爆发力/耐力占比、代谢与肥胖风险 |
| 恢复层 `recovery` | 2 | 60 | 恢复能力与炎症反应调整休息日 |
| 反馈层 `feedback` | 7 | 45–90 | 练后疲劳/疼痛/完成率 → 训练量、强度、休息日 |

**设计约束（不得违反）**：

- **只有规则能决定数值。** LLM 只能做两件事：生成解释、把自由文本反馈转成结构化信号。
- 命中规则的位点必须通过**质量门控**：`panel_mismatch`/`error`/`not_called`、`effect_applies=false`、
  置信度低于 `MIN_CONFIDENCE_FOR_RULES` 的位点不得影响计划。
- 所有数值最终经 `clamp_recommendations()` 夹紧（强度/训练量下界、占比区间、休息日上限、每周递增上限）。
- 占比类动作是**赋值**：互相覆盖时按优先级降序取最后应用者，并把覆盖过程记进 `conflicts`（不静默覆盖）。
- 规则产出必须真的落到训练内容上：`intensity_modifier` / `exercise_substitutions` / `volume_modifier`
  已接线；**`aerobic_ratio` / `strength_ratio` / `rest_days_per_week` / `warmup_additions` 仍未接线**（见"已知问题"）。

### 三层参数，别混用

| 层 | 谁能改 | 说明 |
| --- | --- | --- |
| `plan.genetic_adjustment`（基因基线 + 溯源 + `baseline_parameters`） | 只在生成时 | **不可变** |
| `plan.*`（当前生效值） | 生成 + 每次反馈调整 | 可变，有 `training_adjustment_logs` 审计 |
| `training_sessions.exercises`（物化结果） | 必须跟着 `plan.*` 走 | 反馈调整会重算"未完成 + 今天及以后"的会话 |

`GET /plans/<id>/optimization` 是"当前计划为什么长这样"的**单一数据源**，训练计划页与基因页共用。

---

## API

基础地址 `http://127.0.0.1:8000/api/v1`。除注册/登录外均需 `Authorization: Bearer <token>`。
共 **55 个端点**：

| 模块 | 前缀 | 端点数 |
| --- | --- | --- |
| 认证（含口令重置 / 邮箱验证 / 注销） | `/auth` | 12 |
| 档案 | `/profiles` | 3 |
| 基因文件（上传/同意/删除） | `/genetic-files` | 6 |
| 基因分析与报告 | `/genetic` | 10 |
| 训练计划 / 会话 / 历史 / 调整 | `/training` | 18 |
| 身体地图 / 热力图 | `/body-map` | 5 |
| 健康检查 | `/health` | 1 |

统一响应格式：

```json
{ "success": true, "data": {}, "error": null, "timestamp": "...Z" }
```

时间字段一律带 `Z`（UTC）。

### 几个不显然的接口契约

| 端点 | 要点 |
| --- | --- |
| `PATCH /training/sessions/<id>` | `duration` 与 `duration_minutes` 都接受（兼容旧前端）；时长 0–1440，越界 400；只能改自己的会话（否则 404） |
| `POST /training/sessions/<id>/feedback` | `completion_rate` **必填**（0–100）；`fatigue`/`soreness`/`pain` 为 0–10；提交即把会话标记为完成；返回的 `warnings` 带红旗症状提示，且**跳过反馈也算完成** |
| `POST /training/plans/<id>/apply-adjustment` | 真正改计划参数并写审计日志；返回 `sessions_rewritten` / `rewrite_skipped_reason`；该周没有反馈时 `applied: false` 且**不改动任何数据** |
| `GET /training/plans/<id>/optimization` | 同时返回 `current_parameters`（当前生效值）与 `genetic_baseline_parameters`（基因基线）；老计划无快照且发生过调整时后者为 `null`（**不伪造**） |
| `GET /genetic/panel/<rsid>` | 位点不在面板时返回 404 —— 这是正常分支，详情页会退化成"只有报告、没有面板参考" |

---

## 前端页面

| 页面 | 说明 |
| --- | --- |
| `index.html` | 首页 |
| `sports.html` | 运动库：各运动项目的器材与入口（导航项之一） |
| `login.html` / `register.html` / `verify-email.html` / `forgot-password.html` / `reset-password.html` | 认证流程（5 个公开页，无需登录） |
| `training-plan.html` | 训练计划：最终数值 + "最后微调" + 前后 diff + 安全限制 + 命中规则摘要 |
| `training-active.html` | 训练执行：动作清单与完成写入 |
| `training-feedback.html` | 练后反馈（量表 0-10 / 0-100） |
| `exercise-library.html` | 动作库 |
| `physique.html` | 体质画像：**MuscleMap 身体地图**（21 个肌群，负荷热力 + 悬停卡片） |
| `genes.html` | 基因档案：类别雷达图 + 完整"训练建议"（规则级依据） |
| `gene-detail.html` | 单个位点详情（结果 / 说明 / 对本位点生效的规则 / 科学依据 / 技术细节） |
| `my.html` | 我的：会员层级 |

全站中英双语，默认中文；文案走两层词典（`i18n/<page>.js` → `script.js`），
基因符号、rsID、数值与单位不翻译。约定见 `frontend/i18n/README.md`。

---

## 已知问题与技术债

按严重程度排序：

1. **🔴 生产密钥仍是开发值**：`.env` 已被 `.gitignore` 排除（不在版本控制里），
   但 `JWT_SECRET_KEY` 仍是占位值、`DEEPSEEK_API_KEY` 是真实密钥。**部署前必须轮换。**
2. **🔴 临床风险内容缺少流程保护**：面板含 `cardiac_risk`（LMNA 扩张型心肌病/猝死、KCNQ1 长 QT），
   目前与健身建议走同一套启发式评分。虽有安全规则与就医提示，但缺少强制的就医引导与免责分级——
   这是产品/合规决策，不是代码 bug。
3. **🟡 规则产出有 4 项没接线**：`aerobic_ratio` / `strength_ratio`（会话结构来自 `TRAINING_TEMPLATES`）、
   `rest_days_per_week`（会话数由 `available_days_per_week` 决定）、`warmup_additions`（无任何消费者）——
   都只写进 `plan.*` 供展示。要接线需先定产品语义（尤其"反馈改占比"要不要重排未来会话）。
4. **🟡 真实人群频率缺失**：28 个位点中只有 5 个有 `population_frequency_east_asian`；
   报告对缺失位点**不伪造**数据，页面明说"面板未提供"。
5. **🟡 文献只有 PMID**：19 个位点带引用（28 个唯一 PMID），标准引用格式需要跑
   `fetch_pubmed_citations.py`。**本开发环境连不上 PubMed / dbSNP / Ensembl**
   （`web_fetch` 一律 `resolves to a non-public IP address`），脚本必须在有外网的机器上执行。
6. **🟡 数据库无迁移工具**：使用 `db.create_all()`，未接 Alembic；`create_all()` **不会给已有表加列**，
   新增列需手动 `ALTER TABLE`。
7. **🟡 任务队列是进程内线程**：用 `threading` 跑后台分析，多进程部署需换 Celery/RQ。
8. **🟡 存储加密是自建方案**：本地磁盘 + SHAKE256 分块流密码（格式已版本化），
   未使用 AES-GCM，也没有对象存储。
9. **🟡 评分是启发式的**：类别得分与置信度是工程启发式，**不是临床或统计评分**（页面已注明）。
10. **🟢 `update_genetic_highlight()` 无调用方**：身体地图上的基因标注只来自报告 findings，
    不来自身体地图表。
11. **🟢 暂停建议只是标记**：`halt_recommended` + 就医提示，尚未自动把计划置为 paused。
12. **🟢 面板键可能不是 rsID**：LMNA 条目用 HGVS 写法 `c.427T>C`，
    因此该位点只能按染色体坐标匹配（这是有意为之，不是缺陷）。
13. **🟢 动作媒体资源不入库**：`frontend/assets/`（大量动作 GIF）被 `.gitignore` 排除，
    克隆后动作库只有文字；`frontend/node_modules/@musclemap/` 同理，需要 `npm ci --omit=dev`。
14. **🟡 登录没有速率限制**：可以无限次试密码。生产前应加限流 / 失败锁定（或交给 WAF）。
15. **🟡 注册接口仍会暴露邮箱是否已注册**（409 `EMAIL_ALREADY_EXISTS`）：登录接口已统一成
    `INVALID_CREDENTIALS`（不再泄露），注册出于可用性保留了明确提示 —— 需要配合限流或验证码。
16. **🟡 缺用户协议与隐私政策页面**：收集基因数据前必须有。这是上线前的硬门槛，不是可选装饰。
17. **🟡 邮箱验证尚未强制**：`users.email_verified_at` 与验证接口都已就绪，但未启用门禁
    （未配 SMTP 时强制会导致没人能注册成功）。
18. **🟢 语言值不统一**：库里存 `zh_CN`，前端 `localStorage['sportif-lang']` 存 `zh` / `en`。
19. **🟢 `last_login` 的时区写法有隐患**：`authenticate_user()` 把带时区的
    `datetime.now(timezone.utc)` 写进 naive 列；SQLite 上存成带偏移的字符串，
    **换 PostgreSQL 时可能报错**。新代码（`auth_tokens` 等）一律用 naive UTC。

---

## 文档

| 文档 | 内容 |
| --- | --- |
| `README.md` | 本文件：当前状态、上手、API 概览、已知问题 |
| `CLAUDE.md` | 开发规范与**硬约束**：各模块"不得违反"的契约、历史事故与守门测试 |
| `DEPLOY.md` | 单机生产部署（systemd + nginx + gunicorn + PostgreSQL，含密钥轮换与备份恢复） |
| `SPEC_v0.5.md` | 产品规格与阶段规划 |
| `backend/GENETIC_ANALYSIS_LOGIC.md` | 基因分析算法、评分与置信度 |
| `backend/genes.md` | 基因型判定规格（唯一权威） |
| `backend/docs/DATABASE_MODELS_REFERENCE.md` | 数据表字段参考 |
| `backend/docs/FIELD_NAMING_CONVENTIONS.md` | 字段命名规范 |
| `frontend/i18n/README.md` | 前端 i18n 约定 |

---

## 许可证

待定。
