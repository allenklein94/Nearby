# Coastal Coffee website pass, BEFORE 0348 (baseline, 2026-11-28)

Site: https://allenklein94.github.io/Nearby/business/ (published export on main, c6475034d). Owner, Microsoft Edge InPrivate,
one session kept open for all rows. Rows = OWNER_ACTIONS_2026-11-28.md section A.2. The same rows repeat RIGHT AFTER 0348.

| # | Test | Result | Time | Notes |
|---|---|---|---|---|
| 1 | Sign in with the phone code | PASS | ~9:32 AM local (estimated; corrected by the owner, earlier figure came from the terminal clock) | Phone code accepted; Coastal Coffee dashboard loaded (Home, Opportunities, Bookings, Availability, Profile); no blank page, onboarding or auth error |
| 2 | Home | PASS | ~9:34 AM (Windows taskbar, local) | Today at Coastal Coffee, Community Health, follower updates, public profile, QR code, More tools all visible; no errors or endless loading; zero figures + missing-address prompt expected |
| 3 | Opportunities | PASS | ~9:35 AM local (estimated) | Your Requests: five counters at 0; "No new opportunities"; Demand near you = not enough local activity; What they're planning = "No occasion demand yet" + the five-person threshold; no errors, endless loading or redirects |
| 4 | Bookings | Page PASS (loads, no errors); data reviewed read-only, see B1-B3; owner to confirm | 9:37 AM local | 17 past gatherings, "Downtown runners" (1 member), Most Engaged = Claude (1), Returning customers empty, redemption form loads. "No bookings yet" is NOT in the published site (it is on the unmerged `post-tier1/business-web-only` branch): the test sheet's expectation was wrong |
| 5 | Offers | | | |
| 6 | Profile edit + save + revert | | | |
| 7 | Sign out | | | |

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
