# Coastal Coffee website pass, BEFORE 0348 (baseline, 2026-11-28)

Site: https://allenklein94.github.io/Nearby/business/ (published export on main, c6475034d). Owner, Microsoft Edge InPrivate,
one session kept open for all rows. Rows = OWNER_ACTIONS_2026-11-28.md section A.2. The same rows repeat RIGHT AFTER 0348.

| # | Test | Result | Time | Notes |
|---|---|---|---|---|
| 1 | Sign in with the phone code | PASS | ~9:32 AM local (estimated; corrected by the owner, earlier figure came from the terminal clock) | Phone code accepted; Coastal Coffee dashboard loaded (Home, Opportunities, Bookings, Availability, Profile); no blank page, onboarding or auth error |
| 2 | Home | PASS | ~9:34 AM (Windows taskbar, local) | Today at Coastal Coffee, Community Health, follower updates, public profile, QR code, More tools all visible; no errors or endless loading; zero figures + missing-address prompt expected |
| 3 | Opportunities | PASS | ~9:35 AM local (estimated) | Your Requests: five counters at 0; "No new opportunities"; Demand near you = not enough local activity; What they're planning = "No occasion demand yet" + the five-person threshold; no errors, endless loading or redirects |
| 4 | Bookings | PASS with finding (owner, 2026-11-28): page works, no other account's data; B1 = launch blocker | 9:37 AM local | 17 past gatherings, "Downtown runners" (1 member), Most Engaged = Claude (1), Returning customers empty, redemption form loads. "No bookings yet" is NOT in the published site (it is on the unmerged `post-tier1/business-web-only` branch): the test sheet's expectation was wrong |
| 5 | Availability | PASS with finding (owner, 2026-11-28) | | Availability, + Post Availability form, More ways to offer, Promotions, Occasion Packages, Rewards & Offers, Signature Experiences + empty states all load; nothing posted. FINDING W4a: Post Availability form clipped at the top |
| 6 | Profile: price level set + clear | PASS with finding W4b (owner, 2026-11-28) | | $$ saved + survived refresh; cleared + survived refresh; page jumped to top on BOTH taps. Restored: price_level NULL (read-only check after; booking_mode, weather_setting, max_group_size still NULL) |
| 7 | Sign out | NOT TESTED: sign-out control missing (W5) | | Session ended by closing the InPrivate window (workaround only) |

## After 0348 (owner, 2026-11-29)
Rows 1-6 PASS (4-6 with the same existing findings B1/B3/W4b), row 7 NOT TESTED (W5); no new regression. Price level
revert confirmed NULL read-only. Full record: `MIGRATION_0348_REVIEW_2026-11-28.md` section 9.

## Pre-launch website fixes found during the baseline (owner, 2026-11-28)
Not changed during baseline testing (the published site stays as is so before/after compare). Schedule: right after the
Batch 1 privacy deployment and its regression testing. Each fix = its own website export + publish approval.

| # | Issue | Investigate |
|---|---|---|
| W1 | The Nearby N on the login / verification screen looks malformed or incomplete | logo asset (web export), its rendering, the N animation on web |
| W2 | Code input + Verify button stretch almost the full desktop width | centered, responsive auth layout with a max width (sign-in + verification screens) |
| W3 | Verification text reads "Enter your code" + the phone number | clearer wording, e.g. "Enter the 6-digit code sent to {phone}" (11 languages; native review) |
| W4 | Desktop business website reads as a stretched phone layout | responsive desktop layout across the business website: content widths, card grids, oversized buttons, spacing, the large fixed header |

## Bookings data review (read-only, prod, 2026-11-28)
- Every row the tab shows is filtered by `hosting_partner_id = Coastal Coffee` (`getMyBusinessGatherings`, `getBusinessCommunities`
  under RLS; `get_business_top_members` = definer, refuses unless the caller manages that business). 17 gatherings + 1 community
  carry that link; ALL 17 gatherings are hosted by, and the community created by, the account that manages Coastal Coffee
  ("Allen", ee74f1a9). No other consumer's gathering or community appears. All 17 are public, past (2026-08-10..2026-10-20),
  location already cleared (20270338). Not bookings: the tab's first section is "gatherings this business hosts".
