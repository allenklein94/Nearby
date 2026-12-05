# Everything done without new spending (owner, 2026-12-05)

Owner instruction: finish everything that needs no money and no new provider credentials; no spending, no paid service
activated, no production change, no merge to main, no website publish, no iPhone build. Anthropic staging organization
"Nearby Staging" CREATED by the owner (2026-12-05); billing deliberately NOT added yet.

Branch: `post-b89/website-fixes` (worktree `/workspaces/.nearby-verify/wt-p3`), pushed. Production: ledger at 20270349
(checked read-only 2026-12-05 with `migration:status`; 101 staged migrations 0350-0450 not recorded).

## 1. Design decisions 1-5 (owner approved 2026-12-05)

| # | Decision | Status | Where |
|---|---|---|---|
| 1 | Form header + form column aligned on wide windows, one shared layout | DONE | 554233403: `WebPageHeader` `form` uses `webFormFrameStyle` = the form's 680 px column (`formPage` in `BusinessWebNavigator.js`); test `webLayout.test.js` (updated ad0bc6813) |
| 2 | Tell Nearby button narrower than the box on desktop, full width on a phone | DONE | 554233403: shared `PRIMARY_BUTTON` + `webControlStyle` (480 px wide window, left-aligned with the box; full width on a phone / narrow window) |
| 3 | Heavy pressed dimming fixed app-wide (consumer + Business Mode), shared primitive | DONE | 554233403: React Native's `TouchableOpacity` default patched 0.2 -> 0.85 (`patches/react-native+0.81.5.patch`, 1,248 tap targets had no value), `pressedStyle()` for Pressables; website default patched in 32990ec05. **4d30af64c:** 3 buttons on the update screen had NO pressed feedback at all, fixed; new guard: every tappable Pressable uses `pressedStyle` or its own press animation. The 6 `activeOpacity={1}` left as is, each reviewed: tab bar (own scale animation), 3 sheet backdrops, long-press-only chat cards |
| 4 | Dark-mode errors clearly apart from the coral; tokens, icons, words, borders | DONE | ad0bc6813 (below) |
| 5 | Same issues elsewhere, fixed at the shared root | DONE for what the checks can find | ad0bc6813 + 4d30af64c (below) |

### Decision 4 in detail (ad0bc6813)
- The earlier dark error red (#ff5056) had the coral's own hue; the half-finished replacement (#F87171) was nearly identical to
  dark mode's coral LINK text (#FC7383): colour distance 8.7, below what most people can tell apart. Chosen: **#FF5A36**
  (red-orange): CIELAB distance 32 from the dark coral fill, 37 from the coral link text, 51 from the warning amber;
  >= 4.72:1 on every dark surface. Light mode keeps #C62F3B (light mode's coral link text is itself a deep red, so there the
  icon and words carry the difference, as the owner asked: never colour alone).
- New tokens: `dangerBorder`, `dangerMuted`, `onDanger` (text on a red fill: white in light mode, dark in dark mode, because
  white on the new dark red is about 3:1). The unread-count badge and the admin refund button now use `onDanger`.
- ONE inline error look: `FieldError` = alert icon + words in `danger`. Moved onto it: the 5 chat composers' send errors, the
  sponsored-promotions panel, business contact details (phone/website), business hours; Create Gathering already used it.
