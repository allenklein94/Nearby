-- The scheduler's own history stays small, and the job watchdog reads only its newest rows (found on staging 2026-12-19).
-- pg_cron writes one row per run into cron.job_run_details and never removes any; its only index is the run number. The
-- watchdog (20270443..20270472) read "the latest runs of this job" ORDER BY start_time, a full table read per lookup, two
-- lookups per monitored job. On staging (339,651 rows) one watchdog run took 11 s every 15 minutes and the every-minute
-- alert worker up to 120 s, slowing every other request. Production already holds 416,346 rows (since 2026-07-26).
-- 1. The lookups read newest run number first (the existing index, backwards) and stop at the first match: 84 ms -> 0.2 ms
--    each, measured on staging. Same answer: run numbers rise with time (0 differences in 10 days of staging runs).
-- 2. purge-scheduler-history, daily: runs older than 7 days go, except each job's two newest finished runs (a monthly job
--    keeps the history the watchdog needs). At most 100,000 rows a run, so the first clean-up takes a few days, not one long delete.
-- Nothing else in the three functions changes. No client grant, no personal data (job names, times, statuses), no edge function.

create or replace function private.check_watchdog_alive()
returns integer
language plpgsql security definer set search_path = 'public' as $$
declare v_job record; v_last record; v_prev_failed boolean; v_bad text;
begin
  select jobid, active into v_job from cron.job where jobname = 'check-moderation-jobs';
  if v_job.jobid is null then return 0; end if;  -- not installed on this database
  if exists (select 1 from private.monitored_moderation_jobs
              where jobname = 'check-moderation-jobs' and maintenance_until > now()) then
    return 0;
  end if;
  select status, coalesce(end_time, start_time) as at into v_last
    from cron.job_run_details where jobid = v_job.jobid and status <> 'running' order by runid desc limit 1;
  select status = 'failed' into v_prev_failed
    from cron.job_run_details where jobid = v_job.jobid and status <> 'running' order by runid desc offset 1 limit 1;
  if not v_job.active then
    v_bad := 'job_missed';
  elsif v_last.at is not null and v_last.at < now() - interval '45 minutes' then
    v_bad := 'job_missed';
  elsif v_last.status = 'failed' and coalesce(v_prev_failed, false) then
    v_bad := 'job_failed';
  end if;
  if v_bad is null then return 0; end if;   -- healthy: the watchdog closes its own incident when it runs to the end
  perform private._record_service_result('job:check-moderation-jobs', 'job:check-moderation-jobs', false, v_bad, null,
    interval '1 hour', true);
  return 1;
exception when others then
  return -1;  -- never stops the alert-email worker that calls it
end;
$$;

create or replace function private.check_moderation_jobs()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  j record;
  v_last record;
  v_prev_failed boolean;
  v_bad text;
  v_flagged integer := 0;
  v_self_prev timestamptz;
  v_grace boolean := false;
  v_overdue bigint;
  v_unmonitored integer;
  v_broken boolean;