- Most Engaged = the one approved attendee of any of them: "Claude" (0d7cecd9, one of the owner's own accounts) on "Pizza"
  (2026-08-29). Display name + count only; the same person as host already sees that attendee on the gathering.
- Duplicates are separate rows (17 distinct ids): pairs with the same title and the same creation minute (Coffee 08-23, Coffee
  08-27, Music 08-11) = double submissions from August test builds, not a display bug.
- **B1 (pre-launch design issue, NOT a cross-account leak):** trigger `on_gathering_created_set_partner`
  (`set_hosting_partner_from_host`) links EVERY gathering a business manager creates, including personal consumer-app
  gatherings, to their business. Consequence: a personal gathering's attendees appear by name in that business's "Most
  Engaged" (with a Message button), which attendees of a personal plan wouldn't expect. Needs an owner decision (e.g. link
  only gatherings created in Business Mode); after Batch 1, not part of it.
- **B2:** the Bookings tab leads with hosted gatherings and has no bookings empty state on the published site; the fix exists
  on `post-tier1/business-web-only` (Bookings first + "No bookings yet"), unmerged.
- **B3:** the 17 past test gatherings + duplicates are old test data; leave them (no production data change without approval).
- W4 also covers the Bookings tab (owner, 2026-11-28).

## Owner decisions on B1-B3 + W4 (2026-11-28)
- **B1 = MANDATORY PRE-LAUNCH BLOCKER, HIGH (owner approved the fix; NOT built, NOT deployed; does not interrupt Batch 1).**
  Personal consumer activity stays separate from business activity even when the person owns or manages a business:
  no business link from "the creator manages a business" alone; only explicitly business-hosted gatherings (Business Mode)
  are linked; same separation for communities, attendance, customer engagement, analytics, Most Engaged, returning customers
  and business messaging eligibility; personal attendance never creates a business/customer relationship; legitimate
  business-hosted gatherings + authorized customer interactions kept; multiple businesses = the named acting location only;
  enforced in the database + authorization, not only the UI; existing records reviewed, remediation PROPOSED (never automatic
  deletion or reclassification); regression tests: personal, business, multiple businesses, unauthorized access.
- **B2 (medium):** keep the Bookings-first layout + "No bookings yet" on `post-tier1/business-web-only`; integrate after Batch 1, after review.
- **B3 (medium):** historical records unchanged. Duplicate prevention CHECKED (code reading, 2026-11-28): NOT sufficient.
  `CreateGatheringScreen` sets `submitting` only AFTER the title/description screening calls return, so the Publish button
  stays live during those network calls; `submitting` is React state (two taps in one frame both pass); the server has no
  duplicate check on gathering creation (the creation limit, 0362, staged, caps volume only). Proposed fix (not built): a
  synchronous ref lock taken before screening + a short server-side same-host/same-title/same-time duplicate refusal.
- **W4b addition (owner, 2026-11-29):** a browser refresh on Profile returns to Home: preserve the selected tab across
  refreshes as part of W4b, without weakening sign-in or business (location) isolation.
- **W4 (high):** comprehensive desktop layout across the whole business website, incl. Bookings.

