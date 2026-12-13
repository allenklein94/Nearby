# M5 staging alert evidence (gate M5: 0443 alerts seen end to end on staging)

Staging = `nearby-staging` (hxsioiiulubavhogzipo). Production untouched (ledger still at 0349). Times UTC.

## M5-7 stalled/paused moderation job (2026-12-13): **FAIL -> defect found, fix 20270469 STAGED**

| Step | Result |
|---|---|
| Pause `screen-gathering-memories` (cron active = false) | 13:33 |
| Watchdog `check-moderation-jobs` runs while paused | 13:45 run SUCCEEDED and opened NOTHING (no incident, no alert) |
| Job switched back on | 13:46; clean runs since (13:53, 13:54 ... checked 13:54:56: active = true, last runs succeeded) |
| Incident closes automatically | n/a: none was ever opened (nothing to close) |

Cause: 0443's `private.check_moderation_jobs()` reads only jobs with `cron.job.active = true`, so a paused monitored job is
skipped forever, however long it stays off. Fix: **20270469_watchdog_paused_jobs** (commit f94a9fb08): a monitored job present
in pg_cron but not active = `job_missed` at once ("It has stopped running on schedule."), one alert, then the usual daily
reminder; recovery alert once it is active and has run cleanly. Journey `moderationMonitoring` gains 2 cases (paused opens once;
resumed recovers once). Local verification: see the readiness section of `PRELAUNCH_MASTER_CHECKLIST_2026-12-06.md` (J).
M5-7 must be RE-RUN on staging after 0469 is deployed there (needs its own staging approval).

## 0468 infrastructure alerts by email, staging (owner approved 2026-12-13)

| Item | Result |
|---|---|
| 0468 deployed via deploy.js | 2026-12-13 13:55:43 UTC, sha 202edb44...68ca4, commit 541c9c40a, ledger row recorded (rolled-back `--check` first: OK) |
| send-push deployed | 13:56 UTC from commit c807014bb (staging-only script path, ref checked) |
| Read-only after | 3 `private.alert_email_*` tables: 0 anon/authenticated grants; `claim_alert_emails` / `note_alert_email`: service_role only; cron `send-alert-emails` + `purge-alert-emails` listed. PASS |
| Switch-on (staging) | recipients `support@thisisnearby.com` + backup `delivered@resend.dev` (Resend's official test inbox); `function_url` = staging send-push |
| Open alert, email | test incident 60 (provider `m5-email-test`, opened 13:57:23): 2 emails queued, both SENT 13:58:01 (first attempt, ~40 s) |
| Backup recipient | both recipients received their own row and send (per-address dedupe key). PASS |
| Duplicate prevention | re-sending the same 'open' alert + a further failure on the open incident: outbox stayed 2; a second recovery call added nothing. PASS |
| Recovery email | incident 60 closed 13:58:21: 2 recovery emails SENT 13:59:00. PASS |
| Failed push, email still delivered | staging's only admin has no push token: the 3 admin pushes for these incidents stay `queued` (undeliverable) while every email was sent. The alternative channel carried the alert alone. PASS |
| Recipients get no admin rights | 0 recipient addresses have an account; admin count unchanged (1); recipients table has no foreign key; the only function reading it is `_screening_outage_alert`. PASS |
| send-push new action not callable by clients | POST `{"action":"send_alert_emails"}` with no auth = 401, with the publishable key = 401 (function checks the service-role key). PASS |
| Retry behaviour (live) | NOT FORCED: a recipient on `example.invalid` was ACCEPTED by Resend (HTTP success, asynchronous bounce), so no live send failure occurred. Retry + 24 h give-up remain proven only by journey `alertEmailChannel` (local). Limit: "sent" = Resend accepted it, never "delivered"; bounces are not visible to Nearby. |
| Inbox receipt | NOT VERIFIED by Claude (no mailbox access): owner to confirm the `[Nearby alert] ...` emails at support@thisisnearby.com (expected: 2 open + 2 recovered, 13:58-14:01 UTC). |

Cleanup: see the end of this file.

## Cleanup (2026-12-13 ~14:01 UTC, by recorded ids)
Removed: alert emails 1-12 for incidents 60/61 (10 rows), their 4 admin pushes, 3 failure rows + incidents 60, 61 (provider
`m5-email-test`), recipients delivered@resend.dev + m5-retry@example.invalid. Kept on purpose: support@thisisnearby.com as
staging's alert recipient, delivery on. Staging's pre-existing Anthropic incident (id 1) untouched.
