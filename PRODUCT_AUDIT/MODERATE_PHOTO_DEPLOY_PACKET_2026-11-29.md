# moderate-photo redeploy packet (with 0349), 2026-11-29

**DEPLOYED 2026-11-29 01:19:12 UTC (v18), owner approved; results at the end.** Originally: not approved, not deployed. Deploys only AFTER 0349 is live (the new code calls 0349's `photo_screening_target` and
`record_photo_screening`; deployed before 0349 every screening answers 404 and no photo is ever approved).

## Live today (read via Management API, 2026-11-29)
- moderate-photo **v17**, ACTIVE, verify_jwt **true**, updated 2026-08-01 02:54 UTC, ezbr_sha256 `92f9a289…81ca3`.
- Live bundle downloaded: sha256 `f7b3e2e4…f46b` = byte-identical to the copy saved 2026-11-25
  (`/workspaces/.nearby-verify/catchup/edge-rollback/moderate-photo.live.eszip`; today's copy in `v513/live-body/`).
- Its source = commit **50a125455** (`supabase/functions/moderate-photo/index.ts`, recovered verbatim 2026-10-17): all 118
  distinct source lines are in the live bundle. CORRECTION: earlier packets named 806d524ef; that commit's file is EMPTY
  (sha256 e3b0…b855), so it can never be the rollback.
- v17 writes `photo_verified` directly (service role) and reads `SUPABASE_SERVICE_ROLE_KEY`; confirmed working after the
  2026-10-28 key revocation (DB lookup reached).

## What would be deployed
- Source: main **64c8e492** (= this branch; files identical): `moderate-photo/index.ts` sha256 `a5dfb3e21b8c2c68…`,
  `_shared/supabaseKeys.ts` `4e6ce3327434c599…`, `_shared/perceptualHash.js` `edb92ce1b0428f4b…`,
  `_shared/appVersion.ts` `08bbf9f4530e868d…` (last change b08e657bb).
- Command: `npx supabase functions deploy moderate-photo --project-ref enmosvippabmuqslzrox --use-api` from a clean
  checkout of that commit (verify_jwt stays true: no config.toml, CLI default; checked after).
- What changes:
  1. Reads the exact file + storage object id BEFORE downloading (`photo_screening_target`) and records the verdict only for
     that object (`record_photo_screening`, refuses a stale verdict): needed for 0349's visibility rule.
  2. SHA-256 + perceptual hashes: their RPCs don't exist until 0357/0368, so the calls answer PGRST202 and are skipped
     silently (nothing stored before the Privacy sentence). The JPEG decode still runs (bounded 40 MP / 256 MB; the app
     uploads downscaled JPEGs).
  3. Minimum-version probe (0434): `app_version_ok` doesn't exist yet -> 404 -> fails open (one extra REST call, 1 probe
     timeout at worst).
  4. Keys via `SUPABASE_SECRET_KEYS` (present on prod, key "default"), no legacy fallback: first live use of that helper in
     this function.
  Rekognition checks, thresholds, fail-closed age check and the automatic report rows are unchanged.

## Checks done now (2026-11-29)
- `deno check` (Deno 2.1.4, `--node-modules-dir=none`): clean.
- Jest guards (edge keys, sources, version guard, perceptual hash, post-deploy plan, report reasons): 199/199.
- Behaviour against 0349 (photoScreeningBinding journey with 0349 as rolled-back prelude on prod): PASS (moderate-photo's
  service-role path: target, verdict, stale refusal).
- Not checkable here: a real Rekognition call (needs a deployed function + an upload) -> post-deploy test 4.

## Keeping the gap short
Between 0349 committing and this deploy, a NEW upload is screened by v17 but not shown to others (no object id). Fails safe;
existing 12 screened photos are bound by 0349's backfill and keep their visibility.
- Order in one sitting: backup check -> 0349 deploy -> 0349 database checks (journeys + fingerprint, ~2 min) -> moderate-photo
  deploy (~1 min) -> function checks. Expected gap: under 5 minutes. No photo uploads until the function checks pass.
- To avoid a message round trip, the owner may approve both together: "deploy moderate-photo from 64c8e492 right after 0349's
  database checks pass; stop if any fails". Each remains its own approval line.
- If the function deploy fails: production keeps working (v17 still serves, fail-safe). Retry; do not roll back 0349 for it.

## Approval
Edge functions have no ledger code; approval = the owner's chat line naming: `moderate-photo`, source commit **64c8e492**,
index.ts sha256 prefix **a5dfb3e2**. Separate from the 0349 deploy code.

