# Staging website findings F1-F5: fixes, tests, staging deploy plan (2026-12-04/05)

Owner paste 2026-12-04: fix every finding of `STAGING_WEBSITE_RUN_2026-12-04.md` now. Branch `post-b89/website-fixes`
(from `post-p2/m7-m8` 682688855; worktree `/workspaces/.nearby-verify/wt-p3`). NOT merged, NOT deployed (staging or
production), NOT published, NOT in Build 89. Production untouched: one read-only browser-style preflight (below).

## 1. What changed

| # | Finding | Fix | Tests |
|---|---|---|---|
| F1 | 34 of 36 edge functions refuse a browser (no CORS) | ONE rule `_shared/webCors.js` via `_shared/serveWeb.ts` for the **19** functions the website can call (found by `scripts/web-check/websiteFunctionReach.js`, which scans every website-bundled file incl. calls through a variable). Preflight 204 only for Nearby's website origins (`thisisnearby.com`, `www.`, `allenklein94.github.io`) + `NEARBY_WEB_EXTRA_ORIGINS` (staging's local export only); exact origin + `Vary: Origin`, never `*`, never credentials; a foreign origin = 403 before the function runs (also blocks the no-preflight "simple request"); no Origin (phone apps, server, cron) = unchanged. Sign-in, RLS and ownership checks stay inside each function, after this. The two old `*` headers removed. The other 17 functions (webhooks, cron, push, phone-only) get no browser access. | `webCorsGuard.test.js` 16: allowed / foreign / look-alike / `null` / missing origin; signed in + signed out (function's own 401 stands); native unchanged; throw = 500 readable; 426 update answer; staging extra origin only where set; every header supabase-js really sends allowed; website-reachable set == serveWeb users; no function sets its own `Access-Control-*`. Real Deno server smoke (local). `deno check` error counts identical before/after. |
| F2 | refresh returns to Home | `?tab=<key>` kept in the address by `replaceState` (no history entries), website only; a push/email destination still wins; sign-out removes it (`utils/webDashboardTab.js`) | 6 Jest + browser 80/80 (Chromium + WebKit, 1440 + 390): every tab survives refresh, unknown value = Home, secondary screen refresh lands on its tab |
| F3 | Tell Nearby box 978 px | paragraph boxes capped at 680 px (`WEB_TEXTAREA_MAX`, your 640-720 range); form screens (Host a Gathering, Edit Gathering, Create/Edit Community) capped as a whole column at the same width in ONE place (`webFormFrameStyle`); phone + narrow windows unchanged | browser sweep: no text box > 720 px on any tab or form screen at 1440 |
| F4 | coral text 2.66:1, white on coral 2.8:1 | three shared tokens: `brand` (identity coral, decoration only), `primary` (fills: white on it >= 4.5:1; light `#DC2E2E`, dark `#DE2150`), `primaryText` (coral text/icons >= 4.6:1 on every surface; light `#C22424`, dark `#FC7383`); 309 text uses moved by codemod in 114 files; success green 4.28 -> 4.71; static pages same roles | `design/coralContrast.test.js` (both modes, app + website palettes, no text in brand/primary, mutation-checked); browser sweep: every visible text >= AA on every tab, light + dark |
| F5 | website ignores browser dark | System / Light / Dark, System default (nothing stored = follows the phone/browser live); old stored choices kept; picker in app Settings + website Settings; html/body take the theme background (no white past the edge) | `appearancePreference.test.js`, `webPageBackground.test.js`; browser sweep A |

Found and fixed during the browser runs (same branch): accessibility states reach the DOM as ARIA on the website
(react-native-web 0.21 dropped `accessibilityState`: selected/expanded/checked/disabled were invisible to screen readers;
patch `react-native-web+0.21.2.patch`); browser Back closes the top screen / sheet / inbox instead of leaving the site
(`utils/webHistorySync.js`); welcome-card ✕ contrast.

**Design decision for you (F4):** action buttons move from `#FF6B5B` to a deeper coral-red `#DC2E2E` (white text needs it for
4.5:1). The logo, gradients and glows keep `#FF6B5B`. The other way to pass is keeping the `#FF6B5B` fill with a dark label
(`#2D2420`, 5.4:1). The screenshots are the place to judge it; neither is shipped.

## 2. Staging deploy plan for F1 (prepared, needs your approval; nothing deployed)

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

## 4. Browser runs on real staging (local export of this branch, read-only: no saves)
See section 5 (filled in at the end of the 2026-12-05 run).
