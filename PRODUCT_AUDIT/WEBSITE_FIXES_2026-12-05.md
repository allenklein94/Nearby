# Staging website findings F1-F5: fixes, tests, staging deploy plan (2026-12-04/05)

Owner paste 2026-12-04: fix every finding of `STAGING_WEBSITE_RUN_2026-12-04.md` now. Branch `post-b89/website-fixes`
(from `post-p2/m7-m8` 682688855; worktree `/workspaces/.nearby-verify/wt-p3`). NOT merged, NOT published, NOT in Build 89.
**F1's 19 functions DEPLOYED TO STAGING ONLY (owner approved, 2026-12-05; section 2).** Production untouched (checked read-only
after the deploy: newest production function change is still moderate-photo v18 of 2026-11-29; no extra-origin secret there).

## 1. What changed

| # | Finding | Fix | Tests |
|---|---|---|---|
| F1 | 34 of 36 edge functions refuse a browser (no CORS) | ONE rule `_shared/webCors.js` via `_shared/serveWeb.ts` for the **19** functions the website can call (found by `scripts/web-check/websiteFunctionReach.js`, which scans every website-bundled file incl. calls through a variable). Preflight 204 only for Nearby's website origins (`thisisnearby.com`, `www.`, `allenklein94.github.io`) + `NEARBY_WEB_EXTRA_ORIGINS` (staging's local export only); exact origin + `Vary: Origin`, never `*`, never credentials; a foreign origin = 403 before the function runs (also blocks the no-preflight "simple request"); no Origin (phone apps, server, cron) = unchanged. Sign-in, RLS and ownership checks stay inside each function, after this. The two old `*` headers removed. The other 17 functions (webhooks, cron, push, phone-only) get no browser access. | `webCorsGuard.test.js` 16: allowed / foreign / look-alike / `null` / missing origin; signed in + signed out (function's own 401 stands); native unchanged; throw = 500 readable; 426 update answer; staging extra origin only where set; every header supabase-js really sends allowed; website-reachable set == serveWeb users; no function sets its own `Access-Control-*`. Real Deno server smoke (local). `deno check` error counts identical before/after. |
| F2 | refresh returns to Home | `?tab=<key>` kept in the address by `replaceState` (no history entries), website only; a push/email destination still wins; sign-out removes it (`utils/webDashboardTab.js`) | 6 Jest + browser 80/80 (Chromium + WebKit, 1440 + 390): every tab survives refresh, unknown value = Home, secondary screen refresh lands on its tab |
| F3 | Tell Nearby box 978 px | paragraph boxes capped at 680 px (`WEB_TEXTAREA_MAX`, your 640-720 range); form screens (Host a Gathering, Edit Gathering, Create/Edit Community) capped as a whole column at the same width in ONE place (`webFormFrameStyle`); phone + narrow windows unchanged | browser sweep: no text box > 720 px on any tab or form screen at 1440 |
| F4 | coral text 2.66:1, white on coral 2.8:1 | **Option B (owner, 2026-12-05): the coral stays.** Tokens (`src/theme.js`): `brand` = `primary` = `#FF6B5B` (dark `#ff4d6d`), the fill of buttons / selected chips; `onPrimary` `#140C0B` = text and icons ON a coral fill; `primaryBorder` (light `#E5533F`, dark = coral) = coral as a state line (selected outlines, switch tracks); `primaryText` (light `#C22424`, dark `#FC7383`) = coral as text/links on a page; `primaryMutedBorder` = the soft edge of a coral-tinted card (decoration only); `danger` (light `#C62F3B`, dark `#ff5056`) = errors + destructive actions only, always darker than the coral. 309 text uses + every white-on-coral label moved by codemod; success green 4.28 -> 4.71; static pages same roles | `design/coralContrast.test.js` (both modes, app + website palettes, no text in brand/primary, mutation-checked); browser sweep: every visible text >= AA on every tab, light + dark |
| F5 | website ignores browser dark | System / Light / Dark, System default (nothing stored = follows the phone/browser live); old stored choices kept; picker in app Settings + website Settings; html/body take the theme background (no white past the edge) | `appearancePreference.test.js`, `webPageBackground.test.js`; browser sweep A |

Found and fixed during the browser runs (same branch): accessibility states reach the DOM as ARIA on the website
(react-native-web 0.21 dropped `accessibilityState`: selected/expanded/checked/disabled were invisible to screen readers;
patch `react-native-web+0.21.2.patch`); browser Back closes the top screen / sheet / inbox instead of leaving the site
(`utils/webHistorySync.js`); welcome-card ✕ contrast.

**F4 decided (owner, 2026-12-05): Option B.** Contrast per state, computed from the tokens (WCAG 2.x), and guarded by
`design/coralContrast.test.js` for both the app and the website palettes:

| State | Light | Dark | Needs |
|---|---|---|---|
| button label on coral (rest, hover: the website has no hover colour change, selected chip) | 6.90 | 6.01 | 4.5 |
| pressed (react-native-web fades the whole button to 0.85 over the page) | 5.29-5.35 | 4.61-4.66 | 4.5 |
| coral text / links on page, card, raised card | 5.20-5.88 | 5.52-6.89 | 4.5 |
| coral state line (selected outline, switch track) | 3.29-3.72 | 4.56-5.68 | 3.0 |
| error / destructive text (`danger`) | 4.80-5.43 | 4.56-5.70 (was 4.35 on raised cards: **fixed 2026-12-05**, `#f2555f` -> `#ff5056`) | 4.5 |
| focus | the browser's own focus ring (no custom outline exists); the 2026-12-05 sweep saw a visible ring on every focused control | | 3.0 |

The light coral FILL against the page is 2.66:1: allowed (WCAG 1.4.11 needs the boundary only where it alone identifies the
control; every coral button carries its text, and selected states carry the `primaryBorder` line, 3.29-3.72:1).

## 2. Staging deploy of F1: DONE 2026-12-05 14:13-14:30 UTC (owner approved)

Result: secret `NEARBY_WEB_EXTRA_ORIGINS=http://127.0.0.1:8787` set on staging; the 19 deployed from the branch (function code
identical between the deployed commit and HEAD 80ea73df0+). Bundle hashes before/after (Management API): exactly these 19
changed, the other 17 identical, `verify_jwt` unchanged on all 36 (every function's version number rose by one because setting a
secret restarts them all). One deploy attempt hit a Supabase 502 and was retried. Logs: `/workspaces/.nearby-verify/cors-deploy-1205/`.

Verification (real staging, 2026-12-05):
- Preflight, all 19: allowed origin 204 with that exact origin; foreign origin 403, no CORS header; POST with no Origin (phone
  shape) and from a foreign origin = 401 signed out, as before (`submit-business-application`: 400 bad body / 403 foreign,
  it has no sign-in by design).
- Authorization, signed-in fixtures (`authprobe3.log` 16/16): owner of ANOTHER business -> 403 "You do not manage this business",
  a customer naming a business -> 403, phone shape (no Origin) -> the same 403 with no CORS header, a foreign site WITH a valid
  sign-in -> refused before the function (`origin_not_allowed`), signed out 401, forged token 401, the function's own 400
  readable by the page, every header supabase-js sends allowed, an internal function (send-push) still gives a browser no CORS.
  CORS is not authorization: every refusal above comes from the function's own checks, after the origin check.
- NOT yet seen: a successful (200) call through the browser, because every one of these functions needs the staging Anthropic or
  AWS key first (STAGING_SETUP_CHECKLIST 2.1 / 2.2).

Rollback (unchanged): redeploy the same 19 from tag `build-89-rc1-2026-11-30`; delete the secret.

### The plan as approved

1. Staging secret `NEARBY_WEB_EXTRA_ORIGINS=http://127.0.0.1:8787` (the local export's origin). Production never gets it.
2. `NEARBY_STAGING_REF=hxsioiiulubavhogzipo bash scripts/staging/functions-deploy.sh <the 19>` from commit 6ec44f18e or later.
   The 19: admin-sponsored-refund, business-ai-assistant, business-email, business-onboarding-assistant,
   business-stripe-connect-onboarding, cancel-sponsored-placement, create-business-payment-intent, create-sponsored-checkout,
   generate-introduction, moderate-photo, moderate-text, publish-business-logo, read-offer-creative, report-presence,
   review-login, rewrite-offer-plain-language, screen-business-content, screen-user-content, submit-business-application.
   Change in 17 of them = the one import line (`serveWeb as serve`); publish-business-logo + submit-business-application also
   lose their own `*` headers and OPTIONS branch. Plus the two new `_shared` files. No other function code differs from the tag.
3. Verify (Claude, read-only probes then the browser): preflight from `http://127.0.0.1:8787` = 204 with that exact origin on
   all 19; from `https://example.com` = 403, no `Access-Control-*`; a POST with no Origin = the same status as before; then the
   website flows (with no AI key they now reach the function and fail closed with "Couldn't check this right now", which is the
   correct outcome and proves the browser path).
4. Rollback: redeploy the same 19 from the tag; delete the secret.

The hosted gateway passes OPTIONS through to the function (staging's 401 "Missing auth" on 2026-12-04 came from the function's
own code, `screen-business-content`), so the fix inside the function is what browsers see.

## 3. Production (read-only, 2026-12-05)
One OPTIONS preflight each, origin `https://allenklein94.github.io`, no sign-in, no body:
`screen-business-content` 401 no CORS header, `business-ai-assistant` 401 no CORS header (so on the PUBLISHED website sending an
offer and the AI assistant cannot work today); `screen-user-content` + `publish-business-logo` 404 (not deployed on production,
they arrive with 0373+/0441). A production deploy of F1 needs its own approval and comes with the migration catch-up.

## 4. Browser runs on real staging (local export of 6ec44f18e, read-only: no saves)
Served at `http://127.0.0.1:8787/business/`, signed in as staging fixture owner W; every run checks no request reached
production and no token left Supabase. Scripts + JSON + screenshots: `/workspaces/.nearby-verify/web-stg-1204b/run/` (not in Git).

| Run | Engines | Result | Covers |
|---|---|---|---|
| t10_f2 (F2 refresh keeps tab) | Chromium + WebKit, 1440 + 390 | 80/80 | each tab after refresh, no history entries, secondary-screen refresh, unknown value, link parameters, sign-out |
| t11 sweep | Chromium + WebKit | 97/98, then WebKit rerun 49/49 | A appearance (System follows browser light/dark, page body follows too, stored choice wins, picker on the website); B contrast of every visible text on all 5 tabs + secondary screens, light + dark (0 below AA); C no text box > 720 px at 1440 (tabs + form screens); D keyboard (Tab through header + tabs, all 5 tabs reachable, visible focus ring on every focused control, Enter selects); E secondary screens (header title, in-app back, browser Back returns to the tab / stays on the site) |

The one failure (WebKit light, first run): four dashboard reads logged "Load failed" = WebKit's message for a request cancelled
in flight; same checks clean in WebKit dark and in the full WebKit rerun. Recorded as a flake, not a defect.
Jest 661/661 suites, 8,996 tests (6ec44f18e). Web export of 6ec44f18e clean; iOS export NOT run on this branch.

### Rerun after Option B (2026-12-05, local export of 32990ec05 against real staging, read-only)
| Run | Result | Covers |
|---|---|---|
| t12 button states (Chromium, light + dark) | first 8/24: **found a defect**, then **24/24** | every coral-filled control on the 5 tabs: label vs fill at rest, hover, mouse held down; keyboard focus ring; no production request. The defect: buttons with no explicit `activeOpacity` faded to react-native-web's default **0.2** while held (label 1.27-1.35:1). Fixed for the website in `patches/react-native-web+0.21.2.patch` (default 0.85, both module builds; guard in `coralContrast.test.js`, fails on a revert). |
| t11 sweep (Chromium + WebKit) | **98/98** | as before: appearance, contrast of every visible text on all tabs + form screens light + dark, widths, keyboard, secondary screens + Back |

Screenshots (updated, 46 files): `/workspaces/Nearby-screenshots-2026-12-05.zip` (B-* = each tab, both engines, light + dark;
S-* = button states rest/held + focus; E-* = Host a Gathering chips). Taken before one later spacing fix (the two Bookings empty
states now have a gap between them, 2026-12-05). Jest 661/661 suites, 9,010 tests at 80ea73df0; design + i18n suites after.

Residuals, recorded, not changed:
- **Phone app press feedback:** native buttons with no explicit `activeOpacity` still dim to React Native's standard 0.2 while a
  finger is down (the website patch doesn't reach iOS). 328 of 329 explicit values are 0.85 already. Changing the native default
  = a react-native patch + a new build; your call (recommended: yes, in the next candidate, for one consistent pressed look).
- **Dark mode: error red vs coral** are close in hue (`#ff5056` vs `#ff4d6d`; the error red has to stay darker than the coral and
  still reach 4.5:1, which leaves almost no room). Destructive actions are still told apart by shape: outlined, never filled
  (never colour alone). A truly separate dark error colour = changing the dark coral, a brand decision.

## 5. Screenshot review (status 2026-12-05: 1, 2, 3, 6, 7 FIXED; 4 and 5 = your call, kept as built)
1. **"Completed 0" beside three "Redeemed" cards** (Opportunities strip): not a data error. Completed counts only THIS month's
   business-confirmed visits (`utils/businessPipeline.js`) and those were in November, but the strip doesn't say "this month".
   Proposal: label "Completed this month" (11 languages). Also two words ("Completed" / "Redeemed") for one stage.
2. **Welcome card border is now the action red** (`#DC2E2E`) after F4: on a pink tint it reads like an error box. Proposal: tint
   border in `brand` coral (decoration, no text on it).
3. **Activity chips in Host a Gathering:** some chips show a photo thumbnail (Coffee, Foodie, Wine, Running ...), the rest repeat
   their group's emoji (every Food & Drink chip without a photo shows 🍔, every activity 🏃). Pre-existing.
4. **Form screens:** the header (Back + title) sits on the 1040 px column's left edge while the form is the centred 680 px column,
   so they don't line up at 1440. Kept as built (header full width by design); align only if you prefer.
5. **Tell Nearby:** text box 680 px, its button 480 px (the website's one rule for a lone button). Consistent with the rest; looks
   slightly unmatched here.
6. **Community Health tiles:** 3 + 2 grid that stops short of the card's right edge. Pre-existing.
7. "Your business is on the map · Add your address" reads as a contradiction for a business with a pin but no address. Pre-existing copy.

Outcomes (owner paste 2026-12-05; commit 0f6fe485e + this record):
1. FIXED: the strip says "Completed this month" (11 languages, 10 machine-authored = native review). Accurate: the figure is this
   month's business-confirmed visits only. "Redeemed" on the offer cards stays (per-offer state, a different word on purpose).
2. FIXED: coral-tinted cards (welcome card + 8 others) take `primaryMutedBorder`, a soft coral edge (decoration only), never the
   action or error red.
3. FIXED: every activity chip in Host a Gathering = its category tint + its name; no photo thumbnails, no repeated group emoji.
4. KEPT (your call): form header on the wide column, form centred at 680 px. Aligning them is a layout choice, not a defect.
5. KEPT (your call): Tell Nearby's button 480 px under a 680 px box, the website's one rule for a lone button.
6. FIXED: Community Health tiles grow to fill the card (3 + 2 rows reach the right edge).
7. FIXED: a business with a pin but no street address reads "📍 Your map pin is set · add your street address too"
   (`pinnedNoAddress`, 11 languages, 10 machine-authored).

## 6. Still not tested here (needs setup or a person)
- Any SAVE through the website flows F1 unblocks (offer, availability, profile text, Host a Gathering = B1/B3 through the UI,
  AI assistant): needs the staging F1 deploy (section 2) + the staging Anthropic key (`STAGING_SETUP_CHECKLIST_2026-12-05.md`).
- Real Safari on a Mac/iPhone (WebKit headless is close, not the same), real screen reader with the new ARIA states, your eye on
  the F4 colour change.
