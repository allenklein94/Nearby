# 20270348 profile column privacy: pre-deploy review (2026-11-28)

The owner asked for five things to be checked before the permanent deploy. Each is covered below. Local checks ran on an
isolated replay of every migration through 0348 (472/472, Postgres 17.6.1.003 = production's engine, container
`nearby-v503`, no route out). Production checks were read-only catalog queries. Nothing was written to production.
sha256 `12372a270d356266336f3163bf2f53afd84611dad4be1c8edfb610089585a515` (unchanged).

## 1. The public column allowlist holds nothing private
Signed-in clients may read these 19 of 107 columns (the real-API test proves the grant matches this list exactly):

| Column | What it is | Why public |
|---|---|---|
| id, display_name, photo_url, bio, pronouns, interests, prompts, basics | what a profile card / profile shows | shown to anyone who can see the profile. `basics` = optional answers the person puts on their own profile (religion, drinking, height, zodiac, ...) |
| photo_verified, profile_hidden | visibility state | needed by the visibility rules. A hidden profile is already invisible to others (row rule) |
| is_premium | premium badge | shown on profiles |
| created_at | "joined" line | shown on profiles |
| relationship_intention, connection_goal, open_to_friend_discovery | what the person says they're looking for | shown on profiles / Friends |
| favorite_tracks, voice_intro_path | Spotify picks, voice intro | profile content |
| read_receipts_enabled, women_message_first | chat settings the other side must respect | chat behaviour |

Private (refused to other accounts, checked one by one): the other 88, incl. birthdate, gender, gender_hidden, ethnicity,
ethnicity_hidden, sexual_orientation, gender_identity, interested_in_genders, dating preferences, wide_area, timezone,
last activity, is_admin, managed_partner_id, onboarding_motivations, notification settings, referral codes, counters.
**One point for the owner (not changed by 0348):** `sexual_orientation` stays visible ON a visible profile through
`people_visible_to_me` (that's how the app shows it today, and it has no hide switch). Never through a direct table read.

## 2. Hidden demographics can't be reached by API, views, RPCs or joins
- **Direct API + joins:** `scripts/replay/profile-privacy-api-local.js` uses a real PostgREST v13.0.7 with real JWTs and the
  app's own query builder. Results: 33/33 with 0348. `select=*`, each of the 88 private columns, 10 filter/order shapes
  (eq/gte/like/or/contains/not/order/exact count on a private column) and embeds from `gatherings` are all REFUSED (42501),
  not just empty, so there's no yes/no oracle. Public columns and public embeds still work.
- **Proof the test can fail:** with 0348 rolled back (`-1`, one transaction), every privacy check fails as expected
  (EXPECT=open 32/32). Re-applying 0348 gives 33/33 again. Logs: `/workspaces/.nearby-verify/v503/api-*.log`.
- **Views:** production has exactly ONE view reading `profiles` (`people_visible_to_me`, read-only catalog query). 0348
  replaces it, and adds the Dating view, both owner-run with a security barrier. A hidden gender/ethnicity comes back NULL,
  filtering on the real hidden value finds nothing, there's no birthdate column (age instead), and neither view is writable.
- **RPCs:** 202 client-callable SECURITY DEFINER functions read `profiles` on production. 19 touch a demographic/private
  column. Of those, only two return derived personal data about SOMEONE ELSE:
  - `get_gathering_group_insights`: age/gender BUCKETS for a gathering you may see. 3+ attendees, no bucket of 1, coarse
    for small/date groups, honours gender_hidden. Aggregate by design.
  - `get_upcoming_connected_birthdays`: tells accepted friends / matches "birthday in N days". This reveals month + day of
    a connection's birthdate (never the year). Pre-existing feature, unchanged by 0348. **Owner decision:** keep, or limit to
    people who opt in.
  The rest use the column only to check the CALLER's own row (women-only, timezone, own admin flag) or return public
  columns. `check_is_admin(uid)` answers false for anyone but the caller (tested). `increment_browse_views` refuses
  another person's id (read).
- **Separate pre-existing finding (not 0348):** `match_contacts_to_users` returns the name + photo of every account whose
  phone is in the caller's contact list, INCLUDING hidden profiles and people who blocked the caller (no visibility or
  block filter; 10 calls x 3,000 numbers a day). Proposed fix: add the people_visible rule + block filter. Its own small
  migration (0438), after B1, owner approval.

## 3. The new helpers can't read others' data or escalate
`my_managed_partner_id()`, `my_is_premium()`, `my_gender_is_woman()` take NO argument and read only `id = auth.uid()`.
`partner_owner_blocked_with_me(p)` returns one boolean about the caller's OWN block with that business's manager.
`get_my_profile()` returns only the caller's row. `get_friend_dining_preferences(f)` returns only for an accepted,
unblocked friend (tested both ways). All are SQL, SECURITY DEFINER with `search_path = public`, EXECUTE revoked from
public/anon and granted to authenticated + service_role. None writes anything. Clients can't run DDL through the API, so
they can't plant objects the search path would pick up.

