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
| Jest, full (00c98f42e = app code 4d30af64c) | **662/662 suites, 9,019/9,019 tests** (before: 1 failure = `webLayout.test.js` not yet updated for decision 1, fixed) |
| iOS bundle export (same commit) | clean |
| Website on real staging, local staging export of 4d30af64c, read-only, signed in as fixture owner W | t11 sweep **98/98** (Chromium + WebKit, light + dark: appearance, contrast of every visible text on all 5 tabs + form screens, widths, keyboard, Back); t12 button states **24/24** (every coral control at rest / hover / held / focus); no request reached production, no token outside Supabase. Logs `/workspaces/.nearby-verify/web-stg-1204b/run/t11_dec05.log`, `t12_dec05.log` |
| Note on the export's safety line "PRODUCTION REF FOUND" | expected: `src/config/environments.js` holds production's ref on purpose so a staging build can refuse it (since 2026-11-15); the runs' network check is the real guard and passed |

## 3. Build 90: proposed contents, one consolidated build (NOT started: owner approval + owner runs EAS)

Owner (2026-12-05): everything newly approved goes into ONE build, no single-fix builds. Build 90 = `post-b89/website-fixes`
HEAD at the time of approval; nothing below is in Build 89 except D1-D8 (see the note after the list).

Build 89 (`build-89-rc1-2026-11-30`, b6a882e69) is uploaded for internal TestFlight. The next build = `post-b89/website-fixes`
HEAD. App changes since Build 89 (all client-side, no new native module; two JS patches applied by patch-package at install):
- Option B coral: coral fills with dark text, `primaryBorder` / `primaryText` / tinted-card edge (0f6fe485e, 995dfd36d)
- System / Light / Dark appearance, System by default (d4e777c72)
- Pressed look 0.85 everywhere (554233403, 4d30af64c) + `patches/react-native+0.81.5.patch`
- Error colours, FieldError icon, white-on-coral fixes (ad0bc6813)
- Bookings empty-state spacing (b926c50fc), accessibilityState as ARIA (website only, f128ad837)
- Website-only: F1-F3, Back handling, form widths (no effect on the phone app)
- **Failed reads never shown as "nothing" (owner approved 2026-12-05, second round; section 9):** the five cases + the
  audit's confirmed instances in the consumer app and Business Mode, one shared rule `utils/loadParts.js` + `LoadNotice`.
  Client only; also reaches the business website on its next export.
- Edge functions (server, deployed separately, NOT part of the build): F1's browser-access rule (19 functions; on staging only)

**D1-D8 (design round 3) are already in Build 89** (commit 4c175620b is an ancestor of b6a882e69), so Build 90 changes
nothing there unless your review of the gallery (https://claude.ai/artifact/4cGZzk5p3b7DtiJZXknwT1, rendered 2026-12-05 from
c8ade57c9 = this branch with the failed-read fixes) asks for a change; any such change goes into Build 90 too.
**Still open and would join Build 90 if approved before it starts:** your D1-D8 verdict (esp. D7); the Business Home empty-line
wording ("Views, followers and redemptions…": Nearby has no views or followers, item 77; proposal only). Nothing else is queued.
**Not part of the build (server, separate approvals):** F1's 19 edge functions on production, migrations 0350+, website publish.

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

## 5. Manual actions (owner), free
1. **Staging sign-in code before 2026-12-09:** temporary scoped token (`STAGING_SETUP_CHECKLIST_2026-12-05.md` walkthrough A);
   Claude then renews to 2026-12-19 and you delete the token.
2. **Review the next-build contents (section 3)** and say when to build; you run `eas build` (production) and, if wanted,
   `eas build --profile staging`.
3. **Optional, free to create:** the Google Maps staging key (walkthrough D: an API key restricted to the staging bundle id).
   Google needs a billing account on the project; per Google's published pricing the iOS map display itself is not charged,
   address search (Places / Geocoding) is: check the console's pricing before enabling those two.

## 6. Blocked by missing credentials (no spending yet, by the owner's choice)
| Blocked | Needs |
|---|---|
| Website saves that pass screening: send an offer, post availability, profile text, Host a Gathering (B1 personal vs business, B3 one Publish = one gathering, end to end through the website), AI assistant, Tell Nearby | Anthropic staging key (billing on the new organization) |
| Memory photos (0444) approval end to end; profile/logo photo moderation; Comprehend text check | AWS staging moderation user |
| M5 outage + recovery alerts end to end | both keys |
| Map screens in the staging app | Google Maps staging key + a staging build |
B1 and B3 are already proven in the database (journeys + real PostgREST on staging, 2026-12-04: 14/14); only the website's
end-to-end path waits for screening.

