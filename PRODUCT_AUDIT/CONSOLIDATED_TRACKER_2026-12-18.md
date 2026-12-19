# Nearby: the complete remaining list (2026-12-18, rechecked 2026-12-19)

ONE list. Replaces `OUTSTANDING_TRACKER_2026-12-18.md` (kept for its evidence notes). Built from: the master checklist, the Round 6
tracker, the preparation packs, the owner walkthrough, the rotation and PUSH-1 runbooks, the device checklists, the legal pack and
CLAUDE.md's open work. Production = database 0349, sign-up closed, 10 accounts, 1 business, 0 requests.
"Built" = on the branch, tested locally. Nothing in B-F counts as done.

## Update 2026-12-19 (after the owner's F1-F15 decisions)

| Item | Implemented | Local tests | Staging | Production | Phone |
|---|---|---|---|---|---|
| F2 age checks (0477, Apple/Google age range) | yes | yes | no | no | no |
| F4 analytics ids reset, allowlist | yes | yes | n/a | n/a | no; owner also turns on PostHog "Discard client IP data" |
| F10 Spotify hidden, subscription screen, location stripping | yes | yes | n/a | n/a | no |
| Build 90 | ready: `BUILD90_RUN_STEPS_2026-12-19.md` | yes | n/a | n/a | no |
| F8 website split | tool; both trees build clean, 43 of 43 files = live site | yes | n/a | no, needs approval | n/a |
| F11 stored media audit | tool ready | yes | no | after the rotation | n/a |
| Deployment order 0350-0477 | `DEPLOYMENT_SEQUENCE_0350-0477_2026-12-19.md` | yes | partly | no | n/a |
| One test sequence | `TEST_SEQUENCE_2026-12-19.md` (701 checks mapped) | n/a | n/a | n/a | no |
| Android | config + `ANDROID_READINESS_2026-12-19.md` | bundle only | no | no | no |

