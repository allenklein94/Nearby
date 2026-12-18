# PUSH-1: failed push hand-off is recorded as sent (found 2026-12-14; MANDATORY pre-launch reliability fix)

Owner (2026-12-14, 2026-12-15): mandatory before launch; to be BUILT AND TESTED right after the production key rotation is
completed and verified, not deferred.

STATUS 2026-12-18: BUILT + LOCALLY VERIFIED, NOT on staging, NOT deployed (built early, locally only, so the post-rotation step is
a deploy, not a build). Migration 20270473 + send-push (commits 65c704b1c..97cd92599 on post-b89/website-fixes). Required fix
points 1-4 met as designed below (point 1 by a claim per outbox id in send-push instead of reading pg_net alone, which also
reads Expo's ticket body: point "send-push answers 200 when Expo refused" fixed). Verified (logs /workspaces/.nearby-verify/v646):
replay 597/597; journeys 1835/1835 incl. pushHandoffConfirmation 9/9 (all 9 fail on 0472, everything else passes there);
rollback = 0472 schema exactly, re-apply identical; send-push handler Jest 12/12 (claim, duplicate refused, failed claim sends
nothing, Expo error inside a 200, 429, unreachable, no token, pre-send error retried, no outbox id = unchanged); deno check
clean (non-strict, the file's style); full Jest 695/695 suites, 9418 tests. Found + fixed while testing: the first draft copied 0248's hand-off and dropped 20270312's
item 62 reply wording + item 118 check (replyPushCollapse caught it). Point 5's concurrency: two sweeps at once on 300 committed
rows (local DB): 160+40 sent, 80+20 retry = every row settled exactly once, every retry's claim released; the staging 401 run is in the post-deploy plan. Deploy: send-push FIRST, then 0473, own
approval, never during a rotation.

## Defect

`_push_outbox_deliver` (only definition: 20270248, unchanged through 0472, live on production) hands a push to `send-push`
with `net.http_post`. pg_net is asynchronous: the call only QUEUES an HTTP request and returns its id. The function then
sets the outbox row to `queued` (attempts + 1, last_error null). Nothing ever reads the HTTP response
(`net._http_response`). So:

- send-push answers 401 (key mismatch), 400, 5xx, times out, or pg_net never sends -> the row stays `queued`;
- `retry_push_outbox` retries only `retry` rows (set when the SQL itself raised), never `queued` ones;
- after 7 days the `queued` row is deleted. The push is lost with no trace except a pg_net response kept a few hours.

Retries exist only for failures inside the SQL (pg_net unavailable, vault key missing). Expo-side failures after send-push
accepted the push are separate and handled (receipts, 0421).

Evidence on production (read-only, 2026-12-14): 0 outbox rows, pg_net keeps responses ~6 h (2 rows, both 200). Past losses
can't be counted (responses expire).

## Required fix (to build, test, stage; own approval)

1. Response check: a sweep reads `net._http_response` for handed-off rows (by `net_request_id`) well inside pg_net's TTL:
   2xx -> `sent`; 4xx/5xx/timeout/missing after N minutes -> `retry` with the status recorded in `last_error`.
2. Bounded retries: keep the existing cap (5 attempts or 1 hour), with backoff; then `failed`, never silently `queued`.
3. No duplicates: send-push is not idempotent (Expo sends again). Retry only when the push surely did NOT reach Expo:
   a non-2xx answer from send-push means it never called Expo (401/400 before the send) or must report that it did; a
   timeout is ambiguous: pass the outbox id to send-push and have it record "sent to Expo" per outbox id, refusing a
   second send of the same id.
4. Monitoring: failed hand-offs feed the existing alerting (0443/0468 job monitor + alert email): alert on any `failed`
   row and on a run of non-2xx responses (one alert per cause).
5. Tests: journey with pg_net responses simulated (401, 500, timeout, 200 after a retry, duplicate guard), concurrency
   (two sweeps), and a staging run with send-push forced to 401.

## Interim (until the fix is live)

`scripts/live-verify/secret-key-rotation-check.js` lists outbox rows marked `queued` whose send-push response was
refused/failed, within pg_net's retention, so a specific lost push can be re-queued by hand (production write: approval).

## Added by the key rotation rehearsal (staging, 2026-12-15): observed, not theoretical

- Reproduced twice: send-push answered 401 and the outbox row stayed `queued` (rows 111160, 111192).
- `_push_outbox_deliver` returns early unless the row is `pending` or `retry`, so even a deliberate second hand-off of a lost
  `queued` row does nothing. The fix must move a failed hand-off to `retry` itself.
- Not only a wrong key: one send-push request hung 160 s and ended in a platform 503, and a separate 15 s window had no answers.
  A hung hand-off is the ambiguous case of point 3 (it may or may not have reached Expo), so the per-outbox-id guard is required.
- send-push answers 200 also when Expo REFUSED the message (`result.data.status = 'error'`). DeviceNotRegistered is handled;
  any other Expo ticket error is currently recorded as a success too. The fix must read the body, not only the status.
