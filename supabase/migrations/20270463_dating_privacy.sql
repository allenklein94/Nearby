-- release-gate: needs-build 90
-- Round 6 D3 + diet + cultural values (owner decisions 2026-12-12). Server-enforced; extends 20270459 (same rules, same switches).
-- D3 Dating discoverability:
--   * Dating rows (dating_candidates_visible_to_me, browse_dating_candidates; Crossed Paths + Browse) only when the VIEWER is
--     in Dating too (private.viewer_in_dating()); admins keep their existing moderation read of the view (not Browse). An account that never joined Dating, or left it, gets no Dating card from any
--     API call; leaving Dating removes the person from new Dating discovery at once (no separate pause exists: leaving =
--     changing "What are you looking for?" away from Dating). Blocks still hide both ways in every view (unchanged).
--   * General people view (people_visible_to_me: ViewProfile, Friends, gatherings): relationship_intention and
--     gender_identity only when BOTH are in Dating (or it's your own row); a "Date" connection_goal likewise. Accepted
--     friendship grants nothing extra. Existing matches keep their chat and general profile; Dating fields follow the rule.
--   * Matching preferences private: interested_in_genders is shown only when the person turns "Show on my Dating profile"
--     on for it (dating_basics_visible key 'interested_in_genders', default off) and both are in Dating; show_me is never sent.
--     Mutual matching still works: the Dating rows carry wants_me, a server-judged yes/no (their preferences include the
--     viewer), like 20270459's fits_ethnicity_preference.
--   * profiles column grant: relationship_intention + connection_goal no longer readable directly (only through the views;
--     the person's own through get_my_profile).
-- Diet: private by default (moved into private_basics like 20270459's answers), shown on the profile only when the person
--   turns "Show on my profile" on (profiles.profile_basics_visible, key 'diet', default off; every existing account off).
--   Never to businesses (no business payload carries profile data; unchanged). The person still sees and uses their own.
-- Cultural values (basics.cultural_background): private by default, optional on the Dating profile (dating_basics_visible).
--   It is free text, so it keeps being screened: a held text is refused at save (zzz_screen_private_basics), because the
--   0373 profile screening only sees basics, which no longer holds it.
-- Builds <= 89: their Dating gender check reads interested_in_genders/show_me, now hidden, and falls back to the viewer's
-- own show_me (they may show people whose preferences don't include the viewer); hence needs build 90 (client reads wants_me).
-- Rollback: scripts/rollback/20270463_dating_privacy.rollback.sql (back to 20270459's state; the new switches are lost).

create or replace function private.sensitive_basics_keys() returns text[]
language sql immutable as $$ select array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type',
                                          'cultural_background', 'diet'] $$;

alter table public.profiles add column if not exists profile_basics_visible text[] not null default '{}';
alter table public.profiles drop constraint if exists profiles_profile_basics_visible_keys;
alter table public.profiles add constraint profiles_profile_basics_visible_keys check (profile_basics_visible <@ array['diet']::text[]);
comment on column public.profiles.profile_basics_visible is 'Private answers the person shows on their general profile (diet only). Default none. 20270463.';
alter table public.profiles drop constraint if exists profiles_dating_basics_visible_keys;
alter table public.profiles add constraint profiles_dating_basics_visible_keys
  check (dating_basics_visible <@ array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type',
                                        'cultural_background', 'interested_in_genders']::text[]);
grant update (profile_basics_visible) on public.profiles to authenticated;

-- one-off: move existing diet + cultural values out of basics through the one write rule (trigger a_split_private_basics;
-- no signed-in user here, so it merges into what private_basics already holds)
update public.profiles set basics = basics where basics ?| array['diet', 'cultural_background'];

create or replace function private.both_in_dating(p_motivations text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select is_dating_discoverable(p_motivations) and private.viewer_in_dating();
$$;
revoke all on function private.both_in_dating(text[]) from public, anon, authenticated;

-- does this person's gender preference include the viewer (same rule the app used, now judged where both values are)
create or replace function private.wants_viewer(p_identity text[], p_interested text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case
      when coalesce(cardinality(v.gender_identity), 0) > 0 and coalesce(cardinality(v.interested_in_genders), 0) > 0
       and coalesce(cardinality(p_identity), 0) > 0 and coalesce(cardinality(p_interested), 0) > 0
      then v.gender_identity && p_interested
      else true end
    from profiles v where v.id = auth.uid()), false);
$$;
revoke all on function private.wants_viewer(text[], text[]) from public, anon, authenticated;

create or replace function private.shown_answers(p_id uuid, p_basics jsonb, p_private jsonb, p_dating_visible text[],
                                                 p_profile_visible text[], p_motivations text[])
returns jsonb language sql stable security definer set search_path = public as $$
  select case
    when p_id = auth.uid() then coalesce(p_basics, '{}'::jsonb) || coalesce(p_private, '{}'::jsonb)
    else coalesce(p_basics, '{}'::jsonb)
         || coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(p_private, '{}'::jsonb)) e
                       where e.key = any(coalesce(p_profile_visible, '{}'))
                          or (e.key = any(coalesce(p_dating_visible, '{}')) and private.both_in_dating(p_motivations))), '{}'::jsonb)
    end;