begin
  -- After a gap in the watchdog's OWN runs (pg_cron stalled, database restarted): every other job looks stale only because
  -- nothing ran. Skip the "stopped running on schedule" check for this one run (a paused job still counts), so a cron outage
  -- is one alert (the watchdog's own, from check_watchdog_alive), never one per job plus one recovery per job (20270470).
  select coalesce(d.end_time, d.start_time) into v_self_prev
    from cron.job_run_details d
   where d.jobid = (select jobid from cron.job where jobname = 'check-moderation-jobs') and d.status = 'succeeded'
     and d.start_time < now() - interval '1 minute'
   order by d.runid desc limit 1;
  v_grace := v_self_prev is not null and v_self_prev < now() - interval '45 minutes';
  for j in
    select m.jobname, m.every, coalesce(m.missed_after, m.every * 3) as missed_after, c.jobid, c.active, m.maintenance_until
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname
  loop
    -- Only FINISHED runs decide (staging M5-7, 2026-12-13): an every-minute job starts in the same second as this check, so
    -- its newest row is usually still 'starting'/'running'; reading that row recorded nothing, so a recovered job's incident
    -- never closed and a failing job was never flagged. A run hung past three intervals still counts as missed.
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by runid desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by runid desc offset 1 limit 1;
    v_bad := null;
    if not j.active then
      v_bad := 'job_missed';  -- switched off: never runs again until someone turns it back on (20270469)
    elsif v_last.at is null or v_last.at < now() - j.missed_after then
      -- never ran yet: only count as missed once the job has existed long enough (no run history = just installed)
      if v_last.at is not null and not v_grace then v_bad := 'job_missed'; end if;
    elsif v_last.status = 'failed' and (j.every >= interval '1 hour' or coalesce(v_prev_failed, false)) then
      v_bad := 'job_failed';
    end if;
    -- Planned maintenance (owner script, at most 24 h): a paused or stalled job stays quiet until the window ends; a FAILED
    -- run still alerts. When the window expires the next check alerts as usual (20270470).
    if v_bad = 'job_missed' and j.maintenance_until is not null and j.maintenance_until > now() then
      v_bad := null;
      continue;
    end if;
    if v_bad is null and v_last.status = 'succeeded' then
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, true, null, null);
    elsif v_bad = 'job_missed' then
      -- a definitive kind: opens at once, then at most one reminder a day
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, false, 'job_missed', null);
      v_flagged := v_flagged + 1;
    elsif v_bad = 'job_failed' then
      -- pg_cron already says the run failed (twice in a row for frequent jobs): open at once, then reminders as usual
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, false, 'job_failed', null,
        interval '1 hour', true);
      v_flagged := v_flagged + 1;
    end if;
  end loop;
  -- Did the clean-up jobs really do their work? (20270471) A run can succeed while data past its deadline stays (several
  -- jobs catch their own errors). Each check counts rows overdue by more than the job's grace; its own incident
  -- ("effect:<job>"), so the job's ordinary successful runs never close it.
  -- A check that cannot run is never silent (20270472, W9): an error, or a job marked for checking with no check defined,
  -- records "check:<job>" / check_broken (3 within an hour opens it: one transient error never alerts). That is a separate
  -- incident from overdue data: while the check is broken the "effect:" incident is left exactly as it was, because whether
  -- data is overdue is unknown. Each check runs in its own sub-transaction, so one broken check never stops the others.
  -- Only the kind is recorded, never the error text (it could quote a value).
  for j in
    select m.jobname from private.monitored_moderation_jobs m join cron.job c on c.jobname = m.jobname
     where m.effect_check and not (m.maintenance_until is not null and m.maintenance_until > now())
  loop
    v_broken := false;
    begin
      v_overdue := private.job_overdue_count(j.jobname);
      v_broken := v_overdue is null;
    exception when others then
      v_broken := true;
    end;
    if v_broken then
      perform private._record_service_result('check:' || j.jobname, 'check:' || j.jobname, false, 'check_broken', null,
        interval '1 hour', false);
      v_flagged := v_flagged + 1;
      continue;
    end if;
    perform private._record_service_result('check:' || j.jobname, 'check:' || j.jobname, true, null, null);
    if v_overdue > 0 then
      perform private._record_service_result('effect:' || j.jobname, 'effect:' || j.jobname, false, 'job_ineffective', null,
        interval '1 hour', true);
      v_flagged := v_flagged + 1;
    else
      perform private._record_service_result('effect:' || j.jobname, 'effect:' || j.jobname, true, null, null);
    end if;
  end loop;
  -- Coverage (20270471): every scheduled job needs a decision: monitored, or listed with a reason in unmonitored_jobs.
  select count(*) into v_unmonitored from cron.job c
   where not exists (select 1 from private.monitored_moderation_jobs m where m.jobname = c.jobname)
     and not exists (select 1 from private.unmonitored_jobs u where u.jobname = c.jobname);
  if v_unmonitored > 0 then
    perform private._record_service_result('coverage:cron', 'coverage:cron', false, 'job_unmonitored', null, interval '1 hour', true);
    v_flagged := v_flagged + 1;
  else
    perform private._record_service_result('coverage:cron', 'coverage:cron', true, null, null);
  end if;
  -- The watchdog itself ran to the end: closes its own incident if check_watchdog_alive opened one.
  perform private._record_service_result('job:check-moderation-jobs', 'job:check-moderation-jobs', true, null, null);
  return v_flagged;
end;
$function$;

create or replace function public.ops_heartbeat()
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into private.external_heartbeat (id, first_seen_at, last_seen_at) values (true, now(), now())
  on conflict (id) do update set last_seen_at = excluded.last_seen_at;
  return jsonb_build_object(
    'checked_at', now(),
    'watchdog_last_ok_min', (select round(extract(epoch from now() - coalesce(d.end_time, d.start_time)) / 60)
       from cron.job_run_details d
      where d.jobid = (select jobid from cron.job where jobname = 'check-moderation-jobs') and d.status = 'succeeded'
      order by d.runid desc limit 1),
    'alert_email_worker_last_ok_min', (select round(extract(epoch from now() - coalesce(d.end_time, d.start_time)) / 60)
       from cron.job_run_details d
      where d.jobid = (select jobid from cron.job where jobname = 'send-alert-emails') and d.status = 'succeeded'
      order by d.runid desc limit 1),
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

revoke all on function private.check_watchdog_alive() from public, anon, authenticated;
revoke all on function private.check_moderation_jobs() from public, anon, authenticated;
revoke all on function public.ops_heartbeat() from public, anon, authenticated;
grant execute on function public.ops_heartbeat() to service_role;

create or replace function private.purge_scheduler_history()
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_cut bigint; v_n integer;
begin
  -- the newest run that started more than 7 days ago; everything up to it is old (also rows that never got a start time)
  select max(runid) into v_cut from cron.job_run_details where start_time < now() - interval '7 days';
  if v_cut is null then return 0; end if;
  delete from cron.job_run_details d
   where d.runid in (
     select x.runid from cron.job_run_details x
      where x.runid <= v_cut
        and x.runid not in (
          select k.runid from cron.job c
           cross join lateral (select r.runid from cron.job_run_details r
              where r.jobid = c.jobid and r.status in ('succeeded', 'failed') order by r.runid desc limit 2) k)
      order by x.runid limit 100000);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function private.purge_scheduler_history() from public, anon, authenticated;

insert into private.monitored_moderation_jobs (jobname, every, missed_after, criticality, label, effect) values
  ('purge-scheduler-history', interval '1 day', interval '26 hours', 'normal', 'Scheduler history clean-up',
   'The list of past job runs keeps growing and slowly makes the job watchdog slower.')
on conflict (jobname) do update set every = excluded.every, missed_after = excluded.missed_after,
  criticality = excluded.criticality, label = excluded.label, effect = excluded.effect;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'purge-scheduler-history';
    perform cron.schedule('purge-scheduler-history', '34 5 * * *', 'select private.purge_scheduler_history()');
  end if;
end;
$cron$;
