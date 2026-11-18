# Sportif 部署手册（单机：systemd + nginx + gunicorn + PostgreSQL）

目标环境：**Ubuntu 24.04 LTS**（Python 3.12），一台机器，nginx 终止 TLS，
gunicorn 跑 Flask，PostgreSQL 存业务数据，加密的 VCF 落在本地磁盘。

```
Internet ──TLS──> nginx :443 ──┬── /assets/, /node_modules/@musclemap/  → 直接发文件
                               └── 其余 ──> gunicorn 127.0.0.1:8000 ──> Flask
                                                                        ├── PostgreSQL   (业务数据)
                                                                        ├── instance/    (SQLite 时才有)
                                                                        └── data/genetic_files/ (加密 VCF)
```

目录布局（**`backend/` 与 `frontend/` 必须平级**，`app.py` 用 `PROJECT_DIR/"frontend"` 定位静态资源）：

```
/srv/sportif/
├── backend/{app.py, ..., venv/, instance/, data/}
├── frontend/{index.html, ..., data/exercises.json, node_modules/@musclemap/, assets/exercises/*.gif}
└── deploy/{gunicorn.conf.py, sportif.service, nginx-sportif.conf, backup.sh, sync_assets.sh,
            smoke_test.py, init_db.py}
/etc/sportif/sportif.env      # 密钥与配置，root:sportif 0640
/var/backups/sportif/         # 备份
/srv/sportif/var/tmp/         # 上传期临时明文目录（0700）
```

> ⚠️ `frontend/assets/`（1324 个动作 GIF）与 `frontend/node_modules/` **不在 git 里**，
> 必须额外同步 —— 见第 2 步。这是首次部署最常漏的一环。

---

## 0. 先做这一步：密钥

**顺序很重要**，做反了会造成不可逆的数据损坏。

`backend/genetic_file_crypto.py` 读 `GENETIC_FILE_KEY`；**缺失时会从 `JWT_SECRET_KEY` 派生**。
如果你先上传数据、之后才轮换 `JWT_SECRET_KEY`，**所有已存 VCF 永久无法解密**。

```bash
# 一次性生成，两个密钥都要
python3 -c "import secrets; print('GENETIC_FILE_KEY=' + secrets.token_hex(32))"
python3 -c "import secrets; print('JWT_SECRET_KEY='    + secrets.token_hex(32))"
```

* `GENETIC_FILE_KEY` 必须进密钥管理 **并留一份离线副本**。丢了 = 用户基因数据全废，没有补救路径。
* 另外要轮换 `.env` 里已经泄露的 `DEEPSEEK_API_KEY`。

---

## 1. 系统准备

```bash
sudo apt update
sudo apt install -y python3-venv python3-dev build-essential \
                    postgresql postgresql-contrib nginx certbot python3-certbot-nginx

sudo adduser --system --group --home /srv/sportif sportif
sudo mkdir -p /srv/sportif/var/tmp /etc/sportif /var/backups/sportif
sudo chown -R sportif:sportif /srv/sportif
sudo chmod 0700 /srv/sportif/var/tmp /var/backups/sportif
```

## 2. 代码与依赖

把仓库同步到 `/srv/sportif`（`backend/`、`frontend/`、`deploy/` 平级），然后：

```bash
sudo -u sportif -H bash -lc '
  cd /srv/sportif/backend
  python3 -m venv venv
  ./venv/bin/pip install --upgrade pip
  ./venv/bin/pip install -r requirements.txt
'
```

### ⚠️ 两个不在 git 里的目录（首次部署最容易漏）

`git clone` / `git pull` **不足以**得到可运行的站点：

| 路径 | 体积 | 为什么不在 git 里 |
| --- | --- | --- |
| `frontend/assets/` | 1324 个动作 GIF，约 123 MB | `.gitignore` 明确排除，不随代码版本化 |
| `frontend/node_modules/` | 只有 `@musclemap/*`，约 0.5 MB | 是依赖，应安装而不是提交 |

