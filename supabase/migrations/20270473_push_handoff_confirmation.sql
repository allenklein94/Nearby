-- PUSH-1 (owner 2026-12-14/15, MANDATORY pre-launch; PRODUCT_AUDIT/PUSH_HANDOFF_DEFECT_2026-12-14.md): a push handed to send-push
-- was marked 'queued' and never checked, so a refused (401/400/5xx), timed-out or never-sent hand-off was silently lost.
--  1. Every hand-off carries its outbox id. send-push CLAIMS that id before calling Expo (_claim_push_send: first claim wins)
--     and records what happened (_note_push_send). A second hand-off of the same id is refused by send-push: no duplicate push.
--  2. A sweep (_settle_push_handoffs, run by the existing 5-minute retry-push-outbox job, well inside pg_net's ~6 h response
--     retention) settles every handed-off row:
--       claimed + Expo accepted / no token / dead device (handled by 0421)  -> 'sent'
--       claimed + Expo rate limit, or send-push failed before calling Expo   -> claim released, 'retry'
--       claimed + any other Expo refusal                                    -> 'failed' (reason kept)
--       claimed but never finished after 10 min (may have reached Expo)     -> 'failed', never retried (no duplicate)
--       NOT claimed: send-push never called Expo, so a refusal (any non-2xx, timeout, no answer after 10 min) -> 'retry'
--       NOT claimed but answered 2xx = a send-push older than this fix    -> 'sent' (deploy order: send-push FIRST)
--  3. Retries keep the existing cap (5 attempts or 1 hour, backoff 5/10/15/20 min), then 'failed'; never silently 'queued'.
--  4. Any non-expected 'failed' row in the last hour opens ONE incident "push:handoff" (admin push + alert email, 0443/0468);
--     it closes by itself after an hour with none.
-- Deploy: send-push from this commit BEFORE this migration (an older send-push ignores outbox_id and never claims). Rollback:
-- scripts/rollback/20270473_push_handoff_confirmation.rollback.sql.

alter table public.push_outbox drop constraint if exists push_outbox_status_check;
alter table public.push_outbox add constraint push_outbox_status_check check (status in ('pending', 'queued', 'retry', 'failed', 'sent'));
alter table public.push_outbox add column if not exists handed_off_at timestamptz;
alter table public.push_outbox add column if not exists settled_at timestamptz;
create index if not exists push_outbox_queued_idx on public.push_outbox (handed_off_at) where status = 'queued';

-- Export (0457): the new bookkeeping columns are not the person's data (same as net_request_id / attempts).
update private.personal_data_inventory
   set omit_cols = (select array_agg(distinct c) from unnest(omit_cols || array['handed_off_at', 'settled_at']) c)
 where tbl = 'public.push_outbox';

create table if not exists private.push_send_claims (
  outbox_id bigint primary key,
  claimed_at timestamptz not null default now(),
  outcome text,                -- expo_ok | no_token | device_not_registered | expo_error:<code> | expo_http_<status> | expo_unreachable | expo_bad_reply | pre_send_error
  finished_at timestamptz
);
revoke all on private.push_send_claims from public, anon, authenticated;

-- send-push only (service role). true = this call may send; false = already claimed (a repeat hand-off): do not send.
create or replace function public._claim_push_send(outbox_id_param bigint)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id bigint;
begin
  if outbox_id_param is null then
    return false;
  end if;
  insert into private.push_send_claims (outbox_id) values (outbox_id_param)
  on conflict (outbox_id) do nothing
  returning outbox_id into v_id;
  return v_id is not null;
end;
$function$;
revoke all on function public._claim_push_send(bigint) from public, anon, authenticated;
grant execute on function public._claim_push_send(bigint) to service_role;

create or replace function public._note_push_send(outbox_id_param bigint, outcome_param text)
returns void
language sql
security definer
set search_path to 'public'
as $function$
  update private.push_send_claims set outcome = left(coalesce(outcome_param, 'unknown'), 200), finished_at = now()
   where outbox_id = outbox_id_param and finished_at is null;
