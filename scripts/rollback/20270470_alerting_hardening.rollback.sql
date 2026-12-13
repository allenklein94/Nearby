-- Rollback of 20270470: restores 20270468's alert wording + note_alert_email(3 args), 20270469's watchdog, the plain
-- send-alert-emails cron command; drops the maintenance log, delivery columns, heartbeat + event functions.
-- Lost: maintenance history, Resend message ids + delivery events, recipients' last_bounce_at.
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'send-alert-emails') then
    perform cron.unschedule('send-alert-emails');
    perform cron.schedule('send-alert-emails', '* * * * *', 'select private.dispatch_alert_emails()');
  end if;
end;
$cron$;
drop function if exists private.check_watchdog_alive();
drop function if exists private.set_job_maintenance(text, integer, text);
drop function if exists public.ops_heartbeat();
drop function if exists public.record_alert_email_event(text, text, timestamptz);
drop function if exists public.note_alert_email(bigint, boolean, text, text);
create or replace function public.note_alert_email(id_param bigint, sent_param boolean, error_param text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if sent_param then
    update private.alert_email_outbox set status = 'sent', sent_at = now(), last_error = null where id = id_param;
  else
    update private.alert_email_outbox
       set last_error = left(coalesce(error_param, 'unknown'), 300),
           status = case when created_at < now() - interval '24 hours' then 'failed' else 'sending' end
     where id = id_param and status = 'sending';
  end if;
end;
$$;
revoke all on function public.note_alert_email(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.note_alert_email(bigint, boolean, text) to service_role;
drop index if exists private.alert_email_outbox_provider_id;
alter table private.alert_email_outbox drop column if exists provider_message_id, drop column if exists delivery_event,
  drop column if exists delivery_event_at;
alter table private.alert_email_recipients drop column if exists last_bounce_at;
drop table if exists private.job_maintenance_log;
delete from private.monitored_moderation_jobs
 where jobname in ('send-alert-emails', 'retry-push-outbox', 'check-push-receipts', 'check-moderation-jobs');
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
begin
  for j in
    select m.jobname, m.every, c.jobid, c.active
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname
  loop
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid order by start_time desc offset 1 limit 1;
    v_bad := null;
    if not j.active then
      v_bad := 'job_missed';  -- switched off: never runs again until someone turns it back on (20270469)
    elsif v_last.at is null or v_last.at < now() - j.every * 3 then
      -- never ran yet: only count as missed once the job has existed long enough (no run history = just installed)
      if v_last.at is not null then v_bad := 'job_missed'; end if;
    elsif v_last.status = 'failed' and (j.every >= interval '1 hour' or coalesce(v_prev_failed, false)) then
      v_bad := 'job_failed';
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
  return v_flagged;
end;
$function$;
revoke all on function private.check_moderation_jobs() from public, anon, authenticated;

alter table private.monitored_moderation_jobs drop column if exists maintenance_until, drop column if exists maintenance_reason;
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
