# Privacy Policy audit, data inventory and rewrite (owner, 2026-12-06)

Revised policy (draft, NOT published): branch `privacy/policy-rewrite-2026-12-06` (from origin/main 64c8e492d; the ONLY
change is `docs/privacy.html`; merging it into main = publishing it through GitHub Pages, so it waits for the owner +
counsel). Describes what is OPERATIONAL TODAY: production database at 0349, Build 87/89 apps, the published business
website. Staged features are listed in section 4 and must not be described as live.

Method: every statement checked against code and, where it matters, production settings read-only (Auth provider fields
only, filtered) and the local replay of production's schema. "Checked" below = seen in code/config/database; "Not
verifiable" = depends on a provider's practice or a contract we can't read.

## 1. Data inventory (operational today)

| Data | Why | Who receives it | Kept | Deleted how |
|---|---|---|---|---|
| Phone number (sign-in) | sign-in code | Supabase Auth, Twilio Verify (checked: `sms_provider=twilio_verify`) | while the account exists | account deletion (auth user removed) |
| Email (older accounts only) | sign-in link | Supabase Auth, Brevo SMTP (checked: `smtp-relay.brevo.com`) | while the account exists | account deletion |
| Display name, date of birth, bio | profile, 18+ check (self-entered date, DB check `must_be_18_plus`) | other signed-in users see name, bio, AGE (never the date) | account | cascade on deletion |
| Optional profile fields (prompts, interests, lifestyle `basics`, pronouns, orientation, gender/identity/ethnicity with hide switches, intention, dating prefs, voice intro, favourite tracks) | profile, discovery, matching | 19 columns readable by any signed-in account since 0348 (list in migration 20270348 l.261); gender/ethnicity/identity only via the people views and only unhidden; dating prefs never | account | cascade |
| Profile photos | profile | AWS Rekognition (moderate-photo); other users after approval | account | deletion function removes the files |
| ID selfie + document (optional) | verification | admin review only, private bucket | account (retention schedule only staged: 0400) | deletion function removes the files |
| Foreground location | distances, nearby results | not stored for browsing; typed search keeps `wide_area` (~0.1 degree) | search row with the account | cascade |
| Crossed Paths presence (background location) | crossings | server only | 1 h (cron) | `purge_stale_presence_reports` |
| Sightings (crossed-paths record) | Crossed Paths, Notices | the two users (Dating opt-in only) | 48 h after last crossing | cron every 10 min |
| Friend-is-nearby location | yes/no to an opted-in friend | the friend gets yes/no only | while fresh; deleted when turned off | cron + switch-off delete |
| Gathering meeting point | gathering | host + approved attendees (exact); others "About x mi" + keyed approximate pin | while the gathering exists | gathering/account deletion |
| Business request location | routing | never sent to businesses | request lifetime | cascade |
| Story / sighting points | stories | approximate pin only (item 148) | story expiry | cron |
| Live location share | safety | anyone with the link while active | 3 h or stop; last position kept (unreadable) after the end until 0453 deploys | 0453 (staging 2026-12-06) clears it, refuses re-activation, caps shares at 24 h |
| Calendar events (opt-in, chosen calendars) | occasion suggestions | nobody: read on the device only (no network call in `deviceCalendar.js` / `calendarOccasionSuggestion.js`) | not stored by us | disconnect / OS setting |
| Contacts (opt-in) | find friends | server only, matching | not stored (checked `match_contacts_to_users`) | - |
| Messages, voice, chat photos/videos, GIFs | chat | the other person; Expo/Apple push carries sender name + first 100 chars | account; disappearing modes 24 h / 10 s after read | cron; deletion cascades rows, BUT live delete-account does not remove chat-media / stories / memories files (only staged 0403 does) |
| Screenshot alert | disappearing mode | the other person | with the chat | cascade |
| Typed asks (raw words) | results | Anthropic when AI reading runs (currently out of credit) | 180 days, then emptied (cron) | `purge_expired_raw_ask_text` |
| Interpretation + results shown | results, quality | owner only | account | cascade |
| Activity signals (`behavior_events`) | personalisation | owner only (Settings) | 90 days (purged as you use the app) + Forget/Clear | function on use |
| Interested marks | maybe-list | host sees count only; businesses only aggregate, opted-in, floor 5 | account | cascade |
| Interest-trend consent log | proof of choice | none | until account deletion | cascade |
| Push token | notifications | Expo + Apple/Google | until replaced/invalid | private table, cascades on deletion |
| Notification rows (outbox: recipient, title, start of text) | delivery | Expo | queued 7 days, failed 30 days; a row in another status is never purged | cron; after deletion they live out that window until 0454 (staging) removes them at deletion |
| Event log (`domain_events`: type, object id, actor id) | notification decisions, counts | nobody outside | no purge (indefinite) | actor id kept after deletion until 0454 (staging) clears it; retention period = flag F8 |
| Usage events | analytics | PostHog (prod only), app-generated id, no `identify` call | PostHog's retention (not verifiable) | not deletable by us per user today |
| Crash reports | stability | Sentry (prod only) | Sentry's retention (not verifiable) | - |
| Subscriptions | premium | Apple, RevenueCat (app user id = account id) | provider | - |
| Spotify connection | music | Spotify; own-row tokens in profiles (internal testing only) | account | cascade; disconnect |
| GIF search words | chat | GIPHY | provider | - |
| Business application + profile (name, address, pin, hours, categories, phone/email/website, logo, photos, offers) | business listing | public listing; contact details admin + managers only | business lifetime (no self-serve delete) | admin |
| Reports | safety | admin | with the account (12-month rule only staged: 0355) | cascade |
| Business offer screening, logo/photo screening | safety | Anthropic, AWS | account | - |

