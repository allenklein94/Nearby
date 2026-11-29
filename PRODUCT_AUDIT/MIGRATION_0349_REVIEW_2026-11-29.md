# 20270349 verification self-grant guard: pre-deploy review (2026-11-29)

File `supabase/migrations/20270349_verification_self_grant_guard.sql` (351 lines), sha256
`e14971c04fd70bc79c0e66fa77b07637a7fbead2e572dab921859c86649c11cf` = the packet code; identical on main.
Gate met: 0348 live + verified, Coastal Coffee website pass after 0348 = PASS (owner, 2026-11-29).

## Purpose
1. Nobody grants themselves verification or admin: a signed-in profile INSERT starts every privileged column at its default
   (is_admin, is_premium, photo_verified, managed_partner_id, counters...); photo_verified can only go true -> false from a
   client; a new photo_url resets it and must sit in the person's own folder. Same for extra photos (`profile_photos`).
2. ID submissions: insert only as 'pending', own folder, one pending per person; an admin never reviews their own.
3. "Set as main photo" = the ONE server function `swap_main_photo` (each photo keeps its own screening result). Fixes the
   live build 87 failure (the client's direct copy of the flag is what this forbids).
4. Screening bound to the exact file version: `photo_object_id` / `screened_object_id`; another person reads a photo file
   or row only when THAT object passed screening and the profile is visible to them (not hidden, not suspended once 0351
   lands, no block either way). No in-place overwrite (no storage UPDATE policy). Verdicts only via `record_photo_screening`
   (service role), stale verdicts refused. Profile photo links 15 min.

## Production state it acts on (read-only, 2026-11-29 ~01:00 UTC)
3 screened main photos + 9 screened extras, every file present (all bind in the backfill); 0 photo paths outside the
owner's folder; 0 ID submissions; 1 admin. Same as the 2026-10-27/28 checks. All accounts are the owner's / test.

## Risks
- **Window until `moderate-photo` is redeployed:** the live function (v17 = 50a125455) writes the verdict without an object id,
  so a photo uploaded between 0349 and the redeploy is screened but NOT shown to others (fails safe, never unsafe). Existing
  photos are bound by the backfill and keep showing. Mitigation: deploy `moderate-photo` from main right after (its own
  approval); no uploads in between.
- Build 87 "Set as main photo" switches from failing to working (needs `swap_main_photo`, arriving here).
- A client that overwrote a photo in place would now fail (no app build does: it always uploads a new path).
- Photo links already issued stay valid to their expiry (documented residual).
- Hidden/blocked profiles' photos close even for known paths: intended.

## Dependencies
After 0348 (ledger order). Next: `moderate-photo` from main (calls `photo_screening_target` + `record_photo_screening`).
`delete-account` stays held. 0350 depends on this (reads photo_verified as screening only).

## Rollback
`scripts/rollback/20270349_verification_self_grant_guard.rollback.sql` (61 lines): restores the per-folder storage read,
the in-place overwrite policy, the extra-photo row policy and the old functions; drops the new functions and columns
(object-id bindings are lost; screening flags stay). Run only with 0350+ not deployed (newest first). `moderate-photo` back
to 50a125455 if it was redeployed (corrected: 806d524ef's file is empty). Proven earlier: apply + rollback on replay = pre-0349 schema.

## Verification already done (local / rolled back; none is a production deploy)
- Prod journeys with 0348-0354 as prelude, rolled back: 747/747 (2026-10-28), incl. `photoScreeningBinding`, `trustSafety`.
- From-scratch replay 478/478 + journeys + concurrency (2026-10-28); latest full stack replay 559/559, journeys 1613/1613,
  release-compat build 88 15/15 at every boundary + build 87 15/15 at 0353-0372 (2026-11-28, 9d047ce36).
- Real Storage API test `scripts/replay/photo-storage-api.js`: passes with 0349 (baseline: 2 unapproved files listable +
  signable by a signed-in account); hidden / suspended / blocked sections fail on the earlier 0349.
- Grants with prelude = replay 3208/3208.
- Not yet: the production rolled-back `--check` (needs the test code below).

## Codes
- Test only (rolled back, can never deploy): `check:20270349:e14971c04fd70bc79c0e66fa77b07637a7fbead2e572dab921859c86649c11cf`
- Deploy (later, separately, only after the check result is reported): `20270349:e14971c0…c11cf`
- Backup: 20261128T173845Z, valid for deploys until 2026-11-29 17:40 UTC.

## After deploy (post-deploy plan)
Fingerprint before/after; journeys photoScreeningBinding + trustSafety on prod (no prelude, rolled back);
`photo-storage-api.js` read-only against prod storage; then `moderate-photo` deploy (own approval) + one profile-photo upload
on build 87: screened, shown, file version recorded; "Set as main photo" on build 87. STOP on the first failure.

## Production rolled-back test: RESULT (2026-11-29 ~01:05 UTC, owner's test code)
- Gates: file sha256 `e14971c0…c11cf` = the code; ledger last 20270348 (no gap, no mismatch); committed at 94fccad3c; no
  release gate reported "WOULD REFUSE AT DEPLOY"; backup 20261128T173845Z valid to 17:40 UTC today.
- `deploy.js … --check` with `check:20270349:…`: `CHECK OK: applies cleanly with its ledger row (rolled back; nothing
  committed)`, 9.9 s, same lock 5 s / statement 120 s / idle-in-transaction 30 s limits. The deploy code was not used.
- Behaviour test (`/workspaces/.nearby-verify/v513/behaviour.sql`, one transaction, forced rollback, same limits): the same
  eight attacks run before and after applying 0349, under the real `authenticated` role with real accounts' claims:

| Attack | Before 0349 (today) | After 0349 |
|---|---|---|
| mark own main photo screened | stored true | stays false |
| new account inserts its profile as admin / premium / screened | stored all true | all false |
| insert an already-approved ID submission | stored approved | refused (RLS) |
| admin approves own ID submission | approved | refused "You can't review your own verification" |
| point own main photo at another person's screened file | stored | refused "Photo not found" |
| overwrite own photo files in place | 8 rows updated | 0 rows |
| make self admin | stays false (existing guard) | stays false |
| mark own extra photo screened | refused (column grant) | refused |

- The 12 screened photos: 3 main + 9 extra all bound to their exact file (12/12). Visibility to every other signed-in account
  compared before vs after: no screened photo became hidden or newly visible. Only two files stop being readable by others:
  one UNSCREENED extra photo and one file no photo row points to (the known exposure 0349 closes). Of the 12, the 5 extras
  of the account whose main photo is unscreened were not visible to others before and stay hidden (its profile isn't
  visible); the other 7 stay visible to every other account. Anon: no access before or after.
- Journeys on prod with 0349 as rolled-back prelude: photoScreeningBinding, profileColumnPrivacy, appVersionCompatibility
  24/24 PASS. trustSafety (11) needs 0350's `id_verified` column, so it only runs with 0349-0354 together (as before,
  747/747 on 2026-10-28); not run now (only 0349 was approved for testing).
- Afterwards: 25-measure fingerprint (ledger, functions + ACLs, policies incl. storage, column + table grants, triggers,
  profiles + profile_photos row content, profile-photos objects with metadata, all objects, buckets, ID submissions, admins,
  auth users, push outbox, cron) IDENTICAL before / after check / after behaviour test. 0 idle-in-transaction, 0 other
  active sessions, 0 lock waits; the rollback test's temporary auth user does not exist; 0349's functions + columns absent.
  No external calls (no edge function, no push: outbox unchanged).
- moderate-photo packet: `MODERATE_PHOTO_DEPLOY_PACKET_2026-11-29.md` (rollback commit corrected to 50a125455).
- Permanent deploy NOT done; needs the deploy code `20270349:e14971c0…c11cf` + a fresh backup check.

## PERMANENT DEPLOY: RESULT (2026-11-29 01:18:16 UTC, owner's deploy code)
- Before: sha256 = code, identical on main; ledger last 20270348; backup 20261128T173845Z (verified 17:40 UTC yesterday,
  valid to 17:40 today; read-only fingerprint showed no change since the rolled-back test); clean tree.
- `DEPLOYED + RECORDED`: version 20270349, commit 94fccad3c, session df8a4194, approval_ref recorded. Ledger last = 20270349.
- Fingerprint pre/post (25 measures): changed exactly the expected ones (ledger, functions, policies, column grants,
  triggers, the two new columns, profile + extra-photo rows by the object-id backfill). Unchanged: authenticated readable
  profile columns 19 (new column not readable), profile-photos objects + metadata, all storage objects, buckets, auth users,
  ID submissions, admins, push outbox (same 2 queued), cron. 0 idle-in-transaction, 0 lock waits; 4 new functions + 2 columns present.
- Journeys on prod, no prelude, rolled back: photoScreeningBinding, profileColumnPrivacy, appVersionCompatibility,
  datingConsent, pushTokenPrivacy = 36/36.
- Attack test on the LIVE schema (rolled back, `v513/live.sql`): all 8 blocked, identical to the rolled-back test's "after".
- Photo visibility on the LIVE schema for every account: identical to the rolled-back test's "after" (7 screened visible to
  others, 5 stay hidden, 2 unscreened + unreferenced files closed); 12/12 screened photos bound to their files.
- moderate-photo v18 deployed 56 s later: `MODERATE_PHOTO_DEPLOY_PACKET_2026-11-29.md` RESULT.
- OPEN: build 87 upload + Set as Main Photo (owner), function logs (dashboard), trustSafety journey (needs 0350-0354).
