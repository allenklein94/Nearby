# Batch 1 (0348-0354) deployment runbook (2026-11-28)

PREPARATION ONLY. Nothing here is approved or deployed. Owner decisions in force (2026-11-28): Batch 1 before Tier 1 with
every other gate kept; registrations stay closed until Batch 1 is deployed and verified; 0353 = Crossed Paths A + B (consent
guard from 0383 + presence stored only for pool members); 0384 stays in Phase B. Codes, edge-function detail and Privacy
wording: `BATCH1_APPROVAL_PACKET_2026-11-25.md`. This file adds the per-migration gates and the corrected order.

## Where it deploys from
0348-0352 and 0354 are byte-identical on main, `deploy/catchup-0348-0432` and `fix/device-findings-nov27`. **0353 is not**:
the A + B version (`8bcf0f7a…5233`) exists only on `fix/device-findings-nov27`; main and the deploy branch still carry the
older `3035c5c0…` (consent push only). `deploy.js` hashes the committed file, so deploy all seven from a clean checkout of
`fix/device-findings-nov27` (or from main once it is merged). An approval code for the old 0353 would be refused against
the new file and vice versa.

| Migration | sha256 (approval code = `<version>:<sha256>`) | Checked against HEAD |
|---|---|---|
| 20270348 | `12372a270d356266336f3163bf2f53afd84611dad4be1c8edfb610089585a515` | match |
| 20270349 | `e14971c04fd70bc79c0e66fa77b07637a7fbead2e572dab921859c86649c11cf` | match |
| 20270350 | `4cf8bff802c3a370244912ecb574c7ebdb9d41adcdee0a0d6a7fc910b8100802` | match |
| 20270351 | `5ce0f0e8b742fcd41a0c874252e75c33c3c17ad31bb54f907c24b69912bc99aa` | match |
| 20270352 | `fb95bbd49b30fa033ed23cd6525f4679d2849c3be16ed914161c6c2433109efe` | match |
| 20270353 | `8bcf0f7a819ea07b177ee7cb7fda74c875ae860b4ff677841776d6880a675233` (A + B) | match; validated by replay 559/559, journeys 1613/1613 incl. `crossedPathsConsent` + `presenceMinimisation`, compat build 88 + build 87 15/15 at 0353 (2026-11-28, v501/v502) |
| 20270354 | `39704832c7061377b8e19e331c77799827237b10027a4871ae4425f86f410c8f` | match |

