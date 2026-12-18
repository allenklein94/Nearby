-- Rollback of 20270476: the four queue checks go away, the previous function bodies come back, and any open incident from those
-- checks is removed with its history. No other data change. Run as ONE transaction.
update private.monitored_moderation_jobs set effect_check = false
 where jobname in ('send-alert-emails', 'retry-offer-screening', 'screen-gathering-memories', 'check-push-receipts');
delete from private.screening_service_failures where provider in (select p || j from unnest(array['effect:', 'check:']) p,
  unnest(array['send-alert-emails', 'retry-offer-screening', 'screen-gathering-memories', 'check-push-receipts']) j);
delete from private.screening_outages where provider in (select p || j from unnest(array['effect:', 'check:']) p,
  unnest(array['send-alert-emails', 'retry-offer-screening', 'screen-gathering-memories', 'check-push-receipts']) j);
CREATE OR REPLACE FUNCTION private.job_overdue_count(job_param text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION private.moderation_job_dependency(job_param text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case
    when job_param in ('resweep-business-content', 'submit-business-content-resweeps', 'apply-business-content-resweeps',
                       'retry-offer-screening', 'screen-group-chat', 'group-chat-screening',
                       'screen-guest-pages', 'guest-page-screening') then 'anthropic'
    end;
$function$;

CREATE OR REPLACE FUNCTION private._screening_outage_alert(outage_id_param bigint, phase_param text, kind_param text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  elsif v_provider = 'push:handoff' then
    v_what := 'Push notification delivery';
    v_reason := 'send-push refused some hand-offs, or could not confirm them, after their retries.';
    v_stopped := 'Some notifications were not delivered. The push outbox lists them (status failed, with the reason).';
    v_back := 'Notifications are being handed off and confirmed again.';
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

CREATE OR REPLACE FUNCTION private._record_service_result(p_provider text, p_source text, p_ok boolean, p_kind text, p_status smallint, p_window interval DEFAULT '00:10:00'::interval, p_open_now boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_open private.screening_outages;
  v_recent integer;
  v_now timestamptz := clock_timestamp();
begin
  if coalesce(p_ok, false) then
    if not exists (select 1 from private.screening_outages where recovered_at is null and provider = p_provider) then
      return;  -- the common case: no lock, no write
    end if;
    perform pg_advisory_xact_lock(hashtext('nearby.screening_outage:' || p_provider));
    update private.screening_outages set recovered_at = v_now
     where recovered_at is null and provider = p_provider
    returning * into v_open;
    if v_open.id is not null then
      perform private._screening_outage_alert(v_open.id, 'recovered', v_open.last_kind);
    end if;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('nearby.screening_outage:' || p_provider));
  delete from private.screening_service_failures where occurred_at < v_now - interval '30 days';
  delete from private.screening_outages where recovered_at < v_now - interval '90 days';
  insert into private.screening_service_failures (occurred_at, kind, http_status, source, provider)
  values (v_now, p_kind, p_status, p_source, p_provider);
  select * into v_open from private.screening_outages where recovered_at is null and provider = p_provider;
  if v_open.id is not null then
    update private.screening_outages
       set last_kind = p_kind, last_failure_at = v_now, failure_count = failure_count + 1
     where id = v_open.id;
    if v_now >= v_open.last_alert_at + interval '24 hours' then
      update private.screening_outages set last_alert_at = v_now, reminders = reminders + 1 where id = v_open.id;
      perform private._screening_outage_alert(v_open.id, 'reminder:' || (v_open.reminders + 1), p_kind);
    end if;
    return;
  end if;
  -- One cause, one alert: a job that depends on a provider whose outage is already open (and alerted) opens no incident of
  -- its own; the failure is still recorded, and the job's own incident can open once the provider is back but it still fails.
  if p_provider like 'job:%' and exists (
       select 1 from private.screening_outages o
        where o.recovered_at is null and o.provider = private.moderation_job_dependency(substr(p_provider, 5))) then
    return;
  end if;
  if p_kind not in ('credit', 'credentials', 'model', 'job_missed') and not coalesce(p_open_now, false) then
    -- only this provider's failures since its last recovery count (a closed outage's failures never re-open it)
    select count(*) into v_recent from private.screening_service_failures
     where provider = p_provider
       and occurred_at > greatest(v_now - p_window,
                                  coalesce((select max(recovered_at) from private.screening_outages where provider = p_provider), '-infinity'::timestamptz));
    if v_recent < 3 then
      return;
    end if;
  end if;
  insert into private.screening_outages (opened_at, first_kind, last_kind, last_failure_at, failure_count, last_alert_at, provider)
  values (v_now, p_kind, p_kind, v_now, 1, v_now, p_provider)
  returning * into v_open;
  perform private._screening_outage_alert(v_open.id, 'open', p_kind);
end;
$function$;
