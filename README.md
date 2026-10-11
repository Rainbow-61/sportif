# 🏅 Sportif — 智能运动训练平台

> 面向运动爱好者与运动员的训练平台，在训练闭环之外提供**运动相关基因解读**：把 VCF 里的运动位点翻译成训练处方。

本 README 描述的是**代码当前的真实状态**。此前的多份文档互相矛盾（有的写着基因分析"完全缺失"，有的写着服务跑在 5000 端口），已一并清理。

---

## 快速开始

```bash
cd backend
python -m venv venv                  # 可选
venv\Scripts\activate                # Windows；Linux/macOS: source venv/bin/activate
pip install -r requirements.txt

python app.py
```

服务启动在 **<http://127.0.0.1:8000>**。

后端同时把 `frontend/` 目录作为静态资源提供（见 `backend/app.py` 的 `static_folder`），
所以直接访问 `http://127.0.0.1:8000/` 就是前端首页，**不需要另外启动前端服务器**。
前端所有请求都走同源的 `/api/v1`，端口只由后端在 `app.py` 里定义一次。

数据库默认是 SQLite（`backend/sportif.db`），由 `.env` 中的 `DB_TYPE=sqlite` 显式指定。
改用 PostgreSQL 需要设置 `DB_TYPE=postgresql` 与 `DB_*` 连接信息，并安装 `psycopg2-binary`。

### 运行测试

```bash
cd backend
python -m pytest -q
```

> ⚠️ 已知环境问题：本机当前 `backend/sportif.db`、`backend/.pytest_cache`、`backend/__pycache__`
> 的 Windows 文件权限被破坏（只读/无法访问），会导致依赖 `tmp_path` 和真实数据库的测试报错。
> 这是环境问题而非代码问题；在权限正常的机器上可正常运行。临时绕过：`-p no:cacheprovider`。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| Web 框架 | Flask 2.3.3 |
| ORM | SQLAlchemy 2.0.54 + Flask-SQLAlchemy 3.1.1 |
| 认证 | Flask-JWT-Extended 4.5.2（bcrypt 哈希） |
| 数据库 | SQLite（默认）/ PostgreSQL |
| 测试 | pytest 7.4.3 |
| 前端 | 原生 HTML/CSS/JS 多页应用（无打包工具） |
| LLM | DeepSeek（openai SDK），用于生成自然语言解释 |

---

## 架构

```
backend/
├── app.py                      Flask 主应用：静态托管前端 + 注册 6 个蓝图
├── models.py                   16 张表
├── database.py                 数据库 URL 解析（DB_TYPE 决定 sqlite/postgresql）
├── migrations.py               动作库等初始数据
├── api_response.py             统一响应格式 APIResponse / ErrorCode
│
├── 业务服务
│   ├── auth_service.py             注册/登录/JWT
│   ├── membership_service.py       Free / Premium / Professional
│   ├── genetic_file_service.py     VCF 上传与加密存储
│   ├── consent_service.py          知情同意（5 种类型）
│   ├── training_plan_service.py    训练计划生成（接入基因优化）
│   ├── training_session_service.py 会话记录与反馈
│   ├── body_map_service.py         身体地图与热力图
│   └── safety_check_service.py     就绪度/过度训练/损伤风险
│
├── 基因分析链路（现役）
│   ├── vcf_parser.py               VCF 解析 + 质量检查（GQ/FILTER/覆盖率）
│   ├── genetic_analysis_engine.py  位点匹配 → 表型解读 → 置信度 → 报告
│   ├── genetic_analysis_service_v2.py  上传→质检→同意→分析→报告的编排
│   ├── gene_panel_v3.json          **现役基因面板：29 个位点 / 8 个类别**
│   └── training_recommendation/    规则引擎（13 条规则）+ LLM 解释器
│
├── routes/                     auth / profiles / genetic / genetic_v2 / training / body_map
├── tests/                      pytest 测试
└── docs/                       数据库与字段参考
```

### 基因面板版本

| 文件 | 内容 | 状态 |
| --- | --- | --- |
| `gene_panel.json` | 6 个位点 / 5 个类别（v1.0.0） | 仅供 `test_phase3.py` 做确定性单测 |
| `gene_panel_v2.json` | 由 `snps-2.xlsx` 转换而来 | 中间产物 |
| **`gene_panel_v3.json`** | **29 个位点 / 8 个类别（v3.0.0）** | **现役**，由 `DEFAULT_GENE_PANEL_PATH` 单点定义 |

