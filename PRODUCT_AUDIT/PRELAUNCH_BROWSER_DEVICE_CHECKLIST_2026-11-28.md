# Pre-launch fixes: status + consolidated browser and physical-device checklist (2026-11-28)

Branch `post-tier1/prelaunch-privacy` (W1-W5, W4a, W4b, B3 0436, B1 0437, 0438-0440). 0435 lives on
`fix/device-findings-nov27`; B2 on `post-tier1/business-web-only`. Integration check only:
`integ/prelaunch-x-device-findings` (never merge). Nothing here is merged, deployed or published.

Result codes per row: PASS / FAIL / USABILITY / SETUP-BLOCKED (setup missing: never a failure, stays unverified) /
NOT TESTED. A result from an older build or an unpublished website is SETUP-BLOCKED, never FAIL.

## 1. Status (no item is closed until integration, regression and deployment verification are done)

| ID | What | Built | Local verification | Still open |
|---|---|---|---|---|
| W5 | Website sign-out | yes | headless (mock backend) | real browser (B-1) |
| W4b | Dashboard save keeps scroll + no full reload | yes | Jest + headless | real browser (B-4) |
| W4a | 10 business sheets scroll, Title reachable | yes | Jest + headless | real browser short window (B-3) |
| W4 | Desktop layout | yes (header, page colour, tabs, sized controls, sheet width, text contrast, card grid, page field cap) | Jest guard + headless 1440/390 (147/147, 2026-11-29) | real browser (B-2, B-2g) |
| W1-W3 | Sign-in screen (N mark, width, "We sent a code to {phone}") | yes | headless | real browser (B-5); native review of W3 (10 languages) |
| B2 | Bookings first + "No bookings yet" | yes, other branch | earlier headless | integrate + publish (own approval) |
| B3 / 0436 | One Publish = one gathering | yes | journeys, rollback 0 diff | phone (D-6) |
| B1 / 0437 | Personal vs business separation | yes | journeys, rollback 0 diff | browser + phone (B-6, D-7); remediation of existing links = owner |
| 0438 | Contact matching + people lists respect blocks / hidden / suspended | yes | journey 6/6, real PostgREST, rollback | real API on prod after deploy; exposure window decision (see audit doc) |
| 0439 | Sexual orientation private by default | yes | journey, real PostgREST 25/25 (shared) | phone (D-3), native review (10 languages) |
| 0440 | Birthday sharing opt-in | yes | journey, real PostgREST | phone (D-4), native review |
| 0435 | Gathering cuisine | yes, other branch | integration replay + journeys | phone (device-findings checklist) |

**Automated staging run 2026-12-04:** `STAGING_WEBSITE_RUN_2026-12-04.md` (W5, W4a, W4b, W4, B2, B1, B3 results + finding F1: website edge-function calls blocked by CORS).

## 2. Browser checklist (business website, real browser, real backend = staging; never production test data)

Run in Chrome + Safari at 1440x900 and 390x844 (responsive mode), light + dark where noted.

| # | Check | Expected |
|---|---|---|
| B-1 | Sign Out in the dashboard header and Admin review header; click twice fast | one sign-out; Login shows; Back does not reopen the dashboard; drafts + pending email link gone |
| B-2a | Desktop dashboard header | title + Sign Out inside the same centred column as the content; bar 56 px; no grey bands left/right |
| B-2b | Section tabs at 1440 | icon beside label, labels readable (14 px), tabs left-aligned; at 390 the phone tabs (equal width, stacked) |
| B-2c | Business name + address notice | sized to their text, not stretched across the page |
| B-2d | Tell Nearby "Let Nearby understand" button | not full page width at 1440; full width at 390 |
| B-2e | Secondary text (grey helper lines) | readable; light + dark |
| B-2f | Every website screen (Conversation, AI Assistant, Host a Gathering, Edit, Set Location, Gathering, chats, Community, Profile, Admin) | header aligned, Back works, screen's own header button (Conversation, CommunityChat, ViewProfile) still there |
| B-2g | Availability / More ways to offer > Packages / Rewards & Offers with 3+ items, window 1440 then 900 | two cards per row at >= 960 px, one per row below; Opportunities + Bookings always one per row; page text fields (customer notes, spend, Square code) no wider than 560 px |
| B-3 | Window 1280x600: open each of the 10 sheets (Post Availability first) | every field reachable by scrolling; Title can be filled; keyboard/tab order reaches Post |
| B-4 | Profile tab, scroll down, change a setting | page does not jump to top or reload; "Saved" shows once; a failed save keeps the typed value |
| B-5 | Sign-in at 1440 + 390 | N mark gradient visible; column centred, max 420; code screen says "We sent a code to {phone}" |
| B-6 | Coastal Coffee account: a consumer-app gathering vs Business Mode > Host a Gathering | only the Business Mode one appears in Bookings / Most Engaged |
| B-7 | B2 (after integration) | Bookings first; "No bookings yet" when empty |

