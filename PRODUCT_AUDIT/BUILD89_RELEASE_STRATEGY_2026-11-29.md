# Build 89: release candidate, old-build strategy, logo window closure (2026-11-29)

Owner paste 2026-11-29: eliminating the temporary public logo window is a MANDATORY public-launch gate; Build 89 carries the
private-storage logo upload, 0442 compatibility, business-message moderation and supporting changes; older builds must not
bypass the new protections; one integrated release candidate. Nothing here is built on EAS, merged to main or deployed.

## 1. The candidate

Build 89 source = branch `post-p2/m7-m8` (one line of history, no parallel candidates). It already contains:
- the device findings (`fix/device-findings-nov27`, everything except its last CLAUDE.md-only commit),
- the pre-launch website/app fixes W4, W4a, W4b, W5, B1 (0437), B3 (0436), 0435, 0438-0440,
- P2 (0441-0443, fail-closed `moderate-text`), M7/M8/M10 (0444-0447), P5 (0448 group-plan chat, 0449 guest pages, 0450 AC phrases).

The owner runs the EAS build (`eas build --profile production -p ios` from that commit; never from a session). Build 89 counts
as available only once Expo finishes and Apple finishes processing it, then `scripts/release/app-version-policy.js
record-available --platform=ios --build=89` (owner, its own code).

## 2. What Build 89 changes on the client for the three needs-build-89 migrations

| Migration | Client side in Build 89 | Builds <= 88 after the migration |
|---|---|---|
| 0442 (no client write to public `business-logos`) | logo upload goes only to private `business-logo-uploads` (`LOGO_UPLOAD_BUCKET`, `services/businessFulfillment.js`); `publish-business-logo` / `screen-business-content` publish approved bytes | changing a logo fails with the existing upload error; every approved logo keeps showing |
| 0445 (business-directed text screened before delivery) | AskBusiness note, partnership message, customer -> business message call `screenUserContent` first; held = "waiting for review", outage = Try again (text kept) | those three writes refused with the existing error (no screening row) |
| 0447 (favourite tracks / shared playlist / chat GIF hosts) | Music Mode + chat send only allowed hosts/ids, text through 0373 | saving favourite tracks refused with the existing error |

## 3. Old builds can't bypass (verified locally, header-independent)

Every protection is a database constraint/trigger or a Storage policy, so the build, user agent or a forged version header
changes nothing; an old build is only ever refused, never let through.
- 0442: real Storage API test (`scripts/replay/media-gates-storage-api.js`, added 2026-11-29): with 0442 a signed-in owner
  can't write `business-logos` with an old build's user agent (`Nearby/87 CFNetwork`), a forged `x-nearby-build: 999`, an
  upsert, or by moving/copying the pending (unscreened) logo out of the private bucket; nothing reaches a public address.
- 0445: journey `businessDirectedText`: direct table inserts/updates and the RPCs without a screening row for that exact text
  are refused (`screening_required`); held text never reaches the business.
- 0447: journey `profileMusicGuard` (mutation-checked: fails with 0447 rolled back).
- Older-database fallbacks never weaken this: `src/qa/fallbacksNeverOnRefusal.test.js` (18 files, 10 predicates x 11 refusal
  kinds incl. screening hold, version gate, permission, suspension, rate limit): a fallback fires only on missing-schema codes.

## 4. The logo window and how it closes

Today (builds 87/88, before 0442): an owner's app writes the logo straight into the public bucket. 0446 moves any such file
private within seconds (storage trigger + 1-minute sweep, alerts via 0443 if it can't). Staging CDN test (2026-11-29,
`27ebce95e`): the CDN edge drops a deleted/moved file within about 60 s, but anyone who fetched it in that window may keep
their own copy up to max-age (1 h). So 0446 SHORTENS the window; it never removes it. Only two things remove it:
1. the server version floor at 89 (0434, strict mode ON): 0434's restrictive Storage WRITE policy refuses every write from a
   build below the floor, including the public-bucket logo write; and
2. 0442 itself (the write policy is gone for every client).

Both are used, in this order, so no step depends on every old device updating by itself:

1. Build 89 on TestFlight, phone checks (consolidated checklist) pass; business website re-exported from the same commit and
   published (own approval).
2. 0434 live (it precedes 0441 in number order) with enforcement OFF; then, after Build 89 is recorded available:
   `app-version-policy.js set --platform=ios --min=89 --enforced` and `strict on` (each its own approval code). Android
   stays "never-released" on the distribution line (no Android build exists).
   From this moment builds <= 88 get the update screen (88) or errors (87) and can write nothing, so the logo window is closed.
3. `deploy.js` then accepts 0442, 0445, 0447 on the enforced floor (`serverFloorGaps` is empty for all three, checked
   2026-11-29) instead of requiring every older build retired; each still needs its own approval, backup and evidence.
4. Before 0442: `scripts/live-verify/business-logo-orphans.sql` = 0 unapproved public files.
5. (2026-11-30) Number order: `deploy.js` refuses a migration while a later one is recorded, so the floor sits between 0441
   and 0442, and 0442 -> 0447 then deploy in strict order (corrected in `DEPLOYMENT_SEQUENCE_0349-0440_2026-11-29.md` steps 13-15).
   The floor reads a client-sent build identifier, so it only stops HONEST old builds; a forged header passes it. The
   boundary against a deliberate attacker is 0442 (no client write policy on `business-logos` at all), so keep the gap
   between enforcing the floor and 0442 as short as possible (same session).

Not covered by the floor (stays a retire-old-build or publish-first requirement): 0449 touches the two static guest pages'
endpoints, so `docs/occasion-invite.html` + `docs/shared-night.html` are published from the same commit FIRST (the old pages
print "null" for a withheld title). 0441/0444 touch Storage reads/buckets but are old-build compatible (no needs-build line).

Launch gate (mandatory, owner 2026-11-29): the window is closed only when step 2's floor is enforced AND 0442 is live and
verified on production (`post-deploy.js` 20270442 row: a real signed-in upload into `business-logos` returns 403). The
temporary window is never accepted as a permanent solution.

## 5. Still unverified

- the EAS build itself and every phone check (consolidated checklist);
- real CDN behaviour on PRODUCTION (staging only so far);
- the floor + strict mode on a real phone (version-policy device checklist 7a-7m, staging first).
