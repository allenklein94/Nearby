#!/bin/bash
# Workspace cleanup + disk preflight for long local verification runs (2026-11-29). LOCAL ONLY; never touches production.
# Usage: bash scripts/dev/workspace-cleanup.sh [check|clean] [min_free_gb]
#   check: exit 1 when /workspaces (which also holds /var/lib/docker) has less than min_free_gb (default 5) free.
#   clean: removes only things that can be recreated: worktrees under /workspaces/.nearby-verify whose status is clean and
#          whose branch has nothing unpushed (the branch itself stays), node_modules copied into log folders, left-over
#          deno node_modules under supabase/functions (they made edge-function guards see a function called "node_modules"),
#          /tmp export folders, exited nearby-* containers with their anonymous volumes, dangling volumes. Then runs check.
# Keeps: worktrees with uncommitted or unpushed work, every log/evidence file, backups, docker images (replays need them).
#   deep: clean, plus (2026-11-29, the recurring "disk full mid-run" interruptions) things that are recreatable but larger:
#          detached scratch worktrees (trimmed replays, mutation checks) untouched for 24 h whose commit is on origin: their
#          local edits are saved first as $V/removed-worktrees/<name>-<date>.patch (+ status), then the worktree goes;
#          the npm download cache; stopped nearby-* containers of any state except KEEP_CONTAINER; dangling images.
#          Never: a running container, a worktree touched in 24 h, a commit that exists only locally, an image in use.
set -u
MODE=${1:-check}; MIN=${2:-5}; V=/workspaces/.nearby-verify; REPO=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
free_gb() { df -BG --output=avail /workspaces | tail -1 | tr -dc 0-9; }
if [ "$MODE" = clean ] || [ "$MODE" = deep ]; then
  bash "$REPO/scripts/backup/plaintext-guard.sh" sweep  # 2026-12-12: unencrypted backup leftovers (killed runs)
  rm -rf "$REPO/supabase/functions/node_modules"
  for w in "$V"/wt*; do [ -d "$w" ] || continue
    [ -z "$(git -C "$w" status --porcelain 2>/dev/null)" ] || continue
    b=$(git -C "$w" rev-parse --abbrev-ref HEAD 2>/dev/null) || continue
    if [ "$b" != HEAD ]; then a=$(git -C "$w" rev-list --count "origin/$b..$b" 2>/dev/null) || continue; [ "$a" = 0 ] || continue; fi
    case "$w" in "$REPO") continue;; esac
    git -C "$REPO" worktree remove --force "$w" && echo "removed worktree $w ($b)"
  done; git -C "$REPO" worktree prune
  find "$V" -maxdepth 3 -type d -name node_modules -path "$V/v*" -prune -exec rm -rf {} + 2>/dev/null
  rm -rf /tmp/p1-ios /tmp/p1-web /tmp/p2-ios /tmp/p2-web /tmp/metro-* 2>/dev/null
  for c in $(docker ps -a --filter status=exited --filter name=nearby- --format '{{.Names}}' 2>/dev/null); do
    case "$c" in "${KEEP_CONTAINER:-}") continue;; esac; docker rm -v "$c" >/dev/null && echo "removed container $c"; done
  docker volume prune -f >/dev/null 2>&1
fi
if [ "$MODE" = deep ]; then
  mkdir -p "$V/removed-worktrees"
  for w in "$V"/wt* "$V"/*/wt* "$V"/*/*.wt "$V"/*/*-wt; do [ -d "$w" ] && [ -e "$w/.git" ] || continue
    case "$w" in "$REPO") continue;; esac
    [ "$(git -C "$w" rev-parse --abbrev-ref HEAD 2>/dev/null)" = HEAD ] || continue          # detached only
    [ -n "$(git -C "$REPO" branch -r --contains "$(git -C "$w" rev-parse HEAD)" 2>/dev/null | head -1)" ] || continue
    [ -z "$(find "$w" -path "$w/node_modules" -prune -o -newermt '-24 hours' -print -quit 2>/dev/null)" ] || continue
    n=$(basename "$w")-$(date -u +%Y%m%dT%H%M); git -C "$w" diff HEAD > "$V/removed-worktrees/$n.patch" 2>/dev/null
    { git -C "$w" rev-parse HEAD; git -C "$w" status --porcelain; } > "$V/removed-worktrees/$n.status"
    git -C "$REPO" worktree remove --force "$w" && echo "removed scratch worktree $w (edits saved: removed-worktrees/$n.patch)"
  done; git -C "$REPO" worktree prune
  npm cache clean --force >/dev/null 2>&1 && echo "cleared npm cache"
  for c in $(docker ps -a --filter name=nearby- --format '{{.Names}} {{.State}}' 2>/dev/null | awk '$2 != "running" {print $1}'); do
    case "$c" in "${KEEP_CONTAINER:-}") continue;; esac; docker rm -v "$c" >/dev/null && echo "removed container $c"; done
  docker image prune -f >/dev/null 2>&1
fi
f=$(free_gb); echo "free on /workspaces: ${f} GB (need ${MIN})"; [ "$f" -ge "$MIN" ]
