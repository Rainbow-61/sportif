# 数据库模型字段参考

> **重要**: 在编写任何数据库操作代码前，请先查阅此文档确认字段名！

---

## 📋 核心原则

1. **字段名使用 snake_case**
2. **外键字段命名**: `<表名单数>_id`（如 `user_id`, `genetic_file_id`）
3. **时间戳字段**: 
   - 创建时间: `created_at` 或 `uploaded_at` 或 `started_at`
   - 更新时间: `updated_at` 或 `completed_at`
4. **所有模型都有 `id` (UUID)**

---

## 🗂️ 数据表字段列表

### 1. User (用户表)

```python
users
├── id: UUID (PK)
├── email: String(255) - 唯一，必填
├── password_hash: String(255) - 必填
├── phone: String(20) - 唯一，可空
├── nickname: String(40) - 可空（NULL = 用户还没设过；页面回退显示邮箱前缀，不回填）
├── created_at: DateTime - 必填
├── updated_at: DateTime - 可空
├── last_login: DateTime - 可空
├── language: String(10) - 默认 "zh_CN"
├── status: String(20) - 默认 "active"
├── email_verified_at: DateTime - 可空
└── password_changed_at: DateTime - 可空（改密码后旧令牌全部失效）
```

> ⚠️ `nickname` 是**后加的列**，`create_all()` 不会给已有表加列：
> 已部署的库要先跑 `cd backend && python migrations/add_user_nickname.py`。

**创建示例**:
```python
user = User(
    id=uuid4(),
    email="user@example.com",
    password_hash="hashed_password",
    created_at=datetime.utcnow()
)
```

---

### 2. GeneticFile (基因文件表)

```python
genetic_files
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── file_type: String(20) - 必填 (如 "vcf")
├── original_filename: String(255) - 必填
├── file_size: Integer - 必填
├── file_hash: String(64) - 必填，有索引
├── genome_version: String(20) - 可空 (如 "GRCh37")
├── sample_count: Integer - 必填
├── target_snps_count: Integer - 可空
├── quality_score: Float - 可空
├── analysis_percentage: Float - 可空
├── uploaded_at: DateTime - 必填
└── status: String(30) - 默认 "uploaded"
```

**创建示例**:
```python
genetic_file = GeneticFile(
    id=uuid4(),
    user_id=user_id,
    file_type="vcf",
    original_filename="genome.vcf.gz",
    file_size=1024000,
    file_hash="abc123...",
    genome_version="GRCh37",
    sample_count=1,
    status="uploaded",
    uploaded_at=datetime.utcnow()
)
```

---

### 3. GeneticConsent (基因数据使用同意表)

```python
genetic_consents
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── genetic_file_id: UUID (FK → genetic_files.id) - 必填
├── consent_type: String(50) - 必填
├── consent_given: Boolean - 必填
├── purpose: Text - 可空
├── storage_duration: String(50) - 可空
├── storage_expiry_date: DateTime - 可空
├── consent_date: DateTime - 必填
├── revoked_at: DateTime - 可空
└── consent_version: String(20) - 可空
```

---

### 4. AnalysisJob (分析任务表)

```python
analysis_jobs
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── genetic_file_id: UUID (FK → genetic_files.id) - 必填
├── analysis_type: String(50) - 必填
├── panel_version: String(50) - 可空
├── evidence_db_version: String(50) - 可空
├── started_at: DateTime - 必填
├── completed_at: DateTime - 可空
├── status: String(30) - 默认 "pending"
├── progress: Integer - 默认 0 (0-100)
├── current_step: String(100) - 可空
├── error_message: Text - 可空
└── job_log: Text - 可空
```

**创建示例**:
```python
job = AnalysisJob(
    id=uuid4(),
    user_id=user_id,
    genetic_file_id=genetic_file.id,
    analysis_type="sports_performance",
    status="pending",
    started_at=datetime.utcnow()
)
```