$function$;
revoke all on function public._note_push_send(bigint, text) from public, anon, authenticated;
grant execute on function public._note_push_send(bigint, text) to service_role;

-- The ONLY place a push is handed to send-push: 20270312's version (item 62 wording at hand-off, item 118 revised-offer check)
-- with two additions: the outbox id in the body and handed_off_at. Its deliberate 'not sent' outcomes set status 'failed'
-- WITHOUT settled_at, so they never count toward the push:handoff alert. The send-push address is kept from the
-- function this replaces, so production and staging each keep their own project.
do $do$
declare
  v_url text := coalesce((regexp_match(pg_get_functiondef('public._push_outbox_deliver(bigint)'::regprocedure),
                                       'https://[a-z0-9]+\.supabase\.co'))[1], 'https://enmosvippabmuqslzrox.supabase.co')
                || '/functions/v1/send-push';
begin
  execute format($f$
CREATE OR REPLACE FUNCTION public._push_outbox_deliver(outbox_id_param bigint)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
  v_key text;
  v_req bigint;
begin
  select * into o from push_outbox where id = outbox_id_param for update;
  if not found or o.status not in ('pending', 'retry') then
    return coalesce(o.status, 'missing');
  end if;
  -- Item 62: a reply push is worded from the request's LIVE open replies at the moment it is handed off (first try or retry)
  if o.data->>'type' = 'business_offer_received' and o.data ? 'collapse_key' then
    if not public._refresh_reply_push(o.id) then
      update push_outbox set status = 'failed', last_error = 'not sent: no open reply left on this request', updated_at = now()
      where id = o.id;
      return 'failed';
    end if;
    select * into o from push_outbox where id = outbox_id_param;
  end if;
  -- Item 118: "X updated their offer" goes out only while that offer is still open (accepted, withdrawn or expired by the
  -- hand-off = nothing it says is still useful).
  if o.data->>'type' = 'business_offer_revised' and not exists (
       select 1 from business_request_offers where id = (o.data->>'offer_id')::uuid and status = 'offered') then
    update push_outbox set status = 'failed', last_error = 'not sent: the updated offer is no longer open', updated_at = now()
    where id = o.id;
    return 'failed';
  end if;
  begin
    -- test switch, transaction-local only: lets the journey prove a failed hand-off is kept and retried
    if current_setting('app.push_handoff_test_failure', true) = 'on' then
      raise exception 'simulated hand-off failure';
    end if;
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
    if v_key is null then
      raise exception 'service_role_key is not configured';
    end if;
    select net.http_post(
      url := %L,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
      body := jsonb_build_object('recipient_id', o.recipient_id, 'title', o.title, 'body', o.body, 'data', o.data,
                                 'outbox_id', o.id)
    ) into v_req;
    update push_outbox set status = 'queued', net_request_id = v_req, attempts = attempts + 1, last_error = null,
                           handed_off_at = now(), updated_at = now()
    where id = o.id;
    return 'queued';
  exception when others then
    update push_outbox set status = 'retry', attempts = attempts + 1, last_error = left(sqlerrm, 500),
                           next_attempt_at = now() + make_interval(mins => least(5 * (attempts + 1), 20)), updated_at = now()
    where id = o.id;
    return 'retry';
  end;
end;
$function$;$f$, v_url);
end;
$do$;
revoke all on function public._push_outbox_deliver(bigint) from public, anon, authenticated;

-- Settles handed-off rows (see the header). Returns counts. Two runs at once never settle the same row (skip locked).
create or replace function private._settle_push_handoffs()
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  o record;
  c private.push_send_claims;
  r record;
  v_sent integer := 0;
  v_retry integer := 0;
  v_failed integer := 0;
  v_decision text;
  v_note text;
