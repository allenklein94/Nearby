#!/bin/bash
# Unencrypted-backup guard (owner, 2026-12-12). Finds what a production backup run leaves unencrypted and removes it
# once no run is using it. Found after the 2026-11-25 dry run: a codespace restart kills a backup outright, so its
# `trap ... EXIT` cleanup never runs, and nothing shredded the plaintext dump after encryption (it was done by hand).
#
#   bash scripts/backup/plaintext-guard.sh check          # list leftovers; exit 1 if any (no change)
#   bash scripts/backup/plaintext-guard.sh sweep          # shred leftovers not held by a live run
#   bash scripts/backup/plaintext-guard.sh lock|unlock    # used by the backup scripts around a run
#   bash scripts/backup/plaintext-guard.sh ram            # mount (if needed) + prove the RAM-only work folder; prints its path
#
# RAM-only (owner, 2026-12-12 evening: "an unencrypted production backup never touches persistent disk"): every backup
# script keeps ALL plaintext (dump, fingerprints, logs, Storage files, temporary secrets, passphrase, encryption scratch,
# the restored copy's data directory) in BACKUP_RAM (default /run/nearby-backup), a tmpfs mounted here. A restart or a
# killed run therefore leaves nothing on disk: the memory is gone. `ram` refuses (exit 4) when the folder is not a tmpfs,
# not owned by this user / mode 700, or when swap is on (tmpfs pages could then be written to a swap disk).
# Only ciphertext and non-personal records reach $OUT: *.tar.gpg, checksums, verified-/encrypted- records.
#
# Leftovers = an unencrypted dump (*.dump), a downloaded Storage folder (storage-<ts>/), temporary secret files
# (mktemp's .env.XXXXXX .url.XXXXXX .tok.XXXXXX .key.XXXXXX, .role, .passphrase), encryption scratch (.stage.* .check.* .inner.sha256), and a running
# restored copy (container nearby-restore*). Held = the lock file names a process that is still alive. A plaintext item
# is also kept while younger than GRACE_MIN (default 360 min) so the hand-run steps of one backup (dump -> verify ->
# Storage -> encrypt) can follow each other; after that, with no live run, it is shredded.
# Never touches: encrypted archives (*.tar.gpg), checksum files, verified-/encrypted- records, logs.
set -uo pipefail
OUT=${OUT:-/workspaces/.nearby-verify/backups}
RAM=${BACKUP_RAM:-/run/nearby-backup}
ROOTS=${GUARD_ROOTS:-"$OUT /workspaces/.nearby-verify/catchup $RAM"}
GRACE_MIN=${GRACE_MIN:-360}
LOCK="$OUT/.backup.lock"
cmd=${1:-check}

live_run() { [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; }

leftovers() {  # prints one path per line (files, folders, or container:<name>)
  for r in $ROOTS; do
    [ -d "$r" ] || continue
    find "$r" -maxdepth 3 \( -type f \( -name '*.dump' -o -name '.env.??????' -o -name '.url.??????' -o -name '.tok.??????' -o -name '.key.??????' \
      -o -name '.role' -o -name '.passphrase' -o -name '.inner.sha256' \) -o -type d \( -name 'storage-20*' -o -name '.stage.*' \
      -o -name '.check.*' -o -name 'run-20*' \) \) -print 2>/dev/null
  done | sort -u
  [ -n "${GUARD_NO_DOCKER:-}" ] && return 0   # tests only
  docker ps -a --format '{{.Names}}' 2>/dev/null | grep -E '^nearby-restore' | sed 's/^/container:/'
}

young() {  # true when the item changed less than GRACE_MIN minutes ago
  case $1 in container:*) local c=${1#container:}; local t; t=$(docker inspect -f '{{.Created}}' "$c" 2>/dev/null) || return 1
    [ $(( $(date +%s) - $(date -d "$t" +%s) )) -lt $(( GRACE_MIN * 60 )) ];;
  *) [ -n "$(find "$1" -maxdepth 0 -mmin -"$GRACE_MIN" 2>/dev/null)" ];; esac
}

remove() {
  case $1 in
    container:*) docker rm -f "${1#container:}" >/dev/null 2>&1;;
    *) if [ -d "$1" ]; then find "$1" -type f -exec shred -u -n 1 -z {} + 2>/dev/null; rm -rf "$1"
       else shred -u -n 1 -z "$1" 2>/dev/null || rm -f "$1"; fi;;
  esac
}

ram_ok() {  # the folder is a tmpfs mount point of its own, ours, mode 700, and nothing can page it to disk
  [ -d "$RAM" ] || return 1
  [ "$(findmnt -n -o FSTYPE --mountpoint "$RAM" 2>/dev/null)" = tmpfs ] || return 1
  [ "$(stat -c '%u %a' "$RAM")" = "$(id -u) 700" ] || return 1
  local swap=${GUARD_SWAP_LIST-$(swapon --noheadings 2>/dev/null)}; [ -z "$swap" ] || return 2
}

case $cmd in
  ram) ram_ok; rc=$?
       if [ $rc = 2 ]; then echo "plaintext-guard: swap is on: memory could be written to disk; refusing" >&2; exit 4; fi
       if [ $rc != 0 ] && [ -z "${GUARD_NO_MOUNT:-}" ]; then
         sudo -n mkdir -p "$RAM" && sudo -n mount -t tmpfs -o "size=${RAM_SIZE:-3g},mode=700,uid=$(id -u),gid=$(id -g),nosuid,nodev" tmpfs "$RAM" \
           || { echo "plaintext-guard: could not mount a tmpfs at $RAM" >&2; exit 4; }
         ram_ok || { echo "plaintext-guard: $RAM is not a private tmpfs after mounting; refusing" >&2; exit 4; }
       elif [ $rc != 0 ]; then echo "plaintext-guard: $RAM is not a private tmpfs; refusing" >&2; exit 4; fi
       echo "$RAM";;
  lock) umask 077; mkdir -p "$OUT"; if live_run; then echo "another backup run is active (pid $(cat "$LOCK"))"; exit 3; fi
        echo "${2:-$PPID}" > "$LOCK";;
  unlock) rm -f "$LOCK";;
  check) items=$(leftovers); [ -z "$items" ] && { echo "plaintext-guard: none"; exit 0; }
         echo "$items" | sed 's/^/plaintext-guard: /'; exit 1;;
  sweep) if live_run; then echo "plaintext-guard: backup run active (pid $(cat "$LOCK")): nothing removed"; exit 0; fi
         rm -f "$LOCK"; n=0; kept=0
         while IFS= read -r it; do [ -z "$it" ] && continue
           if young "$it"; then kept=$((kept+1)); echo "plaintext-guard: kept (younger than ${GRACE_MIN} min): $it"
           else remove "$it"; n=$((n+1)); echo "plaintext-guard: removed $it"; fi
         done <<< "$(leftovers)"
         echo "plaintext-guard: removed $n, kept $kept";;
  *) echo "usage: $0 check|sweep|lock|unlock|ram"; exit 2;;
esac
