-- release-gate: privacy
-- Deletion record outside the database (owner, 2026-12-12: "close the remaining gap now"). Server only; no app change.
-- 20270462 records each deleted sign-in account in private.deleted_accounts, but that table lives in the same database: if the
-- database is lost, deletions made after the newest exported ledger can't be known, and a restored backup would bring those
-- accounts back. Now every deletion is also written OUTSIDE the database (an S3-compatible bucket, see
-- supabase/functions/_shared/deletionRecord.js: object name = keyed hash of the id, content = encrypted deletion time):
--   * private.deletion_record_outbox: one row per deleted account, filled by a trigger on private.deleted_accounts (so every
--     deletion path counts), backfilled for existing rows; removed with the 13-month record (cascade).
--   * mirror-deletions (edge function) sends due rows every minute and records each result; failures are retried (back-off:
--     not before 1, 5, 15, then 60 minutes); a reconciliation each day re-queues anything the bucket lacks.
--   * an admin alert (20270443's job monitor) when a row is still unsent after 1 hour, or the daily reconciliation didn't
--     run, once the mirror is switched on.
-- OFF until the owner configures the bucket and switches it on (private.deletion_record_settings.function_url): until then
-- rows queue (nothing is lost) and nothing is sent anywhere. The restore side (scripts/backup/restore-gate.sql +
-- reapply-deletions.js --deletions-store) refuses to open a restored database without a readable outside record.
-- Rollback: scripts/rollback/20270466_deletion_record_mirror.rollback.sql (the outbox state is lost; the bucket is untouched).

create table if not exists private.deletion_record_outbox (
  user_id uuid primary key references private.deleted_accounts (user_id) on delete cascade,
  queued_at timestamptz not null default now(),
  sent_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  last_tried_at timestamptz
);
create index if not exists deletion_record_outbox_unsent_idx on private.deletion_record_outbox (queued_at) where sent_at is null;
revoke all on private.deletion_record_outbox from public, anon, authenticated;
comment on table private.deletion_record_outbox is 'Deleted account ids waiting to be copied to the outside deletion record (+ result). 20270466.';

create table if not exists private.deletion_record_settings (
  singleton boolean primary key default true check (singleton),
  function_url text,                       -- this project's mirror-deletions URL; null = switched off (nothing is sent)
  last_reconciled_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into private.deletion_record_settings (singleton) values (true) on conflict do nothing;
revoke all on private.deletion_record_settings from public, anon, authenticated;

create or replace function private.queue_deletion_record() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.deletion_record_outbox (user_id) values (new.user_id) on conflict (user_id) do nothing;
  return new;
end;
$$;
revoke all on function private.queue_deletion_record() from public, anon, authenticated;
drop trigger if exists queue_deletion_record on private.deleted_accounts;
create trigger queue_deletion_record after insert on private.deleted_accounts
  for each row execute function private.queue_deletion_record();

insert into private.deletion_record_outbox (user_id, queued_at)
  select user_id, deleted_at from private.deleted_accounts on conflict (user_id) do nothing;

-- the worker's three calls (service role only)
create or replace function public.deletion_records_due(p_limit integer default 100)
returns table (user_id uuid, deleted_at timestamptz) language sql stable security definer set search_path = '' as $$
  select o.user_id, d.deleted_at from private.deletion_record_outbox o join private.deleted_accounts d using (user_id)
   where o.sent_at is null
     and (o.last_tried_at is null or o.last_tried_at < now() - case
            when o.attempts <= 1 then interval '1 minute' when o.attempts = 2 then interval '5 minutes'
            when o.attempts = 3 then interval '15 minutes' else interval '60 minutes' end)
   order by o.queued_at limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

create or replace function public.note_deletion_record(p_user uuid, p_ok boolean, p_error text)
returns void language sql security definer set search_path = '' as $$
  update private.deletion_record_outbox
     set attempts = attempts + 1, last_tried_at = now(),
         sent_at = case when p_ok then now() else null end,
         last_error = case when p_ok then null else left(p_error, 200) end
   where user_id = p_user;
$$;

create or replace function public.deletion_record_ids()
returns table (user_id uuid) language sql stable security definer set search_path = '' as $$
  select user_id from private.deleted_accounts;
$$;

create or replace function public.requeue_deletion_records(p_users uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into private.deletion_record_outbox (user_id)
    select u from unnest(p_users) u where exists (select 1 from private.deleted_accounts d where d.user_id = u)
  on conflict (user_id) do update set sent_at = null, attempts = 0, last_error = 'missing from the outside record', last_tried_at = null;
  get diagnostics n = row_count;
  update private.deletion_record_settings set last_reconciled_at = now(), updated_at = now();
  return n;
end;
$$;
revoke all on function public.deletion_records_due(integer), public.note_deletion_record(uuid, boolean, text),
  public.deletion_record_ids(), public.requeue_deletion_records(uuid[]) from public, anon, authenticated;
grant execute on function public.deletion_records_due(integer), public.note_deletion_record(uuid, boolean, text),
  public.deletion_record_ids(), public.requeue_deletion_records(uuid[]) to service_role;

-- every minute: hand due rows to the worker (only when switched on); daily: reconcile. Dry run for journeys.
create or replace function private.dispatch_deletion_records(p_mode text default 'send') returns integer
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text; v_due integer;
begin
  select function_url into v_url from private.deletion_record_settings;
  if v_url is null then return 0; end if;
  if p_mode = 'send' then
    select count(*) into v_due from public.deletion_records_due(1);
    if v_due = 0 then return 0; end if;
  end if;
  if current_setting('app.deletion_record_dispatch_dry_run', true) = 'on' then return 1; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_key is null then raise exception 'deletion record: no service key in the vault'; end if;
  perform net.http_post(url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('mode', p_mode));
  return 1;
end;
$$;
revoke all on function private.dispatch_deletion_records(text) from public, anon, authenticated;

-- a failure here fails the job; 20270443's monitor turns a failed run into one admin alert
create or replace function private.check_deletion_records() returns void
language plpgsql security definer set search_path = '' as $$
declare n integer; s record;
begin
  select * into s from private.deletion_record_settings;
  if s.function_url is null then return; end if;
  select count(*) into n from private.deletion_record_outbox where sent_at is null and queued_at < now() - interval '1 hour';
  if n > 0 then raise exception '% account deletion(s) not yet copied to the outside deletion record after 1 hour', n; end if;
  if s.last_reconciled_at is null or s.last_reconciled_at < now() - interval '36 hours' then
    raise exception 'the outside deletion record was not reconciled in the last 36 hours';
  end if;
end;
$$;
revoke all on function private.check_deletion_records() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname in ('send-deletion-records', 'reconcile-deletion-records', 'check-deletion-records');
select cron.schedule('send-deletion-records', '* * * * *', $$select private.dispatch_deletion_records('send');$$);
select cron.schedule('reconcile-deletion-records', '23 5 * * *', $$select private.dispatch_deletion_records('reconcile');$$);
select cron.schedule('check-deletion-records', '29 * * * *', 'select private.check_deletion_records();');
insert into private.monitored_moderation_jobs (jobname, every) values ('check-deletion-records', interval '1 hour')
  on conflict (jobname) do nothing;

-- the personal data export's inventory: ids of deleted accounts only (a deleted account can't ask for an export)
insert into private.personal_data_inventory (tbl, decision, reason) values ('private.deletion_record_outbox', 'exclude', 'auth_internal')
  on conflict (tbl) do nothing;

-- Write-ahead (owner, 2026-12-12 evening): when the outside record is configured, delete-account writes the account's entry
-- BEFORE deleting anything; if that write fails nothing is deleted and the failure is counted here (step 'outside_record'),
-- so a deletion is never reported done while its durable outside record is missing.
alter table private.account_deletion_failures drop constraint if exists account_deletion_failures_step_check;
alter table private.account_deletion_failures add constraint account_deletion_failures_step_check
  check (step in ('preserve', 'profile', 'auth', 'outside_record'));