**`frontend/data/exercises.json`（16.7 MB）是在 git 里的。** 于是漏掉 `assets/` 时的症状很隐蔽：
动作库的**数据正常加载、1324 张图全部 404**，页面看起来"半坏"而不是明显报错，日志里也没有异常。

`node_modules` 在服务器上安装即可，**不需要 Node 运行时**：

```bash
sudo -u sportif -H bash -lc 'cd /srv/sportif/frontend && npm ci --omit=dev'
```

`assets/` 必须从开发机同步（在**本机**运行，不是服务器上）：

```bash
./deploy/sync_assets.sh user@host:/srv/sportif --verify-url https://你的域名
```

脚本会：rsync 增量同步（没有 rsync 时退回 tar over ssh）、比对远端 GIF 数量、
逐个确认身体地图与动作库的运行时文件真的存在，并可选地用 HTTP 取一张**真实 GIF** 验证
（不是只看目录，因为目录存在不等于文件存在）。首次部署、以及每次改动动作库后都必须跑。

⚠️ 如果 `pip` 装不上 `psycopg2-binary`（Python 版本没有对应的 wheel），
改用 `sudo apt install -y libpq-dev && pip install psycopg2`。

## 3. PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE sportif LOGIN PASSWORD '换成强随机密码';
CREATE DATABASE sportif OWNER sportif;
SQL
```

## 4. 环境文件

```bash
sudo install -m 0640 -o root -g sportif deploy/sportif.env.example /etc/sportif/sportif.env
sudo editor /etc/sportif/sportif.env
sudo chown root:sportif /etc/sportif/sportif.env && sudo chmod 0640 /etc/sportif/sportif.env
```

要填的至少这几项：`GENETIC_FILE_KEY`、`JWT_SECRET_KEY`、`DB_PASSWORD`、
`CORS_ALLOWED_ORIGINS=https://你的域名`、以及可选的 `DEEPSEEK_API_KEY`。

## 5. 初始化数据库（**不能跳过**）

`app.py` 只在 `if __name__ == "__main__"` 里建表并灌初始数据，而 gunicorn 是
`import app`，**那段代码永远不会执行**。不跑这一步，第一次注册就会报 `no such table: users`。

```bash
sudo -u sportif -H bash -lc '
  set -a; . /etc/sportif/sportif.env; set +a
  /srv/sportif/backend/venv/bin/python /srv/sportif/deploy/init_db.py
'
```

该脚本是幂等的（`create_all()` 跳过已存在的表，`run_migrations_flask()` 会先查已灌数据）。

## 6. systemd

```bash
sudo cp deploy/sportif.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sportif
sudo systemctl status sportif
```

## 7. nginx + TLS

```bash
sudo cp deploy/nginx-sportif.conf /etc/nginx/sites-available/sportif
sudo sed -i 's/your-domain/你的域名/g' /etc/nginx/sites-available/sportif
sudo ln -sf /etc/nginx/sites-available/sportif /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d 你的域名
```

## 8. 验证

```bash
cd /srv/sportif
backend/venv/bin/python deploy/smoke_test.py --base https://你的域名

# 覆盖基因链路（需要 Premium/Professional 账号，Free 账号上传会被拒）
backend/venv/bin/python deploy/smoke_test.py --base https://你的域名 \
    --email you@example.com --password '...' --vcf ../test_panel_hg38.vcf
```

手工关键路径（上传 500MB 级别的真实 VCF 才算真正验证）：

1. 注册 → 登录 → 建档
2. 生成训练计划 → 打开 `training-plan.html` 看"最后微调/安全限制/科学依据"
3. 上传 VCF → 质检 → 提交同意 → 分析 → 查看报告（`genes.html`）
4. 打开 `physique.html` 确认身体地图出图（不出图 = `frontend/node_modules` 没部署）
5. 打开 `exercise-library.html` 确认动作 GIF 真的显示（破图 = `frontend/assets/` 没同步）
6. 跑一次训练 → 提交反馈 → 应用调整（`POST /plans/<id>/apply-adjustment`）

