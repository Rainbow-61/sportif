# Sportif 产品规格 v0.5

> v0.5 基于代码库现状、SPEC v0.4 和项目文档，整理已完成功能，对比规格要求，明确下一阶段工作重点。

---

## 文档版本历史

| 版本 | 日期 | 变更说明 |
|------|------|---------|
| v0.3 | 2026-03-XX | 原始规格 |
| v0.4 | 2026-09-21 | 明确后端数据模型、API设计、实现阶段、认证权益、VCF架构、前端状态管理 |
| v0.5 | 2026-10-01 | 基于代码库现状梳理已完成功能，诊断差距，制定Phase 2.5和Phase 3计划 |

> ### ⚠️ 状态校正（2026-10-08 代码清理时补注）
>
> 本文档 §1.1 与 §十一 中的完成度数字**已经过时**。它们写于基因分析尚未落地时，
> 把 Phase 3 记为"5% 完成 / 完全缺失"，但实际代码里以下内容已经存在：
>
> - VCF 解析与质量检查：`vcf_parser.py`（GQ / FILTER / 覆盖率）
> - 基因分析引擎与报告生成：`genetic_analysis_engine.py`
> - 基因面板：已扩展到 **28 个位点 / 8 个类别**（`gene_panel_v3.json`）
> - 分析 API 与报告查询：`routes/genetic_v2.py`（10 个端点）
> - 基因→训练计划的条件化推荐：`training_recommendation/`（21 条规则 + LLM 解释，四层）
>
> 真正仍然缺失的是：对象存储、**完整**的真实人群频率数据（28 个位点中仅 5 个有
> `population_frequency_east_asian`）、Alembic 数据库迁移。
> （异步分析已落地：后台线程 + `AnalysisJob.progress`。）
>
> 因此：**§1.1 / §十一 的百分比不可信，其余章节作为规划仍有参考价值，请以代码为准。**

---

## 一、项目现状总结

### 1.1 已完成的阶段

#### ✅ Phase 1 - 基础设施与认证（95%完成）

**后端实现**:
- ✅ 用户认证系统（注册/登录/JWT Token 管理）
- ✅ PostgreSQL 数据库设计与 SQLAlchemy ORM
- ✅ 会员权益管理（Free/Premium/Professional）
- ✅ VCF 文件上传与基本验证
- ✅ 基因数据同意管理系统（5种同意类型）
- ✅ RESTful API 框架与错误规范化
- ✅ 21 个测试用例（test_phase1.py）

**数据库表**（5个）:
- `users`, `profiles`, `memberships`, `genetic_files`, `genetic_consents`

**API 端点**（10个）:
- 认证: `/api/v1/auth/*` (register, login, me, refresh, logout)
- 档案: `/api/v1/profiles/*` (create/get, update language)
- 基因: `/api/v1/genetic-files/*` (upload, get, list, consent, delete)

