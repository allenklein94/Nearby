# Fastest safe deployment sequence: 0349-0440 (2026-11-29)

Owner decisions (2026-11-29): 0348 results accepted; number order kept; 0352 NOT rewritten; public sign-up stays closed
until 0436-0440 + the remaining mandatory pre-launch fixes are deployed and verified; the 0348 own-row API check stays OPEN
until run with an authorized test account that has a populated profile. This document replaces nothing: per-migration detail
stays in `MIGRATION_APPROVAL_PACKETS_0348-0433.md` (codes, rollbacks), `scripts/live-verify/post-deploy.js` (checks) and
`BATCH1_DEPLOYMENT_RUNBOOK_2026-11-28.md`. It puts the whole path in one order with its gates.

Production now: ledger through 20270348 (live 2026-11-29 00:26 UTC). 92 to go (0349-0440). Build 87 on TestFlight, the only
installed build. Build 88's app source is on main; it is NOT built.

## 1. The two walls

| Wall | Migrations behind it | What opens it |
|---|---|---|
| A (open now) | 0349-0372 | build 87 everywhere (done), R2 (done), same-day verified backup, per-migration codes |
| B | 0373-0440 | build 88 (see §3) on every device + build 87 retired (expired on TestFlight, no App Store release below 88), Anthropic credit on production's org, website re-exported from build 88's source + published, Google Web Risk key before 0396 |

Nothing can jump Wall B: 0373 (public-text screening) makes build 87 unable to save public text, 0382 breaks build 87's
Dating Browse, 0407/0409/0422/0430 mislead build 87. `deploy.js` refuses out of order, and must not be bypassed.

## 2. What runs in parallel (this is where the time is saved)

While Batches 1-5 deploy on build 87, prepare Wall B so it opens the day Batch 5 ends:

| Track | Owner of the step | Ready when |
|---|---|---|
| P1. Build 88 source = main + `integ/prelaunch-x-device-findings` (W1-W5, W4a/b, B3/B1 client, 0439/0440 switches, 0435 cuisine, device findings) + the branches chosen in catch-up plan §8.4 | Claude assembles; owner chooses the optional branches | one integration branch, Jest + iOS/web exports + full replay + journeys + release-compat at every boundary |
| P2. Staging run of the WHOLE stack 0348-0440 on `nearby-staging` + staging iPhone build from P1 | Claude deploys (staging codes, approval B path); owner runs `eas build --profile staging` | browser checklist §2 + device checklist §3 of `PRELAUNCH_BROWSER_DEVICE_CHECKLIST_2026-11-28.md` pass on staging |
| P3. Anthropic credit on PRODUCTION's org (+ the separate staging org) | owner | a real screened offer on staging, then the 0387 outage alert stays quiet on prod |
| P4. Google Web Risk key (0396) | owner | key restricted, secret set |
| P5. Website re-export from P1 | Claude exports; owner approves publish | headless 147+ checks pass; publish just before 0422 |
| P6. Populated test profile for the 0348 own-row API check (the open tenth check) | owner approves creating it (a production write: complete onboarding on the dedicated test account in the app or website) | `profileColumnPrivacySignedIn.live.js` 10/10 |
| P7. Production build 88: `eas build` + submit, TestFlight, build 87 expired/removed from testers | owner | R2-style line for build 88 recorded |

## 3. Order of deployment, with checkpoints

Every step: backup < 24 h (one backup per deploy day; the current one expires 2026-11-29 17:40 UTC) -> `--check` with its
check code -> result reported -> deploy code -> deploy -> its post-deploy checks -> STOP on the first failure (no automatic
rollback, owner decides). Every migration keeps its own two codes.