---

### 5. DerivedReport (基因分析报告表)

```python
derived_reports
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── genetic_file_id: UUID (FK → genetic_files.id) - 必填
├── analysis_job_id: UUID (FK → analysis_jobs.id) - 必填
├── report_type: String(50) - 必填
├── report_version: String(20) - 必填
├── generated_at: DateTime - 必填（首次生成时间；重新解读不改它）
├── panel_version: String(50) - 可空（产生当前 findings 的面板版本）
├── evidence_db_version: String(50) - 可空
├── model_version: String(50) - 可空
├── population_reference: String(100) - 可空
├── summary: JSON - 可空（类别评分：{category: {score, count}}）
├── findings: JSON - 可空（SNP 详情；历史上是**双重编码**的字符串，读取要解到 list）
└── reinterpret_history: JSON - 可空（每次「重新解读」追加一条，见下）
```

> ⚠️ **报告是快照**：`findings` / `summary` 在分析那一刻从面板抄出来，所以面板增删位点或改写
> 文案**不会**回头看已生成的报告（症状：面板删掉 ACE 后 `genes.html` 仍显示 rs1799752）。
> 补这件事的是 `POST /api/v1/genetic/reports/<report_id>/reinterpret`（或 `reinterpret_report.py`）：
> 用现役面板**就地更新同一份报告**，并把旧快照存进 `reinterpret_history`。

`reinterpret_history` 每条记录的形状：

```json
{
  "reinterpreted_at": "2026-10-16T05:12:00+00:00",
  "analysis_job_id": "本次重新解读的 job",
  "previous_analysis_job_id": "上一次的 job",
  "from_panel_version": "3.0.0",
  "to_panel_version": "3.0.2",
  "previous_findings_count": 29,
  "new_findings_count": 28,
  "removed_loci": ["ACE (rs1799752)"],
  "added_loci": [],
  "previous_target_snps_count": 29,
  "new_target_snps_count": 28,
  "previous_findings": ["…完整旧 findings（审计用，故条目较大）…"],
  "previous_summary": {"power": {"score": 3.8, "count": 1}}
}
```

**创建示例**:
```python
report = DerivedReport(
    id=uuid4(),
    user_id=user.id,
    genetic_file_id=genetic_file.id,
    analysis_job_id=job.id,
    report_type="sports_performance",
    report_version="2.0",
    panel_version=panel.version,
    summary=json.dumps(category_scores),
    findings=json.dumps(snp_details),
    generated_at=datetime.now(timezone.utc),
)
```

---

### 6. TrainingPlan (训练计划表)

```python
training_plans
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── plan_type: String(50) - 必填
├── primary_goal: String(100) - 必填
├── duration_weeks: Integer - 必填
├── current_week: Integer - 默认 1
├── status: String(30) - 必填
├── created_at: DateTime - 必填
├── started_at: DateTime - 可空
├── ended_at: DateTime - 可空
├── notes: Text - 可空
├── aerobic_ratio: Float - 可空 (基因优化)
├── strength_ratio: Float - 可空 (基因优化)
├── rest_days_per_week: Integer - 可空 (基因优化)
├── intensity_modifier: Float - 可空 (基因优化)
├── volume_modifier: Float - 可空 (基因优化)
└── genetic_adjustment: JSON - 可空 (基因优化解释)
```

**创建示例**:
```python
plan = TrainingPlan(
    id=uuid4(),
    user_id=user_id,
    plan_type="增肌",
    primary_goal="增肌",
    duration_weeks=12,
    current_week=1,
    status="active",
    created_at=datetime.utcnow(),
    started_at=datetime.utcnow()
)

# 应用基因优化
if genetic_recommendations:
    plan.aerobic_ratio = 0.3
    plan.strength_ratio = 0.7
    plan.rest_days_per_week = 2
    plan.intensity_modifier = 0.8
    plan.volume_modifier = 1.0
    plan.genetic_adjustment = json.dumps(explanation)
```

