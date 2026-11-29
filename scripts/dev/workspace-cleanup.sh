#!/bin/bash
# Workspace cleanup + disk preflight for long local verification runs (2026-11-29). LOCAL ONLY; never touches production.
# Usage: bash scripts/dev/workspace-cleanup.sh [check|clean] [min_free_gb]
#   check: exit 1 when /workspaces (which also holds /var/lib/docker) has less than min_free_gb (default 5) free.
#   clean: removes only things that can be recreated: worktrees under /workspaces/.nearby-verify whose status is clean and
#          whose branch has nothing unpushed (the branch itself stays), node_modules copied into log folders, left-over
#          deno node_modules under supabase/functions (they made edge-function guards see a function called "node_modules"),
#          /tmp export folders, exited nearby-* containers with their anonymous volumes, dangling volumes. Then runs check.
# Keeps: worktrees with uncommitted or unpushed work, every log/evidence file, backups, docker images (replays need them).
set -u
MODE=${1:-check}; MIN=${2:-5}; V=/workspaces/.nearby-verify; REPO=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
free_gb() { df -BG --output=avail /workspaces | tail -1 | tr -dc 0-9; }
if [ "$MODE" = clean ]; then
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
f=$(free_gb); echo "free on /workspaces: ${f} GB (need ${MIN})"; [ "$f" -ge "$MIN" ]
