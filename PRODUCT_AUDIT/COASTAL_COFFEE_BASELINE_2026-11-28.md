# Coastal Coffee website pass, BEFORE 0348 (baseline, 2026-11-28)

Site: https://allenklein94.github.io/Nearby/business/ (published export on main, c6475034d). Owner, Microsoft Edge InPrivate,
one session kept open for all rows. Rows = OWNER_ACTIONS_2026-11-28.md section A.2. The same rows repeat RIGHT AFTER 0348.

| # | Test | Result | Time | Notes |
|---|---|---|---|---|
| 1 | Sign in with the phone code | PASS | ~9:32 AM local (estimated; corrected by the owner, earlier figure came from the terminal clock) | Phone code accepted; Coastal Coffee dashboard loaded (Home, Opportunities, Bookings, Availability, Profile); no blank page, onboarding or auth error |
| 2 | Home | PASS | ~9:34 AM (Windows taskbar, local) | Today at Coastal Coffee, Community Health, follower updates, public profile, QR code, More tools all visible; no errors or endless loading; zero figures + missing-address prompt expected |
| 3 | Opportunities | PASS | ~9:35 AM local (estimated) | Your Requests: five counters at 0; "No new opportunities"; Demand near you = not enough local activity; What they're planning = "No occasion demand yet" + the five-person threshold; no errors, endless loading or redirects |
| 4 | Bookings | | | |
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
