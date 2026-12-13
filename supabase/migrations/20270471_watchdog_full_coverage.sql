-- 20270471 Watchdog covers every scheduled job (owner 2026-12-13, after staging M5-7 found 53 of 69 jobs unwatched).
--
-- 1. Every scheduled job has an explicit decision: monitored (private.monitored_moderation_jobs, now with a plain label,
--    what stops when it stops, a criticality, and a schedule-aware "missed after" limit), or deliberately unwatched
--    (private.unmonitored_jobs, with a reason). The watchdog raises ONE incident ("coverage:cron") while any scheduled job
--    has neither, and closes it once every job has a decision. A unit guard does the same over the migration files.
-- 2. Schedule-aware limits: missed = no finished run for 3 intervals, except daily jobs (26 hours) and the monthly invoices
--    (32 days); failed = as before (two failed runs in a row for frequent jobs, one for hourly and slower).
-- 3. Did it do the work? For the privacy clean-up jobs a successful run is not proof (several catch their own errors), so
--    private.job_overdue_count() counts rows past their deadline by more than the job's grace. Its own incident
--    ("effect:<job>", kind job_ineffective) opens at once, reminds daily, closes when the overdue rows are gone.
-- 4. Alert wording names the job in plain words and what stops. Same email + push channels, dedupe and recovery as 0443-0470.
-- No client access to anything here (private schema, security definer, revoked from public/anon/authenticated).

alter table private.monitored_moderation_jobs
  add column if not exists label text,
  add column if not exists effect text,
  add column if not exists criticality text,
  add column if not exists missed_after interval,
  add column if not exists effect_check boolean not null default false;
do $c$ begin
  if not exists (select 1 from pg_constraint where conname = 'monitored_jobs_criticality_check') then
    alter table private.monitored_moderation_jobs add constraint monitored_jobs_criticality_check
      check (criticality is null or criticality in ('critical', 'high', 'normal'));
  end if;
end $c$;

-- The failure log accepts the two new incident sources and kinds (found by the journey: without this every watchdog run
-- would have failed at its first effect or coverage record).
alter table private.screening_service_failures drop constraint if exists screening_service_failures_source_check;
alter table private.screening_service_failures add constraint screening_service_failures_source_check
  check (source ~ '^(job:|effect:|coverage:)?[a-z0-9-]{1,63}$');
alter table private.screening_service_failures drop constraint if exists screening_service_failures_kind_check;
alter table private.screening_service_failures add constraint screening_service_failures_kind_check
  check (kind = any (array['credit', 'credentials', 'model', 'rate_limit', 'timeout', 'provider_error', 'bad_reply',
                           'job_failed', 'job_missed', 'job_ineffective', 'job_unmonitored']));

create table if not exists private.unmonitored_jobs (
  jobname text primary key,
  reason text not null check (length(trim(reason)) >= 10),
  decided_at timestamptz not null default now()
);
revoke all on private.unmonitored_jobs from public, anon, authenticated;