## Rollback
- Function only: deploy commit 50a125455's `moderate-photo/index.ts` (scratch worktree, same command). After 0349 that brings
  back the fail-safe gap (uploads not shown), so a function rollback alone is only for a defect in the new code.
- With 0349 rolled back too: rollback the function FIRST (the old function works on both schemas; the new one needs 0349),
  then the 0349 rollback file.
- Last resort: the saved live bundle (byte-identical to v17) through the Management API.

## Post-deployment tests (stop at the first failure)
1. Metadata: version 18, ACTIVE, verify_jwt true.
2. Signed out: 401.
3. Dedicated test account (no profile, no photo): 404 "No primary photo found" = keys work + 0349's RPC reachable.
4. Owner, build 87: upload a new profile photo -> response `verified: true`; read-only: that profile's `photo_object_id` =
   the new file's storage object id; another account sees it; a different account's direct URL to an unscreened file fails.
5. Build 87: "Set as main photo" on a screened extra works; both photos keep their own results.
6. Function logs since deploy: no errors (PGRST202 skips are not logged by design).
7. ~~`node scripts/replay/photo-storage-api.js` against prod storage, read-only~~ CORRECTED: that script refuses anything but
   the local replay stack and creates rows + files; on production use the read-only Storage API probe below.
8. Block / hide: covered by the rolled-back journey; optional manual check with two of the owner's accounts.
`delete-account` stays held.

## RESULT (2026-11-29)
- Pre-deploy: the four deployed files = the packet hashes (a5dfb3e2 / 4e6ce332 / edb92ce1 / 08bbf9f4), from a clean
  `git archive 64c8e492`; rollback copy of 50a125455 prepared beside it.
- 0349 committed 01:18:16 UTC; database checks passed 01:18:45; function deployed 01:19:12 (`--use-api`; the CLI asked for
  confirmation in agent mode and was re-run with `--yes` under the owner's approval). **Gap: 56 s.** No upload happened in it.
- 1 Metadata: v18, ACTIVE, verify_jwt true. Deployed bundle contains every line of the 4 source files (148/67/15/92) and no
  longer contains v17's direct `photo_verified` update. PASS.
- 2 No auth header 401; publishable key only 401. PASS.
- 3 Dedicated test account: 404 "No primary photo found for this user"; another person's / unknown extra id: 404 "Photo not
  found or not owned by this user" = new keys work + 0349's RPC answered. PASS. (Signing in created a normal session for
  that test account; no data written.)
- Storage API, read-only, production (log `v513/storage-api-check.log`), every one of the 17 profile-photo files: signed in
  (test account) the 7 screened photos of visible profiles download (200) and sign (200); the 5 screened extras of the profile
  whose main photo is unscreened, 2 unscreened photos and 3 unreferenced files are refused (400) on both; signed out and the
  public route refused for all 17; listing another person's folder returns only its visible files (0/1/1/5 = 7). PASS.
- 4-5 Real upload + Set as Main Photo: API level PASS 2026-11-29 14:08 UTC (`scripts/live-verify/photo-api-prod-test.js`, 32/32, dedicated test account, cleaned up; details in `AI_CREDIT_AND_MODERATION_FAILURE_AUDIT_2026-11-29.md` section 4). On build 87's screens: OWNER, iPhone, not yet run.
- 6 Logs: PASS (read 2026-11-29 14:02 UTC via the Management API, read-only; raw results in
  /workspaces/.nearby-verify/v514). Earlier "no rows" cause: `logs.all` was removed (HTTP 410); the new endpoint is
  `GET /v1/projects/{ref}/analytics/endpoints/logs` with ClickHouse SQL on one table `logs`, filtered by `source`
  (`function_edge_logs` = requests, `function_logs` = console output; Free plan keeps 1 day, max 24 h per query).
  Window 00:00-14:02 UTC: moderate-photo v18 had exactly 4 requests, all the session's own checks at 01:19:35-38
  (2 x 401 unauthenticated, 2 x 404 signed-in "not found or not owned"), booted cleanly in 67 ms, shut down normally;
  0 errors, 0 x 5xx, 0 startup failures, no other calls (no real uploads yet). Only error anywhere in the window:
  `resweep-business-content` v4 at 04:00 UTC, 500 = Anthropic "credit balance is too low" (known, unrelated to 0349).
  report-presence v13: 9 x 200.