- Guards (`design/coralContrast.test.js`): danger >= 20 from the coral fill (both modes), >= 25 from the coral link text (dark),
  >= 30 from warning; `onDanger` >= 4.5:1 on danger; no screen draws a danger-coloured error/problem Text of its own (two
  reviewed exceptions: the tappable "couldn't load older messages" rows and Paywall's monospace debug line).
- Destructive actions (Delete / Cancel gathering, Cancel reservation, Stop tracking) were already outlined in `danger` with
  their own words, never the coral; unchanged.

### Found while doing decision 5: white text on coral in 23 places (ad0bc6813)
Option B (owner, 2026-12-05) says text on a coral fill is dark (`onPrimary`). The checker for it never read list-row templates
(`renderItem`), so it missed: your own chat bubbles (1:1, group, plan, community, business conversation, rehearsal room, AI
assistant), Invite / Send / Add / Accept / Open buttons in lists (Invite Friends sheet, Share in a chat, Friends, Activity's
offer button, shared playlist), Discovery's Notice button, the gathering's "Look now" button, two admin screens. All now
`onPrimary`; the checker reads JSX inside props too and fails on a revert (mutation-checked).

## 2. Tests (no paid API)

| Check | Result |
|---|---|
| Jest, full | 661/662 suites before the fixes (the 1 = a test not yet updated for decision 1's header change); after: see section 6 |
| Design guards (`src/design`) | 59/59 |
| Website browser sweeps on staging (local export, read-only) | see section 6 |

## 3. Next iPhone build (NOT started: owner approval + owner runs EAS)

Build 89 (`build-89-rc1-2026-11-30`, b6a882e69) is uploaded for internal TestFlight. The next build = `post-b89/website-fixes`
HEAD. App changes since Build 89 (all client-side, no new native module; two JS patches applied by patch-package at install):
- Option B coral: coral fills with dark text, `primaryBorder` / `primaryText` / tinted-card edge (0f6fe485e, 995dfd36d)
- System / Light / Dark appearance, System by default (d4e777c72)
- Pressed look 0.85 everywhere (554233403, 4d30af64c) + `patches/react-native+0.81.5.patch`
- Error colours, FieldError icon, white-on-coral fixes (ad0bc6813)
- Bookings empty-state spacing (b926c50fc), accessibilityState as ARIA (website only, f128ad837)
- Website-only: F1-F3, Back handling, form widths (no effect on the phone app)
- Edge functions (server, deployed separately, NOT part of the build): F1's browser-access rule (19 functions; on staging only)

Branch audit (2026-12-05): every other branch's app change is already in this candidate, in the same or a newer form
(`business-web-only`, `offer-preview-dock`, `integ/build-88`, `release/website-option-a-src`, the Friends swipe fix 0433;
`fix/device-findings-nov27`'s 11 extra commits are CLAUDE.md syncs only). Still deliberately out: `post-tier1/custom-domain`
(merging = the domain cutover), `privacy/*` (merging = publication), `test/back-fix-staging`, `post-p3/public-guest-text`
(superseded by 0449).

Before the build: (1) iOS export clean from the exact commit (section 6); (2) owner sets the EAS build number (remote counter is
at 89 after Build 89; next = 90, no action needed unless it reads otherwise: `eas build:version:get -p ios`); (3) the staging
build too (`--profile staging`) if map checks are wanted, needs the Google Maps staging key (manual action M4).
The Build 89 floor plan (DEPLOYMENT_SEQUENCE step 14) is unaffected: build 90 is above it.

## 4. Production plan: what changed since 2026-11-29 (plan itself = `DEPLOYMENT_SEQUENCE_0349-0440_2026-11-29.md`)

Nothing executed. Additions to that plan:
- **Step 1b is next** (0350-0354); production is at 0349. A fresh verified backup is required (the last one expired).
- **F1 (website browser access) on production:** redeploy the 19 functions listed in `WEBSITE_FIXES_2026-12-05.md` section 2
  from the release commit, WITHOUT `NEARBY_WEB_EXTRA_ORIGINS` (production allows only the Nearby origins). Best placed with
  step 13 (0441 deploys `screen-business-content` + `publish-business-logo` from the same commit anyway); the rest can go at
  any step because the rule only adds a CORS answer for the website's own origins. Rollback = redeploy those 19 from
  `build-89-rc1-2026-11-30` (sources recorded per `EDGE_FUNCTION_ROLLBACK_SOURCES_2026-11-29.md`; the 806d524ef files are empty,
  never use them). Verification = the staging probes rerun on production: preflight 19/19, foreign origin 403, signed-out 401.
- **Website publish:** one export of the release commit (F1-F5 + Option B + today's fixes), published just before 0422 (as in
  P5) and only with F1 live on production; otherwise the published site's offer and AI calls keep failing (finding F1).
- **Rollback summary (unchanged principle):** a migration's rollback = its file in `scripts/rollback/` (packets in
  `MIGRATION_APPROVAL_PACKETS_0348-0433.md` + the 0434-0450 rows of `RELEASE_INVENTORY_2026-11-27.md`); never automatic; the
  owner decides after a STOP. Data-losing rollbacks named there (0416 evidence guard, 0423 contact rows, 0430 who-confirmed)
  need their own approval + export first.

## 5. Manual actions (owner) and what is blocked

See the consolidated report at the end of this session (also section 7 below once filled).