**前端实现**:
- ✅ login.html / register.html（认证页面）
- ✅ profile.html（档案管理）
- ✅ genes.html（基因档案列表）
- ✅ Genes/*.html（单个基因详情页，5个示例）

**缺少的5%**:
- ⚠️ VCF 格式解析（GRCh37/GRCh38 识别）
- ⚠️ 质量检查逻辑（覆盖率/GQ评分）
- ⚠️ 对象存储集成（当前存本地文件系统）
- ⚠️ 文件加密存储

---

#### ✅ Phase 2 - 训练系统与身体地图（85%完成）

**后端实现**:
- ✅ 训练计划生成系统（基于目标/体能等级/可用天数）
- ✅ 训练会话记录与反馈采集
- ✅ 身体地图系统（12个肌群）
- ✅ 安全检查系统（就绪度/过度训练/损伤风险）
- ✅ 周度反馈分析与自动调整建议
- ✅ 16 个测试用例（test_phase2.py）

**新增服务模块**（4个）:
- `training_plan_service.py` - 计划生成与调整
- `training_session_service.py` - 会话记录与反馈
- `body_map_service.py` - 身体地图管理
- `safety_check_service.py` - 安全检查

**新增数据库表**（10个）:
- `training_plans`, `training_sessions`, `training_feedback`
- `muscle_groups`, `body_map_data`, `exercise_library`, `exercise_muscle_mappings`
- `training_adjustment_logs`, `analysis_jobs`, `derived_reports`, `community_posts`

**API 端点**（12个新增）:
- 训练计划: `/api/v1/training/plans/*` (create, get, next-week)
- 训练会话: `/api/v1/training/sessions/*` (feedback, history, analysis)
- 身体地图: `/api/v1/body-map/*` (initialize, get, heatmap, focus, feedback-regions)

**前端实现**:
- ✅ training-plan.html（训练计划页面，日历/进度/详情）
- ✅ training-active.html（训练执行页面）
- ✅ training-feedback.html（训练反馈页面）
- ✅ body.html（身体地图可视化）
- ✅ physique.html（体质画像）
- ✅ exercise-library.html（动作库）
- ✅ index.html（今日首页）

**数据层实现**（8个 repository）:
- `profile-repository.js`, `workout-repository.js`
- `plan-repository.js`, `body-map-repository.js`
- `exercise-repository.js`, `sport-repository.js`
- `api-client.js`（统一 API 客户端）
- `storage.js`（本地存储工具）

**动作库集成**:
- ✅ 1324 个动作数据（中英双语）
- ✅ 126MB GIF 动画文件
- ✅ `exercise-dataset-client.js`（动作库客户端）
- ✅ `exercise-categories.js`（分类映射）

**缺少的15%**:
- ⚠️ 具体的动作推荐算法（当前过于简单）
- ⚠️ 渐进式超负荷递增规则
- ⚠️ 跑步专项计划（只有健身）
- ⚠️ 基因数据与身体地图的实际关联
- ⚠️ 关节视图和能力视图（只实现了肌群视图）
- ⚠️ 前端与后端API完全对接

---

#### ❌ Phase 3 - 基因数据处理与报告（5%完成）

**已完成**:
- ✅ analysis_jobs 表已创建
- ✅ derived_reports 表已创建

**完全缺失**:
- ❌ VCF 分析引擎（SNP位点提取、基因型判定）
- ❌ 基因报告生成系统
- ❌ SNP 位点数据库（20-30个核心位点）
- ❌ 参考人群频率数据
- ❌ 证据数据库查询
- ❌ 基因与训练的关联逻辑
- ❌ 重新解读机制

**影响**: 这是产品的核心付费功能，没有它就无法实现差异化价值。

---

#### ❌ Phase 4 - 对话式教练与风险管理（0%完成）

**完全缺失**:
- ❌ 对话式教练（会话管理、问询逻辑、解释引导）
- ❌ 临床风险流程（疑似变异处理、病史优先级、警示拦截）
- ❌ 基因信息的教练解释

**现有基础**:
- ✅ safety_check_service.py 提供了基础安全检查
- ⚠️ 但没有智能对话功能和临床级风险判断

---

#### ⚠️ Phase 5 - 社区与多语言（20%完成）

**社区功能**:
- ✅ community_posts 表已创建
- ❌ 没有任何 API 端点
- ❌ community.html 是空壳
- ❌ 没有隐私过滤逻辑
- ❌ 没有举报/拉黑机制

**多语言支持**:
- ✅ 前端 i18n 系统（`data-i18n` 属性）
- ✅ 用户表 `language` 字段
- ✅ 前端页面支持中英文切换
- ⚠️ 动作库部分缺中文翻译
- ⚠️ API响应未根据用户语言返回对应字段

---

### 1.2 代码库统计

**后端**（15个核心文件）:
```
backend/
├── app.py                      # Flask 主应用
├── models.py                   # 15个数据表
├── database.py                 # 数据库配置
├── api_response.py             # API 响应工具
├── auth_service.py             # 认证服务
├── membership_service.py       # 会员服务
├── genetic_file_service.py     # 基因文件服务
├── consent_service.py          # 同意管理服务
├── training_plan_service.py    # 训练计划服务
├── training_session_service.py # 训练会话服务
├── body_map_service.py         # 身体地图服务
├── safety_check_service.py     # 安全检查服务
├── routes/                     # API 蓝图（4个）
├── test_phase1.py              # Phase 1 测试（21个）
└── test_phase2.py              # Phase 2 测试（16个）
```

**前端**（19个页面 + 8个数据层）:
```
frontend/
├── 核心页面（11个主要页面）
├── data/                       # 数据层（8个模块）
├── assets/exercises/           # 1324个GIF（126MB）
└── data/exercises.json         # 动作数据（17MB）
```

**数据库**（15个表）:
1. users, profiles, memberships
2. genetic_files, genetic_consents, analysis_jobs, derived_reports
3. training_plans, training_sessions, training_feedback, training_adjustment_logs
4. muscle_groups, body_map_data, exercise_library, exercise_muscle_mappings
5. community_posts

**API端点**（22个）:
- 认证相关: 5个
- 档案相关: 2个
- 基因相关: 3个
- 训练相关: 7个
- 身体地图: 5个

**测试覆盖**:
- Phase 1: 21个测试
- Phase 2: 16个测试
- **总计**: 37个测试用例
- ⚠️ 缺少集成测试、前端测试

---

## 二、核心问题诊断

### 2.1 架构层面的问题

#### 🔴 问题1: 基因分析完全缺失

**影响**: 这是产品的核心付费功能，没有它就无法实现差异化价值。

**现状**:
- 有 VCF 文件上传接口
- 有 analysis_jobs 和 derived_reports 表
- **但没有任何分析逻辑**

**需要**:
- VCF 解析引擎（PyVCF 或 cyvcf2）
- SNP 位点数据库（20-30个核心位点）
- 基因型-表型关联规则
- 证据数据库（研究文献、人群频率）
- 报告生成系统

---

#### 🟡 问题2: 前后端数据流不完整

**影响**: 前端页面存在，但缺少后端 API 支持，无法正常工作。

**例子**:
- `physique.html`（体质画像）需要综合数据API，但后端没有汇总接口
- `exercise-library.html`（动作库）前端可展示，但后端没有搜索/筛选API
- 训练计划生成可调用，但后端算法过于简单，无法真正推荐动作

**需要**:
- 补充缺失的API端点
- 完善现有算法逻辑
- 前端mock数据替换为真实API调用

---

#### 🟡 问题3: 测试覆盖不足

**现状**:
- Phase 1: 21个测试
- Phase 2: 16个测试
- **总计**: 37个测试

**问题**:
- 没有端到端集成测试
- 没有基因分析模块的测试（功能未实现）
- 前端完全没有自动化测试
- 测试覆盖率未达到80%目标

**需要**:
- 添加集成测试（完整用户流程）
- 为新功能编写单元测试
- 考虑前端测试框架（Jest/Vitest）

---

### 2.2 功能层面的缺失

#### 缺失的关键流程

**1. 新用户完整流程（免费版）**
- ✅ 注册/登录
- ✅ 创建档案
- ✅ 生成训练计划
- ✅ 执行训练
- ✅ 提交反馈
- ⚠️ **缺失**: 基于反馈的智能调整（算法不完整）

**2. 付费用户基因流程**
- ✅ 上传 VCF 文件
- ✅ 授权保存原始文件
- ❌ **完全缺失**: VCF 质量检查
- ❌ **完全缺失**: 位点分析
- ❌ **完全缺失**: 报告生成
- ❌ **完全缺失**: 基因数据影响计划

**3. 多语言切换流程**
- ✅ 前端语言切换
- ✅ 用户语言偏好保存
- ⚠️ **部分缺失**: 动作库中文名称不完整
- ⚠️ **部分缺失**: API响应未国际化

---

## 三、Phase 2.5 规划 - 完善现有功能

### 3.1 目标

**让 Phase 1 + Phase 2 的功能真正可用，完成端到端的免费版流程。**

**时间**: 2-3 周

**里程碑**: 免费版用户可以完整体验：
```
注册 → 建档 → 生成计划 → 执行训练 → 提交反馈 → 查看调整建议 → 查看身体地图
```

---

### 3.2 任务列表

#### 任务1: 训练计划生成算法完善 ⏰ 3天

**目标**: 实现智能动作推荐和渐进式超负荷

**子任务**:
1. 实现基于动作库的智能动作推荐
   - 根据目标肌群匹配动作
   - 根据健身等级选择难度
   - 根据设备可用性筛选
   
2. 实现渐进式超负荷（周递增规则）
   - 每周自动增加重量/次数
   - 基于用户反馈调整递增速度
   
3. 实现跑步专项计划生成器
   - 健康跑、减脂跑、5K、10K
   - 含力量和稳定性辅助训练
   
4. 添加单元测试（10+个）

**文件修改**:
- `backend/training_plan_service.py`
- `backend/test_phase2.py`

---

#### 任务2: 训练反馈与自动调整 ⏰ 2天

**目标**: 完善周度反馈分析和调整建议生成

**子任务**:
1. 完善周度反馈分析算法
   - 疲劳趋势分析
   - 疼痛模式识别
   - 恢复状况评估
   
2. 实现自动调整建议生成
   - 增加/减少训练量
   - 调整训练频率
   - 修改动作选择
   
3. 添加计划调整 API 端点
   - `POST /api/v1/training/plans/<id>/apply-adjustment`
   
4. 前端展示调整建议
   - training-plan.html 添加建议卡片

**文件修改**:
- `backend/training_session_service.py`
- `backend/routes/training.py`
- `frontend/training-plan.html`
- `frontend/training-plan-app.js`

---

#### 任务3: 身体地图完善 ⏰ 2天

**目标**: 实现关节视图和能力视图

**子任务**:
1. 实现关节视图
   - 12个主要关节的健康评估
   - 基于训练历史计算关节负荷
   
2. 实现能力视图
   - 心血管能力
   - 力量能力
   - 耐力能力
   - 爆发力能力
   
3. 完善热力图算法
   - 支持更多时间窗口（1周、4周、12周）
   
4. 添加前后端集成测试

**文件修改**:
- `backend/body_map_service.py`
- `backend/routes/training.py`
- `frontend/body.html`
- `frontend/physique.html`

---

#### 任务4: VCF 文件处理完善 ⏰ 3天

**目标**: 实现真正的VCF解析和质量检查

**子任务**:
1. 集成 VCF 解析库
   - 选择并集成 PyVCF 或 cyvcf2
   - 添加依赖到 requirements.txt
   
2. 实现基因组版本识别
   - GRCh37/hg19 识别
   - GRCh38/hg38 识别
   - 无法识别时要求用户选择
   
3. 实现质量检查逻辑
   - 样本数验证（必须=1）
   - 目标位点覆盖率（≥50%）
   - 基因型质量评分（GQ≥阈值）
   - 生成质量报告
   
4. 添加测试用例（5+个）
   - 包含真实的测试VCF文件

**文件修改**:
- `backend/genetic_file_service.py`
- `backend/test_phase1.py`
- `backend/requirements.txt`

---

#### 任务5: API 文档与测试 ⏰ 2天

**目标**: 编写完整的API文档和集成测试

**子任务**:
1. 编写 API 文档
   - 使用 OpenAPI/Swagger 规范
   - 为所有22个端点编写文档
   - 包含请求/响应示例
   
2. 添加集成测试
   - 测试完整用户流程
   - 测试错误处理场景
   - 测试权限控制
   
3. 测试所有端点的错误处理
   - 401 未授权
   - 403 禁止访问
   - 404 资源不存在
   - 500 服务器错误

**新增文件**:
- `backend/openapi.yaml` 或 `backend/swagger.json`
- `backend/test_integration.py`

---

#### 任务6: 前端数据流对接 ⏰ 3天

**目标**: 将所有mock数据替换为真实API调用

**子任务**:
1. 替换mock数据为真实API
   - profile-repository.js
   - workout-repository.js
   - plan-repository.js
   - body-map-repository.js
   
2. 实现错误处理与重试
   - 网络错误重试
   - 401 跳转到登录页
   - 显示用户友好的错误消息
   
3. 实现加载状态展示
   - 骨架屏（Skeleton）
   - 加载动画
   - 进度指示器
   
4. 测试离线场景
   - 离线提示
   - 缓存策略

**文件修改**:
- `frontend/data/*.js`（所有repository）
- `frontend/*.html`（所有页面）

---

### 3.3 完成标准

- [ ] 所有37个现有测试通过
- [ ] 新增10+个单元测试
- [ ] 新增5+个集成测试
- [ ] API文档覆盖所有端点
- [ ] 前端所有页面与后端完全对接
- [ ] 免费用户可完整体验训练闭环

---

## 四、Phase 3 规划 - 基因分析核心

### 4.1 目标

**实现基因分析的完整链路，让付费功能可用。**

**时间**: 3-4 周

**里程碑**: 付费用户可以完整体验：
```
上传 VCF → 质量检查 → 等待分析 → 查看报告 → 基因数据影响训练计划
```

---

### 4.2 任务列表

#### 任务1: SNP 位点数据库构建 ⏰ 5天

**目标**: 建立核心运动相关位点数据库

**子任务**:
1. 文献调研
   - 收集 20-30 个核心运动相关位点
   - 优先选择证据强度高的位点
   - 覆盖：运动表现、恢复、损伤风险
   
2. 构建位点数据表
   - 创建 `snp_panels` 表
   - 字段：rsID, 基因名, 染色体位置, 基因型, 表型, 证据强度
   
3. 添加参考人群频率
   - 1000 Genomes East Asian数据
   - 创建 `population_frequencies` 表
   
4. 版本化管理
   - panel_version 字段
   - evidence_db_version 字段

**新增文件**:
- `backend/snp_database/`
  - `snp_panels.json`
  - `population_frequencies.json`
- `backend/migrations/add_snp_tables.py`

---

#### 任务2: VCF 分析引擎 ⏰ 5天

**目标**: 实现VCF文件解析和位点分析

**子任务**:
1. VCF 文件解析
   - 读取VCF文件
   - 提取样本基因型
   - 解析INFO和FORMAT字段
   
2. 位点提取与匹配
   - 根据SNP面板提取目标位点
   - 处理不同参考基因组版本
   
3. 基因型判定
   - 判定纯合/杂合
   - 计算覆盖率
   
4. 质量过滤
   - GQ阈值过滤
   - DP阈值过滤
   - 标注缺失或低质量位点
   
5. 添加单元测试（10+个）

**新增文件**:
- `backend/vcf_parser.py`（VCF 解析与质量检查）
- `backend/test_phase3.py`（Phase 3 测试）

> 注：本节写于实现之前，原规划的文件名（`vcf_analyzer.py` / `test_vcf_analyzer.py`）
> 并未采用，实际落地的是上面的文件名。

---

#### 任务3: 基因报告生成系统 ⏰ 4天

**目标**: 生成可读的基因报告

**子任务**:
1. 实现报告生成逻辑
   - 汇总所有位点结果
   - 生成表型结论
   - 关联训练建议
   
2. 实现可信度评分算法
   - 基于证据强度
   - 基于数据质量
   - 基于人群代表性
   
3. 实现报告模板（JSON格式）
   - 遵循 SPEC v0.4 的报告结构
   - 包含所有必需字段
   
4. 前端报告展示页面
   - genes.html 展示报告列表
   - Genes/*.html 展示详细报告

**文件修改**:
- `backend/report_generator.py`（新建）
- `backend/routes/genetic.py`
- `frontend/genes.html`
- `frontend/Genes/*.html`（更新为真实数据）

---

#### 任务4: 基因与训练的关联 ⏰ 3天

**目标**: 让基因数据影响训练计划

**子任务**:
1. 实现基因数据对训练计划的影响逻辑
   - 初始参数调整（训练量、强度）
   - 侧重点推荐（耐力 vs 爆发力）
   - 监控重点设置
   
2. 实现身体地图的基因高亮
   - genetic_highlight 字段更新
   - genetic_injury_risk 评分
   
3. 前端展示基因影响
   - training-plan.html 显示基因调整标记
   - body.html 高亮易损伤部位
   - physique.html 显示基因倾向

**文件修改**:
- `backend/training_plan_service.py`
- `backend/body_map_service.py`
- `frontend/training-plan.html`
- `frontend/body.html`
- `frontend/physique.html`

---

#### 任务5: 异步任务队列 ⏰ 3天

**目标**: 使用异步队列处理VCF分析

**子任务**:
1. 集成 Celery + Redis
   - 安装依赖
   - 配置 Celery
   - 配置 Redis
   
2. 实现 VCF 分析异步任务
   - 创建 Celery task
   - 更新 analysis_jobs 表状态
   - 错误处理与重试
   
3. 实现进度查询 API
   - `GET /api/v1/analysis-jobs/<id>/status`
   - 返回进度百分比
   
4. 前端轮询或 WebSocket
   - 定时查询分析进度
   - 完成后自动刷新

**新增文件**:
- `backend/celery_app.py`
- `backend/tasks/vcf_analysis.py`
- `backend/requirements.txt`（添加 celery, redis）

---

### 4.3 完成标准

- [ ] 50+ 测试用例全部通过
- [ ] 基因分析准确率验证（与已知结果对比）
- [ ] 付费用户可完整体验基因流程
- [ ] VCF文件处理时间 < 5分钟（1324个位点）
- [ ] 报告生成时间 < 30秒

---

## 五、Phase 4-5 规划（概要）

### Phase 4 - 对话式教练 ⏰ 2-3周

**核心功能**:
- 集成 LLM（Claude API / OpenAI API）
- 实现会话管理与历史记录
- 实现基因信息的教练解释
- 实现临床风险拦截

**关键文件**:
- `backend/coach_service.py`
- `backend/routes/coach.py`
- `frontend/coach.html`

---

### Phase 5 - 社区与多语言 ⏰ 2周

**社区功能**:
- 实现社区功能（发布/评论/点赞）
- 实现隐私过滤（排除基因/病史/伤病）
- 实现举报/拉黑机制

**多语言完善**:
- 完善动作库中文翻译
- API响应国际化
- 语言切换不丢失状态

**关键文件**:
- `backend/routes/community.py`
- `frontend/community.html`
- `frontend/data/i18n.js`

---

## 六、技术债务清单

### 6.1 高优先级（影响核心功能）🔴

1. **对象存储集成**
   - 当前 VCF 文件存本地文件系统
   - 需要迁移到 AWS S3 / 腾讯 COS
   - 需要实现加密存储
   - **时间**: 2天
   - **建议**: 在 Phase 3 期间完成

2. **数据库迁移工具**
   - 当前使用 `db.create_all()`，无版本控制
   - 需要集成 Alembic
   - 需要编写迁移脚本
   - **时间**: 1天
   - **建议**: 在 Phase 2.5 完成后立即处理

3. **JWT Token 刷新机制**
   - 当前 Token 过期后需要重新登录
   - 需要实现 Refresh Token
   - 需要 Token 撤销机制（Redis黑名单）
   - **时间**: 1天
   - **建议**: 在 Phase 2.5 完成后处理

4. **API 错误处理**
   - 当前错误信息不统一
   - 需要全局异常处理器
   - 需要错误码标准化
   - **时间**: 1天
   - **建议**: 在 Phase 2.5 Task5 中处理

---

### 6.2 中优先级（影响用户体验）🟡

1. **前端状态管理**
   - 当前使用 LocalStorage，不适合生产
   - 需要迁移到 IndexedDB
   - 需要离线队列机制
   - **时间**: 2-3天

2. **GIF 文件优化**
   - 126MB 的动作 GIF 需要懒加载
   - 考虑使用 CDN
   - 考虑生成 WebP 格式
   - **时间**: 1-2天

3. **API 性能优化**
   - 添加缓存层（Redis）
   - 实现分页查询
   - 添加数据库索引
   - **时间**: 2天

4. **前端打包优化**
   - 当前是原生 JS，没有打包工具
   - 考虑引入 Vite/Webpack
   - 代码分割与懒加载
   - **时间**: 2-3天

---

### 6.3 低优先级（技术改进）🟢

1. **代码规范检查**
   - 添加 Flake8 / Black
   - 添加 ESLint / Prettier
   - CI/CD 集成

2. **文档自动生成**
   - API 文档（Swagger/OpenAPI）- 在 Phase 2.5 Task5
   - 代码文档（Sphinx）
   - 部署文档

3. **监控与日志**
   - 集成 Sentry（错误追踪）
   - 集成 Prometheus（性能监控）
   - 结构化日志

---

## 七、版本发布计划

### v0.5 - Phase 2.5 完成（3周后）

**定义**: Phase 2.5 完成，免费版可用

**核心功能**:
- ✅ 完整的训练闭环（计划→执行→反馈→调整）
- ✅ 智能动作推荐算法
- ✅ 身体地图（肌群/关节/能力三视图）
- ✅ 安全检查与过度训练预警
- ✅ VCF 文件上传与质量检查

**发布标准**:
- 50+ 测试用例全部通过（37现有 + 13新增）
- API 文档完整（OpenAPI/Swagger）
- 前端所有页面与后端对接
- 免费用户可完整体验训练闭环

**预计发布**: 2026-10-22

---

### v0.6 - Phase 3 完成（v0.5后4-5周）

**定义**: 基因分析可用，付费功能上线

**核心功能**:
- ✅ v0.5 所有功能
- ✅ VCF 分析引擎（20-30个核心位点）
- ✅ 基因报告生成
- ✅ 基因数据对训练计划的影响
- ✅ 异步任务队列（Celery + Redis）

**发布标准**:
- 65+ 测试用例全部通过
- 基因分析准确率验证
- 付费用户可完整体验基因流程
- VCF 处理时间 < 5分钟

**预计发布**: 2026-11-26

---

### v1.0 - MVP 完整版（v0.5后3-4个月）

**定义**: Phase 4-5 完成，产品可上线

**核心功能**:
- ✅ v0.6 所有功能
- ✅ 对话式教练（LLM集成）
- ✅ 临床风险管理
- ✅ 社区功能（发布/评论/举报/拉黑）
- ✅ 完整多语言支持
- ✅ 支付集成

**发布标准**:
- 100+ 测试用例全部通过
- 安全审计通过（OWASP Top 10）
- 性能测试通过（100+ 并发用户）
- 隐私合规检查（GDPR/个人信息保护法）

**预计发布**: 2027-01-15

---

## 八、工作优先级与时间线

### 本周（Week 1: 2026-10-01 ~ 2026-10-07）

**P0 任务**:
1. ✅ 创建 SPEC v0.5 文档（已完成）
2. ⏳ 完善训练计划算法（3天）
3. ⏳ VCF 文件解析集成（2天）

**预期产出**:
- 智能动作推荐可用
- VCF 格式真正解析

---

### 下周（Week 2: 2026-10-08 ~ 2026-10-14）

**P0 任务**:
4. ⏳ API 文档编写（1天）
5. ⏳ 集成测试编写（2天）
6. ⏳ 前端数据流对接（3天）

**预期产出**:
- API 文档完整
- 前端与后端完全打通

---

### Week 3: 2026-10-15 ~ 2026-10-21

**P0 任务**:
7. ⏳ 身体地图完善（2天）
8. ⏳ 训练反馈与自动调整（2天）
9. ⏳ 技术债务处理（数据库迁移、JWT刷新）（2天）
10. ⏳ v0.5 发布准备与测试（1天）

**里程碑**: v0.5 发布

---

### Week 4-7: 2026-10-22 ~ 2026-11-18

**Phase 3 - 基因分析引擎**:
- Week 4: SNP 位点数据库构建（5天）
- Week 5: VCF 分析引擎（5天）
- Week 6: 基因报告生成系统（4天） + 异步任务队列（3天）
- Week 7: 基因与训练关联（3天） + 对象存储集成（2天） + 测试（2天）

**里程碑**: v0.6 发布准备

---

### Week 8-11: 2026-11-19 ~ 2027-01-15

**Phase 4-5**:
- Week 8-9: 对话式教练（2周）
- Week 10-11: 社区功能与多语言完善（2周）
- Week 12: 支付集成、安全审计、性能测试（1周）
- Week 13: v1.0 发布准备（1周）

**里程碑**: v1.0 发布

---

## 九、关键决策与建议

### 9.1 立即行动项

**本周必须启动**:
1. **完善训练计划算法**
   - 这是免费版可用的关键
   - 没有它，用户体验不完整
   
2. **VCF 文件解析集成**
   - 这是进入 Phase 3 的前提
   - 技术风险较高，需要尽早验证

---

### 9.2 资源分配建议

**如果只有 1 个全栈开发者**:
- Week 1-3: 专注 Phase 2.5
- Week 4-7: 专注 Phase 3
- Week 8-11: 专注 Phase 4-5

**如果有 2 个开发者**:
- 后端工程师: VCF 分析 + API 完善 + 异步任务
- 前端工程师: 数据流对接 + UI/UX 优化 + 测试

**如果有 3+ 开发者**:
- 后端Lead: 基因分析引擎
- 后端工程师: 训练算法 + API
- 前端工程师: 数据流对接
- 测试工程师: 自动化测试 + 集成测试

---

### 9.3 技术选型建议

**VCF 解析库**:
- 推荐 **cyvcf2**（更快，C++后端）
- 备选 PyVCF（纯Python，更易调试）

**异步任务队列**:
- 推荐 **Celery + Redis**（成熟稳定）
- 备选 RQ（轻量级）

**对象存储**:
- 推荐 **AWS S3**（如果海外用户多）
- 推荐 **腾讯 COS**（如果中国用户为主）
- 备选 阿里 OSS

**前端打包工具**:
- 推荐 **Vite**（现代化、快速）
- 备选 Webpack（成熟、生态丰富）

---

### 9.4 风险提示

**Phase 3 的技术风险**:
1. VCF 解析库学习曲线较陡
2. SNP 位点数据质量难以保证
3. 基因型-表型关联可能存在争议
4. 异步任务队列可能引入新的复杂性

**建议**:
- 尽早进行技术验证（PoC）
- 寻求领域专家咨询（遗传学/运动科学）
- 保持保守的证据强度标准
- 在报告中明确标注"未检出≠无风险"

---

### 9.5 成功指标

**Phase 2.5 成功标准**:
- [ ] 免费版用户留存率 > 30%（7天）
- [ ] 训练计划完成率 > 50%
- [ ] 用户反馈提交率 > 80%
- [ ] 前端加载时间 < 3秒

**Phase 3 成功标准**:
- [ ] VCF 上传成功率 > 95%
- [ ] 分析完成时间 < 5分钟
- [ ] 报告生成成功率 > 98%
- [ ] 付费转化率 > 5%

**v1.0 成功标准**:
- [ ] DAU > 1000
- [ ] 付费用户 > 100
- [ ] 月留存率 > 40%
- [ ] NPS > 50

---

## 十、附录

### A. 数据库表关系图

```
User (用户)
├── Profile (1:1) - 档案
├── Membership (1:1) - 会员
├── GeneticFile (1:N) - 基因文件
│   ├── GeneticConsent (1:N) - 授权记录
│   ├── AnalysisJob (1:N) - 分析任务
│   └── DerivedReport (1:N) - 分析报告
├── TrainingPlan (1:N) - 训练计划
│   ├── TrainingSession (1:N) - 训练会话
│   │   └── TrainingFeedback (1:1) - 训练反馈
│   └── TrainingAdjustmentLog (1:N) - 调整日志
├── BodyMapData (1:N) - 身体地图数据
│   └─ MuscleGroup (N:1) - 肌群
└── CommunityPost (1:N) - 社区帖子

ExerciseLibrary (动作库)
└── ExerciseMuscleMapping (1:N) → MuscleGroup
```

---

### B. API 端点完整列表

**认证 (5个)**:
- POST `/api/v1/auth/register` - 注册
- POST `/api/v1/auth/login` - 登录
- GET `/api/v1/auth/me` - 获取当前用户
- POST `/api/v1/auth/refresh` - 刷新Token
- POST `/api/v1/auth/logout` - 登出

**档案 (2个)**:
- POST `/api/v1/profiles/` - 创建/更新档案
- GET `/api/v1/profiles/` - 获取档案

**基因 (3个)**:
- POST `/api/v1/genetic-files/upload` - 上传VCF
- GET `/api/v1/genetic-files/<id>` - 获取文件详情
- POST `/api/v1/genetic-files/<id>/consent` - 提交授权

**训练计划 (3个)**:
- POST `/api/v1/training/plans` - 创建计划
- GET `/api/v1/training/plans/<id>` - 获取计划
- GET `/api/v1/training/plans/<id>/next-week` - 获取下周计划

**训练会话 (4个)**:
- POST `/api/v1/training/sessions/<id>/feedback` - 提交反馈
- GET `/api/v1/training/history` - 获取历史
- GET `/api/v1/training/plans/<id>/analysis/week-<n>` - 周度分析
- POST `/api/v1/training/plans/<id>/apply-adjustment` - 应用调整（待实现）

**身体地图 (5个)**:
- POST `/api/v1/body-map/initialize` - 初始化
- GET `/api/v1/body-map/<view_type>` - 获取地图
- POST `/api/v1/body-map/training-focus` - 标记焦点
- POST `/api/v1/body-map/feedback-regions` - 记录反馈区域
- GET `/api/v1/body-map/heatmap` - 获取热力图

**总计**: 22个端点

---

### C. 测试用例清单

**Phase 1 测试 (21个)**:
- 用户认证: 7个
- 档案管理: 3个
- 会员管理: 4个
- 基因文件: 5个
- 同意管理: 2个

**Phase 2 测试 (16个)**:
- 训练计划: 5个
- 训练会话: 4个
- 身体地图: 4个
- 安全检查: 3个

**Phase 2.5 新增 (13个预计)**:
- 训练算法: 5个
- VCF解析: 5个
- 集成测试: 3个

**Phase 3 新增 (15个预计)**:
- VCF分析: 7个
- 报告生成: 5个
- 异步任务: 3个

**总计目标**: 65个测试用例（v0.6发布时）

---

## 十一、总结

### 当前状态

| Phase | 完成度 | 说明 |
|-------|--------|------|
| Phase 1 | **95%** | 缺少 VCF 解析细节 |
| Phase 2 | **85%** | 缺少算法完善和前后端对接 |
| Phase 3 | **5%** | 只有数据表，无分析逻辑 |
| Phase 4 | **0%** | 未开始 |
| Phase 5 | **20%** | 多语言框架有，社区功能无 |

---

### 下一步行动（本周）

1. ✅ **创建 SPEC v0.5 文档**（已完成）
2. ⏳ **完善训练计划算法**（3天，P0）
3. ⏳ **VCF 文件解析集成**（2天，P0）

---

### 3个月路线图

```
Week 1-3:  Phase 2.5 → v0.5 发布（免费版可用）
Week 4-7:  Phase 3   → v0.6 发布（付费功能上线）
Week 8-13: Phase 4-5 → v1.0 发布（产品完整上线）
```

---

**最后更新**: 2026-10-01  
**文档版本**: v0.5  
**负责人**: 项目团队  
**下次审阅**: 2026-10-15（Phase 2.5 中期）
