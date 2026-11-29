# Edge function rollback sources: live bundle vs repository (audit 2026-11-29, read-only)

Why: the 0349 packet named 806d524ef as moderate-photo's rollback; that commit's file is EMPTY, and so is report-presence's.
Method: every live function's bundle downloaded (Management API `functions/<slug>/body`, 34 functions); for each commit that
touched `supabase/functions/<slug>/index.ts` (all branches), the share of its distinct source lines (> 20 chars) found in
the bundle. Bundles hold transpiled, type-stripped JavaScript, so a few lines with type annotations, apostrophes or line
wraps never match literally (sampled: formatting only). Key use cross-checked (new `SUPABASE_SECRET_KEYS` helper vs the
legacy `SUPABASE_SERVICE_ROLE_KEY`). Saved bundles (last-resort rollback, byte copies of what is live today):
`/workspaces/.nearby-verify/backups/edge-bundles-20261129/` (+ `bundle-sha256.txt`).

## Functions with a scheduled redeploy
| Function | Live | Live source = rollback | Evidence | Note |
|---|---|---|---|---|
| moderate-photo | v18 (2026-11-29) | main 64c8e492 / b08e657bb (deployed today) | 158/158 | previous v17 = 50a125455 (118/118); saved v17 bundle f7b3e2e4 |
| report-presence | v13 (2026-10-28) | **582c727ee** (+ its `_shared/`) | 83/83, the only full match | 806d524ef file EMPTY; saved bundle unchanged since 2026-11-25 (327646ab) |
| delete-account | v9 (2026-07-25) | 50a125455 | 54/54 | HELD; one empty commit in history (806d524ef) |
| send-push | v28 (2026-10-28) | 582c727ee | 246/246 | one empty commit in history |
| business-email | v3 (2026-10-28) | 582c727ee | 58/58 | |
| resweep-business-content | v4 (2026-10-28) | 582c727ee | 102/102 | |
| screen-business-content | v47 (2026-10-28) | 582c727ee | 756/769, rest formatting | the 2026-11-25 note "no source commit" is superseded; saved bundle unchanged (e12d319c) |
| create-sponsored-checkout | v4 | 582c727ee | 97/104, formatting | |
| rewrite-offer-plain-language | v3 | 582c727ee | 123/131, formatting | |
| business-stripe-connect-onboarding | v4 | 582c727ee | 79/81, the 2 = apostrophe strings | |
| submit-business-application | v12 | 582c727ee | 169/174, formatting | |
| review-login | v7 (2026-08-01) | **no exact commit**: saved live bundle | 30/36 | repo (582c727ee) reads REVIEWER_EMAIL by design; live has the address inline + the legacy key. Roll back with the saved bundle, or the repo file only once REVIEWER_EMAIL is set |
| screen-user-content | not live | delete the function | | new at 0373 |

Rule for every 582c727ee rollback: deploy that commit's `index.ts` WITH that commit's `_shared/` (its key helper still has the
legacy fallback, as live); main's `_shared/` has no fallback and would not reproduce what is live.

## Not scheduled (recorded for completeness)
Oct 28 deploys = 582c727ee: admin-sponsored-refund, ai-concierge, business-ai-assistant, business-onboarding-assistant,
cancel-sponsored-placement, create-business-payment-intent, read-offer-creative, sponsored-stripe-webhook,
stripe-connect-webhook. Not redeployed since July/August (live reads the legacy key name; repo = verbatim recovery, no exact
commit; rollback = saved bundle): export-data, generate-courage-message, generate-icebreaker, generate-introduction,
generate-strengths, get-online-status, moderate-chat-image, moderate-text, rehearsal-chat, revenuecat-webhook,
setup-review-account, translate-message. create-assistant v28 (2026-09-27) = 6f03f0e92 (165/166). No function's live
source is an empty file.