Data export (Settings) exists but omits business requests and activity signals: the policy says "main account data".

## 2. Before and after

| Published (Oct 23, 2026) | Revised | Why |
|---|---|---|
| Sign-up with email | Phone code; older accounts may use email | Auth: new sign-ups are phone only (disable_signup on; app sends phone codes) |
| "We verify your age" | We ask for the date of birth and refuse under-18 | no age verification exists |
| Blocking "one-directional" | Both see nothing of each other; blocked person not told | code: `viewer_blocked_either_way` |
| Reporting: profiles or messages | person, message, photo, gathering, offer, business | report types in code |
| Contact: personal Gmail | support@thisisnearby.com | domain forwarding live 2026-11-18 |
| Providers list incomplete/wrong | full table: Supabase, Twilio, Brevo, AWS, Anthropic, Expo/Apple/Google, Turnstile, PostHog, Sentry, Apple/RevenueCat, Spotify, GIPHY, Google Maps | checked in code + Auth config |
| (absent) | Businesses: what they receive before/after acceptance | business payload privacy rule |
| (absent) | Contacts, background location, disappearing messages + screenshot alert, live location link, search words 180 days, activity signals, export | all operational, undisclosed |
| (absent) | Calendar (read on the device only) | operational, undisclosed |
| Blocking: "no longer see each other" | can't contact you; hidden in suggestions, chats, lists; NOT removed from shared gatherings/plans (today) | 0451/0452 staged |
| Deletion: chat/story/memory photos "may remain for a period" | not yet removed automatically; ask us; notification records up to 30 days; event log keeps the id | staging test 2026-12-06 |
| Profile visibility vague | exact list of what others can see | 0348's 19 columns + view rules |
| Location section (Crossed Paths, interest trends, Google) | kept, verbatim where still true | already accurate |
| Retention scattered | one retention table | crons checked |
| Deletion "all data" | deletion + "limited records for legal or safety reasons" + copies outside our control | see flag F3 |

## 3. Flags