begin
  for o in select * from public.push_outbox
            where status = 'queued' and handed_off_at is not null and handed_off_at <= now() - interval '1 minute'
            order by id limit 500 for update skip locked loop
    v_decision := null; v_note := null;
    select * into c from private.push_send_claims where outbox_id = o.id;
    if c.outbox_id is not null and c.finished_at is not null then
      if c.outcome in ('expo_ok', 'no_token', 'device_not_registered') then
        v_decision := 'sent'; v_note := nullif(c.outcome, 'expo_ok');
      elsif c.outcome in ('expo_error:MessageRateExceeded', 'expo_http_429', 'pre_send_error') then
        delete from private.push_send_claims where outbox_id = o.id;   -- Expo did not send: a retry may claim again
        v_decision := 'retry'; v_note := c.outcome;
      else
        v_decision := 'failed'; v_note := c.outcome;
      end if;
    elsif c.outbox_id is not null then
      if c.claimed_at < now() - interval '10 minutes' then
        v_decision := 'failed'; v_note := 'unconfirmed: send-push started but never finished (may have reached Expo; not retried)';
      end if;
    else
      select status_code, timed_out, error_msg, left(content, 200) as content into r
        from net._http_response where id = o.net_request_id;
      if found and r.status_code between 200 and 299 then
        v_decision := 'sent'; v_note := 'unclaimed: older send-push';
      elsif found and o.handed_off_at <= now() - interval '2 minutes' then
        v_decision := 'retry';
        v_note := 'send-push ' || coalesce('answered ' || r.status_code::text, case when r.timed_out then 'timed out' else 'did not answer' end)
                  || coalesce(': ' || coalesce(r.content, r.error_msg), '');
      elsif not found and o.handed_off_at <= now() - interval '10 minutes' then
        v_decision := 'retry'; v_note := 'send-push never answered and never claimed it';
      end if;
    end if;
    if v_decision = 'sent' then
      update public.push_outbox set status = 'sent', settled_at = now(), last_error = v_note, updated_at = now() where id = o.id;
      v_sent := v_sent + 1;
    elsif v_decision = 'retry' then
      update public.push_outbox set status = 'retry', last_error = left(v_note, 500), updated_at = now(),
                                    next_attempt_at = now() + make_interval(mins => least(5 * greatest(o.attempts, 1), 20))
       where id = o.id;
      v_retry := v_retry + 1;
    elsif v_decision = 'failed' then
      update public.push_outbox set status = 'failed', settled_at = now(), last_error = left(v_note, 500), updated_at = now() where id = o.id;
      v_failed := v_failed + 1;
    end if;
  end loop;
  return jsonb_build_object('sent', v_sent, 'retry', v_retry, 'failed', v_failed);
end;
$function$;
revoke all on function private._settle_push_handoffs() from public, anon, authenticated;

-- 0248's job, now settling first, alerting on lost pushes, and purging settled rows + claims.
create or replace function public.retry_push_outbox()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id bigint;
  v_n integer := 0;
begin
  perform private._settle_push_handoffs();
  update push_outbox set status = 'failed', settled_at = now(), updated_at = now(),
                         last_error = coalesce(last_error, 'gave up') || ' (gave up after ' || attempts || ' attempts)'
  where status = 'retry' and (attempts >= 5 or created_at < now() - interval '1 hour');
  for v_id in select id from push_outbox where status = 'retry' and next_attempt_at <= now() order by id limit 500 loop
    if public._push_outbox_deliver(v_id) = 'queued' then
      v_n := v_n + 1;
    end if;
  end loop;
  if exists (select 1 from push_outbox where status = 'failed' and settled_at > now() - interval '1 hour') then
    perform private._record_service_result('push:handoff', 'push-handoff', false, 'job_failed', null, interval '1 hour', true);
  else
    perform private._record_service_result('push:handoff', 'push-handoff', true, null, null);
  end if;
  delete from push_outbox where status in ('queued', 'sent') and created_at < now() - interval '7 days';
  delete from push_outbox where status = 'failed' and created_at < now() - interval '30 days';
  delete from private.push_send_claims where claimed_at < now() - interval '8 days';
  return v_n;
end;
$function$;
revoke all on function public.retry_push_outbox() from public, anon, authenticated;

-- The incident wording for "push:handoff" (copy of 20270472's function + one branch).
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
revoke all on function private._screening_outage_alert(bigint, text, text) from public, anon, authenticated;
