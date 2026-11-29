-- Moderation monitoring (owner, 2026-11-29: "reliable monitoring and administrator alerts for moderation failures, provider
-- outages, exhausted API credits and failed scheduled moderation jobs; no duplicate alerts or noise"). Staged after 20270442;
-- own deploy approval, in number order. Extends 20270387 (one alert channel, same rules), never a second system.
-- Monitoring only: nothing here refuses, allows, holds or changes any content, verdict or screening result.
--
-- 20270387 kept ONE outage for everything and only business screening reported to it, so: an AWS photo-check outage was
-- never reported, public-text screening (20270373, Anthropic) never reported, a working AWS call would have CLOSED an
-- Anthropic outage, and a scheduled moderation job that crashed (or stopped running) alerted no one (2026-11-29: the nightly
-- business re-check had been failing silently on production; there it is also because 0387 isn't live yet).
--
-- 1. Outages per PROVIDER: anthropic (business + public-text screening, the nightly re-check), aws_rekognition (photos),
--    aws_comprehend (the in-app text check). Each provider has at most one open outage; a success closes only its own
--    provider's. Same opening rules as 0387 (credit / credentials / model at once; 3 other failures in 10 minutes), same
--    alert-once / one reminder per 24 h while still failing / alert-once on recovery, same dedupe keys + recipients.
--    Alert text names what is stopped for that provider. Credit exhaustion = the 'credit' kind (Anthropic's own
--    "credit balance" message), alerted on the first failure.
-- 2. Scheduled moderation jobs, two signals, each its own incident (provider 'job:<name>'), same alert rules:
--    a) edge jobs report each run's result (public.record_moderation_job_result, service role): an incident opens when a job
--       has 3 failures and no success in the last hour, and closes on its next success.
--    b) a watchdog (cron every 15 minutes, private.check_moderation_jobs) reads pg_cron's own run history for the SQL jobs
--       that start or apply moderation work: an incident opens when the latest run failed (twice in a row for a job that
--       runs every minute or every 5 minutes) or when the job hasn't run for 3 of its intervals; it closes when it runs
--       cleanly again. A job missing from pg_cron is ignored (not installed on that database).
-- Push type stays 'admin_screening_outage' (already routed to open nothing), now with 'provider'.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Per-provider outages
-- ---------------------------------------------------------------------------------------------------------------------
alter table private.screening_outages add column if not exists provider text not null default 'anthropic';
alter table private.screening_service_failures add column if not exists provider text not null default 'anthropic';
alter table private.screening_service_failures drop constraint if exists screening_service_failures_source_check;
alter table private.screening_service_failures add constraint screening_service_failures_source_check
  check (source ~ '^(job:)?[a-z0-9-]{1,40}$');
alter table private.screening_service_failures drop constraint if exists screening_service_failures_kind_check;
alter table private.screening_service_failures add constraint screening_service_failures_kind_check
  check (kind in ('credit', 'credentials', 'model', 'rate_limit', 'timeout', 'provider_error', 'bad_reply', 'job_failed', 'job_missed'));
drop index if exists private.screening_outages_one_open;
create unique index if not exists screening_outages_one_open_per_provider on private.screening_outages (provider) where recovered_at is null;
create index if not exists screening_service_failures_provider_time on private.screening_service_failures (provider, occurred_at);

-- Which provider a reporting source uses (one place; an unknown source is Anthropic, the provider 0387 reported for).
create or replace function private.screening_provider(source_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when source_param like 'photo%' then 'aws_rekognition'
    when source_param like 'text%' then 'aws_comprehend'
    when source_param like 'job:%' then source_param
    else 'anthropic' end;
$$;
revoke all on function private.screening_provider(text) from public, anon, authenticated;

-- The provider a moderation job needs (null = none): its failures during that provider's open outage are the same cause.
create or replace function private.moderation_job_dependency(job_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when job_param in ('resweep-business-content', 'submit-business-content-resweeps', 'apply-business-content-resweeps',
                       'retry-offer-screening', 'screen-group-chat') then 'anthropic'
    end;
$$;
revoke all on function private.moderation_job_dependency(text) from public, anon, authenticated;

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
  end loop;
end;
$function$;
revoke all on function private._screening_outage_alert(bigint, text, text) from public, anon, authenticated;

-- One rule for every provider and job: record, open (immediately for definitive kinds, else on the 3rd failure in
-- p_window), remind once per 24 h while failing, close on success. Serialized per provider.
create or replace function private._record_service_result(
  p_provider text, p_source text, p_ok boolean, p_kind text, p_status smallint, p_window interval default interval '10 minutes',
  p_open_now boolean default false)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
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
revoke all on function private._record_service_result(text, text, boolean, text, smallint, interval, boolean) from public, anon, authenticated;

-- 0387's entry point, same signature, now per provider.
create or replace function public.record_screening_service_result(
  source_param text, ok_param boolean, kind_param text default null, http_status_param integer default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_source text := case when coalesce(source_param, '') ~ '^[a-z0-9-]{1,40}$' then source_param else 'unknown' end;
  v_kind text := case when kind_param in ('credit', 'credentials', 'model', 'rate_limit', 'timeout', 'provider_error', 'bad_reply')
                      then kind_param else 'provider_error' end;
begin
  perform private._record_service_result(private.screening_provider(v_source), v_source, ok_param, v_kind,
    case when http_status_param between 100 and 599 then http_status_param::smallint end);
end;
$function$;
revoke all on function public.record_screening_service_result(text, boolean, text, integer) from public, anon, authenticated;
grant execute on function public.record_screening_service_result(text, boolean, text, integer) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2a. Edge moderation jobs report each run
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.record_moderation_job_result(job_param text, ok_param boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(job_param, '') !~ '^[a-z0-9-]{1,40}$' then return; end if;
  perform private._record_service_result('job:' || job_param, 'job:' || job_param, ok_param, 'job_failed', null, interval '1 hour');
end;
$function$;
revoke all on function public.record_moderation_job_result(text, boolean) from public, anon, authenticated;
grant execute on function public.record_moderation_job_result(text, boolean) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2b. Watchdog over pg_cron's own run history for the SQL moderation jobs
-- ---------------------------------------------------------------------------------------------------------------------
create table if not exists private.monitored_moderation_jobs (
  jobname text primary key,
  every interval not null
);
revoke all on private.monitored_moderation_jobs from public, anon, authenticated;
insert into private.monitored_moderation_jobs (jobname, every) values
  ('submit-business-content-resweeps', interval '1 day'),
  ('apply-business-content-resweeps', interval '5 minutes'),
  ('retry-offer-screening', interval '1 minute'),
  ('screen-group-chat', interval '1 minute')
on conflict (jobname) do update set every = excluded.every;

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
    select m.jobname, m.every, c.jobid
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname and c.active
  loop
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid order by start_time desc offset 1 limit 1;
    v_bad := null;
    if v_last.at is null or v_last.at < now() - j.every * 3 then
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

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'check-moderation-jobs';
    perform cron.schedule('check-moderation-jobs', '*/15 * * * *', 'select private.check_moderation_jobs()');
  end if;
end $$;