## 3. Physical-device checklist (iPhone; Android where noted; the build that carries these changes, never build 87)

| # | Check | Expected |
|---|---|---|
| D-1 | Contacts: account A blocks B (Profile > Block); B taps Find friends from contacts with A's number saved | A never appears; unblock -> A appears |
| D-2 | Mutual friends on a profile after a block | the person who blocked you is not listed |
| D-3 | Profile > Sexual orientation switch | off by default; another account does not see orientation; on -> it shows (survives reload); Dating results unchanged |
| D-4 | Profile > Share my birthday switch | off by default: friend's Home has no birthday row; on -> row shows "in N days", never a year |
| D-5 | Screen reader on both switches | label + state read out |
| D-6 | Create a gathering on a slow connection / airplane mode toggled during Publish; triple-tap Publish | exactly one gathering; retry opens it |
| D-7 | Coastal Coffee account in the consumer app creates a gathering | not linked to the business (B1) |
| D-8 | 0435 cuisine (device-findings checklist) | per that checklist |

## 4. Decisions taken inside W4 (for owner review)

- Card grids (owner, 2026-11-29: finish W4 incl. card grids): ADDED for the three lists of independent, same-kind cards
  (Availability postings, Occasion Packages, Rewards & Offers), two across from a 960 px window (`webCardGridStyles`).
  Kept one per row: Opportunities + Bookings (cards carry their own actions and are scrolled to by request id from a push or
  email link), the profile groups (one expands at a time; a grid would reflow its neighbours). Home's "Today" tiles were
  already two across.
- Oversized inputs: the 9 text fields placed directly on a page are capped at 560 px (`webFieldStyle`); fields inside sheets
  were already inside the 640 px sheet.
- Sheet buttons stay full width inside their 640 px sheet (a form's own width, not the page's).
- Secondary text: darker on the website only (4.9:1 light, 5.5:1 dark); the phone app's palette is unchanged.

## 5. Verification history: every earlier failure, its cause and its correction (2026-11-29)

| Run | Failures | Cause | Correction | Clean rerun |
|---|---|---|---|---|
| v504 (B3 + B1 first run) | 50 journey tests in 4 files | Fixtures/expectations written before 0436/0437: notInterested (40) + gatheringRowPrivacy (56 assertions, same root) created a BUSINESS-HOSTED test gathering as a signed-in non-member, which 0437 now refuses ("You can't host this as that business"); locationAwareClientRequired expected the old header-only business link that B1 removes; preciseLocation's column list didn't know 0436's new insert-only column | b822a9152 (fixtures + expectations), d3fce897c | v505: 1612/1612 |
| v504 | 3 Jest (2 suites) | releaseGates + post-deploy tests require a packet row and post-deploy step for every new migration; 0436/0437 had none yet | c8d605336 (packet rows + steps) | v505: 627/627 |
| v507 (integration with 0435) | 3 real-API checks | (1-2) the 0348 API test assumed the exact 0348 grant list; on a tree past 0350/0351 those migrations ADD `id_verified` / `suspended_at` to the allowlist on purpose. (3) its own-row update wrote a column that 0373 screens, so the screening guard refused it | beb027c97: accepts exactly 0350/0351's columns only when their objects exist; own-update uses an unscreened column | v509: 33/33 |
| v507 | 4 Jest | (a) myProfileReads guard did not know `LATER_PUBLIC_PROFILE_COLUMNS`; (b) design-system codemod found new raw sizes in W4 files; (c) toggleRow guard counted the 2 new sharing switches; (d) webSignOut wiring guard looked for the header in the old place | be086c555 + ee9611c91 | v509: 642/642 |

Nothing was dismissed: each failing case was traced to a test that predated an intended change, fixed in the test, and
the whole suite rerun clean (v509, then v510w for the W4 grid).

