#!/usr/bin/env bash
# Sync the build inputs that git does NOT carry, then prove they arrived.
#
# WHY THIS EXISTS
#   .gitignore excludes frontend/assets/ (1324 exercise GIFs, ~123 MB) and
#   frontend/node_modules/. data/exercises.json IS tracked (16.7 MB), so a plain
#   `git clone` on the server gives you an exercise library whose data loads but
#   whose images all 404 - the page looks half-broken instead of obviously
#   broken, and nothing in the logs complains.
#
#   The frontend asks for /assets/exercises/<basename of gif_url>
#   (see frontend/exercise-dataset-client.js), which nginx serves straight from
#   frontend/assets/ , so the files must physically exist on the host.
#
# USAGE
#   ./deploy/sync_assets.sh user@host:/srv/sportif
#   ./deploy/sync_assets.sh user@host:/srv/sportif --delete
#   ./deploy/sync_assets.sh user@host:/srv/sportif --verify-url https://example.com
#
#   --delete      prune files on the host that no longer exist locally
#                 (off by default: deleting the wrong thing here is destructive)
#   --verify-url  after syncing, fetch one real GIF over HTTP to prove the
#                 running server can serve it
#
# Uses rsync when available (incremental - much faster on repeat deploys) and
# falls back to tar-over-ssh (full copy) when it is not, which is the common case
# when developing on Windows.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
LOCAL_ASSETS="$REPO_ROOT/frontend/assets"
LOCAL_MODULES="$REPO_ROOT/frontend/node_modules"
LOCAL_JSON="$REPO_ROOT/frontend/data/exercises.json"

die() { echo "ERROR: $*" >&2; exit 1; }

TARGET=""
DELETE=0
VERIFY_URL=""
while [ $# -gt 0 ]; do
  case "$1" in
    --delete)     DELETE=1; shift ;;
    --verify-url) VERIFY_URL="${2:-}"; [ -n "$VERIFY_URL" ] || die "--verify-url needs a URL"; shift 2 ;;
    -h|--help)    sed -n '2,30p' "$0"; exit 0 ;;
    -*)           die "unknown option: $1" ;;
    *)            TARGET="$1"; shift ;;
  esac
done
[ -n "$TARGET" ] || die "usage: $0 user@host:/srv/sportif [--delete] [--verify-url https://...]"
case "$TARGET" in
  *:*) SSH_DEST="${TARGET%%:*}"; REMOTE_PATH="${TARGET#*:}" ;;
  *)   die "target must look like user@host:/srv/sportif" ;;
esac
REMOTE_PATH="${REMOTE_PATH%/}"

# ── Local preflight ─────────────────────────────────────────────────────────
[ -d "$LOCAL_ASSETS/exercises" ] || die "missing $LOCAL_ASSETS/exercises"
[ -d "$LOCAL_MODULES/@musclemap" ] || die "missing $LOCAL_MODULES/@musclemap - run: cd frontend && npm ci --omit=dev"
[ -f "$LOCAL_JSON" ] || die "missing $LOCAL_JSON"

LOCAL_GIFS=$(find "$LOCAL_ASSETS/exercises" -type f -name '*.gif' | wc -l | tr -d ' ')
JSON_ENTRIES=$(grep -o '"gif_url"' "$LOCAL_JSON" | wc -l | tr -d ' ')
FIRST_GIF=$(grep -o '"gif_url"[[:space:]]*:[[:space:]]*"[^"]*"' "$LOCAL_JSON" \
            | head -1 | sed 's#.*/##; s/"$//')

echo "==> local: $LOCAL_GIFS GIFs, $JSON_ENTRIES entries in exercises.json"
[ "$LOCAL_GIFS" -gt 0 ] || die "no GIFs found locally"
if [ "$LOCAL_GIFS" != "$JSON_ENTRIES" ]; then
  # Not fatal (the dataset may legitimately list more than ships, or vice versa)
  # but it means some exercises will render a broken image - say so loudly.
  echo "    WARNING: GIF count != exercises.json entry count."
  echo "             Some exercises will show a broken image."
fi

# ── Sync ────────────────────────────────────────────────────────────────────
echo "==> ensuring remote directories exist"
ssh "$SSH_DEST" "mkdir -p '$REMOTE_PATH/frontend/assets' '$REMOTE_PATH/frontend/node_modules'"

if command -v rsync >/dev/null 2>&1; then
  echo "==> rsync frontend/assets/ (incremental)"
  RSYNC_FLAGS=(-rltz --human-readable --info=progress2)
  [ "$DELETE" = 1 ] && RSYNC_FLAGS+=(--delete)
  rsync "${RSYNC_FLAGS[@]}" "$LOCAL_ASSETS/" "$SSH_DEST:$REMOTE_PATH/frontend/assets/"
  echo "==> rsync frontend/node_modules/ (only @musclemap is needed at runtime)"
  rsync "${RSYNC_FLAGS[@]}" "$LOCAL_MODULES/" "$SSH_DEST:$REMOTE_PATH/frontend/node_modules/"
else
  echo "==> rsync not found: falling back to tar over ssh (full copy, no --delete)"
  [ "$DELETE" = 1 ] && echo "    note: --delete is ignored in this mode"
  tar -C "$LOCAL_ASSETS" -czf - . \
    | ssh "$SSH_DEST" "tar -C '$REMOTE_PATH/frontend/assets' -xzf -"
  tar -C "$LOCAL_MODULES" -czf - . \
    | ssh "$SSH_DEST" "tar -C '$REMOTE_PATH/frontend/node_modules' -xzf -"
fi

# ── Verify on the host ──────────────────────────────────────────────────────
echo "==> verifying on $SSH_DEST"
REMOTE_GIFS=$(ssh "$SSH_DEST" "find '$REMOTE_PATH/frontend/assets/exercises' -type f -name '*.gif' | wc -l" | tr -d ' ')
echo "    GIFs on host: $REMOTE_GIFS (local: $LOCAL_GIFS)"

FAILED=0
[ "$REMOTE_GIFS" = "$LOCAL_GIFS" ] || { echo "    ERROR: GIF count mismatch"; FAILED=1; }

for f in \
  "$REMOTE_PATH/frontend/assets/exercises/$FIRST_GIF" \
  "$REMOTE_PATH/frontend/node_modules/@musclemap/core/dist/heat-colors.js" \
  "$REMOTE_PATH/frontend/node_modules/@musclemap/assets/dist/male-front.js" \
  "$REMOTE_PATH/frontend/node_modules/@musclemap/assets/bodies/male-front.webp" \
  "$REMOTE_PATH/frontend/data/exercises.json"
do
  if ssh "$SSH_DEST" "test -f '$f'"; then
    echo "    ok   ${f#"$REMOTE_PATH"/}"
  else
    echo "    MISSING  ${f#"$REMOTE_PATH"/}"; FAILED=1
  fi
done

# ── Optional end-to-end check over HTTP ─────────────────────────────────────
if [ -n "$VERIFY_URL" ] && [ -n "$FIRST_GIF" ]; then
  url="${VERIFY_URL%/}/assets/exercises/$FIRST_GIF"
  echo "==> HTTP check: $url"
  code=$(curl -s -o /dev/null -w '%{http_code}' "$url" || echo "000")
  if [ "$code" = "200" ]; then
    echo "    ok   HTTP 200"
  else
    echo "    ERROR: HTTP $code (nginx alias for /assets/ may be wrong)"; FAILED=1
  fi
fi

[ "$FAILED" = 0 ] || die "asset sync verification failed"
echo "==> done"
