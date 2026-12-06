# 20270382 + 20270411: mandatory privacy fixes, earliest safe production path (owner, 2026-12-06)

Prepared only. Nothing deployed, no production write. Each step keeps its own approval.

## 1. What is exposed on production today (read-only check, 2026-12-06)

- Ledger: through **20270349**.
- **Profiles:** any signed-in account can read a profile by id if it is screened and not hidden: rule `(auth.uid() = id) OR (photo_verified AND NOT profile_hidden)`, with no block check. `viewer_may_read_profile` (0382) is absent.
- **Host attendance:** the host branch of "Users see own interest or gatherings they host" is `auth.uid() = user_id OR auth.uid() = host`, with no block check. 0411 is not live.
- **Real-world exposure right now:** none from outsiders. Production has 10 accounts (all the owner's), 0 blocks, and public sign-up closed in Auth. Both fixes are launch blockers: they must be live and verified before sign-up reopens, which the deployment sequence already requires (step 12 gate).

## 2. Why they can't simply go first

- `deploy.js` (`scripts/migrations/ledger.js`) refuses any version older than one already recorded.
- Deploying 0382 now would therefore make 0350-0381 **permanently undeployable**, and deploying 0411 would do the same to 0350-0410.
- Version numbers are 8-digit dates, so there is no slot between 0349 and 0350 for a separate hotfix.
- So the earliest *safe* path is the existing number order. The work is in removing each gate quickly, not in skipping.

## 3. Dependencies of the two migrations themselves

| | Needs before it | Build compatibility | Rollback |
|---|---|---|---|
| 0382 | 0352 (`person_discoverable`), 0363 (behaviour signals), 0381 recorded | Build 87: Dating Browse fails **closed** (fewer people, never more data). Build 89: uses `browse_dating_candidates`; release-compat 15/15 at every boundary 0349-0450. | `scripts/rollback/20270382_profile_anti_scraping.rollback.sql` (bc3e42ad51a9) |
| 0411 | 0410 recorded; uses `viewer_blocked_either_way` (live) | Server only; every build, 87 included, unchanged. | `scripts/rollback/20270411_host_attendance_respects_blocks.rollback.sql` (538de99dcb82) |

- Approval codes in `MIGRATION_APPROVAL_PACKETS_0348-0433.md`; the file hashes still match (checked 2026-12-06):
  - `20270382:a2fb1cce7b33e4ebaf415f1e291be58d24ff5392da32ec9911213c28a6a6f9e2`
  - `20270411:6993492ca2feba33704096a98f948b4026f8258cbde8c39380fe519ca58ac6bc`

## 4. Earliest safe sequence (references `DEPLOYMENT_SEQUENCE_0349-0440_2026-11-29.md`)

| Stage | Migrations | Gate | Needs paid service? |
|---|---|---|---|
| A (can start now) | 0350-0354, then 0355-0372 | Same-day encrypted backup (temporary-role script), per-migration `--check` + deploy code, post-deploy checks; `screen-business-content` at 0372 | No. With no Anthropic credit, 0372 refuses new business offer text (fails closed); production has 0 requests, so there's no practical effect. |
| B (Wall B) | 0373-0381, then **0382** | Build 89 on every device + build 87 retired (expired on TestFlight, no App Store release below it); website re-exported + published; 0375 account-recovery gates; `moderate-photo` + sweep before 0380 | **Yes, effectively.** 0373 screens public text server-side and fails closed: without Anthropic credit on production's organization, nobody can save a gathering title, bio or other public text on production. |
| C | 0383-0410, then **0411** | Google Web Risk key before 0396 (or the owner accepts link checks answering "unavailable"); `delete-account` redeployed right after 0402; 0407/0408 need build 89's client (present) | Same as B. |

**Decision needed from the owner, to reach 0382/0411 without funding Anthropic:**
- Option 1 (recommended): run stage A now, and fund production's Anthropic org before stage B. Public text keeps working throughout.
- Option 2: run A, B and C with Anthropic unfunded and accept that public text can't be saved on production in that window. No outside users are affected (sign-up closed), but it also blocks your own production testing of Create.

A rule change in `deploy.js` to allow skipping is **not** recommended: it would retire the skipped migrations' protections for good.

## 5. Verified on staging (staging runs 0382 + 0411 since 2026-11-30)

Script: `scripts/replay/block-privacy-api.js`.
- Real hosted API; three labelled accounts with verified fictional phones; real tokens; plain id-filtered reads, embeds, direct inserts and RPCs (what a modified client could send).
- Result 2026-12-06: **31 passed, 0 failed, 0 leftovers** (log `/workspaces/.nearby-verify/v615-block-api.log`).
- Rerun 2026-12-06 (second pass, extended): **45 passed, 0 failed, 0 leftovers** (log `/workspaces/.nearby-verify/v616/block-api.log`). Added: 1:1 chat history read and 1:1 message send in both directions and both block directions (the app's `block_and_unmatch` deletes the chat; phase 2 restores it so the read/send RULE is tested, not an empty table), each side's gathering-chat lines hidden both ways while both still attend, and a list scan of profiles by id (`id=in.(...)`) that skips someone who blocked the reader.
- Every read was first proven to WORK with no block.

**With the host blocking the person:**
- The host can't read the person's attendance row, by id or through an embed.
- The person can't read the host's profile, or a gathering of the host's they don't attend.
- The person can't join the host's other gathering, can't send a friend request, and their wave never reaches the host.
- The same holds in the other direction for friend requests and waves.
- An unrelated attendee is unaffected (no over-blocking).

**With the person blocking the host:**
- The host can't read the person's attendance row or profile (direct or embedded).
- The host's other gathering stays hidden from the person.
- The host's friend request and wave are refused or never shown.

**By design (owner decisions, not leaks):**
- A blocker still reads the profile of someone on their own block list.
- Someone ALREADY approved for a gathering keeps that gathering and its meet-up point after a block (recorded in 0411).

**Not testable on staging:** stories (paused by 0388; memory photos stay hidden until AWS screening approves them, so no readable baseline exists); their read rule hides a poster blocked either way (policy read, not run). Business messages: their read rule already hides a sender blocked either way (an inline `blocks` check, a style residual listed in CLAUDE.md, not a leak); not changed by 0382/0411, not run here.

**Inconclusive:** questions are refused on staging even without a block (no AI key, so the content check fails closed). The block's own refusal of a question rests on the rule: insert needs the gathering visible.

**Cached data:** server reads have no cache. The client side was checked separately: the host's attendee list no longer keeps old rows on a failed re-check (`blockedFailSafe.test.js`).

## 6. Per-step checks when 0382 / 0411 deploy

- **Before:**
  - backup < 24 h
  - `--check` with the check code
  - staging rerun of `block-privacy-api.js`
- **After:**
  - the journeys `profileAntiScraping`, `profileColumnPrivacy`, `blockedAttendeePrivacy` on production (rolled back)
  - a production version of the same API test with dedicated test accounts (needs owner approval: it creates accounts and blocks, then deletes them by id)
- STOP on the first failure; rollback only with the owner's decision.
