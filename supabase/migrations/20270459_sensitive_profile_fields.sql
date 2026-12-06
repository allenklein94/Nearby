-- Sensitive profile fields, server-enforced (owner decisions D1 + D2, 2026-12-06, Round 6 R6-1).
-- D1 Ethnicity: PRIVATE by default, shown only when the person turns "Show my ethnicity on my profile" on
--   (profiles.ethnicity_visible, default false; every existing account = false: nobody is assumed to have agreed).
--   Matching keeps working without showing it: Dating's ethnicity preference is now judged by the SERVER
--   (dating rows' fits_ethnicity_preference = the viewer's own ethnicity_preferences against the real value), so a
--   private ethnicity is never sent to another phone. The answer to "does this person fit my preference" is still a yes/no
--   about membership of the set the viewer chose (as in other dating apps); documented for counsel (R6-11).
-- D2 Religion, drinking, smoking, cannabis, family plans, relationship type ("dating answers"):
--   * stored apart from profiles.basics, in profiles.private_basics, which NO other account can read (no SELECT grant;
--     the old basics column grant now holds only the other answers, so a direct API read of basics reveals none of them);
--   * shown to another person only when (a) the person turned that answer on for Dating (profiles.dating_basics_visible,
--     default empty = all private), (b) the person is in Dating and (c) the viewer is in Dating too. Never on general
--     (Friends / gatherings / business) surfaces. The owner always sees their own (get_my_profile merges them back).
--   * one write rule (trigger a_split_private_basics): any save moves these keys out of basics; from the person's own
--     save, a missing key = cleared (the app saves the full set it loaded through get_my_profile); a server write (e.g.
--     an approved held edit) keeps the answers it doesn't name. Builds <= 89 keep working unchanged (they read their own
--     profile through get_my_profile and write the whole basics object).
--   * hidden answers don't feed matching or card reasons: any comparison would reveal them to the viewer. Only answers
--     the person shows in Dating are compared (client compatibility + card reasons read the dating rows).
-- One rule each, used by both views: private.shown_basics, private.fits_my_ethnicity_preference. Views copied verbatim
-- from the replay at 20270458 except those columns (+ fits_ethnicity_preference appended to the Dating rows).
-- Rollback: scripts/rollback/20270459_sensitive_profile_fields.rollback.sql (merges answers back into basics first).

create or replace function private.sensitive_basics_keys() returns text[]
language sql immutable as $$ select array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type'] $$;

alter table public.profiles add column if not exists ethnicity_visible boolean not null default false;
alter table public.profiles add column if not exists private_basics jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists dating_basics_visible text[] not null default '{}';
alter table public.profiles drop constraint if exists profiles_dating_basics_visible_keys;
alter table public.profiles add constraint profiles_dating_basics_visible_keys
  check (dating_basics_visible <@ array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type']::text[]);
comment on column public.profiles.ethnicity_visible is 'Owner choice: show ethnicity on the profile. Default false. 20270459.';
comment on column public.profiles.private_basics is 'Dating answers (religion, substances, family plans, relationship type). No client grant; shown only per dating_basics_visible in Dating. 20270459.';
comment on column public.profiles.dating_basics_visible is 'Which private_basics answers the person shows on their Dating profile. Default none. 20270459.';
grant update (ethnicity_visible, dating_basics_visible) on public.profiles to authenticated;

-- one-off: move existing answers out of basics (migration = server write: no rate limit, no re-screening)
update public.profiles p
   set private_basics = coalesce((select jsonb_object_agg(k, p.basics -> k) from unnest(private.sensitive_basics_keys()) k
                                   where p.basics ? k and jsonb_typeof(p.basics -> k) <> 'null' and p.basics ->> k <> ''), '{}'::jsonb),
       basics = p.basics - private.sensitive_basics_keys()
 where p.basics ?| private.sensitive_basics_keys();

create or replace function private.split_private_basics() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_keys text[] := private.sensitive_basics_keys();
  v_named jsonb;
begin
  -- clients write dating answers only through basics (profiles grants UPDATE table-wide, so a column grant can't stop it)
  if tg_op = 'UPDATE' and new.private_basics is distinct from old.private_basics and not private._is_server_write() then
    raise exception 'Save these answers with the rest of your profile.' using errcode = '42501', hint = 'private_basics_direct';
  end if;
  if tg_op = 'INSERT' and not private._is_server_write() then
    new.private_basics := '{}'::jsonb;  -- a client insert never sets it directly; only basics' dating answers below
  end if;
  if new.basics is null or not (new.basics ?| v_keys) then
    if tg_op = 'UPDATE' and new.basics is distinct from old.basics and not private._is_server_write()
       and auth.uid() = new.id then
      -- the person's own save of a basics object without any dating answer = they cleared them all
      new.private_basics := '{}'::jsonb;
    end if;
    return new;
  end if;
  v_named := coalesce((select jsonb_object_agg(k, new.basics -> k) from unnest(v_keys) k
                        where new.basics ? k and jsonb_typeof(new.basics -> k) <> 'null' and new.basics ->> k <> ''), '{}'::jsonb);
  if tg_op = 'INSERT' or (not private._is_server_write() and auth.uid() = new.id) then
    new.private_basics := v_named;                                            -- the full set the person saved
  else
    new.private_basics := (coalesce(old.private_basics, '{}'::jsonb) - array(select k from unnest(v_keys) k where new.basics ? k)) || v_named;
  end if;
  new.basics := new.basics - v_keys;
  return new;
end;
$$;
revoke all on function private.split_private_basics() from public, anon, authenticated;
drop trigger if exists a_split_private_basics on public.profiles;
create trigger a_split_private_basics before insert or update of basics, private_basics on public.profiles
  for each row execute function private.split_private_basics();

-- a direct client write to private_basics is refused by the trigger (hint private_basics_direct); service role may.

create or replace function private.viewer_in_dating() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_dating_discoverable(v.onboarding_motivations) from profiles v where v.id = auth.uid()), false);
$$;
revoke all on function private.viewer_in_dating() from public, anon, authenticated;

