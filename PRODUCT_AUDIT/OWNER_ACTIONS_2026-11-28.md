# What only you can do, and in what order (2026-11-28)

**Order corrected 2026-11-28 (owner): the website pass follows 0348 directly, before 0349. Per-migration gates: `BATCH1_DEPLOYMENT_RUNBOOK_2026-11-28.md`.**

**Updated later on 2026-11-28 (round 4): the short checklist below replaces sections A-G's order.** Sections A-G stay as
the detail for each step. Decisions already taken: Batch 1 before Tier 1 (all other gates kept), registrations closed
(already on in Auth, see step 2), 0353 carries 0383's guard, 0384 stays in Phase B, cuisine filter includes gatherings.

## Sequential checklist
| # | Where | Do | Tell Claude |
|---|---|---|---|
| 1 | App Store Connect | DONE 2026-11-28: R2 SATISFIED (1.0 Prepare for Submission, no public release; build 87 active; builds <= 86 expired; external group 0 testers / 0 builds) | (recorded) |
| 1a | App Store Connect | DONE 2026-11-28: age-rating questionnaire, all 7 sections saved, Apple rating 18+ (answers + pre-launch items AR1-AR6, kept OUT of Batch 1: `APP_STORE_AGE_RATING_2026-11-28.md`) | (recorded) |
| 2 | Terminal | DONE 2026-11-28: sign-up check ALL PASS (disable_signup true, no other providers; email sign-up, new-number phone code, new-address email code each 422 signup_disabled; accounts 10 -> 10; live-test account signs in by password) | (recorded) |
| 3 | Crossed Paths | DONE 2026-11-28: "A+B ok" (product decision only; scope of B verified, see the runbook) | (recorded) |
| 4 | Signed-in website | IN PROGRESS 2026-11-28: baseline rows recorded in `COASTAL_COFFEE_BASELINE_2026-11-28.md` (1 PASS) + website fixes W1-W3 for after Batch 1 | per row |
| 5 | Your computer | Open the design ZIP's index.html; note any screen you don't like by its number | "D1-D8 approved" or the numbers |
| 6 | Approval | "Back up now" (first run `! python3 scripts/backup/set-backup-passphrase.py`, hidden input; runbook "Fresh encrypted backup") | sha256 match |
| 7 | Approval | 0348 code only | the code |
| 8 | Signed-in website | Coastal Coffee pass again, RIGHT AFTER 0348 and BEFORE anything else; 0349 waits for this PASS | PASS/FAIL |
| 9 | Approval | 0349 (+ `moderate-photo` redeploy), then 0350, 0351 (+ its Privacy sentence on main), 0352, 0353 (A + B code), 0354, one code each | each code |
| 10 | Approval | Merge `fix/device-findings-nov27` into main; then the taxonomy sync (`plan` code, exact 3-row difference) | "merge" / the sync code |
| 11 | EAS (you) | Build 88 from merged main (`eas build --profile production -p ios`), submit, wait for TestFlight processing | build number |
| 12 | Phone | Tier 1 on build 88 (packet items 0-10); Dating + Friends on two accounts/devices (section D); Manage Subscription (section E) | results |
| 13 | External | Anthropic staging org + credit (section C); then real offer test on staging | "credit set" |
| 14 | People | Native-language review (section F); website export publish approval; Phase B files | each approval |

Everything below needs your hands, your accounts or your approval. What Claude can do alone is at the end.

## A. Before Batch 1 (privacy fixes 0348-0354) — about 45 minutes
1. **App Store Connect (R2). DONE 2026-11-28, SATISFIED:** iOS 1.0 in Prepare for Submission (no public release); build 87
   active; every build <= 86 expired; external Beta Testers group 0 testers, 0 builds. Steps kept for the build-88 re-check
   (from 0373 the floor is build 88: then every build <= 87 must be expired and `distribution:` recorded in
   `PRODUCT_AUDIT/evidence/release-compat.md`). appstoreconnect.apple.com > Apps > Nearby:
   - Distribution > iOS App: is any version **Ready for Distribution / on the App Store**? Write the build number, or "none".
   - TestFlight > Builds > iOS: for each build <= 86, is it **Expired**? If not: open it > Expire Build.
   - TestFlight > External Testing: any group with build <= 86? Remove it.
   - Tell Claude: "R2: no public build; builds <= 86 expired" (or what you found).