> `smoke_test.py` 已覆盖第 4、5 步的**资源可达性**（它会从 `exercises.json` 里解析出一个真实
> GIF 文件名再请求它，并逐个确认身体地图的运行时文件存在），所以日常发布不必手工点这两页；
> 只有在排查"到底哪张图坏了"时才需要人工看。

---

## 备份与恢复

```bash
sudo -u sportif /srv/sportif/deploy/backup.sh
```

备份内容：数据库 dump、`backend/data/`（加密 VCF）、校验清单。

> ⚠️ **`GENETIC_FILE_KEY` 不在这份备份里**。只有密文 + 没有密钥 = 数据等于不存在。
> 密钥单独存密钥管理 + 离线副本，并且**在上线前真的演练一次恢复**。

### 恢复

```bash
sudo systemctl stop sportif
# 1) 先确认密钥正确：/etc/sportif/sportif.env 里的 GENETIC_FILE_KEY
# 2) 数据库
sudo -u postgres pg_restore -c -d sportif /var/backups/sportif/db_<STAMP>.dump
#    （SQLite：直接替换 backend/instance/sportif.db）
# 3) 加密文件
sudo tar -xf /var/backups/sportif/data_<STAMP>.tar -C /srv/sportif/backend
sudo chown -R sportif:sportif /srv/sportif/backend/data
sudo systemctl start sportif
```

恢复后**必须用 `smoke_test.py --vcf` 验证一次解析**，而不是只看服务是否起来 ——
密钥不对时服务完全正常，只是报告全是"未检出"。

---

## 升级与回滚

```bash
# 升级
# 快照当前版本以便回滚。⚠️ 排除 assets/ 与 node_modules/：它们不随代码版本变化
# （各自 123 MB / 0.5 MB），每次都打包会让 /var/backups 迅速吃满磁盘，
# 而它们在服务器上本来就还在原地。
sudo -u sportif -H bash -lc 'cd /srv/sportif && tar czf /var/backups/sportif/release_$(date -u +%Y%m%dT%H%M%SZ).tgz --exclude=frontend/assets --exclude=frontend/node_modules backend frontend deploy'
# → 同步新代码 → 更新依赖 → 初始化（幂等）→ 重启 → 冒烟
sudo -u sportif -H bash -lc '/srv/sportif/backend/venv/bin/pip install -r /srv/sportif/backend/requirements.txt'
sudo -u sportif -H bash -lc 'set -a; . /etc/sportif/sportif.env; set +a; /srv/sportif/backend/venv/bin/python /srv/sportif/deploy/init_db.py'
sudo systemctl restart sportif
backend/venv/bin/python deploy/smoke_test.py --base https://你的域名

# 仅在动作库有变动时（在开发机跑）
./deploy/sync_assets.sh user@host:/srv/sportif --verify-url https://你的域名

# 回滚（assets/node_modules 未动，无需恢复；代码回退即可）
sudo systemctl stop sportif
sudo tar -xzf /var/backups/sportif/release_<STAMP>.tgz -C /srv/sportif
sudo systemctl start sportif
```

> 因为回滚快照不含 `assets/`，**动作库的变更要单独考虑回滚**：如果新版本同时换了 GIF，
> 回滚代码后图片仍是新的。这种耦合很少见，但发生时要手工把旧 `assets/` 同步回去
> （或从备份的 `data_*.tar` 之外单独留一份 assets 快照）。

注意 `create_all()` **不会给已存在的表加列**。若新版本加了字段（例如
`analysis_jobs.progress` / `current_step`），必须先手工 `ALTER TABLE`，否则查询直接报
`no such column`。这是当前没有 Alembic 的代价。

---

## 上线前必读：已知限制

