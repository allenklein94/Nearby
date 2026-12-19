-- 20270477: a signed-in account reads nothing until it has an adult profile (owner F2, 2026-12-19; AR1 + AR3).
--
-- Found 2026-11-28 (APP_STORE_AGE_RATING AR3): an account that signed in but never gave a date of birth can't write, yet could read
-- gatherings, communities, businesses and other people's public profile columns by calling the API directly.
--   1. ONE rule, private.adult_profile(uid): a profile row with a name and a birthdate 18+ years ago (the table already refuses a
--      younger one: must_be_18_plus), and no unresolved "under 18" answer from the phone's own age range.
--   2. public.nearby_pre_request (every PostgREST request, reads and functions alike) asks it for signed-in people. Without it only the
--      sign-up endpoints below answer; everything else is 403, hint 'profile_required' or 'age_ineligible'. Signed-out pages, the
--      service role, Auth (sign in, sign out, recovery) and account deletion (an edge function with its own sign-in check) are untouched.
--      A check that can't complete refuses: there is no exception handler on purpose.
--   3. Storage reads (not PostgREST) ask the same rule through a RESTRICTIVE policy; every existing policy still applies on top.
--   4. record_my_age_signal: the app reports what Apple's Declared Age Range (or Google's Age Signals) answered. Only "under 18" is
--      stored, with its time: no age, no range, nothing at all for adults. It blocks creating a profile. A later 18+ answer from the
--      same system removes it, so a person who corrects their Apple account isn't locked out.
-- Limit, stated plainly: the phone reports the answer, so a modified app can stay silent. This is a safeguard for honest clients on
-- top of the self-declared birthdate, not proof of age.

create table if not exists private.age_blocks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  recorded_at timestamptz not null default now()
);
revoke all on private.age_blocks from public, anon, authenticated, service_role;
-- It is about the person, so the personal data export (20270457) includes it.
insert into private.personal_data_inventory (tbl, decision, export_key, where_sql)
  values ('private.age_blocks', 'export', 'phone_said_under_18', 'user_id = $1') on conflict (tbl) do nothing;

create or replace function private.adult_profile(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select p_user is not null
     and exists (select 1 from public.profiles p where p.id = p_user and btrim(coalesce(p.display_name, '')) <> ''
                   and p.birthdate <= current_date - interval '18 years')
     and not exists (select 1 from private.age_blocks b where b.user_id = p_user);
$function$;
revoke all on function private.adult_profile(uuid) from public, anon, authenticated;

create or replace function public.record_my_age_signal(p_over_18 boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_over_18 is null then
    return; -- declined or unavailable: never recorded, never clears anything
  end if;
  if p_over_18 then
    delete from private.age_blocks where user_id = auth.uid();
  else
    insert into private.age_blocks (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  end if;
end;
$function$;
revoke all on function public.record_my_age_signal(boolean) from public, anon;
grant execute on function public.record_my_age_signal(boolean) to authenticated, service_role;

create or replace function public._profile_age_block_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if exists (select 1 from private.age_blocks b where b.user_id = new.id) then
    raise exception 'You must be 18 or older to use Nearby' using errcode = '42501', hint = 'age_ineligible';
  end if;
  return new;
end;
$function$;
revoke all on function public._profile_age_block_guard() from public, anon, authenticated;
drop trigger if exists aa_profile_age_block_guard on public.profiles;
create trigger aa_profile_age_block_guard before insert on public.profiles
  for each row execute function public._profile_age_block_guard();

-- What the app calls between signing in and saving the profile (CompleteProfile, AuthContext). Adding a call there means adding it
-- here: guard src/services/adultProfileGate.test.js reads this list.
create or replace function private._sign_up_request(p_method text, p_path text)
returns boolean
language sql
immutable
security definer
set search_path to 'pg_temp'
as $function$
  select case
    when p_path in (
      '/rpc/get_my_profile',              -- "do I have a profile yet?" (own row only)
      '/rpc/record_my_age_signal',
      '/rpc/get_category_taxonomy',       -- the interests step's names (no people, no places)
      '/rpc/get_category_synonyms',
      '/rpc/get_my_seen_markers',         -- own device markers
      '/rpc/save_my_seen_markers',
      '/rpc/get_app_version_policy',
      '/rpc/app_version_ok') then true
    when p_path = '/profiles' then p_method in ('POST', 'PATCH') -- create / update the own row (row policies decide); never a read
    else false
  end;
$function$;
revoke all on function private._sign_up_request(text, text) from public, anon, authenticated;

create or replace function private._adult_profile_gate()
returns void
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if coalesce(v_claims ->> 'role', 'anon') <> 'authenticated' then
    return; -- signed-out pages and the service role keep their own rules
  end if;
  if private.adult_profile((v_claims ->> 'sub')::uuid) then
    return;
  end if;
  if private._sign_up_request(upper(coalesce(current_setting('request.method', true), '')), coalesce(current_setting('request.path', true), '')) then
    return;
  end if;
  if exists (select 1 from private.age_blocks b where b.user_id = (v_claims ->> 'sub')::uuid) then
    raise exception 'You must be 18 or older to use Nearby' using errcode = '42501', hint = 'age_ineligible';
  end if;
  raise exception 'Finish your profile first' using errcode = '42501', hint = 'profile_required';
end;
$function$;
revoke all on function private._adult_profile_gate() from public, anon, authenticated;

create or replace function public.nearby_pre_request()
returns void
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
begin
  perform private._app_version_gate();
  perform private._business_pre_request();
  perform private._adult_profile_gate();
end;
$function$;
revoke all on function public.nearby_pre_request() from public;
grant execute on function public.nearby_pre_request() to anon, authenticated, service_role;

-- Own yes/no only (no argument), so it reveals nothing about anyone else.
create or replace function public.viewer_has_adult_profile()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select private.adult_profile(auth.uid());
$function$;
revoke all on function public.viewer_has_adult_profile() from public, anon;
grant execute on function public.viewer_has_adult_profile() to authenticated, service_role;

drop policy if exists nearby_adult_profile_read on storage.objects;
create policy nearby_adult_profile_read on storage.objects as restrictive for select to authenticated
  using ((select public.viewer_has_adult_profile()));

notify pgrst, 'reload schema';
