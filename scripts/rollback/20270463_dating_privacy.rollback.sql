-- Rollback of 20270463: back to 20270459's state. Diet + cultural values go back into basics (readable again by anyone who
-- may see the profile, as before 20270463), the new switches (profile_basics_visible, the two new dating_basics_visible keys)
-- are lost, relationship_intention + connection_goal are directly readable again, non-Dating accounts get Dating rows again.
drop trigger if exists zzz_screen_private_basics on public.profiles;
drop function if exists private.screen_private_basics();

create or replace function private.sensitive_basics_keys() returns text[]
language sql immutable as $$ select array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type'] $$;

alter table public.profiles disable trigger a_split_private_basics;
update public.profiles
   set basics = coalesce(basics, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('diet', private_basics -> 'diet',
                                                   'cultural_background', private_basics -> 'cultural_background')),
       private_basics = private_basics - array['diet', 'cultural_background']
 where private_basics ?| array['diet', 'cultural_background'];
alter table public.profiles enable trigger a_split_private_basics;

update public.profiles set dating_basics_visible = array_remove(array_remove(dating_basics_visible, 'cultural_background'), 'interested_in_genders')
 where dating_basics_visible && array['cultural_background', 'interested_in_genders'];
alter table public.profiles drop constraint if exists profiles_dating_basics_visible_keys;
alter table public.profiles add constraint profiles_dating_basics_visible_keys
  check (dating_basics_visible <@ array['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type']::text[]);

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

revoke all on function private.shown_basics(uuid, jsonb, jsonb, text[], text[]) from public, anon, authenticated;
grant execute on function private.shown_basics(uuid, jsonb, jsonb, text[], text[]) to authenticated;

drop function if exists public.browse_dating_candidates(text[], integer, integer);
drop view if exists public.dating_candidates_visible_to_me;
drop view if exists private.dating_candidate_rows;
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

create view private.dating_candidate_rows with (security_invoker = false, security_barrier = true) as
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

revoke all on private.people_rows, private.dating_candidate_rows from public, anon, authenticated;

create view public.dating_candidates_visible_to_me with (security_invoker = false, security_barrier = true) as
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

revoke all on public.dating_candidates_visible_to_me from public, anon, authenticated;
grant select on public.dating_candidates_visible_to_me to authenticated;
revoke all on function public.browse_dating_candidates(text[], integer, integer) from public, anon;
grant execute on function public.browse_dating_candidates(text[], integer, integer) to authenticated, service_role;

grant select (relationship_intention, connection_goal) on public.profiles to authenticated;

drop function if exists private.shown_answers(uuid, jsonb, jsonb, text[], text[], text[]);
drop function if exists private.both_in_dating(text[]);
drop function if exists private.wants_viewer(text[], text[]);
-- last: the views no longer read it
alter table public.profiles drop column if exists profile_basics_visible;
