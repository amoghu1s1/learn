#!/usr/bin/env bash
set -euo pipefail

LEARN_DATA_DIR="${LH_DATA_DIR:-$HOME/.local/share/learn}"
RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-rclone:gdrive:Backups/learn-repo}"
RESTIC_PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-$HOME/.config/learn-backup/restic-password}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE

# flock guard: skip if another backup is already running.
LOCK_FILE="${XDG_RUNTIME_DIR:-/tmp}/learn-backup.lock"
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "learn-backup: another instance is running; skipping." >&2
  exit 0
fi

for tool in restic sqlite3 flock; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "learn-backup: missing required tool: $tool" >&2
    echo "  Arch/Omarchy: sudo pacman -S restic rclone sqlite flock" >&2
    echo "  NixOS: add pkgs.restic pkgs.rclone pkgs.sqlite pkgs.util-linux to environment.systemPackages (or home.packages)" >&2
    exit 1
  fi
done

if [[ ! -f "$RESTIC_PASSWORD_FILE" ]]; then
  echo "learn-backup: restic password file not found: $RESTIC_PASSWORD_FILE" >&2
  echo "Run scripts/backup/install-backup.sh first." >&2
  exit 1
fi
if [[ ! -d "$LEARN_DATA_DIR" ]]; then
  echo "learn-backup: data dir not found: $LEARN_DATA_DIR" >&2
  exit 1
fi

STAGING="$(mktemp -d)"
chmod 700 "$STAGING"
trap 'rm -rf "$STAGING"' EXIT

# Hot WAL-safe snapshot of one DB into staging, then integrity-check it.
stage_db() {
  local src="$1" dest="$2"
  mkdir -p "$(dirname "$dest")"
  sqlite3 "file:${src}?mode=ro" ".backup ${dest}"
  local result
  result="$(sqlite3 "$dest" "PRAGMA integrity_check;")"
  if [[ "$result" != "ok" ]]; then
    echo "learn-backup: integrity_check failed for $src: $result" >&2
    exit 1
  fi
}

# Root DB (required).
if [[ -f "$LEARN_DATA_DIR/learnharness.db" ]]; then
  stage_db "$LEARN_DATA_DIR/learnharness.db" "$STAGING/learnharness.db"
fi

# Every profile DB.
shopt -s nullglob
for db in "$LEARN_DATA_DIR"/profiles/*/learnharness.db; do
  rel="${db#"$LEARN_DATA_DIR"/}"
  stage_db "$db" "$STAGING/$rel"
done
shopt -u nullglob

# Plain files (auth.json is encrypted inside restic; never logged/printed).
for f in profiles.json auth.json; do
  if [[ -f "$LEARN_DATA_DIR/$f" ]]; then
    cp -a "$LEARN_DATA_DIR/$f" "$STAGING/$f"
  fi
done

# Attachments: root + per-profile, strictly excluding *-wal/*-shm sidecars.
copy_attachments() {
  local src="$1" dest="$2"
  [[ -d "$src" ]] || return 0
  mkdir -p "$dest"
  # tar preserves everything except WAL/SHM sidecars if any ever appear.
  (cd "$src" && tar --exclude='*-wal' --exclude='*-shm' -cf - .) | (cd "$dest" && tar -xf -)
}
copy_attachments "$LEARN_DATA_DIR/attachments" "$STAGING/attachments"

shopt -s nullglob
for att in "$LEARN_DATA_DIR"/profiles/*/attachments; do
  rel="${att#"$LEARN_DATA_DIR"/}"
  copy_attachments "$att" "$STAGING/$rel"
done
shopt -u nullglob

# Double-check no sidecars slipped into staging.
if find "$STAGING" -name '*-wal' -o -name '*-shm' | grep -q .; then
  echo "learn-backup: WAL/SHM sidecar found in staging; aborting." >&2
  exit 1
fi

# Initialise repo on first run.
if ! restic cat config >/dev/null 2>&1; then
  restic init
fi

# Relative paths inside the snapshot => portable across usernames/machines.
(cd "$STAGING" && restic backup . --tag learn --host learn)

# Retention pruning.
restic forget --tag learn --keep-last 15 --keep-weekly 8 --keep-monthly 6 --prune