insert into private.monitored_moderation_jobs (jobname, every, missed_after, criticality, label, effect, effect_check) values
  ('delete-expired-disappearing-messages', interval '1 minute', null, 'critical', 'Disappearing messages', 'Messages set to disappear are not being deleted on time.', true),
  ('delete-expired-stories', interval '1 hour', null, 'critical', 'Story expiry', 'Expired stories and their files are not being removed.', true),
  ('expire-live-tracking-sessions', interval '5 minutes', null, 'critical', 'Live location expiry', 'Live location sessions past their end are not being switched off.', true),
  ('purge-stale-presence-reports', interval '10 minutes', null, 'critical', 'Presence clean-up', 'Rounded presence locations are kept past the 1 hour Nearby promises.', true),
  ('purge-expired-sightings', interval '10 minutes', null, 'critical', 'Crossed-paths expiry', 'Crossed-paths records are kept past the 48 hours Nearby promises.', true),
  ('purge-friend-nearby', interval '10 minutes', null, 'critical', 'Friend-nearby clean-up', 'Friend-nearby location fixes are kept past their limit.', true),
  ('purge-expired-raw-ask-text', interval '1 hour', null, 'critical', 'Typed-ask text expiry', 'Typed search text is kept past its 180-day limit.', true),
  ('purge-device-sightings', interval '1 day', interval '26 hours', 'critical', 'Device signal clean-up', 'Device signals are kept past their 90-day limit.', true),
  ('request-due-deletions', interval '1 hour', null, 'critical', 'Account deletion requests', 'Accounts due for deletion are not being deleted.', true),
  ('send-deletion-records', interval '1 minute', null, 'critical', 'Deletion record sending', 'Deletion records are not being copied to the outside store.', false),
  ('reconcile-deletion-records', interval '1 day', interval '26 hours', 'critical', 'Deletion record reconciliation', 'The outside deletion records are not being reconciled.', false),
  ('id-document-retention', interval '1 hour', null, 'critical', 'ID document retention', 'ID documents past their retention period are not being deleted.', false),
  ('purge-deleted-account-records', interval '1 day', interval '26 hours', 'critical', 'Deleted-account record clean-up', 'Records about deleted accounts are kept past their limit.', false),
  ('match-suspended-numbers', interval '10 minutes', null, 'high', 'Suspended-number matching', 'New accounts using a suspended phone number are not being flagged for review.', false),
  ('expire-recovery-holds', interval '15 minutes', null, 'high', 'Account recovery holds', 'Account recovery holds are not expiring on time.', false),
  ('purge-behavior-signals', interval '10 minutes', null, 'high', 'Behaviour signal clean-up', 'Behaviour signals are kept past their limit.', false),
  ('purge-profile-served', interval '1 hour', null, 'high', 'Profile view log clean-up', 'Profile view records are kept past their limit.', false),
  ('purge-text-sightings', interval '1 day', interval '26 hours', 'high', 'Repeated-text signal clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-link-sightings', interval '1 day', interval '26 hours', 'high', 'Shared-link signal clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-account-security-events', interval '1 day', interval '26 hours', 'high', 'Account security event clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-account-review-cases', interval '1 day', interval '26 hours', 'high', 'Closed review case clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-business-duplicate-records', interval '1 day', interval '26 hours', 'high', 'Business duplicate signal clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-content-removal-snapshots', interval '1 day', interval '26 hours', 'high', 'Removed content snapshot clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-ended-account-restrictions', interval '1 day', interval '26 hours', 'high', 'Ended restriction clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-event-logs', interval '1 day', interval '26 hours', 'high', 'Event log clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-expired-reports', interval '1 day', interval '26 hours', 'high', 'Expired report clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-guest-page-moderation', interval '1 day', interval '26 hours', 'high', 'Guest page screening record clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-held-account-evidence', interval '1 day', interval '26 hours', 'high', 'Held evidence clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-limited-action-log', interval '1 day', interval '26 hours', 'high', 'Limited action log clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-link-check-usage', interval '1 day', interval '26 hours', 'high', 'Link check usage clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-offer-evidence', interval '1 day', interval '26 hours', 'high', 'Offer evidence clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-suspended-account-records', interval '1 day', interval '26 hours', 'high', 'Suspended account record clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-ugc-moderation', interval '1 day', interval '26 hours', 'high', 'Chat screening record clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-unresolved-account-records', interval '1 day', interval '26 hours', 'high', 'Unresolved account record clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-alert-emails', interval '1 day', interval '26 hours', 'high', 'Alert email clean-up', 'Records it removes are kept past their limit.', false),
  ('purge-sponsored-seen', interval '1 day', interval '26 hours', 'high', 'Sponsored view record clean-up', 'Records it removes are kept past their limit.', false),
  ('apply-weather-dependent-policy-refreshes', interval '5 minutes', null, 'normal', 'Weather reply refresh (apply)', 'Weather-dependent automatic replies are not being updated.', false),
  ('submit-weather-dependent-policy-refreshes', interval '1 hour', null, 'normal', 'Weather reply refresh (submit)', 'Weather-dependent automatic replies are not being re-checked.', false),
  ('expire-stale-business-requests', interval '1 hour', null, 'normal', 'Business request expiry', 'Business requests past their deadline stay open.', false),
  ('generate-monthly-invoices', interval '1 month', interval '32 days', 'normal', 'Monthly business invoices', 'Businesses'' monthly invoices are not being created.', false),
  ('generate-recurring-gatherings', interval '1 hour', null, 'normal', 'Recurring gatherings', 'The next occurrence of recurring gatherings is not being created.', false),
  ('remind-open-payment-exceptions', interval '1 day', interval '26 hours', 'normal', 'Payment exception reminders', 'Open payment exceptions are not being re-raised.', false),
  ('send-birthday-planning-nudges', interval '1 day', interval '26 hours', 'normal', 'Birthday planning reminders', 'People are not reminded to plan for a friend''s birthday.', false),
  ('send-birthday-reminders', interval '1 day', interval '26 hours', 'normal', 'Birthday reminders', 'Birthday reminders are not being sent.', false),
  ('send-business-opportunity-digests', interval '1 hour', null, 'normal', 'Business opportunity digests', 'Businesses are not getting their hourly request digest.', false),
  ('send-business-request-expiry-warnings', interval '15 minutes', null, 'normal', 'Request expiry warnings', 'Businesses are not warned before a request expires.', false),
  ('send-gathering-business-reminders', interval '1 hour', null, 'normal', 'Gathering business reminders', 'Businesses are not reminded of booked gatherings.', false),
  ('send-gathering-reminders', interval '15 minutes', null, 'normal', 'Gathering reminders', 'People are not reminded that a gathering is starting.', false),
  ('send-match-reminders', interval '1 hour', null, 'normal', 'Match reminders', 'New matches are not reminded to say hi.', false),
  ('send-occasion-group-plan-stall-nudges', interval '1 day', interval '26 hours', 'normal', 'Group plan stall reminders', 'Organizers of stalled group plans are not reminded.', false),
  ('send-occasion-planning-nudges', interval '1 day', interval '26 hours', 'normal', 'Occasion planning reminders', 'People are not reminded to plan for an occasion.', false),
  ('sponsored-sweep', interval '1 hour', null, 'normal', 'Sponsored placement sweep', 'Ended sponsored placements are not being closed.', false)
