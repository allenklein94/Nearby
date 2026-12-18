-- 20270474: the outside heartbeat is watched in return (owner 2026-12-18: "independent missed-heartbeat detection").
--
-- 20270470 added ops-heartbeat: an OUTSIDE scheduler calls it, and a non-200 tells someone the database or its jobs are down.
-- Its only caller was a GitHub Actions schedule ('*/15'), which GitHub ran 10 times in 3.4 days (longest gap 17.5 h): GitHub
-- drops scheduled runs under load. The new primary caller is a Cloudflare Worker cron trigger (workers/ops-heartbeat), every
-- 5 minutes. Each watches the other:
--   * the Worker watches the database: a failed or unhealthy answer twice in a row = alert email from the Worker (Resend);
--   * the database watches the Worker: every call to ops_heartbeat() is recorded here; when no outside check has arrived for
--     20 minutes, the every-minute alert worker opens ONE incident "job:external-heartbeat" (push to admins + alert email,
--     daily reminder) and closes it with a recovery as soon as a check arrives again.
-- Silent until the first outside check ever arrives (a database where nobody configured the Worker never alerts). A planned
-- pause uses the existing private.set_job_maintenance('external-heartbeat', minutes, reason) (at most 24 h).
-- No personal data: one row, timestamps only. Clients can call none of it.

create table if not exists private.external_heartbeat (
  id boolean primary key default true check (id),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null
);
revoke all on private.external_heartbeat from public, anon, authenticated;

-- A pseudo-job (no pg_cron entry): gives the incident its wording and a maintenance switch. The watchdog's loop joins
-- cron.job, so it never treats this row as a missing job.
insert into private.monitored_moderation_jobs (jobname, every, criticality, label, effect) values
  ('external-heartbeat', interval '5 minutes', 'critical', 'Outside heartbeat check (Cloudflare)',
   'Nothing outside the database is checking it: if the database or its scheduler stopped, no alert would be sent.')
on conflict (jobname) do update set every = excluded.every, criticality = excluded.criticality, label = excluded.label,
  effect = excluded.effect;

-- Same answer as 20270470's, plus: the call itself is recorded (volatile; the edge function calls it with the service role).
create or replace function public.ops_heartbeat()
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into private.external_heartbeat (id, first_seen_at, last_seen_at) values (true, now(), now())
  on conflict (id) do update set last_seen_at = excluded.last_seen_at;
  return jsonb_build_object(
    'checked_at', now(),
    'watchdog_last_ok_min', (select round(extract(epoch from now() - max(coalesce(d.end_time, d.start_time))) / 60)
       from cron.job_run_details d join cron.job c on c.jobid = d.jobid
      where c.jobname = 'check-moderation-jobs' and d.status = 'succeeded'),
    'alert_email_worker_last_ok_min', (select round(extract(epoch from now() - max(coalesce(d.end_time, d.start_time))) / 60)
       from cron.job_run_details d join cron.job c on c.jobid = d.jobid
      where c.jobname = 'send-alert-emails' and d.status = 'succeeded'),
    'oldest_due_alert_email_min', (select round(extract(epoch from now() - min(created_at)) / 60)
       from private.alert_email_outbox where status in ('queued', 'sending')),
    'alert_emails_failed_7d', (select count(*) from private.alert_email_outbox
      where status = 'failed' and created_at > now() - interval '7 days'),
    'alert_emails_bounced_7d', (select count(*) from private.alert_email_outbox
      where delivery_event in ('bounced', 'complained') and delivery_event_at > now() - interval '7 days'),
    'open_incidents', (select count(*) from private.screening_outages where recovered_at is null),
    'incidents_nobody_told', (select count(*) from private.screening_outages where recovered_at is null and unnotified_alerts > 0));
end;
$$;
revoke all on function public.ops_heartbeat() from public, anon, authenticated;
grant execute on function public.ops_heartbeat() to service_role;

-- Called every minute by send-alert-emails. 1 = flagged, 0 = healthy / not configured / in maintenance, -1 = the check itself
-- failed (never stops the alert worker). 20 minutes = four missed 5-minute checks: one late Worker run never alerts.
create or replace function private.check_external_heartbeat()
returns integer
language plpgsql security definer set search_path = 'public' as $$
declare v_last timestamptz;
begin
  select last_seen_at into v_last from private.external_heartbeat where id;
  if v_last is null then return 0; end if;  -- no outside check has ever arrived: not configured, nothing to miss
  if exists (select 1 from private.monitored_moderation_jobs
              where jobname = 'external-heartbeat' and maintenance_until > now()) then
    return 0;
  end if;
  if v_last < now() - interval '20 minutes' then
    perform private._record_service_result('job:external-heartbeat', 'job:external-heartbeat', false, 'job_missed', null);
    return 1;
  end if;
  perform private._record_service_result('job:external-heartbeat', 'job:external-heartbeat', true, null, null);
  return 0;
exception when others then
  return -1;
end;
$$;
revoke all on function private.check_external_heartbeat() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'send-alert-emails') then
    perform cron.unschedule('send-alert-emails');
    perform cron.schedule('send-alert-emails', '* * * * *',
      'select private.check_watchdog_alive(); select private.check_external_heartbeat(); select private.dispatch_alert_emails()');
  end if;
end;
$cron$;
