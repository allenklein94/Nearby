// Trust & safety N6 (owner, 2026-10-28): the profiles columns any signed-in person may read on a visible profile (the
// column grant in migration 20270348). Every other profiles column is private: the person's own come from readMyProfile
// (services/myProfile.js), other people's profile details only through people_visible_to_me / the Dating view.
export const PUBLIC_PROFILE_COLUMNS = [
  'id', 'display_name', 'bio', 'photo_url', 'photo_verified', 'is_premium', 'created_at', 'interests', 'pronouns',
  'profile_hidden', 'basics', 'prompts', 'relationship_intention', 'read_receipts_enabled', 'women_message_first',
  'favorite_tracks', 'voice_intro_path', 'connection_goal', 'open_to_friend_discovery',
];

// Columns a later migration adds AND grants the same way (each grants its own, as 20270348 requires): the Verified badge
// (20270350) and the suspension mark (20270351; set only on hidden profiles, so only the person and an admin see it set).
export const LATER_PUBLIC_PROFILE_COLUMNS = {
  id_verified: '20270350_identity_verified_separate.sql',
  suspended_at: '20270351_account_suspension.sql',
};

// Public columns a later migration takes back (only through the people views from then on; the person's own through
// get_my_profile). 20270463 (owner D3, 2026-12-12): dating fields reach only people in Dating.
export const REVOKED_PUBLIC_PROFILE_COLUMNS = {
  relationship_intention: '20270463_dating_privacy.sql',
  connection_goal: '20270463_dating_privacy.sql',
};
// The columns readable directly at every database version from 20270348 on.
export const ALWAYS_PUBLIC_PROFILE_COLUMNS = PUBLIC_PROFILE_COLUMNS.filter((c) => !(c in REVOKED_PUBLIC_PROFILE_COLUMNS));