on conflict (jobname) do update set every = excluded.every, missed_after = excluded.missed_after,
  criticality = excluded.criticality, label = excluded.label, effect = excluded.effect, effect_check = excluded.effect_check;

update private.monitored_moderation_jobs set criticality = 'high', label = 'Business content re-check (submit)', effect = coalesce('Published business content is not being re-checked.', effect) where jobname = 'submit-business-content-resweeps';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Business content re-check (apply)', effect = coalesce('Re-check results are not being applied to published business content.', effect) where jobname = 'apply-business-content-resweeps';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Offer screening retries', effect = coalesce('Offers waiting on a temporary screening failure are not retried.', effect) where jobname = 'retry-offer-screening';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Group chat screening', effect = coalesce('Group-plan chat messages are not being screened.', effect) where jobname = 'screen-group-chat';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Group chat screening backlog', effect = coalesce('A screening backlog in group-plan chat would go unnoticed.', effect) where jobname = 'check-group-chat-backlog';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Guest page screening', effect = coalesce('Guest page host text is not being screened (guests keep seeing the last approved text).', effect) where jobname = 'screen-guest-pages';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Guest page screening backlog', effect = coalesce('A screening backlog on guest pages would go unnoticed.', effect) where jobname = 'check-guest-page-backlog';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Gathering memory screening', effect = coalesce('Memory photos stay visible to their poster only until it works again.', effect) where jobname = 'screen-gathering-memories';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Logo quarantine', effect = coalesce('Logos uploaded by older builds are not moved out of public view.', effect) where jobname = 'quarantine-public-logos';
update private.monitored_moderation_jobs set criticality = 'critical', label = 'Provider deletion checks', effect = coalesce('Deletions at outside providers are not being retried or checked.', effect) where jobname = 'check-provider-deletions';
update private.monitored_moderation_jobs set criticality = 'critical', label = 'Deletion record checks', effect = coalesce('Problems with the outside deletion records go unnoticed.', effect) where jobname = 'check-deletion-records';
update private.monitored_moderation_jobs set criticality = 'critical', label = 'The job watchdog', effect = coalesce(null, effect) where jobname = 'check-moderation-jobs';
update private.monitored_moderation_jobs set criticality = 'critical', label = 'Alert email delivery', effect = coalesce(null, effect) where jobname = 'send-alert-emails';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Push retries and clean-up', effect = coalesce(null, effect) where jobname = 'retry-push-outbox';
update private.monitored_moderation_jobs set criticality = 'high', label = 'Push receipt checks', effect = coalesce(null, effect) where jobname = 'check-push-receipts';

