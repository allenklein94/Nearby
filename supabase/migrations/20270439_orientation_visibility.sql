-- Sexual orientation visibility (owner, 2026-11-28): optional, PRIVATE BY DEFAULT, enforced by the database.
-- Before: anyone allowed to see a profile read its sexual_orientation through people_visible_to_me (no hide switch).
-- After:
--   * profiles.sexual_orientation_visible boolean, default false. Every existing row = false (private) until the person
--     turns it on in Profile (the toggle under the field; no new screen).
--   * private.people_rows (the ONE source of people_visible_to_me) returns the value only for the person's own row or when
--     they turned it on; otherwise NULL. Filtering or sorting the view on it finds nothing (it is NULL before the filter).
--   * No other path returns it to another account: profiles grants SELECT on it to nobody but the owner's own reads
--     (20270348 column allowlist; this column is not added), no client-callable function returns it (checked on a replay
--     through 0437: only ugc_screen_profiles / admin_decide_held_user_content read it, server/admin only).
--   * Matching is unaffected: no matching or discovery function reads sexual_orientation (Dating uses
--     gender_identity / interested_in_genders, which keep their own gender_hidden + Dating-consent rules).
-- Depends on 20270382 (people_rows' current body, copied verbatim except the one column). Deploy after 20270438.
-- Rollback: scripts/rollback/20270439_orientation_visibility.rollback.sql (restores the view, drops the column).

alter table public.profiles add column if not exists sexual_orientation_visible boolean not null default false;
comment on column public.profiles.sexual_orientation_visible is
  'Owner choice: show sexual_orientation on the profile to people who may see it. Default false (private). 20270439.';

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
            WHEN id = auth.uid() THEN open_to_friend_discovery
            ELSE open_to_friend_discovery AND person_discoverable(id)
        END AS open_to_friend_discovery,
    date_part('year'::text, age(CURRENT_DATE::timestamp with time zone, birthdate::timestamp with time zone))::integer AS age,
        CASE
            WHEN COALESCE(gender_hidden, false) THEN NULL::text
            ELSE gender
        END AS gender,
        CASE
            WHEN id = auth.uid() OR COALESCE(sexual_orientation_visible, false) THEN sexual_orientation
            ELSE NULL::text
        END AS sexual_orientation,
        CASE
            WHEN COALESCE(ethnicity_hidden, false) THEN NULL::text
            ELSE ethnicity
        END AS ethnicity,
        CASE
            WHEN COALESCE(gender_hidden, false) OR NOT is_dating_discoverable(onboarding_motivations) THEN NULL::text[]
            ELSE gender_identity
        END AS gender_identity,
        CASE
            WHEN COALESCE(gender_hidden, false) OR NOT is_dating_discoverable(onboarding_motivations) THEN NULL::text[]
            ELSE interested_in_genders
        END AS interested_in_genders,
    id_verified
   FROM profiles p
  WHERE auth.uid() IS NOT NULL AND (id = auth.uid() OR (photo_verified = true AND profile_hidden = false OR check_is_admin(auth.uid())) AND NOT viewer_blocked_either_way(id));

-- The row view stays owner-only (as 20270382 left it): explicit, so a replace can never widen it.
revoke all on private.people_rows from public, anon, authenticated;