Not verifiable from code (need the provider's terms or account settings):
- F1 Anthropic no-training: true under its commercial terms; confirm the account's terms (and zero-retention, if wanted).
- F2 PostHog / Sentry / GIPHY / RevenueCat / Turnstile retention and their use of IP data.
- F3 (UPDATED 2026-12-06 with a staging test, `PRIVACY_SAFETY_ROUND5_2026-12-06.md` section 3; draft sentence now says what production does today) **Deletion claim:** live delete-account removes profile photos, voice messages and ID files, then the profile (rows
  cascade) and the auth user, but NOT story, memory or chat-media FILES (staged 0403 fixes it). The draft says "your photos"
  are deleted: TRUE ONLY AFTER 0403. Either deploy 0403 before publishing or narrow the sentence. Recommended: narrow it now.
- F4 PostHog: per-user deletion isn't wired; "ask us" requests can't be fully honoured for analytics without a manual process.
- F5 Push text: chat pushes carry the first 100 characters to Apple/Google; disclosed, but consider a setting.
- F6 DONE on the branch (2026-12-06): Bluetooth removed from app.json (iOS + Android) for Build 90. Other purpose strings are
  inaccurate (camera/photos say "profile photo" only, location says "crossed paths" only): proposals in the round-5 record, owner approval.
- F7 Live location coordinates kept after a share ends: fixed by 0453 (staging); the draft now says the last position is kept
  (not viewable) until 0453 deploys.
- F8 Event log (`domain_events`) has no retention period; it holds object ids and actor ids. Set one (counsel).
- F9 Backups: production has no PITR; the owner's encrypted manual backups contain every account that existed when taken,
  incl. later-deleted ones, until destroyed. The policy needs a backup sentence + a destruction schedule (counsel).
- F10 Calendar: disclosed in the draft (on-device only); the iOS calendar purpose string is accurate.
- F11 Blocking today (0349) does not remove anyone from shared gatherings/plans and a modified client can still read a
  blocked person's profile by id (0382 staged): the draft's blocking sentence now says only what is true today.

Legal review (counsel):
- L1 Controller identity (sole proprietor name vs a company), address, and jurisdiction-specific sections (GDPR legal
  bases, CCPA/CPRA categories + "sale/share" analysis for PostHog/Sentry, state consumer health data laws for
  orientation/gender, Illinois/Texas biometric laws for the ID selfie and photo fingerprints).
- L2 Sensitive data: sexual orientation is public on a profile by default (no hide switch); counsel to confirm consent
  wording or require a hide switch.
- L3 Age: self-declared 18+ only (App Store 18+ rating set); counsel on whether that's sufficient.
- L4 Retention periods for reports, suspensions and ID documents (only staged today).
- L5 Change-notice wording ("tell you in the App before they take effect") vs how it will actually be delivered.
- L6 Cross-border transfers (US providers) if offered outside the US.

## 4. Planned / staged (must NOT appear as live until each deploys; sentences drafted in PRIVACY_CONSOLIDATED_REVIEW_2026-11-30.md)

0351 suspension data requests, 0355 reports kept 12 months, 0356 limits by phone + age, 0357 photo fingerprints, 0363
location jump signals, 0373 public text screened by AI, 0374/0375/0376/0378 trust records, 0391, 0396 Web Risk, 0400 ID
retention, 0402/0403 deletion, 0414, 0444, 0445, 0448, 0449, 0451, 0452 (block removal records), 0453 (live share
coordinates). `releaseGates.js` refuses each migration until its sentence is published.

Sentences to publish when each deploys (drafted 2026-12-06, replacing the today-sentences in the draft):
- 0391 + 0402 + 0403 + 0454 (deletion): "When you delete your account we delete your profile, photos, voice recordings,
  messages, stories, gathering memories, the covers of gatherings you hosted and identity verification photos (those within
  an hour), and notifications addressed to you. A link to one of your files that was already opened may keep working for
  up to a minute. We keep limited records only where the law or user safety requires it (for example a report under
  review)."
- 0451 + 0452 (blocking): "If either of you is part of a gathering or plan the other organizes, that place is cancelled
  and its meeting point is no longer shared. In gatherings and plans someone else organizes, you both keep your place and
  are hidden from each other there, but you could still both be there in person. We keep a private record of the removal.
  Unblocking doesn't restore it."
- 0453 (live location): "When a share ends, its last position is deleted, and an ended share can't be restarted: start a
  new one. A share lasts at most 24 hours."

## 5. Disabled (not described as features)

Stripe payments (test mode only), sponsored placements (inert), Google discovery (held), Resend email (staging only),
CAPTCHA enforcement (off), AI features (code present; no production credit, so they currently fail).
