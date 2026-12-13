-- Alerting hardening (owner 2026-12-13, after staging M5-7 + 20270468). Staged after 20270469; own deploy approval, in order.
-- Audit (2026-12-13) found, and this migration closes:
--  1. Nothing watched the watchdog: if check-moderation-jobs stopped, every other job could stop silently. Now the alert-email
--     worker (every minute) runs private.check_watchdog_alive(): watchdog switched off, or no finished run for 45 min (3 x its
--     15 min), or its last two runs failed = incident job:check-moderation-jobs (one alert, daily reminder); the watchdog closes
--     it itself when it next runs to the end. The watchdog in turn monitors send-alert-emails: each watches the other.
--     Not covered here (cannot be, from inside the database): pg_cron or the whole database down -> the external heartbeat
--     (edge function ops-heartbeat + .github/workflows/ops-heartbeat.yml), activated separately by the owner.
--  2. Infrastructure jobs were not monitored: send-alert-emails (1 min), retry-push-outbox (5 min; it also purges the push
--     queue, so a stop would let it grow), check-push-receipts (5 min). Now monitored, with their own alert wording.
--  3. Alert storm after a cron outage: on return every job looked stale at once (one alert + one recovery per job). The
--     watchdog now skips the "stopped running" check for one run after its own gap; a PAUSED job still counts.
--  4. Planned maintenance: private.set_job_maintenance(job, minutes, reason) (service role; owner script
--     scripts/ops/job-maintenance.js): at most 24 h; inside the window a paused/stalled job is quiet, a failed run still
--     alerts; when it expires alerts resume by themselves; every window is logged.
--  5. Accepted != delivered: the alert email outbox keeps Resend's message id and the provider's later delivery event
--     (delivered / bounced / complained / delayed) from the signed resend-webhook function (on once the owner adds the webhook
--     in Resend + RESEND_WEBHOOK_SECRET). A bounce marks the recipient (last_bounce_at) and shows in ops status + heartbeat.
-- Rollback: scripts/rollback/20270470_alerting_hardening.rollback.sql.

-- 2. infrastructure jobs monitored (a job missing from pg_cron is ignored by the watchdog, as before)
alter table private.monitored_moderation_jobs
  add column if not exists maintenance_until timestamptz,
  add column if not exists maintenance_reason text check (maintenance_reason is null or length(maintenance_reason) <= 200);
insert into private.monitored_moderation_jobs (jobname, every) values
  ('send-alert-emails', interval '1 minute'), ('retry-push-outbox', interval '5 minutes'),
  ('check-push-receipts', interval '5 minutes'),
  ('check-moderation-jobs', interval '15 minutes')  -- listed so it can take a maintenance window; flagged by check_watchdog_alive
on conflict (jobname) do nothing;

create table if not exists private.job_maintenance_log (
  id bigint generated always as identity primary key,
  jobname text not null,
  started_at timestamptz not null default now(),
  until timestamptz not null,
  reason text not null check (length(reason) between 3 and 200),
  ended_at timestamptz
);
revoke all on private.job_maintenance_log from public, anon, authenticated;

-- 4. planned maintenance window (minutes = 0 ends it now)
create or replace function private.set_job_maintenance(job_param text, minutes_param integer, reason_param text)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare v_until timestamptz;
begin
  if not exists (select 1 from private.monitored_moderation_jobs where jobname = job_param) then
    raise exception 'not a monitored job: %', job_param;
  end if;
  if minutes_param is null or minutes_param < 0 or minutes_param > 1440 then
    raise exception 'maintenance window must be 0-1440 minutes (at most 24 h)';
  end if;
  if minutes_param = 0 then
    update private.job_maintenance_log set ended_at = now() where jobname = job_param and ended_at is null;
    update private.monitored_moderation_jobs set maintenance_until = null, maintenance_reason = null where jobname = job_param;
    return null;
  end if;
  if reason_param is null or length(trim(reason_param)) < 3 then raise exception 'a reason is required'; end if;
  v_until := now() + make_interval(mins => minutes_param);
  update private.job_maintenance_log set ended_at = now() where jobname = job_param and ended_at is null;
  insert into private.job_maintenance_log (jobname, until, reason) values (job_param, v_until, left(trim(reason_param), 200));
  update private.monitored_moderation_jobs set maintenance_until = v_until, maintenance_reason = left(trim(reason_param), 200)
   where jobname = job_param;
  return v_until;
end;
$$;
revoke all on function private.set_job_maintenance(text, integer, text) from public, anon, authenticated;

-- 1. who watches the watchdog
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
    from cron.job_run_details where jobid = v_job.jobid and status <> 'running' order by start_time desc limit 1;
  select status = 'failed' into v_prev_failed
    from cron.job_run_details where jobid = v_job.jobid and status <> 'running' order by start_time desc offset 1 limit 1;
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
revoke all on function private.check_watchdog_alive() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'send-alert-emails') then
    perform cron.unschedule('send-alert-emails');
    perform cron.schedule('send-alert-emails', '* * * * *',
      'select private.check_watchdog_alive(); select private.dispatch_alert_emails()');
  end if;
