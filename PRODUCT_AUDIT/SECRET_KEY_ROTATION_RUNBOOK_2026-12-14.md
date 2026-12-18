# Production secret API key rotation runbook (2026-12-14)

Owner approved the rotation 2026-12-14 with safeguards: replacement first (both keys coexist), staging rehearsal first,
misuse review, no key in SQL / terminal history / transcripts / Git, recovery for a missed dependency, verify before
revoking. Untouched: publishable key, JWT signing keys, database password, every other credential.
Exposure record: `OLD_TOKEN_EXPOSURE_2026-12-14.md` (c4c977e5 = a production `sb_secret_` key, used 2026-08-25).

## 1. Misuse review (read-only, 2026-12-14 ~12:10 UTC)

| Source | Reaches back to | Finding |
|---|---|---|
| Gateway logs (`edge_logs`) | 2026-12-13 22:25 UTC (Free plan keeps ~1 day) | 236 secret-key requests, ONE key hash (GQ68I7n8), all from Supabase's own Edge Runtime (`Deno/2.1.4 … SupabaseEdgeRuntime`): report-presence traffic + one 04:00 resweep. No other user agent, no outside IP. |
| `auth.audit_log_entries` | empty table (Auth no longer writes it) | nothing to review |
| `auth.users` | all time | 10 accounts, newest 2026-10-27; owner to confirm all 10 are known (2 from 2026-10-27: one phone account that never signed in, one email account last seen 2026-11-29) |
| Secret-key "last used" | not offered by Supabase | n/a |

Conclusion: no evidence of misuse in the window that still exists; August 25 to December 13 CANNOT be reviewed (logs gone).
Not "proof of none". No sign of ACTIVE misuse, so replacement-first is justified over immediate revocation.

## 2. Dependencies (production, read-only)

| Holder | How it picks the key | Effect of the rotation |
|---|---|---|
| Edge functions, outbound (32 use `_shared/supabaseKeys.ts`) | `SUPABASE_SECRET_KEYS.default`, else the first key | follow whatever key is NAMED `default` |
| 6 exact-key functions: send-push, resweep-business-content, screen-business-content, publish-business-logo, moderate-photo, delete-account | accept only a bearer EQUAL to that `default` key | refuse the vault key whenever vault != `default` |
| 11 legacy-named functions (get-online-status, translate-message, review-login, setup-review-account, revenuecat-webhook, moderate-chat-image, rehearsal-chat, 4 generate-*) | `SUPABASE_SERVICE_ROLE_KEY` | staging shows it holds the `default` secret key today; whether it follows a rename = rehearsal U3 |
| Database vault `service_role_key` | `_push_outbox_deliver` -> send-push; `submit_business_content_resweeps` (cron 04:00) -> resweep-business-content; `delete_expired_stories` (cron hourly) -> Storage API | must equal `default` for the two function calls; Storage accepts any valid secret key |
| Cron | 26 jobs, no key in any command; 4 call the functions above | none directly |
| Webhooks / auth hooks | none exist (0 webhook triggers) | none |
| GitHub secrets / workflows | only STAGING_AUTH_TOKEN | none |
| Local files | no production secret key stored anywhere | none |
| App + business website | publishable key | none |

