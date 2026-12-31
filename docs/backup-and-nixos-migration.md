# Backup & NixOS Migration Guide

## How the backup works

`scripts/backup/learn-backup.sh` runs every **2 days** via a `systemd --user`
timer and uploads an **encrypted, incremental, chunk-deduplicated** snapshot to
Google Drive:

- Repository: `rclone:gdrive:Backups/learn-repo` (restic over rclone)
- Tag/host: `--tag learn --host learn`
- Retention: keep last 15, weekly 8, monthly 6 (`restic forget --prune`)

Each run:

1. Takes a hot, WAL-safe SQLite snapshot of the root DB
   (`~/.local/share/learn/learnharness.db` — or `$LH_DATA_DIR`) **and every**
   `profiles/*/learnharness.db`, via `sqlite3 "file:<db>?mode=ro" ".backup …"`.
2. Runs `PRAGMA integrity_check;` on every staged DB — **aborts before upload
   if any DB does not return `ok`**.
3. Copies `profiles.json`, `auth.json` (encrypted inside restic), and all
   `attachments/` dirs (root + `profiles/*/attachments/`), excluding
   `*-wal` / `*-shm` sidecars.
4. Runs `restic backup .` from a private staging dir, so snapshot paths are
   clean and relative (`learnharness.db`, `profiles/…`, `attachments/…`,
   `auth.json`, `profiles.json`) — portable across usernames and to NixOS.
5. Prunes per the retention policy above.

A `flock` guard prevents overlapping runs. Config is via env vars with clean
defaults: `LH_DATA_DIR`, `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE`.

## The password — read this

The restic repository password lives at:

```
~/.config/learn-backup/restic-password   (mode 0600, dir mode 0700)
```

It is **outside the git repo** and is never printed, logged, or committed.

> **Save a copy in your password manager now.** Without it (and without the
> rclone credentials) the encrypted backups on Google Drive cannot be
> restored. `install-backup.sh` generates it once (32 random bytes) and
> **never overwrites** an existing file.

## Install

```sh
# Arch / Omarchy
sudo pacman -S restic rclone sqlite flock

# NixOS: see Home Manager snippets below

scripts/backup/install-backup.sh
```

The installer verifies `restic`, `rclone`, `sqlite3`, `flock`; creates
`~/.config/learn-backup/` (0700) + password file (0600, only if absent);
symlinks `~/.local/bin/learn-backup` → `scripts/backup/learn-backup.sh`;
writes `~/.config/systemd/user/learn-backup.{service,timer}`; and runs
`systemctl --user daemon-reload && systemctl --user enable --now learn-backup.timer`.

Timer: `OnBootSec=5min`, `OnUnitActiveSec=48h`, `Persistent=true` — every
2 days, and it catches up on next boot if the machine was off. The service is
`Type=oneshot`, `Nice=10`, `IOSchedulingClass=idle`.

## Manual backup / inspect / restore

```sh
~/.local/bin/learn-backup                       # manual backup now

export RESTIC_PASSWORD_FILE=~/.config/learn-backup/restic-password
restic -r rclone:gdrive:Backups/learn-repo snapshots
restic -r rclone:gdrive:Backups/learn-repo check

# Restore latest into a clean target dir (auth.json comes back chmod 600):
scripts/backup/restore-backup.sh /path/to/restored-learn
# or
scripts/backup/install-backup.sh --restore /path/to/restored-learn
# or, after install:
~/.local/bin/learn-restore /path/to/restored-learn
```

Set `RESTIC_SNAPSHOT=<id>` to restore a specific snapshot instead of `latest`.
After restoring, point `LH_DATA_DIR` at the target (or move its contents into
`~/.local/share/learn/`) and restart `learn.service`.

## NixOS Home Manager snippets

```nix
{ pkgs, ... }:
{
  home.packages = with pkgs; [ restic rclone sqlite util-linux ];

  # Learn app service
  systemd.user.services.learn = {
    Unit.Description = "Learn — Personal Learning OS (Vite + Hono + SQLite)";
    Service = {
      Type = "simple";
      WorkingDirectory = "%h/learnharness-strip"; # adjust to your clone path
      Environment = [
        "NODE_ENV=production"
        "HOST=127.0.0.1"
        "PORT=3042"
        "LH_DATA_DIR=%h/.local/share/learn"
        "LH_AUTH_FILE=%h/.local/share/learn/auth.json"
        "PATH=${pkgs.nodejs}/bin:%h/.local/bin:/usr/local/bin:/usr/bin:/bin"
      ];
      ExecStart = "${pkgs.nodejs}/bin/node %h/learnharness-strip/node_modules/.bin/tsx %h/learnharness-strip/src/server/http/entry.ts";
      Restart = "on-failure";
      RestartSec = 2;
    };
    Install.WantedBy = [ "default.target" ];
  };

  # Encrypted 2-day backup to Google Drive (restic via rclone)
  systemd.user.services.learn-backup = {
    Unit = {
      Description = "Learn encrypted backup (restic to Google Drive via rclone)";
      After = [ "network-online.target" ];
      Wants = [ "network-online.target" ];
    };
    Service = {
      Type = "oneshot";
      ExecStart = "%h/.local/bin/learn-backup";
      Nice = 10;
      IOSchedulingClass = "idle";
    };
  };

  systemd.user.timers.learn-backup = {
    Unit.Description = "Run Learn backup every 2 days";
    Timer = {
      OnBootSec = "5min";
      OnUnitActiveSec = "48h";
      Persistent = true;
      Unit = "learn-backup.service";
    };
    Install.WantedBy = [ "timers.target" ];
  };
}
```

Notes: `~/.local/bin/learn-backup` still comes from running
`install-backup.sh` (or symlink it yourself into your Home Manager
`home.file`). The password file and `~/.config/rclone/rclone.conf` are
**not** managed by Nix — copy them over manually over SSH/scp, with modes
`0600`, and put the restic password in your password manager.

## Full NixOS migration checklist

Back up / restore **all** of these, not just Learn:

- [ ] `~/.local/share/learn/` — root DB, `profiles/*/`, `profiles.json`,
      `auth.json`, `attachments/` (covered by the restic snapshots above;
      restoring gives clean relative paths)
- [ ] `~/.config/learn-backup/restic-password` — copy **and** save in a
      password manager; verify `stat -c %a` = `600`
- [ ] `~/.config/rclone/rclone.conf` — `gdrive:` remote (mode `600`)
- [ ] Learn repo clone (source) + `node_modules` rebuild (`npm ci`) on NixOS
- [ ] `~/.config/systemd/user/learn.service` (or the Home Manager snippet
      above) and the `learn-backup.{service,timer}` units
- [ ] Helium browser profile: `~/.config/net.imput.helium/` (bookmarks,
      history, logins — treat as sensitive)
- [ ] `~/Downloads/ModernC.pdf` (and anything else in `~/Downloads` you gear
      up for study)
- [ ] Shell/editor/dotfiles (`~/.config/` generally), SSH keys (`~/.ssh/`),
      GPG keys if any — copy over a trusted channel, never via the repo
- [ ] Verify on NixOS: `restic snapshots`, `restic check`, a test restore to
      a scratch dir, `systemctl --user list-timers learn-backup.timer`,
      then trigger one manual backup and confirm a new snapshot lands.