end;
$cron$;

-- 3. watchdog: grace after its own gap, maintenance windows, closes its own incident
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
begin
  -- After a gap in the watchdog's OWN runs (pg_cron stalled, database restarted): every other job looks stale only because
  -- nothing ran. Skip the "stopped running on schedule" check for this one run (a paused job still counts), so a cron outage
  -- is one alert (the watchdog's own, from check_watchdog_alive), never one per job plus one recovery per job (20270470).
  select max(coalesce(d.end_time, d.start_time)) into v_self_prev
    from cron.job_run_details d join cron.job c on c.jobid = d.jobid
   where c.jobname = 'check-moderation-jobs' and d.status = 'succeeded' and d.start_time < now() - interval '1 minute';
  v_grace := v_self_prev is not null and v_self_prev < now() - interval '45 minutes';
  for j in
    select m.jobname, m.every, c.jobid, c.active, m.maintenance_until
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname
  loop
    -- Only FINISHED runs decide (staging M5-7, 2026-12-13): an every-minute job starts in the same second as this check, so
    -- its newest row is usually still 'starting'/'running'; reading that row recorded nothing, so a recovered job's incident
    -- never closed and a failing job was never flagged. A run hung past three intervals still counts as missed.
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by start_time desc offset 1 limit 1;
    v_bad := null;
    if not j.active then
      v_bad := 'job_missed';  -- switched off: never runs again until someone turns it back on (20270469)
    elsif v_last.at is null or v_last.at < now() - j.every * 3 then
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
  -- The watchdog itself ran to the end: closes its own incident if check_watchdog_alive opened one.
  perform private._record_service_result('job:check-moderation-jobs', 'job:check-moderation-jobs', true, null, null);
  return v_flagged;
end;
$function$;
revoke all on function private.check_moderation_jobs() from public, anon, authenticated;

-- wording for the infrastructure jobs (otherwise 20270468's alert unchanged)
create or replace function private._screening_outage_alert(outage_id_param bigint, phase_param text, kind_param text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_phase text := split_part(phase_param, ':', 1);  -- 'open' | 'reminder' | 'recovered' ('reminder:N' keeps each reminder distinct)
  v_provider text := coalesce((select provider from private.screening_outages where id = outage_id_param), 'anthropic');
  v_job text := case when v_provider like 'job:%' then substr(v_provider, 5) end;
  v_what text;      -- what is affected, for the title
  v_stopped text;   -- what can't happen while it is down
  v_back text;      -- what works again
  v_reason text := case kind_param
    when 'credit' then 'The provider reports no remaining credit.'
    when 'credentials' then 'The provider refused the API key.'
    when 'model' then 'The screening model is not available.'
    when 'rate_limit' then 'The provider is limiting requests.'
    when 'timeout' then 'Requests are timing out.'
    when 'bad_reply' then 'The provider is returning unreadable answers.'
    when 'job_failed' then 'Its recent runs failed.'
    when 'job_missed' then 'It has stopped running on schedule.'
    else 'The provider is returning errors.' end;
  v_title text;
  v_body text;
  v_told integer := 0;
  r record;
begin
  if v_provider = 'aws_rekognition' then
    v_what := 'Photo screening';
    v_stopped := 'New photos stay hidden from others until it works again.';
    v_back := 'New photos are being checked again.';
  elsif v_provider = 'aws_comprehend' then
    v_what := 'The in-app text check';
    v_stopped := 'People see "Try again" when they post text in the app.';
    v_back := 'People can post text again.';
  elsif v_job = 'check-moderation-jobs' then
    v_what := 'The job watchdog';
    v_stopped := 'Nearby cannot notice other stopped or failing jobs until it runs again.';
    v_back := 'Jobs are being watched again.';
  elsif v_job = 'send-alert-emails' then
    v_what := 'Alert email delivery';
    v_stopped := 'Alert emails are waiting; push alerts still go out.';
    v_back := 'Alert emails are being sent again.';
  elsif v_job = 'retry-push-outbox' then
    v_what := 'Push retries and clean-up';
    v_stopped := 'Failed push hand-offs are not retried and old push records are not cleared.';
    v_back := 'Push retries and clean-up are running again.';
  elsif v_job = 'check-push-receipts' then
    v_what := 'Push receipt checks';
    v_stopped := 'Dead push tokens are not cleared and their alert emails are not sent.';
    v_back := 'Push receipts are being checked again.';
  elsif v_job is not null then
    v_what := 'The scheduled moderation job "' || v_job || '"';
    v_stopped := 'Work it does (re-checks, retries, chat screening) is waiting.';
    v_back := 'It is running normally again.';
  else
    v_what := 'Content screening';
    v_stopped := 'Businesses can''t send offers or update their profile, and people see "Try again" when they post public text. Nothing unscreened is published.';
    v_back := 'Businesses can send offers again and people can post public text again.';
  end if;
  if v_phase = 'recovered' then
    v_title := v_what || ' is working again';
    v_body := v_back;
  elsif v_phase = 'reminder' then
    v_title := v_what || case when v_job is not null then ' is still failing' else ' is still unavailable' end;
    v_body := v_reason || ' ' || v_stopped;
  else
    v_title := v_what || case when v_job is not null then ' is failing' else ' is unavailable' end;
    v_body := v_reason || ' ' || v_stopped;
  end if;
  for r in select p.id from profiles p where p.is_admin is true and p.suspended_at is null loop
    perform _send_push(
      r.id, v_title, v_body,
      jsonb_build_object('type', 'admin_screening_outage', 'phase', v_phase, 'kind', kind_param, 'provider', v_provider),
      'screening_outage:' || outage_id_param || ':' || phase_param || ':' || r.id);
    v_told := v_told + 1;
  end loop;
  -- Second channel, always (20270468): one email per enabled recipient, deduped per incident + phase + address.
  for r in select e.email from private.alert_email_recipients e where e.enabled loop
    insert into private.alert_email_outbox (email, subject, body, dedupe_key)
    values (r.email, '[Nearby alert] ' || v_title,
            v_body || E'\n\nIncident ' || outage_id_param || ' (' || v_provider || ', ' || coalesce(kind_param, '') || '), '
              || to_char(now() at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC.',
            'screening_outage:' || outage_id_param || ':' || phase_param || ':' || r.email)
    on conflict (dedupe_key) do nothing;
    v_told := v_told + 1;
  end loop;
  if v_told = 0 then
    update private.screening_outages set unnotified_alerts = unnotified_alerts + 1 where id = outage_id_param;
  end if;
end;
$function$;
revoke all on function private._screening_outage_alert(bigint, text, text) from public, anon, authenticated;

-- 5. accepted vs delivered
alter table private.alert_email_outbox
  add column if not exists provider_message_id text,
  add column if not exists delivery_event text check (delivery_event is null or delivery_event in
    ('delivered', 'delivery_delayed', 'bounced', 'complained')),
  add column if not exists delivery_event_at timestamptz;
create unique index if not exists alert_email_outbox_provider_id on private.alert_email_outbox (provider_message_id)
  where provider_message_id is not null;
alter table private.alert_email_recipients add column if not exists last_bounce_at timestamptz;

drop function if exists public.note_alert_email(bigint, boolean, text);
create or replace function public.note_alert_email(id_param bigint, sent_param boolean, error_param text default null,
  provider_id_param text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if sent_param then
    update private.alert_email_outbox
       set status = 'sent', sent_at = now(), last_error = null,
           provider_message_id = coalesce(left(provider_id_param, 100), provider_message_id)
     where id = id_param;
  else
    update private.alert_email_outbox
       set last_error = left(coalesce(error_param, 'unknown'), 300),
           status = case when created_at < now() - interval '24 hours' then 'failed' else 'sending' end
     where id = id_param and status = 'sending';
  end if;
end;
$$;
revoke all on function public.note_alert_email(bigint, boolean, text, text) from public, anon, authenticated;
grant execute on function public.note_alert_email(bigint, boolean, text, text) to service_role;

-- Called only by the resend-webhook edge function after it verified Resend's signature. Unknown ids (business emails, other
-- projects) change nothing. Later events never overwrite a bounce/complaint with "delivered".
create or replace function public.record_alert_email_event(provider_id_param text, event_param text, at_param timestamptz)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_email text;
begin
  if event_param not in ('delivered', 'delivery_delayed', 'bounced', 'complained') then return false; end if;
  update private.alert_email_outbox
     set delivery_event = event_param, delivery_event_at = coalesce(at_param, now())
   where provider_message_id = provider_id_param
     and (delivery_event is null or delivery_event not in ('bounced', 'complained') or event_param in ('bounced', 'complained'))
  returning email into v_email;
  if v_email is null then return false; end if;
  if event_param in ('bounced', 'complained') then
    update private.alert_email_recipients set last_bounce_at = coalesce(at_param, now()) where email = v_email;
  end if;
  return true;
end;
$$;
revoke all on function public.record_alert_email_event(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.record_alert_email_event(text, text, timestamptz) to service_role;

-- External heartbeat (read by the ops-heartbeat edge function only): ages, counts, never personal data or addresses.
create or replace function public.ops_heartbeat()
returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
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
$$;
revoke all on function public.ops_heartbeat() from public, anon, authenticated;
grant execute on function public.ops_heartbeat() to service_role;
