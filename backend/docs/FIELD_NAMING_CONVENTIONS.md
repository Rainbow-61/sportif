# 字段命名规范文档

## 📋 核心原则

1. **使用 snake_case**（Python 风格）
2. **保持一致性**（同一概念用同一名称）
3. **语义明确**（字段名要清晰表达含义）
4. **避免缩写**（除非是广泛认可的缩写，如 id、url）

---

## 🧬 基因相关字段

### 基因分析结果（genetic_analysis_engine.py 返回）

```python
{
    'gene': str,              # 基因名称（如 'ACTN3'）
    'rsid': str,              # SNP ID（如 'rs1815739'）
    'chromosome': str,        # 染色体（如 'chr11'）
    'position': int,          # 基因组位置
    'status': str,            # 'detected' | 'missing' | 'error'
    'user_genotype': str,     # 用户基因型（如 'TT'）⭐ 核心字段
    'phenotype_conclusion': str,
    'interpretation': str,
    'training_impact': str,
    'recommended_actions': list,
    'confidence_score': float,
    'data_quality': dict,
    'evidence': dict,
    'category': str,
    'injury_alert': bool
}
```

### 基因档案（genetic_profile）

```python
{
    'category_scores': {      # 5 大类评分
        'power': float,
        'endurance': float,
        'recovery': float,
        'metabolism': float,
        'injury_risk': float
    },
    'snp_details': [          # 29 个 SNP 详情
        {
            'gene': str,
            'rsid': str,
            'user_genotype': str,  # ⭐ 使用此字段
            'phenotype_conclusion': str,
            ...
        }
    ]
}
```

---

## 🏋️ 训练计划相关字段

### TrainingPlan Model

```python
{
    'id': UUID,
    'user_id': UUID,
    'plan_type': str,
    'primary_goal': str,
    'duration_weeks': int,
    'current_week': int,
    'status': str,
    
    # 基因优化参数（新增）
    'genetic_adjustment': dict,      # JSON，包含解释
    'aerobic_ratio': float,          # 有氧占比
    'strength_ratio': float,         # 力量占比
    'rest_days_per_week': int,       # 每周休息日
    'intensity_modifier': float,     # 强度系数
    'volume_modifier': float,        # 训练量系数
    
    'created_at': datetime,
    'started_at': datetime,
    'ended_at': datetime
}
```

### TrainingSession Model

```python
{
    'id': UUID,
    'user_id': UUID,
    'training_plan_id': UUID,
    'session_date': datetime,
    'session_type': str,
    'target_muscle_groups': list,    # JSON array
    'exercises': list,                # JSON array，见下方
    'duration_minutes': int,
    'completed': bool,
    'notes': str
}
```

### Exercise 结构（JSON）

```python
{
    'name': str,              # 动作名称
    'sets': int,              # 组数
    'reps': int,              # 次数
    'weight': float,          # 重量（kg）
    'rest_seconds': int,      # 组间休息
    'note': str               # 备注（如"基因建议：替代深蹲"）
}
```

---

## 🤖 推荐引擎字段

### 推荐结果（recommendations）

```python
{
    'aerobic_ratio': float,           # 有氧训练占比
    'strength_ratio': float,          # 力量训练占比
    'rest_days': int,                 # 每周休息日
    'intensity_modifier': float,      # 强度系数（0.7-1.2）
    'volume_modifier': float,         # 训练量系数（0.7-1.2）
    
    'exercise_substitutions': [       # 动作替换
        {
            'from': str,              # 原动作
            'to': str,                # 替换为
            'reason': str             # 原因
        }
    ],
    
    'support_exercises': [str],       # 支持肌群训练列表
    
    'warmup_additions': [             # 热身建议
        {
            'duration': int,          # 时长（分钟）
            'focus': str,             # 重点（如 'knee_mobility'）
            'reason': str             # 原因
        }
    ],
    
    'recovery_techniques': [str],     # 恢复技巧
    
    'triggered_rules': [              # 触发的规则
        {
            'id': str,
            'name': str,
            'priority': int
        }
    ],
    
    'explanation': dict               # 解释（见下方）
}
```

### 解释结构（explanation）

```python
{
    'summary': str,                   # 一句话总结
    'safety': [str],                  # 安全建议数组
    'training_bias': str,             # 训练倾向说明
    'recovery': str                   # 恢复建议
}
```

---

## 🔄 字段映射关系

### 基因分析 → 推荐引擎

```python
genetic_profile['snp_details'][i]['user_genotype']
    ↓
engine._check_trigger() 使用此字段匹配规则
    ↓
recommendations['triggered_rules']
```

### 推荐引擎 → 训练计划

```python
recommendations['aerobic_ratio']       → plan.aerobic_ratio
recommendations['strength_ratio']      → plan.strength_ratio
recommendations['rest_days']           → plan.rest_days_per_week
recommendations['intensity_modifier']  → plan.intensity_modifier
recommendations['volume_modifier']     → plan.volume_modifier
recommendations['explanation']         → plan.genetic_adjustment
```

---

## ⚠️ 常见错误

### ❌ 错误写法

```python
# 错误 1: 不一致的命名
snp['genotype']           # 应该是 user_genotype
snp['user_gt']            # 缩写不清晰

# 错误 2: camelCase（前端风格）
snp['userGenotype']       # Python 应该用 snake_case

# 错误 3: 含糊不清
plan['ratio']             # 哪个 ratio？
plan['days']              # 哪种 days？
```

### ✅ 正确写法

```python
# 正确 1: 统一使用 user_genotype
snp['user_genotype']

# 正确 2: snake_case
plan['aerobic_ratio']
plan['rest_days_per_week']

# 正确 3: 语义明确
plan['aerobic_ratio']     # 清晰：有氧占比
plan['rest_days_per_week'] # 清晰：每周休息日
```

---

## 📝 代码检查清单

在编写新代码时，检查：

- [ ] 字段名使用 snake_case
- [ ] 基因型字段统一用 `user_genotype`
- [ ] 训练相关字段包含完整语义（如 `rest_days_per_week` 而非 `rest_days`）
- [ ] JSON 字段结构与文档一致
- [ ] 避免使用模糊的缩写

---

## 🔍 快速查找

需要使用某个字段时，先在本文档搜索关键词：

- **基因型** → `user_genotype`
- **有氧占比** → `aerobic_ratio`
- **休息日** → `rest_days_per_week`
- **强度** → `intensity_modifier`
- **动作替换** → `exercise_substitutions`

---

**最后更新**: 2024-10-07  
**维护者**: Sportif Team