## 7. Outstanding findings: triage (2026-12-05, 19:15 UTC)
| Finding | Was | Now |
|---|---|---|
| Device finding 19 (Dating Browse + Crossed Paths empty) | blocked on 0348 | **Resolved on production** by 0348 (live 2026-11-29); the next build also carries the fallback. Phone check only. |
| Device finding 20 (Set as main photo) | blocked on 0349 | **Server side resolved** (0349 live; prod photo API test 32/32 incl. Set as Main both ways). Left: the same tap on the iPhone (owner). |
| Device finding 22 (Manage Subscription) | untested | Still a phone check (native purchase sheet); nothing to do in code. |
| Website residual: native press dim 0.2 | owner's call | **Fixed** (decision 3, 554233403 + 4d30af64c). |
| Website residual: dark error red too close to coral | brand decision | **Fixed** without touching the coral (decision 4, #FF5A36). |
| Screenshot items 4 + 5 (form header column, Tell Nearby button width) | kept | **Fixed** (decisions 1 + 2). |
| W4b refresh keeps the tab (2 of 28) | never built | **Fixed** (F2). |
| UX audit: 5 failed reads shown as "nothing" (friend requests, host join requests, community gatherings, invite sheet friends, Interested row) | PROPOSED 2026-11-21 | **APPROVED + FIXED 2026-12-05** (section 9), with the same defect fixed in 15 more places. |
| UX plan areas (Discover clutter, long interest lists, business-profile editing, Settings, Quick Picks) | after Tier 1 phone evidence | Unchanged: waits for the phone session, by your 2026-11-21 decision. |
| Visual gallery D1-D8 (round 3) | VISUAL APPROVAL PENDING | Re-rendered 2026-12-05 from this branch, before/after per decision with recommendations: https://claude.ai/artifact/4cGZzk5p3b7DtiJZXknwT1 (before = main 64c8e492, 28 Nov; D1-D8 are already in Build 89). Still yours to approve; nothing to build unless you ask for a change. |

## 8. Navigation review (consumer + Business Mode), what was actually checked
No device, so this is code + automated only: the full Jest run above includes `pushNavigationContract.test.js` (every push type
lands on its destination, Back returns to the same screen), `navigation/leaveGuard.test.js` + `nativeBackPatch.test.js` (Back on
Profile, Settings, Friends, gatherings, Edit Profile; iOS 26 back-button patch present), `screenRegistry.test.js` (every route has
a job), `plansThisMonthNav.test.js`; the website's Back + tab-on-refresh were driven in a real browser on staging (t11 98/98).
No new navigation defect found. Not checkable here: how navigation FEELS on a phone (Tier 1 / run order watches).

## 9. Failed reads never shown as "nothing" (owner approved 2026-12-05, second round)

**The rule (one source, `src/utils/loadParts.js`):** loading = the screen's own loader; ready = the part loaded, so an
empty list is genuinely empty and may show its empty state; failed = the read failed, so the part keeps what it showed
before, its empty state is NOT shown, and one quiet line names it with **Try again** (`src/components/LoadNotice.js`,
the existing Activity/Home notice made shared); error = every part failed and nothing was ever shown, so the existing
whole-screen `LoadErrorState`. A read opts in with `{ strict: true }` (throws instead of returning `[]`); every other
caller of that read keeps today's behaviour, so nothing that relies on `[]` changed. No new screens; no full-screen
reload on a refresh failure (kept data + notice instead).

**The five approved cases (commit 208965675):**
| Case | Before | Now |
|---|---|---|
| Friend requests (Activity + Friends) | "no requests" | kept list + "Part of Activity/Friends didn't load (friend requests)… Try again" |
| Host join requests (gathering page + Activity) | requests silently missing; the host never approves anyone. Also: a failed blocks read let a blocked person into the host's list, and a failed read reset the join baseline (next load would animate everyone as newly joined) | notice "Couldn't load join requests. Try again"; blocks failure = whole read fails; baseline untouched |
| Community gatherings | "No upcoming gatherings" | "Couldn't load this community's gatherings. Try again" |
| Invite sheet friends | "No friends to invite yet" | "Couldn't load your friends. Try again" |
| Plans' Interested row | row silently gone (and Upcoming could say "no plans") | kept row + notice; Upcoming's empty state waits |
Also in Activity: gathering/community invitations and group-plan invites are parts of the same notice.

**Audit (commit after 208965675):** a scan of `src/services` found 121 reads that return `[]`/`null` on error, 107 with
a screen or component caller. Most feed optional extras (photos, counts, badges) where hiding is right. Fixed = places
where the failure became a false statement the person could act on:
- **Dead "Try again" states** (the screen already had one; the read made it unreachable, so the empty message showed):
  Occasions, Chemistry diary, Goodbye archive, Legacy library, Blocked users (Settings > Safety), Emergency contacts,
  My communities (Profile), Find Friends (Browse + Crossed Paths).
- **Community membership:** a failed membership read showed "Join" to a member; now the page's Try again state.
- **No failure state at all:** Memory vault and Shared playlist (first load = Try again; later reload = kept list + notice).
- **Business Mode (app + website, same screen):** Opportunities said "no opportunities" after a failed read (the core
  business list); Messages, Offers, Partnership requests the same. Each now keeps its list + notice; Needs Attention no
  longer counts a failed inbox as "nothing waiting".
Checked and left as is: Manage Subscription (its read never throws: an unreachable store already says "Subscription
status unavailable"); Dating Browse (already fixed 2026-11-14); Bookings (already waits for a successful load).
Not fixed (recorded): the remaining optional-extra reads (photos, counts, badges, suggestions), and the invite sheet's
per-row state read (a failure shows Invite; the server refuses a duplicate and the row updates).

**Wording:** 8 notice phrases + 4 Business Mode parts x 11 languages in `ui.homeParts.loadNotice` (machine-authored:
native review list).

**Verification (local, no device):** guard `src/utils/loadParts.test.js` 39 tests: the rule, every strict read throws
while its lenient form keeps `[]` (with a failing Supabase stand-in), each screen's wiring; mutation-checked (removing the
invite-sheet fix or one read's strict mode makes it fail). Full Jest **663/663 suites, 9,058/9,058 tests**. iOS export +
website: iOS bundle export clean (2026-12-05, 16.6 MB, logs /workspaces/.nearby-verify/v-failreads); no website-only code changed, the business website picks it up at its next export. Business website re-checked 2026-12-05 after the fixes (export of 504a1cea6, mocked Supabase, no network): headless 147/147 + offer dock 128/128 (logs /workspaces/.nearby-verify/v-web1205). Not checkable here: how the notices look and read on a phone (in the next build's checks).

## 2026-12-06: owner decisions + follow-ups (branch post-b89/website-fixes, client only, nothing deployed/merged/built)

**Decisions recorded (owner):** D1-D6 + D8 design direction APPROVED, subject to final iPhone visual check (direction approval,
not final visual approval: the owner has not seen rendered images; the artifact link did not load for them). D7 split:
Friends = shared header with Dating APPROVED; Profile = stronger hierarchy, quieter completion card, outline gear APPROVED (keep it
personal and social, never a settings dashboard); Home quick-pick tiles = keep category colours, three alternatives requested.
Failed-read handling + the 15 extra fixes APPROVED. Business Home empty line APPROVED.

**Built:**
1. Business Home empty line (`business_stats`): "Track your requests, bookings and redemptions as your business grows on
   Nearby." in 11 languages (10 machine-authored, native review). Fact check: views are not shown anywhere (item 77). Followers
   ARE a real metric, shown in this exact block when it has data (Community Health: followers, new this month, total
   redemptions, repeat customers; `get_business_dashboard_stats`); removing the word is harmless, but the premise "Nearby has no
   followers" is wrong. Requests and bookings are on the same Home (tiles, Today chips). Owner may prefer "Followers, redemptions
   and repeat customers appear here ..." (matches the block exactly). Found: `scripts/i18n/strings/bizHelp.json` is BEHIND the
   generated `src/i18n/ui/bizHelp.js` on this branch (a rebuild drops ~10 newer strings); edited both by hand, NOT rebuilt.
   Guard `src/i18n/businessStatsEmptyWording.test.js`.
2. Failed block reads fail SAFE: ONE reader `getBlockedEitherWayIds` (services/blockedUsers.js) that THROWS when either direction
   can't be read. Before, 7 client filters treated a failed blocks read as "nobody blocked": gathering browse + search + Home's
   friends line (blocked hosts), host join requests (non-strict callers), hosted gatherings' attendee rows, fellow attendees,
   Who you'll meet (also only ONE direction before: now both), Activity notices, and asking a gathering question. Now: browse
   reports a failed read; search fails (Discover's existing catch); Home's friends line stays off; host lists / Plans fail
   (existing Try again); Who you'll meet shows nobody until blocks are known (also removes a first-render flash of the
   unfiltered list) + "Couldn't load members." Try again; Activity hides notices + names "notices from people nearby" in its
   notice (new part string, 11 languages, 10 machine-authored); a question is refused when the check errors. Server rules are
   unchanged (most reads are already block-filtered server-side; these were the client-side residuals listed in CLAUDE.md).
   Guards `services/blockedFailSafe.test.js` (9), updated counts in `blockVisibilityGuard.test.js`.
3. Membership reads: CHECKED, no change. CommunityDetail's own membership read is strict (failure = whole-screen error, no
   Join/Leave/member actions); a failed member list returns [] which only REMOVES leader/creator actions (fails closed); member-only
   data is protected by RLS regardless.
4. D7 Friends: Dating and Friends now render ONE component `components/PeopleModeHeader.js` (+ `PeopleHeaderIcon`); the copied
   header styles removed from both screens. Same look (values unchanged). Guard `components/peopleModeHeader.test.js`.
5. D7 Home alternatives: preview-only screen in the gallery harness (nothing in the app changed): Now / A Accent edge / B Tinted
   card / C Poster, real tokens, colours, icons, labels, light + dark. Files: `/workspaces/Nearby-D7-review-2026-12-06/`
   (+ `.zip`): 30-QuickPick-alternatives-{light,dark}.png and before/after composites for Home, Friends (Discover + standalone),
   Dating reference, Profile. Observations: the category palette has 6 colours shared across categories (Dinner, Concert and
   Travel are all #E27D60), so no tile style alone makes every pick distinct; C's coral Dinner tile sits close to the primary
   action coral (coral = primary action rule). Recommendation: A (keeps colour as a signal, not a fill; fits the card system).

**Retries (code reading + tests, not a device):** every Try again re-runs reads only (no write repeated); `mergeParts` keeps
loaded parts; no navigation call on retry; Home/plan moments key on stored "seen" ids so a re-render does not replay them.
Same shared rule (`utils/loadParts.js` + `LoadNotice`) on app, Business Mode and website (same screens on web).

**Verified (local):** Jest 666/666 suites, 9,083 tests; iOS export clean (logs /workspaces/.nearby-verify/v612, v613). NOT on a
phone. New strings needing native review: `ui.homeParts.loadNotice.part.notices` (10), `ui.bizHelp...business_stats.body` (10).

## 2026-12-06 (second round): owner approvals + item 4 audit (branch post-b89/website-fixes, nothing deployed/merged/built)

**Approved by the owner:** blocked-user fail-safe, shared retry handling, shared Friends/Dating header. Business Home empty line
= "See your followers, redemptions and repeat customers as your community grows on Nearby." (c7b7becbc; 10 languages
machine-authored, native review open).

**Translation source (owner: fix now).** c7b7becbc: 16 of 94 JSON-sourced namespaces had drifted; each JSON rebuilt from the shipped
file, `build-ns.js` refuses to delete an existing string unless named with `--remove=`. f8cf3eea4: the two Python-sourced
namespaces had drifted too (`gen-gathering-form.py` lacked `edit.requestReplied` / `requestRepliedBody`, `gen-gathering-options.py`
lacked `format.league`; a rerun would have deleted them in all 11 languages) and wrote to a hard-coded `/workspaces/Nearby` path:
both now use one writer `scripts/i18n/pygen_write.py` (repo path, refuses deletions, `--stdout`), proven by a deliberate removal
(refused, exit 1). `src/i18n/translationSources.test.js` regenerates all 96 sources and compares byte for byte. Authoritative
source per namespace: the JSON (94), the Python generator (2), else the hand-authored ui file itself. Also found: a test still
expected the pipeline label "Completed" from the stale JSON; the app has shown the approved "Completed this month" since
0f6fe485e (screenshot finding 1): test updated. Native review unchanged (outstanding).

**Item 4: where block/membership protection is enforced (migration files read; production is at 0349).**
| Client path (now fail-safe) | Database rule | Live on production? |
|---|---|---|
| Gathering browse, search, Home friends line (blocked host) | `_gathering_row_visible` refuses a host blocked either way (20270322) | YES |
| Asking a gathering question | insert needs the gathering visible = same rule | YES |
| Fellow attendees, Who you'll meet | approved rows hidden both ways (20270138 / 20270172) | YES |
| Activity notices | notices policy `NOT is_blocked(from_user, to_user)` (both ways) | YES |
| Host join requests / hosted attendee rows | host reads a blocked person's row only until 20270411 (staged) | NO: app filter only until 0411 |
| A profile read directly by id | `viewer_may_read_profile` refuses blocked either way (20270382, staged) | NO: until 0382 |
| Business messages | inline one-way block in RLS (known residual, CLAUDE.md) | partial |
Membership: community member-only data is RLS-protected; the app's membership read is strict (failure = whole-screen error).
So the app check is the ONLY protection for the host lists and direct profile reads until 0382 / 0411 deploy; the fail-safe
reader keeps those from leaking on a failed read, but a modified client could still read them on production today.

**Cached data on a failed re-check (owner).** Checked every block-filtered list: Plans replaces everything with its error state;
Who you'll meet resets to nobody; Activity rebuilds its feed (no notices kept); Home's friends line turns off. FOUND + FIXED: the
host's Manage attendees list (`HostAttendeeManager`) kept the rows from its last good load when a reload failed, so a person
blocked since then stayed visible; it now clears and shows only "Couldn't load … Try again". Guard in `blockedFailSafe.test.js`.

**Verified (local):** Jest 667/667 suites, 9,187 tests; iOS export clean (logs /workspaces/.nearby-verify/v614-*). Phone NOT checked.
All of the above is in the Build 90 candidate (this branch head); Build 90 NOT started.

## 2026-12-06 (third round): Option B, block privacy, records (branch post-b89/website-fixes, nothing deployed/merged/built)

**Approved by the owner:** D7 Option B for Home quick picks; translation source reconciliation + regression safeguards (c7b7becbc,
f8cf3eea4; native review stays outstanding); 0382 + 0411 treated as mandatory privacy fixes (prepare, never execute without approval).

**Option B (49d05f864, 2014f1b34, + Start Something this round):** one tile `components/QuickPickTile.js` + rule `utils/quickPickTile.js` on Home:
subtle category tint (18% light / 26% dark), 30 pt icon in the category hue in both modes (adjusted only to reach 3:1), label
>= 4.5:1, fixed 104 pt tile, two-line label, own icons for activities sharing a colour (Dinner/Lunch/Breakfast, Walk, Morning Run),
a real icon for every category. Same taps, labels, order and dynamic picks. Equivalent surface: Create's "I want to..." sheet
(`StartSomethingModal`): photo tiles unchanged; a tile with no photo now uses the same colours + icon rule (was a raw 12% hex tint
with the unadjusted category colour). Nothing else redesigned. Taxonomy code inventory rebuilt for the new icon names
(`scripts/taxonomy/code-dependencies.json`; the production inventory sync is NOT run, it needs its own approval).
Verified (logs /workspaces/.nearby-verify/v616): Jest 668/668 suites, 9,198 tests (the one failure in the full run was the stale
inventory, fixed and rerun 13/13); contrast guard = every category colour x light + dark; iOS export clean; preview screenshots
light + dark of Home quick picks and the Create sheet: `/workspaces/Nearby-OptionB-2026-12-06.zip` (react-native-web, not iOS;
the sheet's photo tiles show grey because the preview has no network). Phone NOT checked.

**0382 + 0411:** `BLOCK_PRIVACY_0382_0411_DEPLOYMENT_PLAN_2026-12-06.md`. Earliest safe path = number order (deploy.js refuses older
versions; no slot before 0350): stage A (0350-0372) can start now; 0382 + 0411 need stage B/C gates, of which 0373's fail-closed
text screening makes Anthropic credit on production effectively required (owner decision 1 vs 2 in the plan). Staging API test
`scripts/replay/block-privacy-api.js` 45/45, 0 leftovers (both block directions; profiles direct + embedded + list scan, attendance
rows + embeds, 1:1 chat read + send, gathering chat lines, notices, friend requests, joins; no over-blocking; by-design exceptions
reported). Not testable on staging: stories (paused, 0388), questions (screening fails closed without a key).