create or replace function private.shown_basics(p_id uuid, p_basics jsonb, p_private jsonb, p_visible text[], p_motivations text[])
returns jsonb language sql stable security definer set search_path = public as $$
  select case
    when p_id = auth.uid() then coalesce(p_basics, '{}'::jsonb) || coalesce(p_private, '{}'::jsonb)
    when cardinality(p_visible) > 0 and is_dating_discoverable(p_motivations) and private.viewer_in_dating()
      then coalesce(p_basics, '{}'::jsonb)
           || coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(p_private, '{}'::jsonb)) e
                         where e.key = any(p_visible)), '{}'::jsonb)
    else p_basics end;
$$;
revoke all on function private.shown_basics(uuid, jsonb, jsonb, text[], text[]) from public, anon, authenticated;

create or replace function private.fits_my_ethnicity_preference(p_ethnicity text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(cardinality(v.ethnicity_preferences), 0) = 0 or p_ethnicity = any(v.ethnicity_preferences)
                     from profiles v where v.id = auth.uid()), true);
$$;
revoke all on function private.fits_my_ethnicity_preference(text) from public, anon, authenticated;
-- the views call these as the signed-in viewer (EXECUTE is checked for the caller); each returns only what its arguments and
-- the caller's own row give, so calling them directly reveals nothing more than the views do.
grant execute on function private.viewer_in_dating(), private.shown_basics(uuid, jsonb, jsonb, text[], text[]),
  private.fits_my_ethnicity_preference(text) to authenticated;

create or replace view private.people_rows with (security_invoker = false, security_barrier = true) as
SELECT id,
    display_name,
    bio,
    photo_url,
    photo_verified,
    is_premium,
    created_at,
    interests,
    pronouns,
    private.shown_basics(id, basics, private_basics, dating_basics_visible, onboarding_motivations) AS basics,
    prompts,
    relationship_intention,
    connection_goal,
    favorite_tracks,
    voice_intro_path,
        CASE
            WHEN (id = auth.uid()) THEN open_to_friend_discovery
            ELSE (open_to_friend_discovery AND person_discoverable(id))
        END AS open_to_friend_discovery,
    (date_part('year'::text, age((CURRENT_DATE)::timestamp with time zone, (birthdate)::timestamp with time zone)))::integer AS age,
        CASE
            WHEN COALESCE(gender_hidden, false) THEN NULL::text
            ELSE gender
        END AS gender,
        CASE
            WHEN ((id = auth.uid()) OR COALESCE(sexual_orientation_visible, false)) THEN sexual_orientation
            ELSE NULL::text
        END AS sexual_orientation,
        CASE
            WHEN ((id = auth.uid()) OR (COALESCE(ethnicity_visible, false) AND NOT COALESCE(ethnicity_hidden, false))) THEN ethnicity
            ELSE NULL::text
        END AS ethnicity,
        CASE
            WHEN (COALESCE(gender_hidden, false) OR (NOT is_dating_discoverable(onboarding_motivations))) THEN NULL::text[]
            ELSE gender_identity
        END AS gender_identity,
        CASE
            WHEN (COALESCE(gender_hidden, false) OR (NOT is_dating_discoverable(onboarding_motivations))) THEN NULL::text[]
            ELSE interested_in_genders
        END AS interested_in_genders,
    id_verified
   FROM profiles p
  WHERE ((auth.uid() IS NOT NULL) AND ((id = auth.uid()) OR ((((photo_verified = true) AND (profile_hidden = false)) OR check_is_admin(auth.uid())) AND (NOT viewer_blocked_either_way(id)))));