2. **Coastal Coffee website pass (R8)**, right before 0348 and again right after it. Use the CURRENT published site
   (thisisnearby.com/business or allenklein94.github.io/Nearby/business), signed in with the Coastal Coffee account:
   | # | Do | Pass = |
   |---|---|---|
   | 1 | Sign in with the phone code | Dashboard loads (not blank, not "complete your profile") |
   | 2 | Open Home | "Today at Coastal Coffee" card shows; no error banner |
   | 3 | Open Opportunities | List or "no requests" empty state; no error |
   | 4 | Open Bookings | Hosted gatherings / community / Most Engaged / redemption form load; no error (published site has no "No bookings yet": that is on an unmerged branch) |
   | 5 | Open the 4th tab, labelled **Availability** (internal key `offers`; there is no "Offers" tab on the published site) | "Your Availability" + "+ Post Availability" and "More ways to offer" (Packages · Rewards · Signature experiences) show; tapping "More ways to offer" opens it; no error. Post nothing |
   | 6 | Profile > "What does it usually cost?": tap **$$**, reload, then tap **$$** again to clear, reload | Selected after the first reload, cleared after the second; no error. (Not the description: description/name saves go through AI screening, which fails closed without Anthropic credit = SETUP-BLOCKED, not a website defect) |
   | 7 | Sign out | The published website has NO sign-out control (checked in source 1b8f0b7dd). Record NOT TESTED (finding W5); end the session by closing the InPrivate window |
   Write PASS/FAIL per row with the time. Any FAIL before 0348 = we fix before deploying; any FAIL after = STOP.
3. **Backup passphrase ready** (Bitwarden). On the day Claude runs the backup script (needs your OK: it creates a
   temporary read-only role on production), you download the encrypted file and confirm its sha256.
4. **Decide**: (a) may Batch 1 go before Tier 1 (recommended; Tier 1 then runs on the fixed database)? (b) close sign-up
   meanwhile (`disable_signup`), yes/no? (c) keep 0384 in Phase B (recommended)?
5. **Approve each file** with its code from `BATCH1_APPROVAL_PACKET_2026-11-25.md` (one message per file is fine:
   "approve 20270348:12372a27…a515").

## B. Tier 1 on the phone (build 87) — about 40 minutes
The exact list is `BATCH1_APPROVAL_PACKET_2026-11-25.md` "Tier 1 on build 87" items 0-10. The 2026-11-27 session was a
findings session and does **not** count as Tier 1. If Batch 1 is already deployed, Dating Browse, Crossed Paths and "Set
as main photo" should now WORK (record PASS/FAIL; before Batch 1 they are KNOWN defects, not FAILs).

## C. Anthropic credit (needed for Phase B and every screening check)
Follow `EXTERNAL_SERVICES_SETUP_2026-11-27.md` section 1: a SEPARATE Anthropic organization for staging (new email, own
billing, monthly limit), key set with `read -rs K && supabase secrets set --project-ref hxsioiiulubavhogzipo
ANTHROPIC_API_KEY="$K"; unset K`. Production's org: add credit only when you decide Phase B is near. Never paste a key in chat.

## D. Test accounts for Dating and Friends
A person shows in Dating only if their "What are you looking for?" includes **Go on dates**, their photo is screened and
the profile isn't hidden (after 0352 also a verified phone). Friends discovery needs **Open to meeting new friends** on
both sides. You need two such accounts on two devices (your iPhone + a second phone or a simulator), e.g. the phone-login
account + applereview. On each: Profile > Edit > "What are you looking for?" -> Go on dates (+ Make new friends);
Discover > People > Friends: turn on being discoverable when it asks (that screen holds the switch). Crossed Paths additionally needs both phones near each other.

## E. Manage Subscription
Settings > Manage Subscription opens Apple's native sheet: only a real TestFlight build on the phone can show it (finding
22). Check: the row opens the status section in place, "Manage" opens Apple's sheet, closing it returns to Settings.
Record what you see; nothing to buy.

## F. Native-language review
Machine-written strings in 10 languages wait for a native speaker. Practical minimum before outside users in a language:
`ui.appUpdate.*`, `ui.shared.errors.gatheringLimit`, `ui.onboarding.socialPlansTitle/Subtitle`, the cuisine and
Dating reason strings, and the item checklists named in CLAUDE.md. Send a reviewer the English + target line pairs
(Claude can export them per language on request).

## G. Later approvals (each its own message)
`moderate-photo` redeploy after 0349; Privacy sentence for 0351 (+ 0355/0357 later) published on main; taxonomy
inventory sync after merge (diff below); merge of `fix/device-findings-nov27` into main; build 88 (you run EAS);
website export publish; Phase B files.

## What Claude does without you
Code, tests, journeys and replays on the isolated local database, screenshots from fixtures, read-only production catalog
checks, packets and plans. Never: production writes, migrations, Auth/secrets, publishing, merging, EAS builds.