## 4. All 36 rewritten policies keep their meaning
Production's current text of all 39 policies that read `profiles` was compared with 0348's (read-only `pg_policies`):
- 28 are IDENTICAL after one mechanical rewrite: "an own profile row with managed_partner_id = X exists" ->
  `COALESCE(my_managed_partner_id() = X, false)`, and the admin-row EXISTS -> `check_is_admin(auth.uid())`.
- 8 reviewed by hand, all equivalent, with the null cases checked (no profile row / no business = refused before and after):
  - the business_messages block rule -> `partner_owner_blocked_with_me` (same query inside)
  - payments and reservations: join -> equality
  - women-only join -> `my_gender_is_woman()` (missing row = not a woman, both versions)
  - premium notices -> `my_is_premium()`
  - 2 storage upload rules: COALESCE of the same comparison
  - id verification review: USING + CHECK both admin, as before
- The other 3 read only `id`, `photo_verified` and `profile_hidden`, all granted, so they're left unchanged.
Commands, roles and permissive/restrictive types are untouched (`alter policy` changes only the expressions). Behaviour is
also covered by journey `profileColumnPrivacy` ("rewritten policies: a business owner still sees their own rows, nobody else").

## 5. Build 87 + older clients
- **Build 87 at exactly 0348** (`scripts/compat/release-compat.sh`, the build-87 tree 2a28c8e85): runtime 15/15. 15 static
  flags, all expected: 12 website-only admin calls (need later migrations), `swap_main_photo` (0349), the Friends swipe read
  (pre-existing, fixed by 0433), and a fallback read used only while `get_friend_dining_preferences` is missing (0348 adds
  it, so it doesn't run). Log `/workspaces/.nearby-verify/v503/compat-b87/`.
- **Older or modified clients can't bypass it:** the protection is the database's own column grant, applied to EVERY
  request whatever app sent it. An old app fails closed (errors), never gets more data. The app version gate (0434) isn't
  live and isn't needed for this. No build <= 86 can be installed (R2, owner 2026-11-28).

## 6. Production rolled-back test: needs its own code
`deploy.js --check` used to take the SAME code as the deploy. Changed 2026-11-28: the rolled-back test now takes its own
code, which can never deploy (tests in `scripts/migrations/ledger.test.js`):
- test only: `check:20270348:12372a270d356266336f3163bf2f53afd84611dad4be1c8edfb610089585a515`
- deploy (later, separately): `20270348:12372a270d356266336f3163bf2f53afd84611dad4be1c8edfb610089585a515`
The test runs the migration + its ledger row in one transaction on production and always raises at the end, so nothing
commits. Its result is presented to the owner before any deploy code is asked for.

## 7. Production rolled-back test: RESULT (2026-11-28 23:12:20 UTC, owner's check code)
- Command: `deploy.js supabase/migrations/20270348_profile_column_privacy.sql --target=prod --check` with
  `NEARBY_PROD_CHECK_APPROVAL=check:20270348:12372a27…a515` (test code only; the deploy code was not given or used).
- Containment: one explicit transaction (`begin` -> `set local lock_timeout '5s'`, `statement_timeout '120s'`,
  `idle_in_transaction_session_timeout '30s'` -> 0348 -> its ledger row -> a forced `raise exception`). No COMMIT exists in the
  text sent. The timeouts were added to `deploy.js` before this run (c4907ebf2, owner request; deploy uses the same limits).
- Result: `CHECK OK: applies cleanly with its ledger row (rolled back; nothing committed)`, 1.7 s end to end. No release gate
  reported "WOULD REFUSE AT DEPLOY" (compatibility evidence, client floor, verified + encrypted backup all satisfied today).
- Before = after (read-only fingerprint, `/workspaces/.nearby-verify/v505/prod-fp-{before,after}.json`, IDENTICAL): ledger 5
  rows, authenticated still has SELECT on all 107 profile columns, 195 policies (same md5), public views same md5,
  `get_my_profile` / `my_managed_partner_id` absent, 4 profile rows. After: 0 idle-in-transaction sessions, 0 lock waits.
- What it proves: 0348 applies on production's real schema and data within the limits, with its ledger row, and leaves
  nothing behind. It does not prove behaviour after a real deploy: that is the post-deploy plan (privacy API checks with the
  dedicated test account, then the owner's Coastal Coffee website pass, before 0349).
- Permanent deploy still needs the SEPARATE deploy code `20270348:12372a27…a515` from the owner.

## 8. PERMANENT DEPLOY: RESULT (2026-11-29 00:26:05 UTC, owner's deploy code)
- Before: file sha256 = `12372a27…a515` = the approved code (identical on main); prod ledger last = 20270347, no mismatch;
  backup 20261128T173845Z verified 17:40 UTC (restored in isolation, encrypted, owner downloaded + matched the hash), inside
  deploy.js's 24 h window; working tree clean; `deploy.js` sends exactly the one named file + its ledger row (same lock
  5 s / statement 120 s / idle-in-transaction 30 s limits as the check).
- `DEPLOYED + RECORDED`: version 20270348, deployed, commit dfbd9c49, approval_ref "owner, 2026-11-29, chat: proceed with
  permanent deployment of 0348 only, stop after 0348", session b1828cfe. `migration:status`: 0348 recorded, nothing else.
- Fingerprint (read-only, `/workspaces/.nearby-verify/fp-{before,after,after2}.json`): authenticated readable profile columns
  107 -> 19; table-wide SELECT true -> false; `get_my_profile` 0 -> 1; profile rows 4 -> 4; policies 173 -> 173 (36 rewritten:
  md5 changed as expected); queued pushes 2 -> 2 (the same two ids, pre-existing); 0 lock waits, 0 idle-in-transaction after.
- Journeys on prod, no prelude, rolled back: profileColumnPrivacy, appVersionCompatibility, datingConsent, friendDiscoveryChoice,
  pushTokenPrivacy = 35/35.
- Signed-in real API (dedicated test account, read-only): pushTokenPrivacySignedIn PASS; profileColumnPrivacySignedIn 9/10:
  the own-row check is SETUP-BLOCKED, not a failure: the dedicated test account has NO profile row (checked read-only: auth
  user yes, profile no), so `get_my_profile()` correctly returns nothing. Every cross-user / view / signed-out check in that
  file PASSED through the real API.
- N6 direct check (forced-rollback transaction ending in `raise exception`, statement 30 s / lock 3 s; impersonates two real
  profiles; fingerprint identical afterwards): `get_my_profile` SECURITY DEFINER, EXECUTE = authenticated + service_role only
  (anon false); as A: 1 row, the caller, private column readable; A reading B's birthdate = refused 42501; B's public row still
  visible; signed out (anon) calling it = refused 42501.
- Still exposed after 0348 (by design, later migrations): sexual_orientation through `people_visible_to_me` (2 profiles set;
  0439), connected birthdays (0440), contact matching / mutual friends / occasions across blocks (0382/0438). 10 accounts, all
  owner/test; sign-up closed in Auth.
- NEXT: owner repeats the Coastal Coffee website pass now. 0349 only after that pass is reported PASS and its own approval.

## 9. Coastal Coffee website pass AFTER 0348: RESULT (owner, 2026-11-29)
Same rows as the baseline (`COASTAL_COFFEE_BASELINE_2026-11-28.md`), published site unchanged (c6475034d), Edge InPrivate.
| # | Test | Result | Notes |
|---|---|---|---|
| 1 | Fresh sign-in + existing session | PASS | existing session survived a forced refresh; all InPrivate windows closed, fresh window, signed in again, dashboard loaded |
| 2 | Home | PASS | loaded normally |
| 3 | Opportunities | PASS | page + empty states correct |
| 4 | Bookings | PASS with existing findings | personal gatherings, duplicates, Downtown runners, Claude under Most Engaged = same as baseline (B1/B3, pending) |
| 5 | Availability | PASS with existing findings | Availability, Promotions, Occasion Packages, Rewards & Offers, Signature Experiences load |
| 6 | Profile price level set + revert | PASS with existing finding W4b | $$ saved + survived refresh; cleared + survived refresh; jump to top remains |
| 7 | Sign out | NOT TESTED | W5 (no sign-out control) not published |
No new functional regression. New observation (added to W4b): refreshing the browser on Profile returns to Home.

Read-only production check afterwards (2026-11-29 ~01:00 UTC, `/workspaces/.nearby-verify/fp-post-website.json`):
Coastal Coffee price_level / booking_mode / weather_setting / max_group_size all NULL (= baseline, revert confirmed);
ledger last 20270348; authenticated readable profile columns 19, table-wide SELECT false; profiles 4, partners 1,
gatherings 26 (newest 2026-10-20), business requests 0, offers 0, auth users 10 (newest 2026-10-27); push outbox 2 queued
(the same ids 85370, 85371); public policies 173. No unintended production data change.

Still OPEN: the own-row signed-in API check (needs a populated authorized test profile, sequence P6); sign-out (W5);
build 87 Dating Browse + Crossed Paths on the phone (expected to load after 0348); physical-device verification.
Gate for 0349 met: website pass reported PASS. 0349 still needs its own check code, then its own deploy code.
