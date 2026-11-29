-- A logo a build <= 88 uploads straight into the PUBLIC bucket is taken out of it by the server, whether or not the app
-- ever asks for screening (owner, 2026-11-29: "no temporary exposure ... including when the app closes, loses
-- connectivity or never calls the screening function"). Staged after 20270445; own deploy approval, number order; then
-- deploy publish-business-logo from the same commit (it gains the quarantine worker entry).
--
-- The gap after 20270441: builds 87 / 88 still upload a new logo to business-logos (public) until 20270442 (needs build 89)
-- closes client writes there. 20270441's screen-business-content moves such a file into the private upload bucket before
-- classifying it, but only when the app calls screening. An app that closes, loses its connection, or a direct API upload
-- that never asks, left the file public indefinitely (its address = business folder + a millisecond timestamp).
-- Now:
--   * every client upload into business-logos (an object with an owner; the server's own publish has none) is queued
--     here the moment its row is stored (trigger on storage.objects), and the worker is called at once (pg_net); a
--     once-a-minute sweep re-sends anything still queued and also catches any client object the trigger missed.
--   * the worker (publish-business-logo, service key only) copies the bytes to the private upload bucket at the same path
--     and removes the public copy; it acts only while that exact object (its id) is still the one in the public bucket,
--     so an approved logo the server has since published is never touched. The app's later screening then reads the
--     private copy, exactly like a build 89 upload (logoStaging.js).
-- Remaining window (documented, not closable without refusing builds 87 / 88): from the row being stored to the worker's
-- removal, normally a few seconds (the pg_net call is sent at commit, after Storage has stored the bytes), at worst one
-- sweep (1 minute) plus retries if Storage / pg_net / the edge function is down (alerted, see finish_logo_quarantine).
-- A CDN-cached copy fetched inside that window can outlive the removal for the upload's cache time: Storage serves the
-- Cache-Control stored with the BYTES at upload (storage-api renderer), so no database rule can shorten it (checked
-- 2026-11-29 in storage-api v1.11.13). The address is the business folder + a millisecond timestamp. Fully closed only by
-- 20270442 (M4: before any outside business). Existing files are not touched (they predate this; the orphan check
-- scripts/live-verify/business-logo-orphans.sql covers them).

create table if not exists private.logo_quarantine (
  object_id uuid primary key,
  path text not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'gone', 'gave_up')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_failure text check (last_failure is null or length(last_failure) <= 200),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists logo_quarantine_due on private.logo_quarantine (next_attempt_at) where status = 'pending';
revoke all on private.logo_quarantine from public, anon, authenticated;

create table if not exists private.logo_quarantine_settings (
  id boolean primary key default true check (id),
  watch_since timestamptz not null default now()
);
insert into private.logo_quarantine_settings (id) values (true) on conflict (id) do nothing;
revoke all on private.logo_quarantine_settings from public, anon, authenticated;

-- Sends one queued object to the worker. Never raises (a failure leaves it queued for the sweep).
create or replace function private.kick_logo_quarantine(p_object uuid)
returns void
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_key text;
begin
  if current_setting('app.logo_quarantine_dispatch_dry_run', true) = 'on' then return; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_key is null then return; end if;
  perform net.http_post(
    url := 'https://enmosvippabmuqslzrox.supabase.co/functions/v1/publish-business-logo',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('quarantineObjectId', p_object));
exception when others then
  raise warning 'logo quarantine not dispatched for %: %', p_object, sqlerrm;
end;
$function$;
revoke all on function private.kick_logo_quarantine(uuid) from public, anon, authenticated;

create or replace function private._queue_logo_quarantine()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if coalesce(to_jsonb(new) ->> 'owner_id', to_jsonb(new) ->> 'owner') is null then return null; end if;  -- the server's publish
  insert into private.logo_quarantine (object_id, path) values (new.id, new.name) on conflict (object_id) do nothing;
  perform private.kick_logo_quarantine(new.id);
  return null;
exception when others then
  raise warning 'logo quarantine not queued for %: %', new.name, sqlerrm;  -- the sweep still finds it
  return null;
end;
$function$;
revoke all on function private._queue_logo_quarantine() from public, anon, authenticated;

-- The trigger needs the right to add one to storage.objects (20270402 does the same); if the hosted project refuses, the
-- sweep alone still removes the file within a minute, and the deploy check reports which mode is live.
do $$
begin
  drop trigger if exists zz_queue_logo_quarantine on storage.objects;
  create trigger zz_queue_logo_quarantine after insert on storage.objects
    for each row when (new.bucket_id = 'business-logos') execute function private._queue_logo_quarantine();
exception when insufficient_privilege then
  raise warning '20270446: no trigger on storage.objects (insufficient privilege); the 1-minute sweep covers new logos';
end $$;

-- The worker's view of one queued object: its path, only while that exact object is still in the public bucket.
create or replace function public.logo_quarantine_target(p_object uuid)
returns table (object_id uuid, path text)
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select q.object_id, q.path from private.logo_quarantine q
    join storage.objects o on o.id = q.object_id and o.bucket_id = 'business-logos' and o.name = q.path
   where q.object_id = p_object and q.status = 'pending';
$function$;

-- The worker's result: ok = moved (or the object is already gone); else retried with backoff (max 15 minutes), NEVER given
-- up while the file is still public (a give-up would leave it reachable with nobody told). Every move result also feeds
-- 20270443's job monitor as 'logo-quarantine-moves' (separate from the sweep's own cron job): 3 failed moves within an hour
-- alert the admins once (reminder per 24 h while failing), the next successful move closes it with one recovery alert.
create or replace function public.finish_logo_quarantine(p_object uuid, p_ok boolean, p_kind text default null)
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_gone boolean := not exists (select 1 from storage.objects o where o.id = p_object and o.bucket_id = 'business-logos');
  v_status text;
begin
  update private.logo_quarantine
     set status = case when p_ok then 'done' when v_gone then 'gone' else 'pending' end,
         attempts = attempts + 1, last_failure = case when p_ok then null else left(coalesce(p_kind, 'failed'), 200) end,
         next_attempt_at = now() + least(attempts + 1, 15) * interval '1 minute',
         finished_at = case when p_ok or v_gone then now() end
   where object_id = p_object and status = 'pending'
  returning status into v_status;
  if v_status = 'done' then
    perform private._record_service_result('job:logo-quarantine-moves', 'job:logo-quarantine-moves', true, 'job_failed', null, interval '1 hour');
  elsif v_status = 'pending' then
    perform private._record_service_result('job:logo-quarantine-moves', 'job:logo-quarantine-moves', false, 'job_failed', null, interval '1 hour');
  end if;
  return coalesce(v_status, 'not_pending');
end;
$function$;

-- Every minute: queue any client object the trigger missed (since this migration), then re-send what is due.
create or replace function public.sweep_logo_quarantine()
returns integer
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  r record;
  v_n integer := 0;
begin
  insert into private.logo_quarantine (object_id, path)
  select o.id, o.name from storage.objects o, private.logo_quarantine_settings s
   where o.bucket_id = 'business-logos' and o.created_at >= s.watch_since
     and coalesce(to_jsonb(o) ->> 'owner_id', to_jsonb(o) ->> 'owner') is not null
  on conflict (object_id) do nothing;
  update private.logo_quarantine q set status = 'gone', finished_at = now()
   where q.status = 'pending'
     and not exists (select 1 from storage.objects o where o.id = q.object_id and o.bucket_id = 'business-logos');
  for r in select object_id from private.logo_quarantine where status = 'pending' and next_attempt_at <= now()
            order by next_attempt_at limit 20 loop
    update private.logo_quarantine set next_attempt_at = now() + interval '2 minutes' where object_id = r.object_id;
    perform private.kick_logo_quarantine(r.object_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;

revoke all on function public.logo_quarantine_target(uuid), public.finish_logo_quarantine(uuid, boolean, text),
  public.sweep_logo_quarantine() from public, anon, authenticated;
grant execute on function public.logo_quarantine_target(uuid), public.finish_logo_quarantine(uuid, boolean, text),
  public.sweep_logo_quarantine() to service_role;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'quarantine-public-logos') then
      perform cron.unschedule('quarantine-public-logos');
    end if;
    perform cron.schedule('quarantine-public-logos', '* * * * *', 'select public.sweep_logo_quarantine()');
  end if;
end;
$cron$;

insert into private.monitored_moderation_jobs (jobname, every) values ('quarantine-public-logos', interval '1 minute')
on conflict (jobname) do update set every = excluded.every;