---

### 7. TrainingSession (训练课程表)

```python
training_sessions
├── id: UUID (PK)
├── user_id: UUID (FK → users.id) - 必填
├── training_plan_id: UUID (FK → training_plans.id) - 可空
├── session_date: DateTime - 必填
├── session_type: String(50) - 可空
├── target_muscle_groups: JSON - 可空 (数组)
├── exercises: JSON - 可空 (数组)
├── duration_minutes: Integer - 可空
├── completed: Boolean - 默认 False
├── notes: Text - 可空
└── created_at: DateTime - 必填
```

**创建示例**:
```python
session = TrainingSession(
    id=uuid4(),
    user_id=user_id,
    training_plan_id=plan.id,
    session_date=datetime.utcnow(),
    session_type="上肢力量",
    target_muscle_groups=json.dumps(["胸肌", "三角肌"]),
    exercises=json.dumps([
        {
            "name": "卧推",
            "sets": 4,
            "reps": 8,
            "weight": 60,
            "rest_seconds": 120
        }
    ]),
    completed=False,
    created_at=datetime.utcnow()
)
```

---

### 8. TrainingFeedback (训练反馈表)

```python
training_feedback
├── id: UUID (PK)
├── training_session_id: UUID (FK → training_sessions.id) - 必填
├── fatigue_level: Integer - 可空 (1-10)
├── soreness_level: Integer - 可空 (1-10)
├── pain_presence: Boolean - 默认 False
├── pain_location: String(100) - 可空
├── pain_level: Integer - 可空 (1-10)
├── completion_rate: Integer - 可空 (0-100)
├── subjective_feedback: Text - 可空
└── collected_at: DateTime - 必填
```

---

### 9. ExerciseLibrary (动作库表)

```python
exercise_library
├── id: UUID (PK)
├── name: String(100) - 必填
├── name_en: String(100) - 可空
├── category: String(50) - 必填
├── target_muscles: JSON - 可空
├── equipment_needed: JSON - 可空
├── difficulty_level: String(20) - 必填
├── description: Text - 可空
├── video_url: String(255) - 可空
├── created_at: DateTime - 必填
└── updated_at: DateTime - 可空
```

---

## ⚠️ 常见错误对照表

| ❌ 错误字段 | ✅ 正确字段 | 所属表 |
|-----------|-----------|-------|
| `username` | `email` | User |
| `filename` | `original_filename` | GeneticFile |
| `reference_genome` | `genome_version` | GeneticFile |
| `upload_status` | `status` | GeneticFile |
| `created_at` | `uploaded_at` | GeneticFile |
| `file_id` | `genetic_file_id` | AnalysisJob |
| `created_at` | `started_at` | AnalysisJob |
| `job_id` | `analysis_job_id` | DerivedReport |

---

## 🔍 快速查找

### 需要用户 ID？
- 字段名: `user_id`
- 类型: `UUID(as_uuid=True)`
- 外键: `ForeignKey("users.id")`

### 需要基因文件 ID？
- 字段名: `genetic_file_id`
- 类型: `UUID(as_uuid=True)`
- 外键: `ForeignKey("genetic_files.id")`

### 需要分析任务 ID？
- 字段名: `analysis_job_id`
- 类型: `UUID(as_uuid=True)`
- 外键: `ForeignKey("analysis_jobs.id")`

### 需要训练计划 ID？
- 字段名: `training_plan_id`
- 类型: `UUID(as_uuid=True)`
- 外键: `ForeignKey("training_plans.id")`

---

## 📝 编码建议

1. **创建对象前先查此文档**
2. **复制粘贴示例代码**
3. **使用 IDE 自动补全验证字段名**
4. **测试前先检查所有字段名**

---

**最后更新**: 2024-10-07  
**维护者**: Sportif Team  
**数据库**: SQLite (开发) / PostgreSQL (生产)
