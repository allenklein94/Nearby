-- Rollback of 20270473 (PUSH-1). Restores 20270312's hand-off (no outbox id) and retry job and 20270472's alert wording.
-- Run as ONE transaction. Rows already settled 'sent' become 'queued' again (the restored constraint has no 'sent'); 'failed'
-- rows and their reasons stay. Lost: the claim records and the "push:handoff" incident history. Deploy order for a rollback:
-- this file FIRST, then send-push from before 20270473 (the new send-push only claims when the database sends an outbox id,
-- which the restored hand-off no longer does, so either order is safe).
update public.push_outbox set status = 'queued' where status = 'sent';
alter table public.push_outbox drop constraint if exists push_outbox_status_check;
alter table public.push_outbox add constraint push_outbox_status_check check (status in ('pending', 'queued', 'retry', 'failed'));
drop index if exists public.push_outbox_queued_idx;
alter table public.push_outbox drop column if exists handed_off_at;
alter table public.push_outbox drop column if exists settled_at;
update private.personal_data_inventory
   set omit_cols = array['net_request_id', 'last_error', 'attempts', 'dedupe_key', 'next_attempt_at']
 where tbl = 'public.push_outbox';
delete from private.screening_service_failures where provider = 'push:handoff';
delete from private.screening_outages where provider = 'push:handoff';
drop function if exists private._settle_push_handoffs();
drop function if exists public._claim_push_send(bigint);
drop function if exists public._note_push_send(bigint, text);
drop table if exists private.push_send_claims;

-- 20270312's hand-off (the latest before 0473), verbatim except the send-push address, kept from the live function (production and staging differ).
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
      body := jsonb_build_object('recipient_id', o.recipient_id, 'title', o.title, 'body', o.body, 'data', o.data)
    ) into v_req;
    update push_outbox set status = 'queued', net_request_id = v_req, attempts = attempts + 1, last_error = null,
                           updated_at = now()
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

-- 20270248's retry job, verbatim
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
  update push_outbox set status = 'failed', updated_at = now()
  where status = 'retry' and (attempts >= 5 or created_at < now() - interval '1 hour');
  for v_id in select id from push_outbox where status = 'retry' and next_attempt_at <= now() order by id limit 500 loop
    if public._push_outbox_deliver(v_id) = 'queued' then
      v_n := v_n + 1;
    end if;
  end loop;
  delete from push_outbox where status = 'queued' and created_at < now() - interval '7 days';
  delete from push_outbox where status = 'failed' and created_at < now() - interval '30 days';
  return v_n;
end;
$function$;
revoke all on function public.retry_push_outbox() from public, anon, authenticated;

-- 20270472's alert wording, verbatim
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
