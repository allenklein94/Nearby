# W2: "did it really work" checks for the six queue-only jobs (PROPOSAL, 2026-12-14)

**BUILT 2026-12-18 as 20270476 (staged, local only), corrected: four jobs, not six; the drafted offer and memory conditions could never fire. See the migration header. The text below is the original draft.**

Status: DRAFT for owner review. NOT a migration (kept out of `supabase/migrations`, so no replay, staging or production
sees it), NOT tested, NOT deployed. Build 90 freeze: becomes migration 20270473 only on the owner's approval, then the
usual local replay + journey + staging run (own approvals).

## The gap
Six cron jobs only hand work to an edge function (`net.http_post`). pg_cron records "succeeded" when the call is QUEUED,
so a broken edge function (bad deploy, missing secret, provider down) looks healthy to the run check (0469/0471).
Found by listing staging's cron jobs whose command dispatches (read-only, 2026-12-14): all six have `effect_check = false`.

## The fix (same pattern as 0471/0472, nothing new)
One more branch per job in `private.job_overdue_count(job)` = "work that should have been done by now", and
`effect_check = true` for the six. Then 0472's machinery does the rest: overdue > 0 -> incident `effect:<job>` (kind
job_ineffective, deduplicated, daily reminders, one recovery notice); a check that errors -> `check:<job>`. No new
table, alert path, edge function or client change. Aggregate counts only (no person, no push/event content).

| Job (schedule) | Waiting work | Overdue when (draft threshold) | Note |
|---|---|---|---|
| send-alert-emails (1 min) | `private.alert_email_outbox` status queued/sending | due (`next_attempt_at`) > 10 min ago | An email-path failure alerts through the other channel (admin push); circular by nature, see W4 |
| send-deletion-records (1 min) | `private.deletion_record_outbox` sent_at null | queued > 1 h ago (the function's own threshold) AND the mirror is switched on (function_url set) | Mirror OFF today (0466): check returns 0 while off |
| reconcile-deletion-records (daily) | `private.deletion_record_settings.last_reconciled_at` | older than 36 h (the function's own threshold) AND switched on | |
| retry-offer-screening (1 min) | `business_offer_submissions` due for a retry | due > 10 min ago, or stuck `reviewing` > 15 min with retries left | Needs Anthropic credit to clear; a credit outage already has its own incident (0387): confirm it doesn't double-alert |
| screen-gathering-memories (1 min) | `private.memory_photo_screening` pending, auto_attempts < 24 | due > 30 min ago | AWS outage has its own provider incident (0443): same double-alert question |
| check-push-receipts (5 min) | `private.push_receipt_checks` | created > 1 h ago (draft) | RESOLVED 2026-12-14 (code reading 20270421 + send-push `checkReceipts`): every answered receipt (ok, DeviceNotRegistered, other error) DELETES its row at once (`_settle_push_receipt`); only tickets Expo hasn't answered stay (dropped at 24 h; dispatch purges > 2 days). So a row's age alone says the work is late: no `checked_at` column needed, a one-line check. 1 h = the 15-min wait + Expo's normal answer time + several 5-min runs; throughput 300 per run = 3,600/h, far above staging/prod volume. Staging now: 0 rows. Caveat: an Expo outage longer than 1 h opens this incident (true: receipts really aren't being processed) |

## Draft SQL (illustrative; thresholds above are the review points)
```sql
-- inside private.job_overdue_count, before `end if;` (0472's one-statement-per-job form):
elsif job_param = 'send-alert-emails' then
  return (select count(*) from private.alert_email_outbox o
          where o.status in ('queued', 'sending') and o.next_attempt_at <= now() - interval '10 minutes');
elsif job_param = 'send-deletion-records' then
  return (select count(*) from private.deletion_record_outbox o, private.deletion_record_settings s
          where s.function_url is not null and o.sent_at is null and o.queued_at < now() - interval '1 hour');
elsif job_param = 'reconcile-deletion-records' then
  return (select count(*) from private.deletion_record_settings s
          where s.function_url is not null and (s.last_reconciled_at is null or s.last_reconciled_at < now() - interval '36 hours'));
elsif job_param = 'retry-offer-screening' then
  return (select count(*) from public.business_offer_submissions s where s.dismissed_at is null
          and ((s.status = 'unavailable' and s.next_retry_at <= now() - interval '10 minutes')
            or (s.status = 'reviewing' and s.updated_at < now() - interval '15 minutes' and s.auto_retries < 3)));
elsif job_param = 'screen-gathering-memories' then
  return (select count(*) from private.memory_photo_screening m
          where m.status = 'pending' and m.auto_attempts < 24 and m.next_attempt_at <= now() - interval '30 minutes');
elsif job_param = 'check-push-receipts' then
  return (select count(*) from private.push_receipt_checks c where c.created_at < now() - interval '1 hour');
-- then: update private.monitored_moderation_jobs set effect_check = true where jobname in (<the six>);
```

## Tests it would need (journey, like `watchdogCoverage`)
Per job: no backlog = no incident; backlog past the threshold = one `effect:<job>` incident; cleared = one recovery
notice; switched-off deletion mirror = never an incident; the friend-nearby / privacy guards unchanged; the 0472
check-broken path still isolates each job. Plus a staging run (one job's edge function made to fail on purpose).