| # | 限制 | 影响 / 应对 |
|---|------|------------|
| 1 | **没有 `running` 残留任务回收** | gunicorn 重启会杀掉分析线程，`AnalysisJob` 永远停在 `running`，前端一直轮询。当前只能人工把该行改成 `failed`。上量前应加一个启动时的 sweep。 |
| 2 | **登出不会真正吊销 token** | `app.py` 的 `token_in_blocklist_loader` 恒返回 `False`，token 只能等自然过期。 |
| 3 | **上传期会落一份明文** | `genetic_analysis_service_v2` 用 `tempfile.mkstemp()` 存明文 VCF（`finally` 里删除）。所以 `TMPDIR` 已指向 `/srv/sportif/var/tmp`（0700）并开了 `PrivateTmp=yes`；别改回共享 `/tmp`。 |
| 4 | **临床风险内容** | 规则库含 `cardiac_risk`（LMNA/KCNQ1，猝死/长 QT）并会输出"就医评估"建议。面向公众前需要免责声明与合规评估。 |
| 5 | **加密强度** | 当前是 `SHAKE256` 分块流密码（格式已版本化，`MAGIC_V1=b"SPT1"`），不是 AES-GCM。计划中要换。 |
| 6 | **无独立任务队列** | 分析靠进程内 `threading`。这也是 gunicorn 用 `workers=2 + threads=4` 且 `max_requests=0` 的原因——worker 回收会杀掉进行中的分析。 |
| 7 | **LLM 包可能没装** | `openai` 已在 `requirements.txt`，但旧 venv 里可能没有；缺失时会静默回退模板。上线后用 `pip list | grep openai` 确认。 |

## 容量规划

单文件上限 500 MB（`genetic_file_service.MAX_FILE_SIZE`）。最坏情况：

| 用户数 | `data/` 最坏占用 |
|--------|-----------------|
| 10 | ~5 GB |
| 100 | ~49 GB |
| 1000 | ~488 GB |

因此：

* 把 `backend/data/` 放在**独立卷**上，方便扩容和单独快照。
* 加磁盘使用率告警（建议 70% 预警）。
* 达到 **200 GB 左右、或需要多机/多副本时**，再迁对象存储（S3/COS）。
  迁移成本可控：`storage_base_path` 已参数化（`genetic_analysis_service_v2`），
  加密格式也做了版本化。**现在不需要提前上。**

## 故障排查

| 现象 | 原因 |
|------|------|
| 第一次注册报 `no such table: users` | 跳过了第 5 步 `init_db.py` |
| 上传 413 | nginx `client_max_body_size` 没改成 520m（或没 reload） |
| 上传到一半连接被重置 | `proxy_read_timeout` / `gunicorn timeout` 太短 |
| `database is locked` | `DB_TYPE=sqlite` 却开了多个 worker |
| 页面正常但身体地图空白 | `frontend/node_modules/@musclemap` 没部署 |
| 动作库有数据、图片全是破图 | `frontend/assets/` 没同步（**不在 git 里**）→ 跑 `deploy/sync_assets.sh` |
| 报告全是"未检出"/推定参考 | `GENETIC_FILE_KEY` 与加密时不一致（换了密钥或没设） |
| 分析一直转圈 | 任务在重启时被中断，见上表第 1 条 |
| 中文接口报 500，日志是编码错 | 文件不是 UTF-8；`database.get_database_url()` 会把 Windows 反斜杠路径转成 `/`，Linux 上无此问题 |

## 日常命令

```bash
sudo systemctl status sportif
sudo journalctl -u sportif -f
sudo systemctl reload sportif            # 优雅重载（HUP）
sudo -u sportif /srv/sportif/deploy/backup.sh
```

## 本地/CI 验证（部署前跑一遍）

```bash
cd backend && pytest -q                  # 必须从 backend/ 跑：conftest.py 会把 DB_PATH 指向临时库
cd frontend && npm test                  # node --test，无需浏览器
```

> ⚠️ 不要直接 `python test_phase1.py` 之类地跑测试脚本：那会绕过 `conftest.py`，
> 而 `test_phase1/2` 会 `db.drop_all()`。`database.get_database_url()` 已加保护会直接抛
> `RuntimeError`，但别去踩它。