$$;
revoke all on function private.shown_answers(uuid, jsonb, jsonb, text[], text[], text[]) from public, anon, authenticated;
grant execute on function private.both_in_dating(text[]), private.wants_viewer(text[], text[]),
  private.shown_answers(uuid, jsonb, jsonb, text[], text[], text[]) to authenticated;

-- cultural values are free text: still screened now that they live in private_basics (0373 screens basics only)
create or replace function private.screen_private_basics() returns trigger
language plpgsql security definer set search_path to 'private', 'public' as $$
declare
  v_new text := new.private_basics ->> 'cultural_background';
begin
  if private.ugc_writes_exempt() then return new; end if;
  if v_new is not null and v_new is distinct from (case when tg_op = 'UPDATE' then old.private_basics ->> 'cultural_background' end)
     and private.ugc_require(v_new, false) = 'hold' then
    raise exception 'We need a moment to check this before it can be shown. Please try something different for now.'
      using errcode = '42501', hint = 'content_held';
  end if;
  return new;
end;
$$;
revoke all on function private.screen_private_basics() from public, anon, authenticated;
drop trigger if exists zzz_screen_private_basics on public.profiles;
create trigger zzz_screen_private_basics before insert or update of basics, private_basics on public.profiles
  for each row execute function private.screen_private_basics();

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
    private.shown_answers(id, basics, private_basics, dating_basics_visible, profile_basics_visible, onboarding_motivations) AS basics,
    prompts,
        CASE
            WHEN ((id = auth.uid()) OR private.both_in_dating(onboarding_motivations)) THEN relationship_intention
            ELSE NULL
        END AS relationship_intention,
        CASE
            WHEN ((id = auth.uid()) OR (connection_goal IS DISTINCT FROM 'Date') OR private.both_in_dating(onboarding_motivations)) THEN connection_goal
            ELSE NULL::text
        END AS connection_goal,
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
            WHEN (COALESCE(gender_hidden, false) OR NOT ((id = auth.uid()) OR private.both_in_dating(onboarding_motivations))) THEN NULL::text[]
            ELSE gender_identity
        END AS gender_identity,
        CASE
            WHEN (id = auth.uid()) THEN interested_in_genders
            WHEN (COALESCE(gender_hidden, false) OR (NOT private.both_in_dating(onboarding_motivations))
                  OR NOT ('interested_in_genders' = ANY (dating_basics_visible))) THEN NULL::text[]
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
    private.shown_answers(id, basics, private_basics, dating_basics_visible, profile_basics_visible, onboarding_motivations) AS basics,
    height_inches,
    photo_verified,
    relationship_intention,
        CASE
            WHEN COALESCE(gender_hidden, false) THEN NULL::text[]
            ELSE gender_identity
        END AS gender_identity,
        CASE
            WHEN (COALESCE(gender_hidden, false) OR NOT ('interested_in_genders' = ANY (dating_basics_visible))) THEN NULL::text[]
            ELSE interested_in_genders
        END AS interested_in_genders,
    NULL::text AS show_me,
    wide_area,
    is_dating_discoverable(onboarding_motivations) AS dating_opted_in,
    id_verified,
    private.fits_my_ethnicity_preference(ethnicity) AS fits_ethnicity_preference,
    private.wants_viewer(gender_identity, interested_in_genders) AS wants_me
   FROM profiles p
  WHERE ((auth.uid() IS NOT NULL) AND (id <> auth.uid()) AND is_dating_discoverable(onboarding_motivations) AND (private.viewer_in_dating() OR check_is_admin(auth.uid())) AND (((photo_verified = true) AND (profile_hidden = false)) OR check_is_admin(auth.uid())) AND (NOT viewer_blocked_either_way(id)) AND person_discoverable(id));


revoke all on private.people_rows, private.dating_candidate_rows from public, anon, authenticated;

create or replace view public.dating_candidates_visible_to_me with (security_invoker = false, security_barrier = true) as
 SELECT id, display_name, photo_url, bio, discovery_gender, age, ethnicity, interests, basics, height_inches, photo_verified,
    relationship_intention, gender_identity, interested_in_genders, show_me, wide_area, dating_opted_in, id_verified,
    fits_ethnicity_preference, wants_me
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
  if not private.viewer_in_dating() then return; end if;  -- 20270463: Dating cards only for people in Dating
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
         p.wide_area, p.dating_opted_in, p.id_verified, p.fits_ethnicity_preference, p.wants_me
    from page p, allowed a
   where p.id = any(a.ids)
   order by p.rn;
end;
$function$;

-- relationship intention + connection goal: only through the views from now on (own row: get_my_profile)
revoke select (relationship_intention, connection_goal) on public.profiles from authenticated;

drop function if exists private.shown_basics(uuid, jsonb, jsonb, text[], text[]);
