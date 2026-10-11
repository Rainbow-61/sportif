#!/usr/bin/env bash
# Sportif backup - database + encrypted VCF store.
#
#   sudo -u sportif /srv/sportif/deploy/backup.sh
#
# Schedule it (as root):
#   sudo install -d /etc/systemd/system
#   # deploy/sportif-backup.{service,timer} or a plain cron entry:
#   15 3 * * *  sportif  /srv/sportif/deploy/backup.sh >> /var/log/sportif-backup.log 2>&1
#
# ⚠️  A backup of data/ is WORTHLESS on its own: it holds ciphertext encrypted
#     with GENETIC_FILE_KEY. Back that key up separately (secret manager plus an
#     offline copy) and actually rehearse a restore before you need one.

set -euo pipefail

# Pull DB_* / GENETIC_FILE_KEY etc. from the app's environment file when present.
if [ -r /etc/sportif/sportif.env ]; then
  set -a
  # shellcheck disable=SC1091
  . /etc/sportif/sportif.env
  set +a
fi

APP_DIR="${APP_DIR:-/srv/sportif}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/sportif}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR"
echo "==> backing up to $BACKUP_DIR (stamp $STAMP)"

# ── 1. Database ─────────────────────────────────────────────────────────────
if [ "${DB_TYPE:-postgresql}" = "postgresql" ]; then
  : "${DB_NAME:?DB_NAME is required}"
  : "${DB_USER:?DB_USER is required}"
  # Custom-format dump: portable across Postgres versions and safe to take while
  # the app is running.
  PGPASSWORD="${DB_PASSWORD:-}" pg_dump \
    -h "${DB_HOST:-127.0.0.1}" -p "${DB_PORT:-5432}" \
    -U "$DB_USER" -d "$DB_NAME" -Fc \
    -f "$BACKUP_DIR/db_$STAMP.dump"
  DB_FILES=("db_$STAMP.dump")
else
  # SQLite: use the online-backup API. Copying the file directly can capture a
  # torn database while a background analysis is writing.
  sqlite3 "$APP_DIR/backend/instance/sportif.db" ".backup '$BACKUP_DIR/db_$STAMP.sqlite'"
  DB_FILES=("db_$STAMP.sqlite")
fi

# ── 2. Encrypted VCF store ──────────────────────────────────────────────────
# Already ciphertext and already gzip'd, so no compression pass (it would only
# burn CPU). Use --one-file-system so a stray mount cannot pull in the world.
tar --one-file-system -cf "$BACKUP_DIR/data_$STAMP.tar" -C "$APP_DIR/backend" data

# ── 3. Manifest ─────────────────────────────────────────────────────────────
(
  cd "$BACKUP_DIR"
  sha256sum "${DB_FILES[@]}" "data_$STAMP.tar" > "MANIFEST_$STAMP.txt"
)
echo "==> wrote MANIFEST_$STAMP.txt"

# ── 4. Retention ────────────────────────────────────────────────────────────
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'db_*'       -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'data_*'     -mtime "+$KEEP_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'MANIFEST_*' -mtime "+$KEEP_DAYS" -delete

echo "==> done"
echo "    verify : cd $BACKUP_DIR && sha256sum -c MANIFEST_$STAMP.txt"
echo "    restore: see DEPLOY.md -> 备份与恢复"
echo "    REMINDER: GENETIC_FILE_KEY is NOT in this backup - keep it safe elsewhere."
