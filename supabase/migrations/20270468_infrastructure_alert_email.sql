-- Infrastructure alerts by email too (owner, 2026-12-13: "an offline phone or failed push notification cannot silently prevent
-- a critical infrastructure incident from being communicated through an available alternative channel"; existing
-- infrastructure only, no new provider, no app screen). Staged after 20270467; own deploy approval, in number order.
--
-- Audit before this (2026-12-13): every infrastructure incident (provider outage, credit, stalled/failed moderation job,
-- deletion-record mirror, provider deletions) reaches people only through private._screening_outage_alert (20270443), which
-- sent ONE channel: a push to each admin. An offline phone still gets an accepted push (Expo answers ok), so no fallback could
-- ever fire; with no admin (staging until 2026-12-13) nobody heard at all. Already true and kept: incident history
-- (private.screening_outages + failures), alert once / one reminder per 24 h / one recovery alert, dedupe keys, push retries.
--
-- This migration:
--  1. private.alert_email_recipients: addresses that receive infrastructure alerts. NO admin rights, no app access, no client
--     grant; managed by the owner with scripts/ops/alert-recipients.js (production changes = owner approval).
--  2. Every alert (open, each reminder, recovery) is ALSO queued as one email per enabled recipient, ALWAYS (never only as a
--     fallback), in private.alert_email_outbox, deduped by (incident, phase, address).
--  3. Delivery: cron every minute -> private.dispatch_alert_emails() -> send-push {action: 'send_alert_emails'} (only when
--     function_url is set: null = off, the 20270466 pattern, so a database never calls another project's function) ->
--     claim due rows (one worker per row) -> Resend (the existing _shared/email.ts) -> record the result.
--     Retries: 1, 5, 15, 60 min, then hourly; after 24 h the row is 'failed' and stays as history.
--  4. Nobody to tell: an incident alert with no active admin AND no enabled recipient is recorded on the incident
--     (screening_outages.unnotified_alerts) so it is visible in the history and in the ops status script.
-- Email text = the alert's own title/body (provider/job names; never personal data).

create table if not exists private.alert_email_recipients (
  email text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  enabled boolean not null default true,
  note text check (note is null or length(note) <= 200),
  added_at timestamptz not null default now()
);
revoke all on private.alert_email_recipients from public, anon, authenticated;

create table if not exists private.alert_email_outbox (
  id bigint generated always as identity primary key,
  email text not null,
  subject text not null,
  body text not null,
  dedupe_key text not null unique,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists alert_email_outbox_due on private.alert_email_outbox (next_attempt_at) where status in ('queued', 'sending');
revoke all on private.alert_email_outbox from public, anon, authenticated;

create table if not exists private.alert_email_settings (
  only_row boolean primary key default true check (only_row),
  function_url text check (function_url is null or function_url ~ '^https://[a-z0-9]{20}\.supabase\.co/functions/v1/send-push$')
);
insert into private.alert_email_settings (only_row) values (true) on conflict do nothing;
revoke all on private.alert_email_settings from public, anon, authenticated;

alter table private.screening_outages add column if not exists unnotified_alerts integer not null default 0;

-- 20270443's function, verbatim, plus the email queue and the nobody-to-tell record at the end.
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

-- Worker side (service role only): claim due rows; each claim moves next_attempt_at forward first, so a crashed worker's row is
-- simply retried later and two workers never take the same row.
create or replace function public.claim_alert_emails(limit_param integer default 20)
returns table (id bigint, email text, subject text, body text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select o.id from private.alert_email_outbox o
     where o.status in ('queued', 'sending') and o.next_attempt_at <= now()
     order by o.next_attempt_at
     limit greatest(1, least(limit_param, 100))
     for update skip locked)
  update private.alert_email_outbox o
     set status = 'sending', attempts = o.attempts + 1,
         next_attempt_at = now() + case o.attempts when 0 then interval '1 minute' when 1 then interval '5 minutes'
                                                   when 2 then interval '15 minutes' else interval '60 minutes' end
    from due where o.id = due.id
  returning o.id, o.email, o.subject, o.body;
end;
$$;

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
revoke all on function public.claim_alert_emails(integer), public.note_alert_email(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.claim_alert_emails(integer), public.note_alert_email(bigint, boolean, text) to service_role;

create or replace function private.dispatch_alert_emails() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text;
begin
  select function_url into v_url from private.alert_email_settings;
  if v_url is null then return 0; end if;
  if not exists (select 1 from private.alert_email_outbox where status in ('queued', 'sending') and next_attempt_at <= now()) then
    return 0;
  end if;
  if current_setting('app.alert_email_dispatch_dry_run', true) = 'on' then return 1; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_key is null then raise exception 'alert email: no service key in the vault'; end if;
  perform net.http_post(url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('action', 'send_alert_emails'));
  return 1;
end;
$$;
revoke all on function private.dispatch_alert_emails() from public, anon, authenticated;

-- Retention: sent/failed rows kept 90 days as history.
create or replace function private.purge_alert_emails() returns void
language sql security definer set search_path = '' as $$
  delete from private.alert_email_outbox where status in ('sent', 'failed') and created_at < now() - interval '90 days';
$$;
revoke all on function private.purge_alert_emails() from public, anon, authenticated;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'send-alert-emails') then perform cron.unschedule('send-alert-emails'); end if;
    perform cron.schedule('send-alert-emails', '* * * * *', 'select private.dispatch_alert_emails()');
    if exists (select 1 from cron.job where jobname = 'purge-alert-emails') then perform cron.unschedule('purge-alert-emails'); end if;
    perform cron.schedule('purge-alert-emails', '41 4 * * *', 'select private.purge_alert_emails()');
  end if;
end;
$cron$;
