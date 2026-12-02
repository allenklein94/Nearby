# Build 89: next steps for device and browser testing (2026-12-02)

Owner, 2026-12-02: provider credentials (staging Anthropic + AWS) DEFERRED, not waived. Live Anthropic/AWS moderation,
outage/recovery and alert tests (checklist S-1..S-3, gate M5) stay MANDATORY before public launch. Everything else continues.
Unchanged: production at 0349, sign-up closed, version enforcement off, nothing merged or published.

The full checklist is `BUILD89_CONSOLIDATED_CHECKLIST_2026-11-29.md`; this page only says what to run first, where, and what is
blocked. Result codes: PASS / FAIL / USABILITY / SETUP-BLOCKED / NOT TESTED. A check needing a migration production doesn't have
yet (0350+) is SETUP-BLOCKED on production, never FAIL; run it on staging.

## A. Tonight, iPhone, TestFlight Build 89 against PRODUCTION (no setup needed)

Build 89 (`20bc645a`, tag `build-89-rc1-2026-11-30`) is on TestFlight (internal). It runs on production's 0349 schema: the
runtime compatibility check at 0349 passed 15/15, but only on a local copy, never on a phone. In this order:

1. P1-P3 of `BUILD88_DEVICE_CHECKLIST_2026-11-26.md` with "88" read as "89": Settings/TestFlight shows build **89**; sign in
   with your own account (real SMS); open every tab + Dating Browse, Friends, Edit Profile, Business Mode, Settings. Any error
   banner, endless spinner or blank list = FAIL. **This is the check that matters most.**
2. Section 1 (Back navigation, 1a-1e): build 89 is the first native build carrying the react-native-screens patch (no build 88 was ever made).
3. Section 2 (onboarding) only with a fresh account: production sign-up is closed, so 2a-2c = SETUP-BLOCKED on production
   (run on staging, B below).
4. Device findings 1-40 marked "awaiting phone" in `BUILD87_DEVICE_FINDINGS_2026-11-27.md` (UI-only items; any that depend on
   0435+ cuisine or 0436 publish lock = SETUP-BLOCKED here).
5. Tier 1 session A (`FIRST_PHONE_SESSION_RUN_ORDER_2026-10-23.md`) as far as production data allows (no seeded businesses:
   the business steps = SETUP-BLOCKED).

Record for each: device, iOS version, light/dark, text size, build 89, database = production 0349.

## B. Staging iPhone build (`62c7f836`, "Nearby Staging") against STAGING

Two setup items first, both staging-only:
- **Staging database recovery.** On 2026-12-02 at 01:52 UTC the staging database stopped answering (health: db/rest/auth
  UNHEALTHY, pooler up; its last checkpoint took 171 s to write, consistent with the Free plan's disk I/O burst running out
  after repeated full journey runs). The scoped staging token cannot restart it (`project_admin_write` missing). If it has not
  recovered by itself, restart it from the dashboard (Project settings > General > Restart project) or give the staging token
  that permission. Status of this at the end of the session: see section D.
- **Renew the staging test OTP** (expired 2026-11-28 15:23 UTC, `STAGING_TEST_OTP_2026-11-21.md`): one more week for the
  same fictional number, staging Auth only. Needs your approval.

- **Outstanding setup, not tonight:** a staging-only Google Maps key restricted to `com.allenklein.nearby.staging`
  (`NEARBY_STAGING_GOOGLE_MAPS_API_KEY` in the Expo staging project, then a new staging build). Until then every Google map
  screen in the staging app is blank: record those checks as SETUP-BLOCKED, never FAIL. Hosted photo-storage (Storage API
  media-gates) run against staging: still pending (local runs pass).

Then (each `(S)` line of the consolidated checklist that does NOT need a provider key):
- N-5 Music Mode (Spotify links), N-6 1:1 chat GIF, N-10 old-build behaviour once the staging floor is set (needs a second device).
- Onboarding 2a-2c (fresh staging account via test OTP), D-1..D-8 of the prelaunch checklist (0436-0440 are live on staging).
- N-1, N-2, N-3, N-4, N-7, N-8, N-9 need live screening: SETUP-BLOCKED until the staging providers are configured. Their
  fail-closed half (no key = "Couldn't check this right now", nothing published) CAN be observed now and is worth recording.

## C. Business website, real browser, against STAGING

Website exported from the tag, served locally, pointed at staging (`BUILD89_CONSOLIDATED_CHECKLIST` section 2, B-1..B-7 + W-89a):
W5 sign-out first (security), then W4a sheets at 1280x600, W4b saves, W4 layout at 1440/390 light + dark. Needs staging healthy
and a staging business owner account (Stage B fixtures). Headless runs already pass (147/147 + 128/128, local, mocked Supabase);
the real-browser pass is the owner's.

## D. Staging outage, 2026-12-02 (what the evidence shows; cause NOT confirmed)

- Last database log line 01:52:00 UTC (routine cron jobs). From then on: health db/rest/auth UNHEALTHY, pooler healthy, direct
  connection "connection to database not available", the instance's own metrics endpoint HTTP 522 (origin unreachable): the
  whole instance stopped answering, not just a slow query.
- Load just before it: 01:42-01:49 a full journey run (1692 tests over the Management API) AND the Build 89 static
  compatibility check (one 632 KB catalog query) ran at the same time on a Free-plan (nano, shared CPU, ~0.5 GB RAM) instance.
  The run at 02:02-02:08 ("clean") fell entirely inside the outage: its 202 failures are all connection timeouts.
- No "too many connections", out-of-memory or shutdown line was logged before it went silent. The last checkpoint took 171 s,
  but that alone proves nothing (checkpoints are spread over time by design). Memory exhaustion under that combined load is the
  most likely explanation; disk I/O limits are possible. Neither is confirmed: the scoped token can't read disk or infra
  metrics (`infra_disk_config_read` missing) and the metrics endpoint is down with the instance.
- Not a plan question yet (owner: no upgrade). To avoid a repeat: one heavy job at a time on staging (never journeys beside a
  catalog check), journeys in band (already), and read the instance metrics right after the restart and after the run.
- Background load while idle, for reference: about 60 cron jobs, several every minute (screening retries, quarantine sweep,
  chat/guest-text kicks); their WAL is mostly forced segment switches (32-49 MB per 5 min), not real writes.

## E. Done in this session (2026-12-02)

Owner restarted staging (healthy 02:37 UTC). Full uninterrupted journey run 1692/1692 with 0 retries; 0345 verified live;
bootstrap off-by-one fixed; test OTP renewal NOT possible with the scoped token (owner, dashboard). Details: `BUILD89_RUN_2026-11-30.md`
section 10. Section D's "cause not confirmed" now reads: memory-bound instance (swaps at idle); collapse came with overlapping heavy
jobs; a single run is fine.

### Later the same night
- 20270345's missing ledger row ADDED on staging (owner approved): record only, never re-run, via `reconcile.js
  --record-applied` (presence check in the same transaction, 'historical' row, file identical at bootstrap commit ceeccb36,
  applied_at = 0346's time as an upper bound). Existing 107 rows byte-identical before/after; `migration:status` = recorded.
- One job at a time on staging is now ENFORCED: `scripts/lib/stagingLock.js`, taken by every non-production Management API
  query (`live-verify/lib/db.js`, `ledger.js` stagingRunner); a second process is refused naming the holder. Shown live: a
  holder kept it, a second query and `migration:status` were both refused, released on exit.