8 个类别：`power`、`endurance`、`recovery`、`metabolism`、`injury_risk`、`cardiac_risk`、`motivation`、`other`。

面板构建工具链保留在仓库中，便于扩展位点：
`snps-1.xlsx` / `snps-2.xlsx` → `convert_snps_to_gene_panel.py` → `create_gene_panel_v3_auto.py`（调 Ensembl 补坐标）。

---

## API

基础地址 `http://127.0.0.1:8000/api/v1`，除注册/登录外均需 `Authorization: Bearer <token>`。
共 **40 个端点**：

| 模块 | 前缀 | 端点数 |
| --- | --- | --- |
| 认证 | `/auth` | 5 |
| 档案 | `/profiles` | 3 |
| 基因文件（上传/同意/删除） | `/genetic-files` | 6 |
| 基因分析（分析/任务/报告） | `/genetic` | 9 |
| 训练计划 / 会话 / 历史 | `/training` | 12 |
| 身体地图 / 热力图 | `/body-map` | 5 |

统一响应格式：

```json
{ "success": true, "data": {}, "error": null, "timestamp": "..." }
```

---

## 训练与基因的联动

`training_plan_service.py` 在生成计划时会：

1. 取用户最新的基因报告（`DerivedReport`）
2. 跑 `training_recommendation` 规则引擎（13 条规则，3 层优先级）：
   - **安全层**（优先级 95–100）：COL1A1 护膝、COL5A1 护肩、SOD2/IL6 增加休息日、MMP3 肌腱、GDF5/CHST3 骨关节炎
   - **倾向层**（70–80）：ACTN3+ACE 耐力/爆发力、代谢与肥胖风险
   - **恢复层**（60）：恢复能力强/炎症反应强
3. 用 DeepSeek 生成自然语言解释；**未安装 `openai` 或调用失败时自动回退到模板**，不影响出计划
4. 把有氧/力量占比、休息日、强度与训练量系数、动作替换写回计划

设计取舍：**决策由规则引擎做，LLM 只负责解释**——安全建议可审计、成本极低、延迟不依赖网络。

---

## 已知问题与技术债

按严重程度排序：

1. **🔴 凭证泄露**：`.env` 中的 `DEEPSEEK_API_KEY` 与 `JWT_SECRET_KEY` 是真实/固定值，应轮换并移出版本控制。
2. **🔴 临床风险内容缺少流程保护**：面板含 `cardiac_risk` 类别（LMNA 扩张型心肌病/猝死、KCNQ1 长 QT），
   目前与健身建议走同一套启发式评分，没有强制的就医引导与免责分级。
3. **🟡 面板数据未完成**：29 个位点中 23 个 `position_grch37` 为 `0`（占位），
   `population_frequency_east_asian` 全部为空；`sample_count=504` 的来源无据。
4. **🟡 位点标识不规范**：LMNA 条目的 `rsid` 字段存的是 HGVS 写法 `c.427T>C` 而非 rsID，
   因此该面板只能按染色体坐标匹配。
5. **🟡 分析是同步的**：`start_analysis()` 在请求内直接跑完，大 VCF 会阻塞并可能超时。
6. **🟡 加密是占位实现**（XOR，非 AES），且上传无大小限制——对基因数据是实质缺口。
7. **🟡 数据库无迁移工具**：使用 `db.create_all()`，未接 Alembic。
8. **🟢 前端部分页面未接后端**：动作库读本地 JSON；基因页/计划页已接真实 API。
9. **🟢 依赖曾与代码不符**：`openai` 与 PostgreSQL 分支所需依赖未在 requirements 中声明（`openai` 已补）。

---

## 文档

| 文档 | 内容 |
| --- | --- |
| `CLAUDE.md` | 开发规范与架构约定（**读这个**） |
| `SPEC_v0.5.md` | 产品规格与阶段规划（注意文首的状态校正说明） |
| `backend/GENETIC_ANALYSIS_LOGIC.md` | 基因分析算法、评分与置信度说明 |
| `backend/docs/DATABASE_MODELS_REFERENCE.md` | 数据表字段参考 |
| `backend/docs/FIELD_NAMING_CONVENTIONS.md` | 字段命名规范 |

---

## 许可证

待定。
