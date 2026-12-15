# Stalled edge function requests on staging (key rotation rehearsal, 2026-12-15)

Staging only. 3 stalls among 11,443 function requests (02:15-03:45 UTC), all under the rehearsal's parallel load.

| | Function | Instance booted | Instance stopped | Reason logged | What the caller got |
|---|---|---|---|---|---|
| 1 | resweep-business-content | 02:23:03.6 | 02:25:33.6 (150.0 s) | WallClockTime | 503 after 160 s |
| 2 | send-push | 02:29:09.5 | 02:31:39.5 (150.0 s) | WallClockTime | 503 after about 160 s |
| 3 | send-push | 03:29:42.8 | 03:32:12.8 (150.0 s) | WallClockTime | most likely the one no-answer at 15 s in run 2 |

## Established
- The request got stuck in a warm instance until the platform stopped that instance at its 150 s lifetime limit. Before it, the
  same instance of stall 1 had answered 58 requests normally. These 3 are the ONLY instances stopped for that
  reason in the whole session; idle ones stop as EarlyDrop.
- Stalls 1 and 2 were requests with the WRONG key, which the function refuses before any database or outside call. So the
  database, Expo and our own slow code are not the cause. Staging's Postgres log shows no error around them.
- Not the key change: the instances had already switched and were answering correctly with the right key.

## Not established
- The exact cause inside the platform. Tested idea: these functions refuse a wrong key without reading the request body. 4,500
  further requests to send-push (body unread / no body / body read, 4 in parallel) gave 0 stalls, so this is NOT supported.
  What those requests did not reproduce: about 25 functions called at once with instances starting and stopping.
- Whether production can do it. Production: 0 failed function calls in the last 23 h, but only 76 requests.

Separate: from 03:32:39 to 03:33:06 functions took 5-10 s and one round of calls passed the test's 15 s limit. Staging is a small
free instance under the test's load; nothing hung permanently.

## Consequence
Rare, outside our code, and would silently lose a push today (the hand-off is fire-and-forget). Handled by PUSH-1: treat no
answer / 503 as a failed hand-off, retry, and never send the same outbox id to Expo twice. No separate fix.
Next evidence: count `WallClockTime` stops on production weekly; a report to Supabase only if it appears there.
Test: `scripts/staging/key-rotation/stall-test.js`.
