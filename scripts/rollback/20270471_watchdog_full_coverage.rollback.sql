-- Rollback of 20270471: restores 20270470's watchdog + alert wording and 20270443's failure-log constraints; removes the
-- 52 jobs 0471 added to the watchdog, the clean-up checks, the coverage incident and the unmonitored list.
-- Lost: incidents/failure rows about those jobs, clean-up ("effect:") and coverage incidents (deleted: the restored
-- constraints refuse them), the labels/criticality/limits of every monitored job, the unmonitored-job reasons.
delete from private.screening_service_failures
 where source like 'effect:%' or source like 'coverage:%' or source in (select 'job:' || j from unnest(array['delete-expired-disappearing-messages', 'delete-expired-stories', 'expire-live-tracking-sessions', 'purge-stale-presence-reports', 'purge-expired-sightings', 'purge-friend-nearby', 'purge-expired-raw-ask-text', 'purge-device-sightings', 'request-due-deletions', 'send-deletion-records', 'reconcile-deletion-records', 'id-document-retention', 'purge-deleted-account-records', 'match-suspended-numbers', 'expire-recovery-holds', 'purge-behavior-signals', 'purge-profile-served', 'purge-text-sightings', 'purge-link-sightings', 'purge-account-security-events', 'purge-account-review-cases', 'purge-business-duplicate-records', 'purge-content-removal-snapshots', 'purge-ended-account-restrictions', 'purge-event-logs', 'purge-expired-reports', 'purge-guest-page-moderation', 'purge-held-account-evidence', 'purge-limited-action-log', 'purge-link-check-usage', 'purge-offer-evidence', 'purge-suspended-account-records', 'purge-ugc-moderation', 'purge-unresolved-account-records', 'purge-alert-emails', 'purge-sponsored-seen', 'apply-weather-dependent-policy-refreshes', 'submit-weather-dependent-policy-refreshes', 'expire-stale-business-requests', 'generate-monthly-invoices', 'generate-recurring-gatherings', 'remind-open-payment-exceptions', 'send-birthday-planning-nudges', 'send-birthday-reminders', 'send-business-opportunity-digests', 'send-business-request-expiry-warnings', 'send-gathering-business-reminders', 'send-gathering-reminders', 'send-match-reminders', 'send-occasion-group-plan-stall-nudges', 'send-occasion-planning-nudges', 'sponsored-sweep']) j);
delete from private.screening_outages
 where provider like 'effect:%' or provider like 'coverage:%' or provider in (select 'job:' || j from unnest(array['delete-expired-disappearing-messages', 'delete-expired-stories', 'expire-live-tracking-sessions', 'purge-stale-presence-reports', 'purge-expired-sightings', 'purge-friend-nearby', 'purge-expired-raw-ask-text', 'purge-device-sightings', 'request-due-deletions', 'send-deletion-records', 'reconcile-deletion-records', 'id-document-retention', 'purge-deleted-account-records', 'match-suspended-numbers', 'expire-recovery-holds', 'purge-behavior-signals', 'purge-profile-served', 'purge-text-sightings', 'purge-link-sightings', 'purge-account-security-events', 'purge-account-review-cases', 'purge-business-duplicate-records', 'purge-content-removal-snapshots', 'purge-ended-account-restrictions', 'purge-event-logs', 'purge-expired-reports', 'purge-guest-page-moderation', 'purge-held-account-evidence', 'purge-limited-action-log', 'purge-link-check-usage', 'purge-offer-evidence', 'purge-suspended-account-records', 'purge-ugc-moderation', 'purge-unresolved-account-records', 'purge-alert-emails', 'purge-sponsored-seen', 'apply-weather-dependent-policy-refreshes', 'submit-weather-dependent-policy-refreshes', 'expire-stale-business-requests', 'generate-monthly-invoices', 'generate-recurring-gatherings', 'remind-open-payment-exceptions', 'send-birthday-planning-nudges', 'send-birthday-reminders', 'send-business-opportunity-digests', 'send-business-request-expiry-warnings', 'send-gathering-business-reminders', 'send-gathering-reminders', 'send-match-reminders', 'send-occasion-group-plan-stall-nudges', 'send-occasion-planning-nudges', 'sponsored-sweep']) j);
alter table private.screening_service_failures drop constraint if exists screening_service_failures_source_check;
alter table private.screening_service_failures add constraint screening_service_failures_source_check
  check (source ~ '^(job:)?[a-z0-9-]{1,40}$');
alter table private.screening_service_failures drop constraint if exists screening_service_failures_kind_check;
alter table private.screening_service_failures add constraint screening_service_failures_kind_check
  check (kind in ('credit', 'credentials', 'model', 'rate_limit', 'timeout', 'provider_error', 'bad_reply', 'job_failed', 'job_missed'));
delete from private.monitored_moderation_jobs where jobname in ('delete-expired-disappearing-messages', 'delete-expired-stories', 'expire-live-tracking-sessions', 'purge-stale-presence-reports', 'purge-expired-sightings', 'purge-friend-nearby', 'purge-expired-raw-ask-text', 'purge-device-sightings', 'request-due-deletions', 'send-deletion-records', 'reconcile-deletion-records', 'id-document-retention', 'purge-deleted-account-records', 'match-suspended-numbers', 'expire-recovery-holds', 'purge-behavior-signals', 'purge-profile-served', 'purge-text-sightings', 'purge-link-sightings', 'purge-account-security-events', 'purge-account-review-cases', 'purge-business-duplicate-records', 'purge-content-removal-snapshots', 'purge-ended-account-restrictions', 'purge-event-logs', 'purge-expired-reports', 'purge-guest-page-moderation', 'purge-held-account-evidence', 'purge-limited-action-log', 'purge-link-check-usage', 'purge-offer-evidence', 'purge-suspended-account-records', 'purge-ugc-moderation', 'purge-unresolved-account-records', 'purge-alert-emails', 'purge-sponsored-seen', 'apply-weather-dependent-policy-refreshes', 'submit-weather-dependent-policy-refreshes', 'expire-stale-business-requests', 'generate-monthly-invoices', 'generate-recurring-gatherings', 'remind-open-payment-exceptions', 'send-birthday-planning-nudges', 'send-birthday-reminders', 'send-business-opportunity-digests', 'send-business-request-expiry-warnings', 'send-gathering-business-reminders', 'send-gathering-reminders', 'send-match-reminders', 'send-occasion-group-plan-stall-nudges', 'send-occasion-planning-nudges', 'sponsored-sweep');
drop function if exists private.job_overdue_count(text);
drop table if exists private.unmonitored_jobs;
alter table private.monitored_moderation_jobs drop constraint if exists monitored_jobs_criticality_check;
alter table private.monitored_moderation_jobs
  drop column if exists label, drop column if exists effect, drop column if exists criticality,
  drop column if exists missed_after, drop column if exists effect_check;

-- 20270470's versions, verbatim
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