create or replace view private.dating_candidate_rows with (security_invoker = false, security_barrier = true) as
SELECT id,
    display_name,
    photo_url,
    bio,
    discovery_gender,
    (date_part('year'::text, age((CURRENT_DATE)::timestamp with time zone, (birthdate)::timestamp with time zone)))::integer AS age,
        CASE
            WHEN ((id = auth.uid()) OR (COALESCE(ethnicity_visible, false) AND NOT COALESCE(ethnicity_hidden, false))) THEN ethnicity
            ELSE NULL::text
        END AS ethnicity,
    interests,
    private.shown_basics(id, basics, private_basics, dating_basics_visible, onboarding_motivations) AS basics,
    height_inches,
    photo_verified,
    relationship_intention,
        CASE
            WHEN COALESCE(gender_hidden, false) THEN NULL::text[]
            ELSE gender_identity
        END AS gender_identity,
        CASE
            WHEN COALESCE(gender_hidden, false) THEN NULL::text[]
            ELSE interested_in_genders
        END AS interested_in_genders,
    show_me,
    wide_area,
    is_dating_discoverable(onboarding_motivations) AS dating_opted_in,
    id_verified,
    private.fits_my_ethnicity_preference(ethnicity) AS fits_ethnicity_preference
   FROM profiles p
  WHERE ((auth.uid() IS NOT NULL) AND (id <> auth.uid()) AND is_dating_discoverable(onboarding_motivations) AND (((photo_verified = true) AND (profile_hidden = false)) OR check_is_admin(auth.uid())) AND (NOT viewer_blocked_either_way(id)) AND person_discoverable(id));

-- the private row views stay owner-only (as 20270382 left them)
revoke all on private.people_rows, private.dating_candidate_rows from public, anon, authenticated;

create or replace view public.dating_candidates_visible_to_me with (security_invoker = false, security_barrier = true) as
 SELECT id, display_name, photo_url, bio, discovery_gender, age, ethnicity, interests, basics, height_inches, photo_verified,
    relationship_intention, gender_identity, interested_in_genders, show_me, wide_area, dating_opted_in, id_verified,
    fits_ethnicity_preference
   FROM private.dating_candidate_rows r
  WHERE viewer_may_read_profile(id);

CREATE OR REPLACE FUNCTION public.browse_dating_candidates(buckets_param text[], offset_param integer DEFAULT 0, limit_param integer DEFAULT 20)
 RETURNS SETOF dating_candidates_visible_to_me
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  l private.profile_read_limits;
begin
  if auth.uid() is null or buckets_param is null or cardinality(buckets_param) = 0 then return; end if;
  select * into l from private.profile_read_limits where id;
  if cardinality(buckets_param) > l.max_buckets then
    raise exception 'Too many areas at once.' using errcode = '22023', hint = 'discovery_page_limit';
  end if;
  return query
  with page as materialized (
    select r.*, row_number() over (order by r.id) as rn
      from private.dating_candidate_rows r
     where r.wide_area = any(buckets_param)
     order by r.id
     offset greatest(coalesce(offset_param, 0), 0)
     limit least(greatest(coalesce(limit_param, 20), 1), l.page_max)),
  allowed as materialized (
    select private.serve_profiles(array(select p.id from page p order by p.rn), 'dating_browse') as ids)
  select p.id, p.display_name, p.photo_url, p.bio, p.discovery_gender, p.age, p.ethnicity, p.interests, p.basics,
         p.height_inches, p.photo_verified, p.relationship_intention, p.gender_identity, p.interested_in_genders, p.show_me,
         p.wide_area, p.dating_opted_in, p.id_verified, p.fits_ethnicity_preference
    from page p, allowed a
   where p.id = any(a.ids)
   order by p.rn;
end;
$function$;

-- the person's own profile: dating answers merged back (the only place they are returned)
create or replace function public.get_my_profile() returns setof public.profiles
language sql stable security definer set search_path = public as $$
  select (jsonb_populate_record(p, jsonb_build_object('basics', coalesce(p.basics, '{}'::jsonb) || coalesce(p.private_basics, '{}'::jsonb)))).*
    from public.profiles p where p.id = auth.uid();
$$;
