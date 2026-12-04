# Business website on STAGING: W5, W4a, W4b, W4, B2, B1, B3 (2026-12-04)

Automated real-browser run (headless Chromium via Playwright, the `pwvenv` install) of the Build 89 website against the
real staging project `nearby-staging` (hxsioiiulubavhogzipo). Production untouched (every run checks that no request
reached production's host); nothing merged, published or deployed. One job at a time on staging (browser runs only;
no journey or catalog job ran beside them).

**What was tested:** a web export made 2026-12-04 from `post-p2/m7-m8` 2dee9fb39, whose app code is identical to the tag
`build-89-rc1-2026-11-30` (only journeys, docs, scripts and eas.json differ; the script refuses otherwise). Bundle
`AppEntry-7be23f55…` = byte-identical name to the 2026-12-02 export. Served locally at `http://127.0.0.1:8787/business/`.
Signed in as the staging fixture owners (W = "Staging Test Business W (not real)", manages 2 locations; W2 = another
fixture owner, no bookings) by a staging-only password session injected into the page (`run/session.sh`); no SMS.

**Evidence:** scripts, per-check JSON and 62 screenshots in `/workspaces/.nearby-verify/web-stg-1204/run/`
(`shots/`, `t*.json`). Not in Git (screenshots of fixture data; regenerate with the scripts).

## Results

| Item | Result | Checks | Notes |
|---|---|---|---|
| Smoke | PASS | 6/6 | signed in, staging fixture, requests only to staging, no page errors |
| W5 sign-out (B-1) | PASS | 28/28 | 1440 + 390: button in the header; double-click = one sign-out call; Login shows; session, drafts and pending email link removed; Back/Forward never show the dashboard; reload stays signed out; old refresh token refused by staging Auth (400). Admin review header NOT TESTED (no admin fixture) |
| W4a sheets (B-3) | PASS | 62/62 | 1280x600, all 10 sheets incl. the 3 request replies: sheet inside the window, last control reachable after scrolling; Post Availability Title fillable and keyboard Tab reaches Post |
| W4b saves (B-4) | PASS with open requirement | 26/28 | 1280 + 390: one save call, value stored on staging, no reload, scroll kept, "Saved" once, no full-page spinner; failed save keeps the typed value and stores nothing; staging value restored (price level NULL before and after). The 2 failures = owner's 2026-11-29 addition "browser refresh keeps the Profile tab": refresh lands on Home. **Never built** (recorded in the Coastal Coffee baseline, no commit implements it): open requirement, not a regression |
| W4 layout (B-2a..e, B-2g) | PASS with 1 usability finding | 98/100 | 1440 + 390, light + dark (dark = the in-app preference; the website does not follow the system appearance): header column + 56 px bar, tabs (one row, 14 px, icon beside label; equal phone tabs), address notice sized to text, no sideways scroll on any tab, content in the 1040 px column, grey helper text >= 4.5:1 everywhere, postings two per row at 1440 / one per row at 390 (3 labelled staging postings seeded then deleted), "Let Nearby understand" capped at 1440 / full width at 390. The 2 failures: Profile's Tell Nearby text box is 978 px wide at 1440 (inside its card; not one of the 9 page fields W4 capped) = USABILITY |
| B2 Bookings | PASS | 21/21 | W: confirmed visits first, no empty state; W2: "No bookings yet" first, before hosted gatherings; a failed `get_business_opportunities` read never shows "No bookings yet". B2 was already in this branch and main (commit 666a47854, via the build 88 merge): nothing to integrate |
| B1 personal vs business (B-6 API half + website) | PASS | 10/10 of 14 | as owner W through staging PostgREST: personal gathering created unlinked; business-hosted (naming W) linked; naming another account's business refused (`hosting_business_not_allowed`); a later update can't relink a personal one; website Bookings lists only the business-hosted one |
| B3 one Publish = one gathering (API) | PASS | 3/3 of 14 | same creation id twice = one row, second answer 409 naming the existing gathering; 5 simultaneous inserts with one id = one row (201 + 4x 409) |
| Cleanup | PASS | 1/1 of 14 | all test gatherings deleted, 0 left; stand-in screening rows removed |

Screening for B1/B3: staging has no AI provider, so before each run the service SQL recorded a labelled stand-in
"publish" result (`model = 'staging-test-standin'`, 1 h) for each exact test title, as the journeys do; removed after.
B1/B3 through the website's Host a Gathering UI = SETUP-BLOCKED (see F1 + no provider); the client Publish lock is covered
by Jest only.

## Findings

- **F1 (HIGH, website, new): only 2 of 36 edge functions answer a browser's CORS preflight.** Only
  `publish-business-logo` and `submit-business-application` handle `OPTIONS` / send `Access-Control-Allow-Origin`. On staging,
  `OPTIONS /functions/v1/screen-business-content` from origin 127.0.0.1 returns 401 "Missing auth" with no CORS headers, so the
  browser blocks the call (Post Availability on 2026-12-02: `net::ERR_FAILED`, "We couldn't post your availability right now").
  On the website this blocks every flow that calls a function: sending an offer, posting availability, business profile
  description/name saves, Host a Gathering and other public text (`screen-user-content`), the business AI assistant, read/plain
  language offer tools. The phone apps are unaffected (no CORS). Same source on main, so the published website almost certainly
  has it too (production not probed). Earlier "fails closed without Anthropic credit" readings of these website saves may have
  been this instead. Not fixed (owner decision: a shared CORS helper for every function the website calls + redeploy).
- **F2 (open requirement): refresh keeps the selected tab** (owner, 2026-11-29) never built; refresh returns to Home.
- **F3 (USABILITY): Tell Nearby text box 978 px wide at 1440** (W4 capped page fields, not this one inside its card).
- **F4 (observation, app-wide brand colour, outside W4's grey-text scope):** coral `#FF6B5B` as small text = 2.66:1 on white
  (tab labels when selected, "→" links); white on coral buttons = 2.8:1 light, ~3.2-3.35:1 dark; success green ✓ = 4.28:1.
  All under WCAG 4.5:1 for small text.
- **F5 (observation):** the website's dark mode is only the in-app stored preference; a browser/system dark setting is ignored.

## Not covered here (manual, see the checklist handed to the owner)
Safari; real-device keyboard/Tab feel; B-2f (every secondary website screen: Conversation, AI Assistant, Edit, Set Location,
Gathering, chats, Community, ViewProfile, Admin); W5 on the Admin review header; W1-W3 sign-in screen (B-5); the visual
judgement of every screenshot.
