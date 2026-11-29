-- Gathering memory photos are screened before anyone else sees them (owner, 2026-11-29, M7: mandatory pre-launch; keep the
-- feature, never rely on reports alone). Staged after 20270443; own deploy approval, number order; then redeploy
-- moderate-photo from the same commit (it gains the memory branch + the retry worker entry).
--
-- Before: a memory photo (stories row with gathering_id, 20270315 + 20270390) was readable by the host and every approved
-- attendee the moment it was stored; nothing screened it. Now:
--  1. Every memory gets ONE screening row here (private.memory_photo_screening), created by the server on insert, whatever
--     path wrote the story (app, direct API): pending until the existing AWS photo screening (moderate-photo,
--     Rekognition DetectModerationLabels + DetectFaces, the profile-photo rules) approves THOSE bytes.
--  2. Until approved, only the poster (and admins) can read the row or the file. Two RESTRICTIVE policies, so every existing
--     permissive rule (host + approved attendees only, blocks, ownership of the file) still applies on top:
--       public.stories          "Memories shared only once screened"
--       storage.objects         "Memory files shared only once screened" (bucket stories)
--     The approval is bound to the exact stored object (id + version): a replaced or re-uploaded file is a new object,
--     never approved by an earlier verdict.
--  3. The verdict is written only by the service role (record_memory_screening), only for a pending row whose current
--     object is the one screened. A client can't write, read or forge any of it (private schema, no client grant).
--  4. Outage = the photo stays pending (never shown). The server retries by itself: a once-a-minute job hands due rows to
--     moderate-photo (vault key, the 20270420 pattern) with backoff 1, 2, 5, 15, 30, 60 min; after 24 automatic tries the
--     row waits for the poster's Try again (retry_my_memory_screening) or the next sweep an admin starts. A provider outage
--     raises the 20270443 alert (moderate-photo reports health), never a second alert per photo.
--  5. Refused (explicit content, or a possible minor in the photo, the profile-photo rule) = never shared; an automated
--     report goes to the admin queue (same shape as moderate-photo's profile reports); an admin may approve after review
--     (admin_decide_memory_photo), which records who decided.
-- Unchanged: who may post (host + approved attendees), Report, admin removal (20270393), legal holds, blocks, deletion.
-- Builds <= 88 keep posting memories; their memories are screened by the worker; the poster sees their own photo as before.
-- Production held 0 stories (read-only, 2026-11-05); every existing memory (if any) starts pending.

create table if not exists private.memory_photo_screening (
  story_id uuid primary key references public.stories (id) on delete cascade,
  media_path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused')),
  object_id uuid,
  object_version text,
  attempts integer not null default 0,
  auto_attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_failure text check (last_failure is null or length(last_failure) <= 200),
  decided_by uuid references auth.users (id) on delete set null,
  screened_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists memory_photo_screening_due on private.memory_photo_screening (next_attempt_at) where status = 'pending';
revoke all on private.memory_photo_screening from public, anon, authenticated;

create or replace function private._memory_screening_on_insert()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  insert into private.memory_photo_screening (story_id, media_path) values (new.id, new.media_path)
  on conflict (story_id) do nothing;
  return null;
end;
$function$;
revoke all on function private._memory_screening_on_insert() from public, anon, authenticated;

drop trigger if exists zz_memory_screening on public.stories;
create trigger zz_memory_screening after insert on public.stories
  for each row when (new.gathering_id is not null) execute function private._memory_screening_on_insert();

-- Existing memories start pending (none on production, 2026-11-05).
insert into private.memory_photo_screening (story_id, media_path)
select s.id, s.media_path from public.stories s where s.gathering_id is not null
on conflict (story_id) do nothing;

-- Shareable = not a memory, or the poster, or an admin, or approved for exactly this stored object.
create or replace function private.memory_story_shareable(p_story uuid, p_gathering uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select p_gathering is null
      or p_user = auth.uid()
      or public.check_is_admin(auth.uid())
      or exists (
        select 1 from private.memory_photo_screening m
          join public.stories s on s.id = m.story_id
          join storage.objects o on o.bucket_id = 'stories' and o.name = s.media_path
         where m.story_id = p_story and m.status = 'approved'
           and o.id = m.object_id and (to_jsonb(o) ->> 'version') is not distinct from m.object_version);
$function$;

create or replace function private.memory_object_shareable(p_object uuid, p_name text, p_version text)
returns boolean
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select not exists (select 1 from public.stories s where s.media_path = p_name and s.gathering_id is not null)
      or exists (select 1 from public.stories s where s.media_path = p_name and s.gathering_id is not null and s.user_id = auth.uid())
      or public.check_is_admin(auth.uid())
      or exists (select 1 from private.memory_photo_screening m join public.stories s on s.id = m.story_id
                  where s.media_path = p_name and m.status = 'approved' and m.object_id = p_object
                    and m.object_version is not distinct from p_version);
$function$;
revoke all on function private.memory_story_shareable(uuid, uuid, uuid), private.memory_object_shareable(uuid, text, text)
  from public, anon;
grant execute on function private.memory_story_shareable(uuid, uuid, uuid), private.memory_object_shareable(uuid, text, text)
  to authenticated, service_role;
grant usage on schema private to authenticated;

drop policy if exists "Memories shared only once screened" on public.stories;
create policy "Memories shared only once screened" on public.stories
  as restrictive for select to authenticated
  using (private.memory_story_shareable(id, gathering_id, user_id));

drop policy if exists "Memory files shared only once screened" on storage.objects;
create policy "Memory files shared only once screened" on storage.objects
  as restrictive for select to authenticated
  using (bucket_id <> 'stories' or private.memory_object_shareable(id, name, to_jsonb(objects) ->> 'version'));

-- ---- the screening worker's functions (service role only) ----

-- The exact stored object to screen: read BEFORE the download; the verdict binds to it.
create or replace function public.memory_screening_target(p_story uuid)
returns table (story_id uuid, user_id uuid, media_path text, media_type text, status text, object_id uuid, object_version text)
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select s.id, s.user_id, s.media_path, s.media_type, m.status, o.id, to_jsonb(o) ->> 'version'
    from public.stories s
    join private.memory_photo_screening m on m.story_id = s.id
    left join storage.objects o on o.bucket_id = 'stories' and o.name = s.media_path
   where s.id = p_story and s.gathering_id is not null;
$function$;

-- Applies a verdict only to a still-pending row whose current object is the one screened. Returns the new status, or
-- 'stale' (the file changed or the row was already decided: nothing recorded).
create or replace function public.record_memory_screening(p_story uuid, p_object_id uuid, p_object_version text, p_safe boolean)
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_ok boolean;
begin
  select true into v_ok
    from private.memory_photo_screening m
    join public.stories s on s.id = m.story_id
    join storage.objects o on o.bucket_id = 'stories' and o.name = s.media_path
   where m.story_id = p_story and m.status = 'pending'
     and o.id = p_object_id and (to_jsonb(o) ->> 'version') is not distinct from p_object_version
   for update of m;
  if not coalesce(v_ok, false) then return 'stale'; end if;
  update private.memory_photo_screening
     set status = case when p_safe then 'approved' else 'refused' end,
         object_id = p_object_id, object_version = p_object_version, screened_at = now(), claimed_at = null,
         last_failure = null
   where story_id = p_story;
  return case when p_safe then 'approved' else 'refused' end;
end;
$function$;

-- A screening that couldn't run: stays pending, retried later (backoff); kind = a short failure class, never a message.
create or replace function public.fail_memory_screening(p_story uuid, p_kind text)
returns void
language sql
security definer
set search_path to 'private', 'public'
as $function$
  update private.memory_photo_screening
     set claimed_at = null, last_failure = left(coalesce(p_kind, 'provider_error'), 200),
         next_attempt_at = now() + (array[1, 2, 5, 15, 30, 60])[least(greatest(auto_attempts, 1), 6)] * interval '1 minute'
   where story_id = p_story and status = 'pending';
$function$;

-- Claims due rows for the worker (24 automatic tries at most; a stalled claim is reclaimed after 10 minutes).
create or replace function public.claim_due_memory_screenings(p_limit integer default 10)
returns table (story_id uuid)
language sql
security definer
set search_path to 'private', 'public'
as $function$
  with due as (
    select m.story_id from private.memory_photo_screening m
     where m.status = 'pending' and m.auto_attempts < 24 and m.next_attempt_at <= now()
       and (m.claimed_at is null or m.claimed_at < now() - interval '10 minutes')
     order by m.next_attempt_at
     limit greatest(least(coalesce(p_limit, 10), 50), 1)
     for update skip locked)
  update private.memory_photo_screening m
     set claimed_at = now(), attempts = m.attempts + 1, auto_attempts = m.auto_attempts + 1,
         next_attempt_at = now() + interval '10 minutes'
    from due where m.story_id = due.story_id
  returning m.story_id;
$function$;

revoke all on function public.memory_screening_target(uuid), public.record_memory_screening(uuid, uuid, text, boolean),
  public.fail_memory_screening(uuid, text), public.claim_due_memory_screenings(integer) from public, anon, authenticated;
grant execute on function public.memory_screening_target(uuid), public.record_memory_screening(uuid, uuid, text, boolean),
  public.fail_memory_screening(uuid, text), public.claim_due_memory_screenings(integer) to service_role;

-- Hands due rows to moderate-photo (vault key, same project URL as the other workers). Dry run for journeys.
create or replace function public.dispatch_memory_screenings()
returns integer
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_key text;
  r record;
  v_n integer := 0;
  v_dry boolean := current_setting('app.memory_screening_dispatch_dry_run', true) = 'on';
begin
  if not v_dry then
    select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
    if v_key is null then return 0; end if;
  end if;
  for r in select * from public.claim_due_memory_screenings(10) loop
    begin
      if not v_dry then
        perform net.http_post(
          url := 'https://enmosvippabmuqslzrox.supabase.co/functions/v1/moderate-photo',
          headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
          body := jsonb_build_object('memoryStoryId', r.story_id, 'worker', true));
      end if;
      v_n := v_n + 1;
    exception when others then
      perform public.fail_memory_screening(r.story_id, 'dispatch_failed');
    end;
  end loop;
  return v_n;
end;
$function$;
revoke all on function public.dispatch_memory_screenings() from public, anon, authenticated;
grant execute on function public.dispatch_memory_screenings() to service_role;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'screen-gathering-memories') then
      perform cron.unschedule('screen-gathering-memories');
    end if;
    perform cron.schedule('screen-gathering-memories', '* * * * *', 'select public.dispatch_memory_screenings()');
  end if;
end;
$cron$;

-- ---- the poster and admins ----

-- The poster's own memories on one gathering and where each stands (the app labels them). Nobody else's.
create or replace function public.get_my_memory_screening(p_gathering uuid)
returns table (story_id uuid, status text, waiting_for_retry boolean)
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select m.story_id, m.status, (m.status = 'pending' and m.auto_attempts >= 24)
    from private.memory_photo_screening m join public.stories s on s.id = m.story_id
   where s.gathering_id = p_gathering and s.user_id = auth.uid();
$function$;

-- The poster's Try again: a pending memory (never an approved or refused one) is screened again within a minute.
create or replace function public.retry_my_memory_screening(p_story uuid)
returns boolean
language sql
security definer
set search_path to 'private', 'public'
as $function$
  update private.memory_photo_screening m
     set auto_attempts = least(m.auto_attempts, 21), next_attempt_at = now(), claimed_at = null
    from public.stories s
   where m.story_id = p_story and s.id = m.story_id and s.user_id = auth.uid() and m.status = 'pending'
  returning true;
$function$;

-- An admin's decision on a refused (or stuck) memory after review: approve shares it, bound to the current object.
create or replace function public.admin_decide_memory_photo(p_story uuid, p_approve boolean)
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  t record;
begin
  if not public.check_is_admin(auth.uid()) then raise exception 'Admins only.' using errcode = '42501'; end if;
  select * into t from public.memory_screening_target(p_story);
  if t.story_id is null then raise exception 'That memory doesn''t exist.' using errcode = 'P0002'; end if;
  if t.user_id = auth.uid() then raise exception 'You can''t review your own content.' using errcode = '42501', hint = 'own_content'; end if;
  if p_approve and t.object_id is null then raise exception 'That memory has no file.' using errcode = 'P0002'; end if;
  update private.memory_photo_screening
     set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), screened_at = now(),
         object_id = coalesce(t.object_id, object_id), object_version = case when p_approve then t.object_version else object_version end,
         claimed_at = null
   where story_id = p_story;
  return case when p_approve then 'approved' else 'refused' end;
end;
$function$;

revoke all on function public.get_my_memory_screening(uuid), public.retry_my_memory_screening(uuid),
  public.admin_decide_memory_photo(uuid, boolean) from public, anon;
grant execute on function public.get_my_memory_screening(uuid), public.retry_my_memory_screening(uuid),
  public.admin_decide_memory_photo(uuid, boolean) to authenticated;

-- 20270443: the worker's cron job is a monitored moderation job (a stall or failure alerts once).
insert into private.monitored_moderation_jobs (jobname, every) values ('screen-gathering-memories', interval '1 minute')
on conflict (jobname) do update set every = excluded.every;
