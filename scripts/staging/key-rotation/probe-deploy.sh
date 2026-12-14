#!/bin/bash
# Deploy (or delete) the key-env-probe diagnostic on STAGING only (secret key rotation rehearsal, 2026-12-14).
#   bash scripts/staging/key-rotation/probe-deploy.sh deploy|delete
# Uses the staging token for this one command (scripts/lib/with-token.js); refuses anything but the staging ref.
set -euo pipefail
REF=hxsioiiulubavhogzipo
[ "$REF" != enmosvippabmuqslzrox ] || exit 1
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
case "${1:-}" in
  deploy)
    mkdir -p "$WORK/supabase/functions/key-env-probe"
    cp "$ROOT/scripts/staging/key-rotation/key-env-probe/index.ts" "$WORK/supabase/functions/key-env-probe/"
    : > "$WORK/supabase/config.toml"; printf 'project_id = "key-rotation-probe"\n' > "$WORK/supabase/config.toml"
    cd "$WORK"
    node "$ROOT/scripts/lib/with-token.js" staging -- npx --yes supabase functions deploy key-env-probe \
      --project-ref "$REF" --use-api --no-verify-jwt --yes --workdir "$WORK" ;;
  delete)
    node "$ROOT/scripts/lib/with-token.js" staging -- npx --yes supabase functions delete key-env-probe --project-ref "$REF" --yes ;;
  *) echo "usage: probe-deploy.sh deploy|delete"; exit 1 ;;
esac
