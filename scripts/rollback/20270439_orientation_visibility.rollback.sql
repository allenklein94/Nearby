-- Rollback of 20270439: people_rows as after 20270382, then drop the column (the choice is lost; orientation becomes
-- visible again to people who may see the profile, as before 20270439).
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
    sexual_orientation,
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
alter table public.profiles drop column if exists sexual_orientation_visible;