**Fixture review (owner question, 2026-11-29): no client authorization coverage was weakened.**
- gatheringRowPrivacy + notInterested: only the CREATION of one business-hosted fixture row moved to server context (B1 now
  refuses a non-member naming a business, which is the new rule). Every assertion about who may READ that row still runs as
  real signed-in users. Who may CREATE a business-hosted row is tested in `personalBusinessSeparation` (0437's own journey).
- locationAwareClientRequired: the old expectation (header alone links the gathering) is the behaviour B1 removes; the
  "old client can't write for the selected location" assertion is unchanged, and a new case proves an explicit link works.
  On a DB without 0437 the old expectations still apply.
- preciseLocation: the first version ACCEPTED `creation_request_id` as unreadable without requiring it (a gap: a readable
  column would have passed this journey). Tightened 2026-11-29: the journey now records whether the column exists and
  REQUIRES it unreadable whenever it does. Passed on prod (column absent) 21/21.

**"Rollback 0440 -> 0435 = exact 0434 schema" (owner question): a label shortcut, not an accident.** The v509 test rolls
back 0440, 0439, 0438, 0437, 0436 (dump `rb436.sql` = the 0435 state), THEN deliberately rolls back 0435 as well (dump
`rb435.sql`) and compares that with an independent replay up to 0434: 0 lines. It then re-applies all six: 0 lines vs
before. 2026-11-29 added the missing middle comparison: `rb436.sql` vs a fresh replay up to 0435 (559/559) = 0 lines. So
rolling back 0436-0440 leaves 0435 exactly intact, and 0435's own rollback is exact too. All local; production is untouched
by any of it.

## 6. Deployment dependencies for 0436-0440 + fastest safe path (2026-11-29)

`deploy.js` refuses anything out of number order, so each of these needs every earlier migration recorded first. Beyond
order, real dependencies: 0437 needs 0359, 0418, 0424, 0427; 0438 + 0439 need 0382 (+ 0352, 0348); 0440 copies today's
newest function bodies. 0373+ need build 88 on every device (Wall B); 0382 also breaks build 87's Dating.

Live on production after 0348 (10 accounts, all owner/test; sign-up closed in Auth): orientation through
`people_visible_to_me` (2 profiles set), connected birthdays, contact matching / mutual friends / occasions across blocks,
business-linked personal gatherings (B1), duplicate Publish (B3).

| Path | What | Time to production | Risk |
|---|---|---|---|
| A. Number order (recommended) | Batch 1 (0349-0354) now -> 0355-0372 -> build 88 on every device -> 0373-0435 -> 0436-0440 | longest: gated on build 88 + ~90 approvals | none added; every file deploys exactly as tested |
| B. Carry the privacy parts into Batch 1 | contact / mutual-friend / occasion filters into 0352 (precedent: 0353 carries 0383); orientation + birthday opt-in would need NEW versions written against today's (0347/0348) function bodies | closes the 4 privacy items with Batch 1 | rewrites reviewed, approved-ready files: new hashes, full re-verification, a second copy of logic that 0382/0438-0440 later replace |
| C. Out of order | not possible (deploy.js), and must not be bypassed | n/a | n/a |

Recommendation: A, with one hard gate: **public sign-up stays closed until 0436-0440 are live and verified** (the exposure
then never reaches anyone outside the owner's own accounts). If sign-up must reopen before build 88, do B for the
contact-matching filters only (the CRITICAL one), into 0352, as already proposed; owner decision.

## 7. Ordered acceptance sequence

1. NOW (owner, published website = main's Option A export): Coastal Coffee baseline pass after 0348 -> report PASS/FAIL.
2. Batch 1, one at a time (0349 + moderate-photo, 0350-0354): `--check` code -> deploy code -> its checks -> phone spot-check
   on build 87 (photo upload after 0349; Dating Browse + Crossed Paths now load after 0348).
3. Staging candidate = `integ/prelaunch-x-device-findings` (all fixes + 0435 + B2): deploy to `nearby-staging` (approval B
   path, staging codes), staging build (`eas build --profile staging -p ios`, owner) + local website export against staging.
4. Browser section §2 (B-1 .. B-7) on staging, Chrome + Safari, 1440 and 390, light + dark.
5. Device section §3 (D-1 .. D-8) on the staging iPhone build; D-1/D-2/D-3/D-4 need two accounts.
6. Native-speaker review: W3, W5, 0439/0440 switch strings (10 languages each).
7. Production: remaining migrations in number order with build 88 released; post-deploy API checks for 0436-0440
   (`post-deploy.js`); then the same browser + device sections against production test accounts before sign-up reopens.
