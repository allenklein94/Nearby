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

## 4. Production steps (owner; Claude checks between them). NOT yet approved for execution.

P0 Claude: `node scripts/live-verify/secret-key-rotation-check.js --target=prod --since=<now-1h>`: baseline clean.
P1 Owner: create the production write window token (Account > Access Tokens): name `nearby-prod-window-20261214-keyrot`,
   expiry 1 day, project Nearby (production) ONLY, permission Database read-write ONLY. Save as `.claude/prod-window-token`
   (mode 600). Do not paste it in chat.
P2 Owner: close the Nearby app on every phone (no pushes during the swap). Tell Claude the start time.
P3 Owner, dashboard: production project > Project Settings > API Keys > "Secret keys" tab > "+ New secret key",
   name `rotation_next`. Do NOT reveal or copy it yet. Do not touch the publishable key or "JWT Keys".
P4 Owner, dashboard: on the existing `default` secret key, ⋯ > Rename (or Edit) -> `compromised_2026_08`.
   Then on `rotation_next`, ⋯ > Rename -> `default`. (If the dashboard has no rename, STOP: section 3 fallback.)
P5 Owner, own terminal in the codespace (NOT through Claude, NOT with `!`): reveal + copy the NEW `default` key, then
   `cd /workspaces/.nearby-verify/wt-p3 && NEARBY_PROD_APPROVAL=vault-secret-key node scripts/release/vault-secret-key-update.js --target=prod`
   paste at the hidden prompt. It checks the gateway accepts the key, writes the vault, compares fingerprints (MATCH),
   then waits until send-push accepts the new key (HTTP 400 = accepted, empty request refused, nothing sent).
   Clear the clipboard afterwards (copy any other text).
P6 Claude: rotation check since P3: gateway now shows the NEW hash for Edge Runtime traffic (owner may open the app once
   to generate presence traffic); NO request still carrying the old hash GQ68I7n8; pg_net responses 200/400 only; cron clean.
P7 Owner + Claude, controlled tests BEFORE revocation: (a) owner opens the app and does one action that sends themselves a
   push (Claude names it at the time), push arrives; (b) owner uploads and removes a test profile photo (moderate-photo);
   (c) Claude: get-online-status + translate-message answer for the dedicated test account (legacy-named variable path);
   (d) next hourly `delete-expired-stories` run succeeded; (e) premium status unchanged (no key involved, read check only).
   Account deletion and the 04:00 resweep are verified by logs after the next real run, never by deleting a real account.
P8 Claude: if P6 + P7 clean for 30 min -> go. Any old-hash request = STOP, find the holder first.
P9 Owner, dashboard: ⋯ on `compromised_2026_08` > Delete (mark as compromised if offered). Irreversible.
P10 Claude: old key refused at the gateway is not testable (we don't hold it); instead: rotation check since P9 shows no
   old-hash request answered 200, no 401 storm from anyone, pg_net 200/400, functions healthy; repeat at +1 h and +24 h.
P11 Owner: revoke `nearby-prod-window-20261214-keyrot` as soon as P5 is done (no further write needed; a lost-push re-queue would need a new window). Monitoring after that uses the production read-only token only. Claude updates
   `scripts/infra/credential-expiry.json` and the exposure record.

## 5. Recovery for a missed dependency

- Before P9 (old key still valid): nothing is broken for holders of the old key. If the check shows the old hash still in
  use, find the holder (user agent + caller IP prefix in the check output) and move it to the new key, then re-check.
- During the swap (vault != `default`): pushes are LOST, not queued; keep the app closed. If P5's wait passes 15 min,
  full revert (possible because the old key still exists until P9 and can be revealed in the dashboard): rename
  `default` -> `rotation_next` and `compromised_2026_08` -> `default`, then run P5's script again pasting the OLD key
  (revealed from the dashboard); it ends when send-push accepts it. Then STOP: the switch needs section 3's code-change
  path (separate approval).
- After P9: a holder still sending the old key gets 401. The check names it; give it the new key (edge secret, vault, or
  the owner's tool). There is no way to restore a deleted key.
- Vault MISMATCH at P5: re-run P5 with the correct key; nothing else changes.
