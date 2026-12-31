#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# --restore <target-dir>: delegate to the companion restore script.
if [[ "${1:-}" == "--restore" ]]; then
  [[ $# -eq 2 ]] || { echo "Usage: $0 --restore <target-dir>" >&2; exit 2; }
  exec bash "$SCRIPT_DIR/restore-backup.sh" "$2"
fi

missing=0
for tool in restic rclone sqlite3 flock; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "install-backup: missing required tool: $tool" >&2
    missing=1
  fi
done
if [[ "$missing" -ne 0 ]]; then
  echo "Install hints:" >&2
  echo "  Arch/Omarchy: sudo pacman -S restic rclone sqlite flock" >&2
  echo "  NixOS: environment.systemPackages = with pkgs; [ restic rclone sqlite util-linux ];" >&2
  exit 1
fi

# Password: create ONLY if absent; never overwrite, never print it.
CONFIG_DIR="$HOME/.config/learn-backup"
mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"
PASSWORD_FILE="$CONFIG_DIR/restic-password"
if [[ ! -f "$PASSWORD_FILE" ]]; then
  # 32 random bytes, hex-encoded. Written straight to file; never echoed.
  (umask 077 && head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$PASSWORD_FILE")
  chmod 600 "$PASSWORD_FILE"
  echo "install-backup: generated new restic password at $PASSWORD_FILE"
  echo "install-backup: IMPORTANT: save a copy in your password manager now." >&2
else
  chmod 600 "$PASSWORD_FILE"
  echo "install-backup: existing password file kept ($PASSWORD_FILE)"
fi

chmod +x "$SCRIPT_DIR/learn-backup.sh" "$SCRIPT_DIR/restore-backup.sh" 2>/dev/null || true

mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user"
ln -sfn "$SCRIPT_DIR/learn-backup.sh" "$HOME/.local/bin/learn-backup"
ln -sfn "$SCRIPT_DIR/restore-backup.sh" "$HOME/.local/bin/learn-restore" 2>/dev/null || true

cat > "$HOME/.config/systemd/user/learn-backup.service" <<'EOF'
[Unit]
Description=Learn encrypted backup (restic to Google Drive via rclone)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=%h/.local/bin/learn-backup
Nice=10
IOSchedulingClass=idle
EOF

cat > "$HOME/.config/systemd/user/learn-backup.timer" <<'EOF'
[Unit]
Description=Run Learn backup every 2 days

[Timer]
OnBootSec=5min
OnUnitActiveSec=48h
Persistent=true
Unit=learn-backup.service

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now learn-backup.timer

echo "install-backup: installed ~/.local/bin/learn-backup and learn-backup.timer (every 48h)."
echo "Manual backup:  ~/.local/bin/learn-backup"
echo "Restore:        ~/.local/bin/learn-restore <target-dir>   (or: $0 --restore <target-dir>)"