Critical behaviour: the database hands pushes to send-push through pg_net, fire-and-forget. A 401 is NOT seen by the outbox:
the row is marked `queued` and that push is LOST (no retry). So pushes sent while vault != `default` are lost.
Closing the app does NOT stop background pushes: cron and database triggers (reminders, reply pushes, retries) keep
running. So before P3 Claude lists pushes due in the next hour (scheduled reminders, outbox rows); the swap starts only in a
quiet hour. Any push lost anyway is found by the rotation check (outbox rows `queued` with a refused send-push response,
listed by id within pg_net's ~6 h response retention) and re-queued by hand (production write, owner approval).
The underlying defect is tracked as PUSH-1 (`PUSH_HANDOFF_DEFECT_2026-12-14.md`, mandatory pre-launch fix).

## 3. Staging rehearsal (must PASS before production)

Unknowns the docs don't answer, each decided by the rehearsal:
- U1: do running functions see a new/renamed key WITHOUT a redeploy, and how fast?
- U2: can `default` be renamed, and another key renamed to `default`?
- U3: does the legacy-named `SUPABASE_SERVICE_ROLE_KEY` follow `default`?
- U4: how fast does the gateway refuse a deleted key?

Baseline (2026-12-14 12:05 UTC, staging probe `key-env-probe`, staging only): functions see one key `default` = 9ed172d8;
`SUPABASE_SERVICE_ROLE_KEY` = the same sb_secret key.

Owner: create a temporary token (Account > Access Tokens): name `nearby-staging-apikeys-20261214`, expiry 1 day, project
nearby-staging ONLY, permissions: API Keys read-write, API Key Secrets read. Save it as `.claude/staging-apikeys-token`
(mode 600), never in chat. Claude then runs, checking between steps with `node scripts/staging/key-rotation/observe.js`
and `node scripts/live-verify/secret-key-rotation-check.js --target=staging --since=<start>`:
`rehearse.js list -> create -> wait-env -> rename -> wait-default -> vault -> exercise -> delete-old -> finish`,
then `probe-deploy.sh delete` (removes the probe) and the owner revokes the temporary token.
Staging's own secret key gets rotated as a side effect (staging.json updated by the script; no other staging holder).

Added (owner, 2026-12-14):
- Warm vs new instances: the probe reports its isolate's boot time. After the rename, record whether an instance booted
  BEFORE the rename sees the new `default` (warm) and whether a new instance (probe redeployed) does. Same for the 6
  exact-key functions, by calling each with a request it refuses after auth (no side effect), with the new and old key.
- Every legacy-named function and database caller: the 11 functions answer a signed-in staging test account (or a safe
  refused request) after the rename; database callers exercised: push hand-off (pg_net -> send-push), resweep submit
  (pg_net -> resweep-business-content), stories cleanup (pg_net -> Storage).
- The rehearsal passes only if all of the above use the new key with no 401, and the old key is refused after deletion.

Rehearsal decides the production order:
- U1 + U2 yes -> section 4 as written (no function deploy).
- U2 no (can't rename `default`) -> STOP: the switch then needs the 6 exact-key functions to accept any project secret key
  (code change + redeploy from each function's LIVE source, never the candidate branch): a separate plan + approval.
- U1 needs a redeploy -> STOP, same as above.
- U3 no -> the 11 legacy-named functions keep the old key until it is deleted; after deletion they would hold nothing valid:
  STOP and plan before section 4's P9.

## 3b. Rehearsal result: PASS (staging, 2026-12-15, two full rotations; logs `/workspaces/.nearby-verify/keyrot/`)

Run 1: 9ed172d8 -> 5d303d4f (incl. a full revert and back). Run 2: 5d303d4f -> 03fcd270 in section 4's order, with a push
through the outbox about every second. Staging now has ONE secret key, 03fcd270; the probe function is deleted.

| Question | Answer |
|---|---|
| U1 running functions pick up the change without a redeploy | YES. Existing and new instances; all 8 exact-key functions switched within ~4 s of the second rename (run 1) |
| U2 rename `default` and rename another key to `default` | YES, and the revert works the same way (~10 s) |
| U3 legacy-named `SUPABASE_SERVICE_ROLE_KEY` follows `default` | NOT at the rename: it keeps the OLD key while that key exists. It moves to the new key by itself ~5 s after the old key is DELETED |
| U4 how fast a deleted key is refused | Exact-key functions: at once (they compare with `default`). REST / Auth / Storage: a key in constant use kept working 125 s in run 2 and 242 s in a separate throwaway-key test; an unused key was refused within 7 s. Plan for 5 min |

- All paths after deletion (35/35): 8 exact-key functions (new accepted, old + made-up refused), the same 8 + Storage called from
  the database with the vault key, 10 legacy-named functions, REST / Auth admin / Storage. review-login and
  setup-review-account were not called (they create sessions); their injected variable was checked.
- Legacy functions through the deletion: run 2 watched them for 7 min, across the moment the gateway began refusing the old
  key: no refusal. (Run 1 was blind at that moment: one hung request stopped its loop.)
- Pushes during the switch: 75 sent, 1 lost (401), found by the rotation check's query, handed off again, accepted.
- Delivery: database -> send-push -> Expo reached with the new key. Staging has no registered phone, so a fake device token was
  used: Expo answered DeviceNotRegistered and the token was cleared. A push ARRIVING on a phone is NOT tested here (P7a).
- Not key-related, seen under test load: one request each to resweep-business-content and send-push hung 160 s and ended in a
  platform 503; one 15 s window in which database-backed functions did not answer. Both feed PUSH-1.
- Limits: staging runs newer function code than production; the 6 production exact-key functions are among the 8 tested.
- Production untouched (read-only check 03:40 UTC): vault entry last changed 2026-07-23, the only key hash in 23 h of traffic
  is still GQ68I7n8, no refused call; both staging tokens get 403 on production.

Changed because of the rehearsal: the vault script now takes the key FIRST, waits until the functions accept it, then writes the
vault 0.4 s later (before, every push during the owner's clicking would have been lost). Section 4 is reordered for that.

## 4a. Recheck before production (2026-12-18 ~00:45 UTC, read-only; nothing changed)

- PREREQUISITE MET: Supabase owner account MFA (owner, 2026-12-17/18): primary authenticator iPhone (Apple Passwords), backup
  laptop (KeePassXC), each tested by a fresh private-browser sign-in; recovery codes saved; no API key changed during setup.
- P0 baseline (`secret-key-rotation-check.js --target=prod`, since 2026-12-17 01:40 UTC; log `/workspaces/.nearby-verify/keyrot/prod-recheck-20261218.log`):
  ONE secret-key hash GQ68I7n8, Edge Runtime only, all 200/201; pg_net 200 x2, no lost push; outbox + pg_net queue empty;
  26/26 cron active, 0 failures in 24 h; vault `service_role_key` unchanged since 2026-07-23; ledger at 20270349; 10 accounts,
  newest 2026-10-27; 3 push tokens; 0 open requests. prod-read token reach PASS; no prod-window token present.
- Non-200 calls explained: 2026-12-17 04:00 resweep 500 + 04:12 translate-message 500 = Anthropic credit exhausted;
  04:12-04:13 create-assistant 400, send-push 401 (correctly refused: user token) = a live test signed in as the dedicated
  test account (password sign-in, node, Microsoft network) = RESOLVED: session ee5891ff ran the rotation feature check's baseline
  (`keyrot/feature-check.js baseline`) at 04:12:52 UTC, transcript evidence; not the owner.
- Not checkable with the read-only token: the edge function list (needs edge_functions_read); no session record shows a
  production function deploy since 2026-11-29.
- Still open, unchanged by MFA: P1 window token (owner, at the time), P2 app closed, start time; PUSH-1 build right after the
  rotation; Anthropic credit (production AI fails; unrelated to the key).

## 4. Production steps (owner; Claude checks between them). SUPERSEDED 2026-12-15/17: the dashboard can't rename keys; the current
plan (rehearsed on staging 2026-12-17, both parts PASS) is kept outside the repo in `/workspaces/.nearby-verify/keyrot/`
(REVISED_PLAN_2026-12-15.md, PRODUCTION_STEPS_2026-12-17.md). Section 4 below = the API-rename variant (needs a token).

Preparation (2026-12-15 03:45 UTC, read-only): temporary staging token refused (401) + local copy shredded; probe gone (404);
staging + prod-read tokens work, each refused on the other project; prod-read runs as supabase_read_only_user, read-only, no vault
write. Baseline clean: one key hash (GQ68I7n8), outbox empty, pg_net queue empty, 26 cron jobs active with 0 failures in 24 h,
0 open requests, 0 upcoming gatherings, 3 push tokens (all the owner's one iPhone). Database callers of the key: exactly the 3 in section 2.
Avoid: 04:00 (resweep), 09:00 + 12:00 (daily nudges), and minutes 55-30 of any hour (hourly jobs). Start P5 at minute 31-54.
Stalls seen on staging: `STAGING_STALLED_REQUESTS_2026-12-15.md`.

P0 Claude: `node scripts/live-verify/secret-key-rotation-check.js --target=prod --since=<now-1h>`: baseline clean.
P1 Owner: create the production write window token (Account > Access Tokens): name `nearby-prod-window-20261215-keyrot`,
   expiry 1 day, project Nearby (production) ONLY, permission Database read-write ONLY. Save as `.claude/prod-window-token`
   (mode 600). Do not paste it in chat. Claude checks it: `node scripts/infra/prod-window-check.js` (after P11: `--revoked`, then shred).
P2 Owner: close the Nearby app on every phone (no pushes during the swap). Tell Claude the start time.
P3 Owner, dashboard: production project > Project Settings > API Keys > "Secret keys" tab > "+ New secret key",
   name `rotation_next`. Do not touch the publishable key or "JWT Keys".
P4 Owner, own terminal in the codespace (NOT through Claude, NOT with `!`): reveal + copy `rotation_next`, then
   `cd /workspaces/.nearby-verify/wt-p3 && NEARBY_PROD_APPROVAL=vault-secret-key node scripts/release/vault-secret-key-update.js --target=prod`
   paste at the hidden prompt. It checks the gateway accepts the key, then says "NOW do the two renames" and waits (15 min max).
   Nothing has changed yet. Clear the clipboard (copy any other text).
P5 Owner, dashboard, the two renames one right after the other: `default` -> `compromised_2026_08`, then `rotation_next` ->
   `default`. (If the dashboard has no rename, STOP: Ctrl+C the script; nothing was changed.) The script sees the switch, writes
   the vault within about a second, prints MATCH and "done". Expected loss: about one push if one is sent in those seconds.
   Until P9 the legacy-named functions still use the old key: normal, see 3b U3.
P6 Claude: rotation check since P3: gateway now shows a NEW hash for Edge Runtime traffic (owner may open the app once
   to generate presence traffic); the old hash GQ68I7n8 ONLY from the Edge Runtime's legacy-named functions (3b U3), from nowhere else; pg_net responses 200/400 only; cron clean.
P7 Owner + Claude, controlled tests BEFORE revocation: (a) owner opens the app and does one action that sends themselves a
   push (Claude names it at the time), push arrives; (b) owner uploads and removes a test profile photo (moderate-photo);
   (c) Claude: get-online-status + translate-message answer for the dedicated test account (legacy-named variable path);
   (d) next hourly `delete-expired-stories` run succeeded; (e) premium status unchanged (no key involved, read check only).
   Account deletion and the 04:00 resweep are verified by logs after the next real run, never by deleting a real account.
P8 Claude: if P6 + P7 clean for 30 min -> go. Any old-hash request NOT from a legacy-named function = STOP, find the holder first.
P9 Owner, dashboard: ⋯ on `compromised_2026_08` > Delete (mark as compromised if offered). Irreversible.
P10 Claude: old key refused at the gateway is not testable (we don't hold it); instead: rotation check since P9 shows no
   old-hash request answered 200 later than 5 min after P9 (3b U4), the legacy-named functions now on the new hash, no 401 storm from anyone, pg_net 200/400, functions healthy; repeat at +1 h and +24 h.
P11 Owner: revoke `nearby-prod-window-20261215-keyrot` as soon as P5 prints done, BEFORE P6 (no further write needed; a lost-push re-queue would need a new window). Monitoring after that uses the production read-only token only. Claude updates
   `scripts/infra/credential-expiry.json` and the exposure record.

## 5. Recovery for a missed dependency

- Lost push: an outbox row marked `queued` is SKIPPED by `_push_outbox_deliver`; set it to `retry` first, only when its own
  hand-off was refused (401/403), then hand it off (staging: `matrix.js requeue <id>`; production: write approval).
- Before P9 (old key still valid): nothing is broken for holders of the old key. If the check shows the old hash still in
  use, find the holder (user agent + caller IP prefix in the check output) and move it to the new key, then re-check.
- During the swap (vault != `default`): pushes are LOST, not queued; keep the app closed. If the script's wait passes 15 min,
  full revert (possible because the old key still exists until P9 and can be revealed in the dashboard): rename
  `default` -> `rotation_next` and `compromised_2026_08` -> `default`, and run P4's script with the OLD key
  (revealed from the dashboard) pasted BEFORE those renames; it writes the vault when send-push accepts it. Then STOP: the switch needs section 3's code-change
  path (separate approval).
- After P9: a holder still sending the old key gets 401. The check names it; give it the new key (edge secret, vault, or
  the owner's tool). There is no way to restore a deleted key.
- Vault MISMATCH: re-run P4's script with the correct key; nothing else changes.

## 5. API Keys token permission finding (staging, 2026-12-18 01:15-01:25 UTC). Option B DROPPED; production = Option A (dashboard only)
Token: `nearby-staging-apikeys-20261218`, 1 day, nearby-staging only, API keys read-write + Edge Functions read + Logs read;
"API key secrets" OFF. The dashboard bundles 7 endpoints under API keys read-write (rated High Risk): GET list, POST create,
GET/PUT legacy, PATCH, GET one, DELETE; no narrower choice. Results (logs `/workspaces/.nearby-verify/keyrot/50-53`; no value printed or stored):
| Check | Result |
|---|---|
| List keys / GET one key | 200, values masked |
| Reveal an existing key (`?reveal=true`, list or one) | 403 |
| Legacy GET | `{enabled: boolean}` only |
| Database, read-only database, edge secrets, Auth config | 403 |
| Same token on production | 403 |
| Create a secret key | 201, value masked |
| Create a secret key with `?reveal=true` | 201, FULL WORKING VALUE returned (checked as a boolean, discarded unread) |
| Delete a key | allowed (one 429, then 200) |
| Cleanup | both throwaway keys deleted; staging = `default` only |
Conclusion: an API keys read-write token can mint a working secret key (full database access) and delete keys, whatever the
secrets permission says; a minted key outlives the token's revocation. Owner (2026-12-18): no such token on production, even
briefly. Production rotation = PRODUCTION_STEPS_2026-12-17 (Option A: no token, push gap until `default` is deleted, functional
tests after deletion). keyrot-rename.js / keyrot-token-check.js kept for the record, not to be used on production.