| Step | Migrations | Extra deploys / switches | Manual / real-API tests | Gate before the next step |
|---|---|---|---|---|
| 0 | (now) | — | owner: Coastal Coffee website pass after 0348; build 87: Dating Browse + Crossed Paths load | PASS reported |
| 1a | 0349 | `moderate-photo` right after (own approval); `delete-account` stays held | `photo-storage-api.js` read-only; one profile-photo upload on build 87 | photo shows, screened, file version recorded |
| 1b | 0350-0354 | — | 0350 self-grant real-API check (dedicated account, any write = STOP); 0351 suspension real-API incl. existing-session token case; 0352 a verified-phone account still acts (outlook business owner: business side only, by design); 0353 sighting count before approval (read-only); after 0354 re-run the sign-up-closed check | all PASS |
| 2 | 0355-0362 (0359-0361 right after 0358) | Privacy Policy sentences for 0355/0357 published WITH them | 0355 report-evidence test (two test accounts, controlled messages); limit checks for 0358/0362 only once their whole chain is live (otherwise SETUP-BLOCKED) | — |
| 3 | 0363-0366 | `report-presence` redeploy (0363) | 0364 gated SQL + signed-in check (now, and after the next 12:00 UTC cron) | — |
| 4 | 0367-0369 | Auth hook switch stays OFF (separate approval); photo detection OFF | 0369 admin case history signed-in check | — |
| 5 | 0370-0372 | `screen-business-content` at 0372 (code from the 0415 branch or later) | report reasons on build 87; automatic replies unaffected | **WALL B** (§1) |
| 6 | 0373-0381 | new `screen-user-content`; `moderate-photo` redeploy + one `sweep` before 0380; 0375 deletion step-up switch OFF | public text saves on build 88, refused cleanly on any leftover build; 0375 account-recovery gates resolved | — |
| 7 | 0382-0398 | `screen-user-content` redeploy + Web Risk key + Privacy sentence at 0396 | Dating Browse on build 88 after 0382; 0388 live before any outside business is onboarded | — |
| 8 | 0399-0406 | `delete-account` redeployed right after 0402 (never before) | deletion + legal-hold checks per post-deploy plan | — |
| 9 | 0407-0417 | `screen-business-content` redeploy after 0415; 0413 detector OFF | 0408 = blocker before external users; 0414's evidence gate (staging two-business upload); 0416 full rollback round trip on a replay before its approval | — |
| 10 | 0418-0429 | website publish (P5) before 0422; `business-stripe-connect-onboarding` (0427); `send-push` | 0422 only after build 88 is on every business-owner device | — |
| 11 | 0430-0435 | — (0434 enforcement + strict mode stay OFF, each its own later approval) | visit confirmation on app + website; 0433 Friends swipes | — |
| 12 | 0436-0440 | — | post-deploy API checks for each (`post-deploy.js`): duplicate Publish = one gathering (D-6), personal vs business (B-6/D-7), blocked person absent from contact matching + mutual friends (D-1/D-2), orientation + birthday private by default and switches work (D-3/D-4) | all PASS -> sign-up may be considered for reopening (separate owner decision) |
| 13 | 0441 | `screen-business-content` + `publish-business-logo` (new) right after 0441 from the same commit | `media-gates-storage-api.js` on prod (signed out can't read offer media, voice intros owner-only) | M3 |
| 14 | Build 89 floor (no migration) | Build 89 recorded available; `app-version-policy.js set --platform=ios --min=89 --enforced`, then `strict on` (each its own code); 0434 live since step 11 | build 88 (never built) n/a; build 87 refused; no Storage write from <= 88 | M9; required BEFORE 0442 (number order) and 0445 |
| 15 | 0442 -> 0443 -> 0444 -> 0445 -> 0446 -> 0447 (strict number order) | `business-logo-orphans.sql` = 0 before 0442; with 0443: `moderate-photo`, `moderate-text`, `resweep-business-content`, `screen-user-content` (M5 alerts); `moderate-photo` (memory branch) with 0444; `screen-user-content` (business kinds) with 0445; `publish-business-logo` again with 0446 | 0442: a real signed-in upload into `business-logos` = 403 (M13 closed); memory photo hidden until approved (two accounts); one outage alert end to end on STAGING before 0443 | M4, M5, M7, M8, M10, M13 |
| 16 | (merged into 15) | — | — | — |
| 17 | 0448-0450 | `screen-user-content` (chat guidance + guest_batch) right after 0448 and again after 0449; publish `docs/occasion-invite.html` + `docs/shared-night.html` from the same commit BEFORE 0449 (floor can't cover those static pages); Privacy sentences 0444/0445/0448/0449 published with their migrations | group-plan chat delivered at once, a high-risk message hidden after; guest page withholds unscreened text | M11, M12 |

**Correction (2026-11-30):** steps 13-16 reordered. `deploy.js` refuses any migration while a later one is recorded (ledger.js 'out of order'), so 0442 can never follow 0443-0446; the floor must therefore come between 0441 and 0442. 0446 (quarantine) then mainly sweeps files left in the public bucket by builds 87 before the floor; after 0442 no client can write that bucket at all (checked on the 0450 replay: no permissive storage write policy names business-logos; the only header-reading rules are RESTRICTIVE).

Note: steps 13-17 are on branch `post-p2/m7-m8` (Build 89 candidate); 0442/0445/0447 carry `needs-build 89`, which is why the floor (step 15) sits between 0441 and 0442 in practice even though number order is kept (0442 waits; nothing after it deploys first). Strategy: `BUILD89_RELEASE_STRATEGY_2026-11-29.md`.

## 4. Making it fast without weakening it

- **One backup per deploy day,** taken in the morning, covers that day's migrations (24 h validity).
- **Codes per batch, used one at a time (owner option):** the owner may send a batch's check AND deploy codes together with
  the instruction "deploy each only if its check passes; stop at the first failure". Each code still names exactly one file;
  nothing changes in `deploy.js`. If the owner prefers to see every check result first (as for 0348), the batch simply takes
  one more message per migration.
- **Prepare Wall B during Batches 1-5** (§2): the build, staging run, credit and keys are the long poles; none of them
  touches production.
- **Real-API test accounts ready in advance:** dedicated accounts with real-SMS test numbers for the limit checks (0358,
  0362, 0377) and a populated profile (P6), so no batch waits on setup.

## 5. Still not covered by any migration (launch gates)

Resend secrets on production; Twilio upgrade before real business owners; native-speaker review of machine-authored
strings; real-browser + physical-phone acceptance (checklist §2/§3) against production test accounts; Privacy Policy
corrections branch (counsel); Auth CAPTCHA + sign-up hook switches (own approvals); sign-up reopening (owner).
