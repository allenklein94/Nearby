// Dating answers kept off general profiles (owner D2, 2026-12-06; 20270459). Same list as the server's
// private.sensitive_basics_keys(): the server stores these apart from basics and shows each one only to people in Dating,
// and only once the person turns it on for their Dating profile (profiles.dating_basics_visible, default none).
export const SENSITIVE_BASICS_KEYS = Object.freeze(['religion', 'drinking', 'smoking', 'cannabis', 'family_plans', 'relationship_type']);

export function isSensitiveBasic(key) {
  return SENSITIVE_BASICS_KEYS.includes(key);
}

// The own-profile row (get_my_profile, select *) carries dating_basics_visible only once 20270459 is live; before that
// the switch is left out (it would claim a privacy the server doesn't give yet). null = not available.
export function datingBasicsVisibleFrom(profileRow) {
  if (!profileRow || !Object.prototype.hasOwnProperty.call(profileRow, 'dating_basics_visible')) return null;
  return Array.isArray(profileRow.dating_basics_visible) ? profileRow.dating_basics_visible : [];
}

export function toggledDatingBasics(current, key, show) {
  const rest = (current ?? []).filter((k) => k !== key);
  return show && isSensitiveBasic(key) ? [...rest, key] : rest;
}

// 20270463 (owner, 2026-12-12): diet + cultural values are stored privately too (server: private.sensitive_basics_keys()).
// Diet can be shown on the general profile ("Show on my profile", profiles.profile_basics_visible); cultural values and the
// genders you're interested in can be shown on the Dating profile. Each switch appears only once the server has 20270463
// (the own row carries profile_basics_visible); before that, only 20270459's six dating answers have a switch.
export const PRIVATE_ANSWER_KEYS_0463 = Object.freeze([...SENSITIVE_BASICS_KEYS, 'cultural_background', 'diet']);
export const DATING_DISPLAY_KEYS_0463 = Object.freeze([...SENSITIVE_BASICS_KEYS, 'cultural_background', 'interested_in_genders']);
export const PROFILE_DISPLAY_KEYS = Object.freeze(['diet']);

export function profileBasicsVisibleFrom(profileRow) {
  if (!profileRow || !Object.prototype.hasOwnProperty.call(profileRow, 'profile_basics_visible')) return null;
  return Array.isArray(profileRow.profile_basics_visible) ? profileRow.profile_basics_visible : [];
}

// Which keys get a "Show on my Dating profile" switch, given the own row (null profile_basics_visible = 20270463 not live).
export function datingToggleKeys(profileBasicsVisible) {
  return profileBasicsVisible === null ? SENSITIVE_BASICS_KEYS : DATING_DISPLAY_KEYS_0463;
}

export function toggledDisplayKeys(current, key, show, allowed) {
  const rest = (current ?? []).filter((k) => k !== key);
  return show && allowed.includes(key) ? [...rest, key] : rest;
}
