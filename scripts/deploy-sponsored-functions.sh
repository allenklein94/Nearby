#!/usr/bin/env bash
# Deploys the two sponsored-placement edge functions (inert without Stripe secrets). Run from the repo root.
set -euo pipefail
# production WINDOW token only (deploys functions); the owner creates it for the approved deploy window
SUPABASE_ACCESS_TOKEN="$(node scripts/lib/supabaseTokens.js prod-write < /dev/null | cat)" || exit 1
[ -n "$SUPABASE_ACCESS_TOKEN" ] || { echo "no production window token: nothing deployed"; exit 1; }
export SUPABASE_ACCESS_TOKEN
REF=enmosvippabmuqslzrox
npx --yes supabase functions deploy create-sponsored-checkout --project-ref "$REF"
npx --yes supabase functions deploy sponsored-stripe-webhook --project-ref "$REF"
npx --yes supabase functions deploy admin-sponsored-refund --project-ref "$REF"
npx --yes supabase functions deploy cancel-sponsored-placement --project-ref "$REF"