F13 facts: last backup 2026-11-28 17:40 UTC, encrypted, restored and compared, 27/27 stored files; manual only, so 21 days of changes
are not covered. Supabase Free makes none. Pro = $25/month, daily, 7 days, database only: stored photos are NOT in it, so our own
file backup stays. Point-in-time recovery = $100/month more; not needed at launch size.
F7 facts (24 h to 15:32 UTC): `codex_cli_rs/0.44.0`, 28 requests at 02:53 UTC from a Colombian network, no key, all refused (401/404);
no `opencode`; no outside request succeeded or carried a key. Owner: was it you?
F1 answer: one listed recovery admin can handle the first incident on someone else's account; a second, separate incident on the same
account needs another admin, and nobody can recover their own account in the app (the owner's own way back is the Supabase dashboard).
Intentionally deferred: F3, F6, F9, F12, F14, F15 (as decided).

Finished later on 12-19 (documents; nothing applied): credential history scan (none found) + split plan (F8), backup reconciliation (F13), App Store
pack, one-page credential steps (F5), DMARC text (F15), Anthropic cost page, detector overview. Terms of Service corrections (App Store
blocker S4) are now written on the draft branch `privacy/policy-rewrite-2026-12-06`, unpublished, for counsel.

F7, 24 h to 20:05 UTC, gateway log: every successful request came from Nearby Build 89 or Supabase's own runtime. No outside request
succeeded. Outside callers: 3 single browser-style calls (400) and `codex_cli_rs` (401; it also guessed function names `ai`, `api`, `chat`,
`claude`, `llm`, `proxy`, 4 times each, all 404). No sign-in failure in the auth log. Networks are kept shortened on purpose.

Rotation baseline 20:05 UTC (read-only): one key hash (GQ68I7n8), no lost push, outbox and network queue empty, 26 of 26 jobs active, 0 failed in
24 h, 0 open requests, 0 gatherings in the next 24 h, 10 accounts (newest 10-27). Only error: the 04:00 resweep's known no-credit 500.
This does NOT replace the check right before the start.

Finished 20:40-20:55 UTC. NEW 0478 (scheduler history): the job watchdog read the whole history of past job runs on every check and nothing
ever removed old runs (production holds 416,346 rows). On staging that made one check take 11 s every 15 minutes and pages load in 20-42 s.
Fix: reads only the newest rows (local copy with production's row count: 8.5 s -> 0.8 s, watchdog-alive check 85 ms -> 1.5 ms) and keeps 7 days.
IMPLEMENTED + LOCALLY TESTED (rollback and re-apply: 0 differences). NOT on staging, NOT on production; goes with stage H, own approvals.
Full rerun at 3c77811aa: journeys 1,861/1,861, unit tests 9,532/9,532. No app code changed since the Build 90 source.

Business website in a signed-in browser on STAGING (Build 90 code, Chromium + Safari engine): sign-out 28/28, sheets 62/62, saving keeps your
place 28/28, layout 100/100, bookings 21/21, gathering hosting + double Publish 14/14, button states 26/26, whole-site sweep 98/98 (49 Chromium,
49 Safari), tab kept on refresh 80/80 (40 + 40). Passed across several runs, not one: an earlier Safari run failed the sign-out check once, with
pages taking 20-42 s; the test waited a fixed 4 s and now waits for the result (1.8 s). Earlier Safari runs also logged "Load failed" lines,
most likely requests cancelled by a page reload; they did not come back in the last two runs, so that cause is NOT proven. Test rows and
sign-in files removed. Not covered: anything needing Anthropic credit, and a person looking at it (session 7).

WAITING FOR THE OWNER: staging Auth token (sign-in code ends 2026-12-27), Build 90 run, Anthropic credit + yes/no on the model change,
rotation start.

## A. Completed (no further action unless a check finds a defect)

| # | Item | Evidence |
|---|---|---|
| A1 | Old all-projects Supabase token | owner revoked 12-14; local copies removed |
| A2 | Staging key-rotation rehearsal, owner MFA | two full rotations passed 12-15; MFA tested 12-18 |
| A3 | Profile columns narrowed (0348), photo screening bound to the file (0349), push tokens private (0347) | LIVE, verified |
| A4 | Crossed-paths 48 h expiry, location-report purge, legacy gathering points cleared, gathering location + row privacy | LIVE |
| A5 | 13 source-less functions recovered; provider inventory (3 passes) | guards; `PROVIDER_INVENTORY_R6-8` |
| A6 | GitHub Pages rehearsal, weekly credential-expiry check, App Store age rating (18+), Build 89 on TestFlight | done |
| A7 | Alert emails + paused-job alert on staging (0468-0471), deletion record mirror on staging | verified 12-13 |
| A8 | Candidate branch fully re-verified 2026-12-19 at 0f26af839: 8 tests had failed since the photo/video location fix (its full run predated it); fixed, plus a raw error shown when a photo can't be converted | Jest 9,477/9,477, app + website exports, 447 website browser checks (`/workspaces/.nearby-verify/v652`); journeys 1,851 on 12-18, no server change since |

## B. Built and tested, awaiting deployment or publication (each needs approval)

| # | Item | What exists | Waits for |
|---|---|---|---|
| B1 | **Exposed production key rotation** | steps ready; NOT rotated (the 12-18 and 12-19 windows passed). Read-only recheck 12-19 13:35 UTC: one key in use, no lost push, scheduled jobs healthy | owner at 12:31 AM ET; first in line, nothing else goes before it |
| B2 | PUSH-1 (0473 + send-push) | local 1,835 journeys + new 9/9 | staging approved AFTER B1; production separately |
| B3 | Outside heartbeat: Cloudflare Worker + 0474 (alert when checks stop) | local, incl. a real Worker run | B1, then C-owner keys, staging, production |
| B4 | 0475: weather provider gets a ~7-mile area, not the exact position | NEW 12-18; journey fails on the old version | staging + production approval |
| B5 | 0476: backlog alerts for four queue jobs (W2) | NEW 12-18; 7/7, 6 fail without it | staging + production approval |
| B6 | Stage A: 0350-0371 | plan ready | backup passphrase, Privacy sentences, one code per migration |
| B7 | 0372 + 0373 (offer + public-text screening) | built | production Anthropic credit (E1) |
| B8 | 0374-0472, number order (99 files; 0442/0445/0447 also need the Build 89 floor + strict mode) | built; on staging | B6, B7 |
| B9 | Deletion record outside the database in production (0466 + 0467 + R2 keys) | staging on; production bucket verified | B8 + owner keys |
| B10 | Phone-only sign-up hook (0367) + its switch; sign-in protection settings (B5 Auth); CAPTCHA switch; account-recovery (0375) | built, scripts ready | B8 + decisions F |
| B11 | Business website re-export (blank-dashboard fix, sign-out, sheets, layout, dark mode, browser access for 19 functions, availability description) | staging browser runs passed | publish approval; some parts need B8 |
| B12 | Live-location page fix (`docs/track.html`): own map code, one failed refresh no longer ends the share | 13/13 browser | publish approval |
| B13 | Guest pages with screened text (0449) | built | published together with 0449 |
| B14 | Domain cutover thisisnearby.com | packet + check ready; HTTPS on the domain fails until then | approval |
| B15 | Privacy Policy rewrite (Resend, GitHub Pages, Web Risk, OpenWeather, OpenStreetMap, Cloudflare, Jitsi added; Brevo kept: in use) | draft branch | counsel + owner; several sentences publish WITH their migration |
| B16 | Taxonomy code inventory sync (production) | plan ready | approval, after merge to main |
| B18 | Minimum app version: 0434 live, floor 89 switched on, then strict mode | built; three separate approvals | B8, all phones on Build 89+ |
| B19 | Edge functions that deploy WITH their migration (`RELEASE_INVENTORY_2026-11-27.md`), incl. review-login, which first needs the `REVIEWER_EMAIL` secret | source in repo, checked | B6-B8; owner sets the secret |
| B20 | Abuse detectors, all OFF (behaviour signals, similar photos, shared website): each has its own switch, approval and Privacy sentence | built | B8 + B15 |
| B17 | Merge to main | branch is main's successor | approval: it publishes `docs/` |

## C. Build 90 and phone / browser checks

| # | Item | Who |
|---|---|---|
| C1 | **Build 90** (scope frozen; NOT started). Must include today's **Discover crash fix**: in Build 89 Discover crashes as soon as one gathering exists nearby; and the **photo/video location fix** (found today: Build 89 and older send iPhone videos and most library photos with the exact place inside the file) | approval + owner runs EAS |
| C2 | Contents to confirm on the phone: Back on Edit Profile, loading mark, failed-read notices, Home tiles, People header, dark mode, 24 bundled covers, permission texts, shared-phone sign-out; **a chat video and a library photo taken with location on arrive upright, playable and without the place** | iPhone |
| C3 | Three checks one at a time: Set as Main Photo, Dating Browse, Manage Subscription | iPhone |
| C4 | Tier 1, then session A (your run) and B (someone new) | iPhone; test data needs a new date + approval |
| C5 | Two-phone checks: friend joins, someone leaves, waitlist, invites, friend nearby, notifications quiet-when-shown, share in a chat | two phones |
| C6 | The feature checklists in `PRODUCT_AUDIT/*CHECKLIST*` (54 files) (items 13-160, ideas 156/169/170, check-in window, perks, offers, video) | iPhone; most fold into C4/C5 |
| C7 | Android: no build has ever existed | decision: before or after iOS launch |
| C8 | Business website in a real browser with a signed-in business: all tabs, sign-out, settings save, availability, gathering, offer | owner; offer needs E1 |
| C9 | Real SMS: new phone sign-up (0(f)), recovery test with two numbers (R10) | owner, after B10 |
| C10 | Real end-to-end push: two replies, dead device, forced-401 (PUSH-1) | staging phone build, after B1 |
| C11 | Existing-session suspension test; signed-in API tests for items 147/148; deletion + block tests on production | Claude, after B8, approval for writes |
| C12 | RevenueCat customer deletion + sandbox subscription warning | owner sets up the project |
| C14 | Real-API limit checks on production (gathering chat, gathering creation, friend requests) and the two-business identical-image upload that 0414 requires before it may deploy | Claude + real test numbers, after B8 / E1 |
| C15 | App Store submission itself: listing text, screenshots, App Privacy answers, reviewer sign-in. NEW 12-19: no document covers it | owner + Claude, on the final build |
| C13 | Native-speaker review: 327 keys (Builds 87-89) + 41 keys since; French tu/vous choice | reviewers |

## D. Business Mode (pulled together; also listed above)

| # | Item | State |
|---|---|---|
| D1 | Settings save jumped to the top; sheets couldn't scroll; no sign-out; personal gatherings linked to the business; double Publish | built (W4a, W4b, W5, 0437, 0436); C8 + B8 |
| D2 | Availability description cut off | reproduced and fixed today; 172/172 browser checks, 7 languages, 320-1440 px; C8 |
| D3 | Customer-read data hidden from the business (0422), visit confirmation by the business (0430-0432), phone + website (0423) | built, on staging; B8 |
| D4 | Offers: screening, retries, safety, evidence (0372, 0414-0416, 0420) | built; E1 |
| D5 | Several locations per business (0424-0427) | built, frozen; B8 + hosted staging check |
| D6 | Business email alerts in production | staging works; production secrets = owner |
| D7 | Real businesses: 10-20 with address, hours, offers | owner, before launch |

## E. Waiting on someone outside, or on spending

| # | Item | Waits for |
|---|---|---|
| E1 | Anthropic credit (staging + production, low-balance alert, spend limit). Blocks: hand-written offers, public-text screening, AI search, group-chat + guest-page screening, gates M1/M5/M6/M11/M12 | owner purchase |
| E2 | AWS staging user (photo outage test, memory-photo storage) | owner, no cost to set up |
| E3 | Supabase reply on the old-signing-key admin route (open since 10-28) | Supabase |
| E4 | Google's written answer on showing Google places | owner sends the question |
| E5 | Counsel: legal pack L1-L16 (sensitive data, retention, facial analysis, transfers), sponsored terms | counsel |
| E7 | Supabase's answer on how long old database logs keep the one former precise sighting value (item 148) | owner asks support |
| E6 | Stripe live mode, sponsored placements | owner + counsel; stay off at launch |

## F. Your decisions

| # | Decision | Recommendation |
|---|---|---|
| F1 | Recovery R1-R9 (design, support address, second admin, residual SIM-swap risk, wording, rehearsal) | approve as built; name a second admin before launch |
| F2 | Age assurance: Apple's age-range API, stronger checks, no-profile reads, re-check on the final build (AR1-AR6) | AR1 + AR3 before launch |
| F3 | Photos stolen from outside, different phone + number re-entry, private chats scanned only after reports | already accepted; revisit on real abuse |
| F4 | Analytics (PostHog) when an account is deleted. CORRECTED 12-19: events carry no account id, so a per-person server deletion has nothing to look up. Also: the phone never resets its analytics id, so two people sharing a phone count as one | reset the analytics id at sign-out and deletion (small app change, needs a Build 90 exception); counsel confirms it is enough (L5) |
| F5 | Cloudflare read-only token slightly wider than planned | trim, or accept (read-only) |
| F6 | Email sign-in relay: keep Brevo or move to Resend (one provider fewer) | after launch |
| F7 | Outside probing of production functions. CHANGED 12-19: not one tool. In 23 h about 50 one-off calls from home internet addresses in some 20 countries tried nearly every function by its real name, plus one `codex_cli_rs` client guessing AI names; all refused, none with a credential | nothing to answer unless `codex` / `opencode` was you; the names are readable in the public repository, see F8 |
| F8 | Separate public website repository from the private app code. RAISED 12-19: the public repository is the likely source of the function names in F7, and it also publishes the audit documents | decide now, do it with the domain cutover (B14); GitHub Pages needs a public repository, so the website moves first |
| F10 | Spotify sign-in: its tokens are still refreshed on the phone; moving that to the server is REQUIRED before outside users connect it | hide "Connect Spotify" at launch, build the server part after (0 accounts use it) |
| F11 | Pictures already stored on production that may carry a place (owner's own accounts only) | let Claude check read-only after B1, then clean or delete what is found |
| F12 | ID-photo verification: uploads stay closed until its retention rules are switched on (0400) | leave off at launch |
| F13 | Production backups: Supabase Free plan = no automatic backups, no point-in-time recovery, logs kept 1 day. NEW here 12-19. Today the only backup is the manual encrypted one before each deploy | move to the Pro plan before outside users (spending) |
| F14 | `item168_backup` (old category snapshot) can be dropped once item 168's four follow-ups are done | later, your explicit order only |
| F15 | Email policy for the domain (DMARC) is still "monitor only" | tighten after B14 and a few weeks of clean reports |
| F9 | Second look at places: dating % badge, Home length, G1 businesses in Discover | after C4 |

## Gate map (owner gates M1-M13: none may be waived)

M1 = B7 + E1. M2, M3, M7, M8, M10 = B8. M4, M13 = B8 + B18. M5 = B8 + E1 + E2 (email and paused-job alerts already pass on staging).
M6 = E1. M9 = C1 (only Build 89+ in use; now Build 90). M11 = B8 + E1. M12 = B13 + E1.

## G. Claude's own queue (no approval needed, not before B1 is verified where marked)

1. 05:13 UTC, before the next rotation window: read-only pre-checks, started by you in an open session (no schedule survives a restart). 2. After B1: PUSH-1 and heartbeat on staging; remove staging test functions.
3. Staging sign-in code: valid to 2026-12-27 23:59 UTC, renew before then (needs the owner's staging Auth token; the automatic renewal workflow is not on main yet).
4. Low priority: the app sends 3-4 identical approximate-location reports within seconds (wasteful, harmless); frozen for Build 90.
5. GitHub's heartbeat schedule still has gaps (8 runs in the last 36 h instead of 144) until B3 is on.
6. Branches checked 12-19: the only app work on another branch that is not in the candidate is `constants/webAddresses.js` (app links to the new domain), held for after B14 on purpose.

## H. Launch day

Sign-up is reopened only when B1-B13, B18, C1-C5, C8-C13, D7, E1, F1-F2, F10-F13 and C14-C15 are done, then one real new phone sign-up.
After launch, on evidence only: AI extras, Android (if chosen), shared campaigns, Places, relationship tools, distance widening.

## Appendix: the phone / browser checklists behind C6 (50; results are recorded in each file)

- `BUILD88_DEVICE_CHECKLIST_2026-11-26`
- `BUILD89_CONSOLIDATED_CHECKLIST_2026-11-29`
- `BUSINESS_WEBSITE_RELEASE_CHECKLIST_2026-11-22`
- `FIRST_DEVICE_SESSION_CHECKLIST_2026-09-19`
- `GATHERING_CHECK_IN_WINDOW_DEVICE_CHECKLIST_2026-10-17`
- `IDEA_156_FRIENDS_LIST_FIRST_DEVICE_CHECKLIST_2026-10-17`
- `IDEA_169_SOUND_CUES_DEVICE_CHECKLIST_2026-10-18`
- `ITEM_120_MAP_AREA_ACTIVITY_DEVICE_CHECKLIST_2026-10-16`
- `ITEM_121_DATING_CONSENT_DEVICE_CHECKLIST_2026-10-16`
- `ITEM_122_GATHERING_MEMORY_DEVICE_CHECKLIST_2026-10-16`
- `ITEM_123_MEMORY_COUNT_ON_PAST_CARD_DEVICE_CHECKLIST_2026-10-16`
- `ITEM_13_OFFER_PROGRESS_DEVICE_CHECKLIST_2026-10-16`
- `ITEM_143_WAITLIST_PROMOTION_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_145_GATHERING_DIRECTIONS_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_146_PRECISE_LOCATION_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_147_NON_PUBLIC_GATHERING_ROWS_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_148_STORY_SIGHTING_LOCATION_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_153_NOT_INTERESTED_DEVICE_CHECKLIST_2026-10-17`
- `ITEM_160_PLANS_REPLY_COUNT_DEVICE_CHECKLIST_2026-10-18`
- `ITEM_28_FRIEND_JOINS_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_32_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_34_PLAN_COMPLETE_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_36_WEATHER_LAYER_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_37_STRONG_MATCH_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_39_FRIEND_NEARBY_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_40_FRIEND_ACTIVITY_COLLISION_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_41_FRIENDS_PLANNING_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_43_GATHERING_FORMATION_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_44_PIN_TO_SHEET_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_45_ASK_UNDERSTOOD_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_46_REFINE_NEXT_STEP_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_47_OFFER_COUNTDOWN_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_48_SIGNAL_RECEIVED_DEVICE_CHECKLIST_2026-10-11`
- `ITEM_49_LIVE_CUSTOMER_PREVIEW_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_51_FIRST_OFFER_CONFIRMATION_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_52_FIRST_REDEMPTION_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_53_PLANS_THIS_MONTH_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_54_NOTICED_ACTIVITY_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_55_NEARBY_PULSE_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_62_REPLY_PUSH_REPLACE_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_82_CREATE_FROM_ASK_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_84_REQUEST_FROM_ASK_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_86_SEARCH_TO_PEOPLE_DEVICE_CHECKLIST_2026-10-12`
- `ITEM_93_INTENT_VISIBILITY_DEVICE_CHECKLIST_2026-10-15`
- `OFFER_EXPERIENCE_DEVICE_CHECKLIST_2026-10-10`
- `OFFER_SCREEN_WIDE_MOTION_DEVICE_CHECKLIST_2026-10-12`
- `PERK_REDEMPTION_DEVICE_CHECKLIST_2026-10-12`
- `PRELAUNCH_BROWSER_DEVICE_CHECKLIST_2026-11-28`
- `UNDERSTOOD_CHIP_REMOVAL_DEVICE_CHECKLIST_2026-10-15`
- `VIDEO_SCREENING_DEVICE_TEST_CHECKLIST`
