# R6-8: third-party provider inventory, verified against code (2026-12-18)

Method: every outbound host in `supabase/functions/**` and `src/**` (tests and examples excluded), every `Deno.env.get` secret,
and every provider SDK in `package.json`, on `post-b89/website-fixes` (97cd92599). VERIFIED = the code calls it; CONFIGURED =
set in a dashboard, not visible in code; ASSUMED = named in a document but nothing in code or config reaches it. Compared with
the unpublished Privacy Policy rewrite (`privacy/policy-rewrite-2026-12-06`, `docs/privacy.html`) and the counsel pack (L5).
Nothing here changes anything; it feeds R6-9 (policy) and L5 (DPAs).

## Providers that receive personal data

| Provider | What it receives | Where (code) | Status | In policy rewrite? |
|---|---|---|---|---|
| Supabase | everything stored (database, Auth, Storage, edge functions) | whole backend | VERIFIED | yes |
| Anthropic | text people or businesses type, sent for screening/AI features (offers, chat translation, assistants, icebreakers, image moderation of chat images) | 14 edge functions + `_shared` (`ANTHROPIC_API_KEY`) | VERIFIED (production has no credit: calls fail today) | yes |
| AWS (Rekognition, Comprehend) | profile/memory photos (face/age check), in-app text | `moderate-photo`, `moderate-text` (`AWS_*`) | VERIFIED | yes ("Amazon") |
| Expo push service | push title/body + device token | `send-push` (`exp.host`, `EXPO_ACCESS_TOKEN`), `expo-notifications` | VERIFIED | yes |
| Resend | business alert emails (business owner's address, alert words), infrastructure alert emails | `send-push` (`api.resend.com`), `resend-webhook` | VERIFIED (staging on; production keys not set) | **NO: missing** |
| Twilio (Verify) | phone numbers for sign-in codes | Supabase Auth's SMS provider (not in our code) | CONFIGURED | yes |
| Brevo | email addresses + Auth emails (magic links, recovery, email change) for the existing email accounts | production Auth SMTP host `smtp-relay.brevo.com` (read 2026-11-26, PRIVACY_CORRECTIONS_DRAFT); not in code | CONFIGURED | yes (keep) |
| RevenueCat | app user id, purchases; deletion request | app `react-native-purchases`, `delete-account` (`api.revenuecat.com`) | VERIFIED | yes |
| Stripe | payment details for priced offers / sponsored | `@stripe/stripe-react-native`, `api.stripe.com` | VERIFIED, test mode only | no (add before live payments) |
| Google (Places/Geocoding, Maps SDK) | location + search words (Places held off; geocoding budgeted) | `services/places.js`, Maps SDK | VERIFIED | yes |
| Google Web Risk | links people put in public text (link check) | `GOOGLE_WEB_RISK_API_KEY`, `webrisk.googleapis.com` | VERIFIED | **NO: not named** (policy says "Google" generally) |
| Cloudflare | Turnstile challenge (IP, browser signals); R2 holds the outside deletion record (account id + time) | `challenges.cloudflare.com`, `DELETION_STORE_*` | VERIFIED (R2 off on production until 0466) | Turnstile yes; R2 deletion record: check wording |
| Sentry | crash reports (device, app state) | `App.js` `Sentry.init` | VERIFIED | yes |
| PostHog | product analytics events | `App.js` (`us.i.posthog.com`) | VERIFIED | yes |
| GIPHY | search words + IP when picking a GIF | app (`api.giphy.com`, `media.giphy.com`) | VERIFIED | yes |
| Spotify | OAuth, top tracks (Music Mode) | app (`accounts.spotify.com`, `api.spotify.com`) | VERIFIED (0 accounts ever connected) | yes |
| **Unsplash** | every viewer's IP address + app identity when a gathering has no cover photo (24 stock images loaded straight from `images.unsplash.com`) | `src/constants/gatheringCoverPhotos.js`, used by Discover, GatheringDetail, EditCommunity | VERIFIED | **NO: missing** |
| GitHub (Pages) | website visitors' IP (business website, legal pages, guest pages) | `docs/` served by GitHub Pages | VERIFIED (hosting) | **NO: missing** |

## Named in documents, not found in code or config

| Provider | Where named | Finding |
|---|---|---|
| Twilio/Agora/Daily.co video | `services/videoCall.js` comment | not used (comment says it would need a paid vendor): nothing to disclose |

## Build/deploy-time only (no user data)
esm.sh / deno.land (edge function dependencies at deploy), npm, Expo EAS (builds), GitHub (source). Apple App Store Connect +
Google Play = store operators (their own terms).

## Proposed actions (none taken; each needs the owner)
1. Policy rewrite: add Resend, Unsplash, GitHub Pages, Google Web Risk by name (or "Google, including its Web Risk link check");
   keep Brevo (CORRECTED 12-18: it is production Auth's SMTP relay, a dashboard setting, so a code search can't see it); add Stripe before live payments. Feeds R6-9 + counsel L5 (DPAs: Resend, Unsplash terms, GitHub).
2. Unsplash: the smallest privacy fix is to bundle the 24 cover images in the app (or serve them from Supabase Storage), so no
   viewer's phone contacts Unsplash. Check Unsplash's licence allows bundling (it allows use, attribution appreciated).
   Code change, after the Build 90 freeze or as a material-defect exception: owner decision.

## Third pass, 2026-12-18 11:00 UTC: whole surface (app, edge functions, SQL, live database functions + cron, public pages)

The first two passes scanned app + edge function code only. Scanning the SQL, the LIVE function bodies (read-only, both projects)
and `docs/*.html` found two providers no document named, both in use on production today:

| Provider | What it received | Found in | Action |
|---|---|---|---|
| **OpenWeather** | The person's EXACT latitude/longitude on every weather lookup (1,106 lookups on production; all 10 accounts are the owner's). No name, account id or IP (the database makes the call) | `submit_weather_request` (SQL), `submit_weather_dependent_policy_refreshes` (a business's own location) | FIXED, STAGED: 20270475 rounds to 0.1 degree (~7 miles, the precision the app already caches at) for every app version; Build 90 rounds before calling too. Journey `weatherApproximateArea` (fails on the old function with the exact digits). Policy draft row added, publish with 0475 |
| **OpenStreetMap** | Viewer's IP + the map area around a live-location share | `docs/track.html` | Policy draft row added. The same page ran Leaflet from **unpkg.com** (third-party code beside a live location): now our own copy, page policy blocks everything else. Not published |

Reconciled list (every outbound destination, 2026-12-18) = the table above + these two. Checked and NOT a provider that gets personal
data from us: `i.scdn.co` / `p.scdn.co` (Spotify's image/preview hosts, part of the Spotify row), `apps.apple.com`, `play.google.com`,
`maps.google.com`, `m.uber.com`, `www.youtube.com`, `open.spotify.com` (links the person taps: "Links that open other services").
Unsplash + placehold.co: nothing in the app from Build 90 (bundled); older builds still contact them.

**Brevo: IN USE, keep.** Repository, 36 edge functions, SQL, GitHub workflows, cron jobs: no reference. But production Auth's mail
host is `smtp-relay.brevo.com` (dashboard setting, read 2026-11-26), and 6 of 10 production accounts sign in by email. Removing it
from the policy would be wrong. It could go only if Auth's SMTP moves to Resend (one provider fewer; production Auth change = owner).
