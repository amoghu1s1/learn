#!/usr/bin/env bash
set -euo pipefail

RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-rclone:gdrive:Backups/learn-repo}"
RESTIC_PASSWORD_FILE="${RESTIC_PASSWORD_FILE:-$HOME/.config/learn-backup/restic-password}"
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE

if [[ $# -ne 1 ]]; then
  echo "Usage: $0 <target-dir>" >&2
  exit 2
fi
TARGET="$1"
SNAPSHOT="${RESTIC_SNAPSHOT:-latest}"

for tool in restic; do
  command -v "$tool" >/dev/null 2>&1 || { echo "restore-backup: missing tool: $tool" >&2; exit 1; }
done
[[ -f "$RESTIC_PASSWORD_FILE" ]] || { echo "restore-backup: password file not found: $RESTIC_PASSWORD_FILE" >&2; exit 1; }

mkdir -p "$TARGET"
restic restore "$SNAPSHOT" --target "$TARGET"

# auth.json holds credentials: restore it locked down.
if [[ -f "$TARGET/auth.json" ]]; then
  chmod 600 "$TARGET/auth.json"
fi
echo "Restored snapshot '$SNAPSHOT' to $TARGET"