**Crossed Paths A+B DECIDED (owner, 2026-11-28): both kept as PRODUCT decisions for 0353; this is NOT deploy authorization (0353 keeps its own approval code).** Scope of B checked in the 0353 file + prod read-only the same day: B touches ONLY `public.presence_reports` (report-presence's rounded cell, kept 1 h; Crossed Paths' input). Its only other readers: the `push_target_areas` view (falls back to `notification_areas`, the app's coarse 48 h area, so location-targeted pushes still reach non-pool people), get-online-status (asked only for Friend discovery candidates = pool members) and Dating's own confidence hint (pool members). NOT touched: Discover / gatherings / business discovery (device location in the app via `userLocation.js`), gathering points, Date check-in live share (`live_tracking_sessions`) + snapshot, Friend is nearby (`friend_nearby_fixes`), story pins, Dating Browse area (`profiles.wide_area`: 0348 + build 88's client gate). Opt-out (leaving Dating and friend discovery, or losing discoverability): new reports dropped on arrival, the 10-min purge deletes that person's remaining presence rows, sightings with them stop showing at once (read policy) and are deleted by the 10-min purge; at deploy, existing rows of non-pool people / refused pairs are deleted immediately. Limits stated: build 87 still SENDS the rounded cell (the server drops it, nothing stored; build 88 stops sending for non-pool people); the pre-0353 encrypted backup still holds today's rows (1 h presence / 48 h sightings at the time) under the backup's own retention.

## Corrected order on the day
1. Owner: R2 (App Store Connect) recorded (**SATISFIED 2026-11-28**, owner: iOS 1.0 still Prepare for Submission, no public
   App Store release ever; build 87 active; every build <= 86 expired; external Beta Testers group = 0 testers, 0 builds);
   sign-up check script ALL PASS (**DONE 2026-11-28**: 3 create paths 422 signup_disabled, accounts 10 -> 10, existing
   test account signs in); Coastal Coffee BASELINE pass.
2. Backup (below): same day, restored in isolation (PASS), encrypted, downloaded, sha256 matched by the owner.
3. `npm run migration:status -- --target=prod`: last row = 20270347, no hash mismatch.
4. 0348: `--check` -> owner code -> deploy -> its checks -> **owner repeats the Coastal Coffee website pass at once.
   Nothing else (not 0349) runs until that pass is reported PASS.**
5. 0349: `--check` -> code -> deploy -> checks -> `moderate-photo` deploy (its own approval) -> photo check.
6. 0350, 0351, 0352, 0353, 0354: each `--check` -> its own code -> deploy -> its checks, in number order.
7. After 0354: re-run the sign-up check (still closed) and report. Reopening sign-up is a separate later decision.

General stopping rule for every step: a failed `--check`, a refused deploy, any failed verification, an unexpected push in
`push_outbox`, a ledger row that doesn't match, or an owner FAIL = STOP, report, no automatic rollback, no next migration.

## Per migration
| # | Prerequisites (beyond the general ones) | Expected result | Verification right after | Stop if | Rollback (owner decides; newest first) |
|---|---|---|---|---|---|
| 0348 profile column privacy | R2 SATISFIED 2026-11-28 (no build <= 86 installable: all expired, no App Store release, external group empty); baseline website pass done | another account reads only the viewer-safe profile columns; own row via `get_my_profile()`; Dating Browse + Crossed Paths on build 87 start working | `get_my_profile()` own / other user / signed out; catalog (definer, authenticated-only EXECUTE); signed-in real-API check with the dedicated test account: a private column of another profile is refused, discovery + business reads work; journeys profileColumnPrivacy, appVersionCompatibility, datingConsent, friendDiscoveryChoice, pushTokenPrivacy; **owner website pass** | any private column readable by another account; website pass FAIL; build 87 profile load fails | `scripts/rollback/20270348_profile_column_privacy.rollback.sql` (re-opens the exposure: only with sign-up closed) |
| 0349 verification self-grant guard | 0348 verified + website PASS; `moderate-photo` deploy approved separately | nobody can self-grant verified/admin; screening bound to the exact photo file; hidden/suspended/blocked photos closed; links 15 min; "Set as main photo" works | `photo-storage-api.js` (read-only); journeys photoScreeningBinding, trustSafety; then `moderate-photo` deploy + one profile-photo upload on build 87 (screened, shown, file version recorded) | self-grant possible; existing approved photos stop showing; upload fails | 0349 rollback file; `moderate-photo` back to 50a125455 (806d524ef's file is empty); already-issued links valid to expiry |
| 0350 ID verified separate | 0349 done | "ID Verified" only from an approved ID; no account loses a badge it legitimately had (count approved IDs read-only before deploy) | journeys datingConsent, appVersionCompatibility; count of `id_verified` rows before/after | a badge appears/disappears unexpectedly | 0350 rollback file |
| 0351 account suspension | Privacy sentence for 0351 published on main (`<!-- nearby-processing: 20270351 -->`; `deploy.js` refuses otherwise; publishing = its own approval) | admin suspension refuses writes and ends sessions; check read-only before deploy that no account is suspended | journeys friendDiscoveryChoice, trustSafety; real-API test with the dedicated test account (suspend, old access token refused for writes, refresh refused, unsuspend), each protection reported separately | any protection behaves differently than the expected table in CLAUDE.md "Account state model" | 0351 rollback (check `suspended_at`/`banned_until` first: it unsuspends) |
| 0352 phone required for social | 0351 done | social actions + discovery need a verified phone; the outlook business account (no phone) keeps business features only | journeys gatheringCreationLimits, trustSafety; Coastal Coffee dashboard still loads; phone-login account can still act | an account with a verified phone is refused a social action | 0352 rollback |
| 0353 crossed paths consent (A + B) | deploy from a checkout with the A + B file (above) | sightings + crossed-paths pushes only inside an opted-in shared pool, no block; presence stored only for discoverable pool members; existing presence rows of others deleted; refused sightings purged | journeys sightingExpiry, crossedPathsConsent, presenceMinimisation, datingConsent, storySightingLocation; read-only counts: presence rows only for pool members, 0 new crossed-paths pushes; Coastal Coffee/Home location pushes still use the coarse area | a non-pool presence row stored after deploy; a push to a non-consenting account | 0353 rollback restores 0323's purge (deleted presence rows, max 1 h old, are not restored) |
| 0354 ID upload limits | 0353 done | ID-upload bucket refuses oversize / wrong-type files | journeys trustSafety, trustSafetyI123; bucket settings read-only | bucket refuses a valid upload | 0354 rollback |

## Fresh encrypted backup (same day as 0348)
1. Owner (hidden input, never in chat): `! python3 scripts/backup/set-backup-passphrase.py` (writes a 0600 file outside the
   repo); put the same passphrase in Bitwarden.
2. Owner says "back up now". Claude then runs `FULL_READ=1 bash scripts/backup/prod-backup-via-login-role.sh` (temporary
   Supabase CLI role; every connection forced read-only and proven by a refused write; restore in isolation, every table's
   rows compared; role deleted and its absence checked) and the Storage backup, then
   `bash scripts/backup/encrypt-backup.sh <dump> <storage dir>` (AES256, decrypted again and every sha256 compared).
3. Owner downloads `nearby-backup-<time>.tar.gpg` + `.sha256` (Explorer > right-click > Download) and confirms the sha256.
4. Claude shreds the unencrypted copies and the passphrase file; `deploy.js` reads the verified/encrypted records (valid 24 h).
