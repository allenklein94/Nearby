-- Rollback of 20270459: dating answers go back into basics (visible to everyone who may see the profile again, as before),
-- ethnicity goes back to "shown unless hidden". The visibility choices people made (ethnicity_visible,
-- dating_basics_visible) are lost. Order: drop the trigger first so the merge is not split again.
drop trigger if exists a_split_private_basics on public.profiles;
update public.profiles set basics = coalesce(basics, '{}'::jsonb) || private_basics where private_basics <> '{}'::jsonb;

create or replace function public.get_my_profile() returns setof public.profiles
language sql stable security definer set search_path = public as $$
  select * from profiles where id = auth.uid();
$$;

drop function if exists public.browse_dating_candidates(text[], integer, integer);
drop view if exists public.dating_candidates_visible_to_me;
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
    basics,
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
            WHEN COALESCE(ethnicity_hidden, false) THEN NULL::text
            ELSE ethnicity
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
drop view if exists private.dating_candidate_rows;
create view private.dating_candidate_rows with (security_invoker = false, security_barrier = true) as
SELECT id,
    display_name,
    photo_url,
    bio,
    discovery_gender,
    (date_part('year'::text, age((CURRENT_DATE)::timestamp with time zone, (birthdate)::timestamp with time zone)))::integer AS age,
        CASE
            WHEN COALESCE(ethnicity_hidden, false) THEN NULL::text
            ELSE ethnicity
        END AS ethnicity,
    interests,
    basics,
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
    id_verified
   FROM profiles p
  WHERE ((auth.uid() IS NOT NULL) AND (id <> auth.uid()) AND is_dating_discoverable(onboarding_motivations) AND (((photo_verified = true) AND (profile_hidden = false)) OR check_is_admin(auth.uid())) AND (NOT viewer_blocked_either_way(id)) AND person_discoverable(id));
create view public.dating_candidates_visible_to_me with (security_invoker = false, security_barrier = true) as
 SELECT id, display_name, photo_url, bio, discovery_gender, age, ethnicity, interests, basics, height_inches, photo_verified,
    relationship_intention, gender_identity, interested_in_genders, show_me, wide_area, dating_opted_in, id_verified
   FROM private.dating_candidate_rows r
  WHERE viewer_may_read_profile(id);
revoke all on public.dating_candidates_visible_to_me from public, anon, authenticated;
grant select on public.dating_candidates_visible_to_me to authenticated;
grant all on public.dating_candidates_visible_to_me to service_role;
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
         p.wide_area, p.dating_opted_in, p.id_verified
    from page p, allowed a
   where p.id = any(a.ids)
   order by p.rn;
end;
$function$;
revoke all on function public.browse_dating_candidates(text[], integer, integer) from public, anon;
grant execute on function public.browse_dating_candidates(text[], integer, integer) to authenticated, service_role;

drop function if exists private.shown_basics(uuid, jsonb, jsonb, text[], text[]);
drop function if exists private.fits_my_ethnicity_preference(text);
drop function if exists private.viewer_in_dating();
drop function if exists private.split_private_basics();
alter table public.profiles drop constraint if exists profiles_dating_basics_visible_keys;
alter table public.profiles drop column if exists dating_basics_visible;
alter table public.profiles drop column if exists ethnicity_visible;
alter table public.profiles drop column if exists private_basics;
drop function if exists private.sensitive_basics_keys();
