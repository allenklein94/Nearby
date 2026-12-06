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
