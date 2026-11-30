# Build 89: the one remaining checklist (iPhone, browser, native review) (2026-11-29)

Everything below needs a person, a phone or a funded outside service; everything that could be automated was automated
first (results in section 5). Run on Build 89 only (never 87/88; a result from an older build = SETUP-BLOCKED, never FAIL).
Result codes: PASS / FAIL / USABILITY / SETUP-BLOCKED / NOT TESTED, Sev 1-3. Backend = STAGING unless a line says production.
Earlier checklists are folded in by ID; their own documents keep the exact steps.

## 0. Before you start (owner)

| # | Step | Why |
|---|---|---|
| 0.0 | **Make the next build number 89 (found 2026-11-30):** EAS keeps the build number remotely (`appVersionSource: remote`, `autoIncrement`); its last iOS build is 87, so the next production build would be **88**, and an enforced floor of 89 would then refuse the very build that carries the fixes. Run `! npx eas-cli build:version:set -p ios` and enter **88** (the next build then gets 89). Check: `npx eas-cli build:version:get -p ios` prints 88 before building, the finished build shows 89. | the version floor, `record-available --build=89` and every document say 89 |
| 0.1 | EAS build 89 from `post-p2/m7-m8` (exact commit recorded in CLAUDE.md), TestFlight, processed by Apple | the only build these checks count on |
| 0.2 | Staging iPhone build (`--profile staging`) from the same commit | staging-only checks (marked S) |
| 0.3 | Staging-only Anthropic org funded + key on staging; staging-only AWS IAM user (Rekognition + Comprehend) on staging | sections 3, 4 (otherwise SETUP-BLOCKED) |
| 0.4 | Website exported from the same commit, opened locally against staging | section 2 |

## 1. Carried forward (same steps, now on Build 89)

| IDs | Document | What |
|---|---|---|
| P, 1-7 | `BUILD88_DEVICE_CHECKLIST_2026-11-26.md` | pre-flight, Back navigation (screens patch), onboarding, Dating/Friends, business, removed/reworded, Phase 2 gated, app update screen (7a-7m on staging first) |
| D-1..D-8 | `PRELAUNCH_BROWSER_DEVICE_CHECKLIST_2026-11-28.md` s.3 | contact blocks, orientation + birthday switches, one Publish = one gathering (B3), personal vs business (B1), cuisine |
| device findings 1-40 | `BUILD87_DEVICE_FINDINGS_2026-11-27.md` | every "awaiting phone" item |
| Tier 1 | `FIRST_PHONE_SESSION_RUN_ORDER_2026-10-23.md` | session A / B |

## 2. Business website, real browser (staging) (mandatory before launch)

| IDs | Document | What |
|---|---|---|
| B-1 (W5) | prelaunch s.2 | Sign Out: once, Login shows, Back doesn't reopen (security, critical) |
| B-2a..g (W4) | prelaunch s.2 | desktop layout 1440 / 390, light + dark |
| B-3 (W4a) | prelaunch s.2 | all 10 sheets scroll at 1280x600; Post Availability Title reachable |
| B-4 (W4b) | prelaunch s.2 | a setting save never reloads the page or jumps to top |
| B-5..B-7 | prelaunch s.2 | sign-in, B1 separation, B2 Bookings |
| W-89a | new | change the logo: "checking" state, then the approved logo shows; nothing appears at a public address before approval |

## 3. New in Build 89 (P2-P5), iPhone

| # | Check | Expected |
|---|---|---|
| N-1 | (S) Change the business logo in the app | upload succeeds; logo shows only after approval; a refused logo never shows |
| N-2 | (S) Text check unavailable (staging: remove the Anthropic key for a minute): send a request note to one business, a partnership message, a customer -> business message | "Couldn't check this right now" + Try again; what you typed is kept; nothing sent; restore key -> Try again sends once |
| N-3 | (S) A held business message (non-English text while languages are uncalibrated) | the sender sees it as waiting; the business sees nothing and gets no alert; admin approves -> it appears + one alert |
| N-4 | (S) Gathering memory photo, two attendees | the poster sees "Only you can see this until it passes Nearby's photo check."; the other attendee sees nothing until approval; a refused photo shows "Not shared: ..." to the poster only |
| N-5 | (S) Music Mode: favourite tracks + shared playlist from Spotify | saves; a non-Spotify link refused with "One of these songs can't be shown on Nearby..." |
| N-6 | (S) 1:1 chat GIF | GIPHY GIF sends + shows |
| N-7 | (S) Group-plan chat, two phones | messages arrive at once (no wait, no "checking" label); a clearly abusive test message (high risk) is hidden after delivery from everyone but its sender + admins; an ordinary message is never hidden; reporting and blocking still work |
| N-8 | (S) Occasion group plan guest link opened signed out in Safari | until screened: "Some details are still being checked and will appear soon." (no title or names); after: title, who for, guest name; edit the title -> old title stays until the new one passes; a refused edit never shows |
| N-9 | (S) Shared night guest link | same as N-8 for title, guest name, stop label/title/subtitle; a removed public gathering stop reads "A gathering" |
| N-10 | Build 88 on a second device after the floor is enforced at 89 (staging) | update screen (88) / refused writes (87); no logo or message write gets through |
| N-11 | Larger text + VoiceOver on N-2, N-4, N-5 lines | readable, announced |

## 4. Staging service tests (automated scripts exist; blocked only on credentials)

| # | Test | Status |
|---|---|---|
| S-1 | Live Anthropic outage + recovery: provider alert once, queues pending, recovery decides each once | SETUP-BLOCKED (no staging key) |
| S-2 | Live AWS (Rekognition/Comprehend) outage + recovery | SETUP-BLOCKED (no staging IAM user) |
| S-3 | One alert seen end to end on an admin phone (M5) | SETUP-BLOCKED (S-1/S-2) |
| S-4 | CDN cache on the public logo bucket | DONE on staging 2026-11-29 (edge purge <= ~60 s; fetchers keep up to 1 h): production not tested |

## 5. Native-speaker review (10 machine-authored languages: es de fr pt ht zh vi tl ru ko)

Generated, never hand-collected: `node scripts/i18n/native-review-diff.js build-87-ios HEAD --markdown` lists every non-English
string added or changed since build 87 (2026-11-29: 327 keys / 2,533 strings across 47 namespaces; largest crossedPaths,
bizDash1, bizComp, shared, settings, empty, appUpdate). New in P2-P5 only: 4 keys / 40 strings (`gatheringMemories.checking`,
`gatheringMemories.notShared`, `musicMode.couldNotSave`, `musicMode.tryOtherTracks`). Also by hand: the English-only static
pages `docs/occasion-invite.html` + `docs/shared-night.html` (pending wording), sign-up page copy. A reviewer marks each
row OK / FIX (with the corrected text); fixes go into `scripts/i18n/strings/<ns>.json`, then the namespace is rebuilt.

## 6. Automated before this checklist (local unless noted)

Jest 650/650 suites (8,901 tests); the rest of the P5 run (exports, from-scratch replay through 0450, all journeys, 31
concurrency scripts, Storage API incl. the new old-build/forged-header/move/copy checks, rollback 0450..0444 + re-apply,
mutation, release-compat 0440 -> 0450) is recorded in CLAUDE.md with its results. Fallback guard: no older-database fallback
fires on a refusal. Staging CDN test done.

## Results go to the owner as

actual results / launch blockers / usability / fixes in priority order (same as Tier 1).