-- Rows past their deadline by more than the job's grace (static SQL per job; null = no check for this job).
create or replace function private.job_overdue_count(job_param text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $f$
begin
  return case job_param
    when 'delete-expired-disappearing-messages' then
      (select count(*) from public.messages m join public.matches x on x.id = m.match_id
        where (x.disappearing_mode = '24h' and m.created_at < now() - interval '24 hours' - interval '15 minutes')
           or (x.disappearing_mode = 'instant' and m.read_at is not null and m.read_at < now() - interval '15 minutes'))
    when 'delete-expired-stories' then
      (select count(*) from public.stories s where s.gathering_id is null and s.expires_at <= now() - interval '3 hours')
    when 'expire-live-tracking-sessions' then
      (select count(*) from public.live_tracking_sessions t where t.active and t.expires_at <= now() - interval '20 minutes')
    when 'purge-stale-presence-reports' then
      (select count(*) from public.presence_reports p where p.reported_at < now() - interval '1 hour' - interval '40 minutes')
    when 'purge-expired-sightings' then
      (select count(*) from public.sightings s where s.expires_at <= now() - interval '40 minutes')
    when 'purge-friend-nearby' then
      (select count(*) from public.friend_nearby_fixes f
        where f.fixed_at < now() - make_interval(mins => (public.friend_nearby_params()->>'max_fix_age_minutes')::int)
                                 - interval '40 minutes')
    when 'purge-expired-raw-ask-text' then
      (select count(*) from public.intent_submissions i where i.raw_text is not null and i.raw_text_expires_at <= now() - interval '3 hours')
      + (select count(*) from public.intent_outcomes o where o.raw_text is not null and o.raw_text_expires_at <= now() - interval '3 hours')
      + (select count(*) from public.discover_sessions d where d.cleared_at is null and d.raw_text_expires_at <= now() - interval '3 hours')
    when 'purge-device-sightings' then
      (select count(*) from private.device_sightings d where d.last_seen <= now() - interval '90 days' - interval '2 days')
    when 'request-due-deletions' then
      (select count(*) from private.account_deletion_requests d
        where d.status = 'pending' and d.purge_at <= now() - interval '3 hours' and not private.recovery_hold_active(d.user_id))
    else null end;
end;
$f$;
revoke all on function private.job_overdue_count(text) from public, anon, authenticated;

-- watchdog: 0470's version + schedule-aware "missed" limit + effect checks + coverage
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
  -- ("effect:<job>"), so the job's ordinary successful runs never close it. A check that errors is skipped this run.
  for j in
    select m.jobname from private.monitored_moderation_jobs m join cron.job c on c.jobname = m.jobname
     where m.effect_check and not (m.maintenance_until is not null and m.maintenance_until > now())
  loop
    begin
      v_overdue := private.job_overdue_count(j.jobname);
    exception when others then
      v_overdue := null;
    end;
    if v_overdue is null then
      continue;
    elsif v_overdue > 0 then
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

-- alert wording: 0470's version + labels, clean-up and coverage incidents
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
    when 'job_unmonitored' then 'A scheduled job has no monitoring decision (not watched, and not listed as deliberately unwatched).'
    else 'The provider is returning errors.' end;
  v_title text;
  v_body text;
  v_told integer := 0;
  r record;
begin
  select m.label, m.effect into v_label, v_job_effect from private.monitored_moderation_jobs m
   where m.jobname = coalesce(v_job, v_effect_job);
  if v_provider = 'coverage:cron' then
    v_what := 'Job monitoring coverage';
    v_stopped := 'A job that is not watched could stop without anyone being told. Add it to the watchdog or record why not.';
    v_back := 'Every scheduled job has a monitoring decision again.';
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
    v_title := v_what || case when v_job is not null or v_effect_job is not null or v_provider = 'coverage:cron' then ' is still failing' else ' is still unavailable' end;
    v_body := v_reason || ' ' || v_stopped;
  else
    v_title := v_what || case when v_job is not null or v_effect_job is not null or v_provider = 'coverage:cron' then ' is failing' else ' is unavailable' end;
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
