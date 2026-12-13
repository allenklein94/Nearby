-- W9 (owner 2026-12-13, narrow exception to the Build 90 freeze): a broken "did it really work" check must never pass or
-- disappear silently. 20270471 skipped a check that errored. Now a check that cannot run (an error, e.g. after a schema
-- change, or a job marked for checking with no check defined) has its own incident "check:<job>" (kind check_broken),
-- distinct from overdue data ("effect:<job>"); deduplicated like every incident (one open, daily reminders); one recovery
-- notice when it runs again; each check isolated (job_overdue_count rewritten one statement per job: 0471's single CASE
-- meant one broken query failed all nine checks); no error text stored or sent.
-- Staged after 20270471; no edge function; no client change.

alter table private.screening_service_failures drop constraint if exists screening_service_failures_source_check;
alter table private.screening_service_failures add constraint screening_service_failures_source_check
  check (source ~ '^(job:|effect:|check:|coverage:)?[a-z0-9-]{1,63}$');
alter table private.screening_service_failures drop constraint if exists screening_service_failures_kind_check;
alter table private.screening_service_failures add constraint screening_service_failures_kind_check
  check (kind = any (array['credit', 'credentials', 'model', 'rate_limit', 'timeout', 'provider_error', 'bad_reply',
                           'job_failed', 'job_missed', 'job_ineffective', 'job_unmonitored', 'check_broken']));

create or replace function private.job_overdue_count(job_param text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $f$
begin
  -- One statement per job (20270472): PL/pgSQL plans each RETURN on its own, the first time that job is checked, so a
  -- schema change that breaks one job's query breaks only that job's check (0471's single CASE broke all nine at once).
  if job_param = 'delete-expired-disappearing-messages' then
    return (select count(*) from public.messages m join public.matches x on x.id = m.match_id
        where (x.disappearing_mode = '24h' and m.created_at < now() - interval '24 hours' - interval '15 minutes')
           or (x.disappearing_mode = 'instant' and m.read_at is not null and m.read_at < now() - interval '15 minutes'));
  elsif job_param = 'delete-expired-stories' then
    return (select count(*) from public.stories s where s.gathering_id is null and s.expires_at <= now() - interval '3 hours');
  elsif job_param = 'expire-live-tracking-sessions' then
    return (select count(*) from public.live_tracking_sessions t where t.active and t.expires_at <= now() - interval '20 minutes');
  elsif job_param = 'purge-stale-presence-reports' then
    return (select count(*) from public.presence_reports p where p.reported_at < now() - interval '1 hour' - interval '40 minutes');
  elsif job_param = 'purge-expired-sightings' then
    return (select count(*) from public.sightings s where s.expires_at <= now() - interval '40 minutes');
  elsif job_param = 'purge-friend-nearby' then
    return (select count(*) from public.friend_nearby_fixes f
        where f.fixed_at < now() - make_interval(mins => (public.friend_nearby_params()->>'max_fix_age_minutes')::int)
                                 - interval '40 minutes');
  elsif job_param = 'purge-expired-raw-ask-text' then
    return (select count(*) from public.intent_submissions i where i.raw_text is not null and i.raw_text_expires_at <= now() - interval '3 hours')
      + (select count(*) from public.intent_outcomes o where o.raw_text is not null and o.raw_text_expires_at <= now() - interval '3 hours')
      + (select count(*) from public.discover_sessions d where d.cleared_at is null and d.raw_text_expires_at <= now() - interval '3 hours');
  elsif job_param = 'purge-device-sightings' then
    return (select count(*) from private.device_sightings d where d.last_seen <= now() - interval '90 days' - interval '2 days');
  elsif job_param = 'request-due-deletions' then
    return (select count(*) from private.account_deletion_requests d
        where d.status = 'pending' and d.purge_at <= now() - interval '3 hours' and not private.recovery_hold_active(d.user_id));
  end if;
  return null;
end;
$f$;
revoke all on function private.job_overdue_count(text) from public, anon, authenticated;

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
  select max(coalesce(d.end_time, d.start_time)) into v_self_prev
    from cron.job_run_details d join cron.job c on c.jobid = d.jobid
   where c.jobname = 'check-moderation-jobs' and d.status = 'succeeded' and d.start_time < now() - interval '1 minute';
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
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid and status in ('succeeded', 'failed') order by start_time desc offset 1 limit 1;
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
revoke all on function private.check_moderation_jobs() from public, anon, authenticated;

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
  v_effect_job text := case when v_provider like 'effect:%' then substr(v_provider, 8) end;
  v_check_job text := case when v_provider like 'check:%' then substr(v_provider, 7) end;
  v_label text;
  v_job_effect text;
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
    when 'job_ineffective' then 'It runs, but data it should remove or expire is still there past its deadline.'
    when 'check_broken' then 'The check that confirms it really removes data could not run. This is a problem with the monitoring, not overdue data: whether anything is overdue is unknown until the check works again.'
    when 'job_unmonitored' then 'A scheduled job has no monitoring decision (not watched, and not listed as deliberately unwatched).'
    else 'The provider is returning errors.' end;
  v_title text;
  v_body text;
  v_told integer := 0;
  r record;
begin
  select m.label, m.effect into v_label, v_job_effect from private.monitored_moderation_jobs m
   where m.jobname = coalesce(v_job, v_effect_job, v_check_job);
  if v_provider = 'coverage:cron' then
    v_what := 'Job monitoring coverage';
    v_stopped := 'A job that is not watched could stop without anyone being told. Add it to the watchdog or record why not.';
    v_back := 'Every scheduled job has a monitoring decision again.';
  elsif v_check_job is not null then
    v_what := 'The privacy check for the clean-up "' || coalesce(v_label, v_check_job) || '"';
    v_stopped := 'Nearby cannot confirm this clean-up removes data on time; overdue data would go unnoticed until it is fixed.';
    v_back := 'The check runs again.';
  elsif v_effect_job is not null then
    v_what := 'The scheduled clean-up "' || coalesce(v_label, v_effect_job) || '"';
    v_stopped := coalesce(v_job_effect, 'Data is kept past its deadline.');
    v_back := 'The overdue data has been cleared.';
  elsif v_provider = 'aws_rekognition' then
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
  elsif v_job is not null and v_label is not null then
    v_what := 'The scheduled job "' || v_label || '"';
    v_stopped := coalesce(v_job_effect, 'The work it does is waiting.');
    v_back := 'It is running normally again.';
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
    v_title := v_what || case when v_job is not null or v_effect_job is not null or v_check_job is not null or v_provider = 'coverage:cron' then ' is still failing' else ' is still unavailable' end;
    v_body := v_reason || ' ' || v_stopped;
  else
    v_title := v_what || case when v_job is not null or v_effect_job is not null or v_check_job is not null or v_provider = 'coverage:cron' then ' is failing' else ' is unavailable' end;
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