## Test sheet corrected against the PUBLISHED site (2026-11-28)
Published `docs/business/` on main = c6475034d, exported from `release/website-option-a-src` 1b8f0b7dd; checked in that source,
never an unmerged branch. Tabs: Home, Opportunities, Bookings, **Availability** (key `offers`), Profile. Rows 5-7 in
OWNER_ACTIONS section A.2 rewritten: 5 = the Availability tab; 6 = price level set + cleared (exact revert to NULL; Coastal
Coffee's price_level, booking_mode, weather_setting, max_group_size are all NULL, read-only 2026-11-28), because the
description/name save calls `screen-business-content` (AI screening, fails closed without Anthropic credit); 7 = no
sign-out control exists on the website (no `signOut` in any web-routed screen).
- **W5 = MANDATORY PRE-LAUNCH SECURITY + USABILITY FIX (owner, 2026-11-28; after Batch 1, NOT built):** no way to sign out of the business website (shared computers). Test 7 = NOT TESTED (sign-out control missing); closing the window is a workaround, never a substitute.

## B3 approved (owner, 2026-11-28): MANDATORY PRE-LAUNCH RELIABILITY FIX, next build after Batch 1, NOT built, NOT deployed
Synchronous Publish lock before any async safety check + server-side idempotency via a client-generated creation-request id
(a retry with the same id returns the existing gathering, incl. after a dropped connection); never host/title/time matching
alone (two legitimate gatherings may match); similar + recurring gatherings stay creatable. Tests: rapid taps, slow
connection, timeout, simultaneous requests. Review every other creation/submission flow for the same gap and report.
Historical records unchanged.

## W4a: forms clipped at the top (functional defect, under W4; investigated in source 1b8f0b7dd, 2026-11-28)
Cause: the Post Availability sheet (`BusinessDashboardScreen` ~7958) is a plain View inside a bottom-anchored overlay
(`overlay` justifyContent flex-end, `sheet` no maxHeight), with NO ScrollView. When its content (heading, intro line, Title,
Description, Category search + chips, when, duration, capacity, Post button) is taller than the window, the top is pushed
off-screen and cannot be scrolled to. Above Description sit the heading, the intro line and the **Title** field, which is
REQUIRED (`handlePostAvailability` refuses an empty title): on a short window availability cannot be posted at all.
Same pattern (no scroll container, measured by source scan) in 9 other dashboard sheets: create offer (createModal, 105 lines),
address (34), **Edit Profile (196)**, signature experience (120), QR (28), business update (40), accept sheet (56),
alternative sheet (104), decline (51). Scrolling already: Make an Offer, package, auto-reply policy. Which actually clip depends on
window height + text; each to be checked in the W4 form audit. Fix direction (after Batch 1, not built): one shared sheet
(max height + inner scroll, keyboard aware) for every business sheet, web + app.
W4 now also covers: consistent button placement (Add Package right / Create Offer left / Add Signature Experience right),
secondary-text contrast, desktop content widths, section hierarchy + separation, spacing, and an audit of EVERY business
website form for clipping and scrolling.

## Mandatory pre-launch fixes from this baseline (owner, 2026-11-28; recorded findings, NONE built or deployed; all after Batch 1)
| ID | Issue | Priority |
|---|---|---|
| B1 | Separate personal activity from business activity | Critical (privacy) |
| B3 | Prevent duplicate submissions | High (data integrity) |
| W4a | Inaccessible form fields + scrolling (shared scrolling sheet for every business form) | Critical (functionality), launch blocker on its own, not just part of W4 |
| W5 | Missing secure sign-out | Critical (security) |
| W4 | Responsive desktop design | High (usability) |

## W4b: saving a profile setting jumps to the top (investigated in source 1b8f0b7dd, 2026-11-28; also on main + business-web-only)
Root cause (one place, not the price buttons): the dashboard's reload effect (`useFocusEffect(..., [selectedPartner])`,
~line 1998) depends on the WHOLE partner object. Every setting save updates that object optimistically
(`setSelectedPartner((prev) => ...)`), so each tap re-runs ~30 dashboard loaders; the first, `loadStats`, sets `loading`, and
the main ScrollView then swaps ALL content for a spinner (~line 3749). The content unmounts and comes back at the top.
Affects every handler that updates the partner (13): price level, booking mode, accommodations, largest group, space
capacity, typical spend, priority attributes, availability pulse, address, profile edit, category suggestion, Tell Nearby
confirm, and redemption confirm. Side effect: ~30 network requests per tap. Fix direction (after Batch 1, not built):
reload on focus/partner id only (not every field change), and never replace loaded content with the full spinner on a
refresh (spinner only on first load); regression test that a setting save keeps content mounted.

## W4b requirements (owner, 2026-11-28): MANDATORY PRE-LAUNCH FIX, after Batch 1, NOT built
Preserve scroll position + active tab on save; update only the affected data (no dashboard-wide reload); targeted background
refreshes allowed where needed, never replacing the page; unsaved changes in other sections kept; subtle saving / saved /
failed-save feedback; a failed save keeps the person's selection and input; test all 13 affected actions; audit the mobile
app. App audit (source, 2026-11-28): the phone app renders the SAME `BusinessDashboardScreen` (RootNavigator +
BusinessWebNavigator), so build 87 and main have the same cause; one fix covers both.
W4 additions from the Profile tab: oversized input + Save button widths, overwhelming chip rows, inconsistent saving
(some settings save on tap, others need Save), weak secondary text, insufficient separation between settings; no new screens.

## Result (2026-11-28): 6 tested, 7 = NOT TESTED (W5). No production change except the owner's own price-level set + clear (restored).
Mandatory pre-launch, after Batch 1: B1 (critical, privacy), W4a (critical, functionality), W5 (critical, security), W4b,
B3 (high, data integrity), W4 (high, usability). B2 = integrate after review. B3 records left unchanged.
The same 7 rows repeat RIGHT AFTER 0348 (Test 7 stays NOT TESTED until W5 ships).
