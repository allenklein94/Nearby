// Presence minimisation (owner, 2026-11-28: "I do not want non-consenting users' presence information collected unnecessarily").
// The ONE client rule for whether this phone sends its rounded presence cell (report-presence) and its Dating Browse area
// (profiles.wide_area). Server enforcement of Crossed Paths consent is 20270353 (pair rule, write guard, read rule, purge) and
// later 20270384 (its own switch); this rule only stops the phone sending location nobody it opted into can use.
//   * Crossed Paths switch known (20270384 live): it alone decides presence (true = send, false = never).
//   * Switch not on the server yet (null): presence only for someone in a pool Crossed Paths serves: Dating opted in
//     (their own "Go on dates" answer) or open to friend discovery. Everyone else sends nothing.
//   * wide_area only for Dating opted-in people (Browse is a Dating pool).
//   * Unknown (profile unreadable) = send nothing (fail closed).
//   * Live tracking (Date Safety check-in) is separate: the background task keeps running while a session is active, and only
//     the live tracking row is updated for someone not allowed to send presence.
import { DATING_OPT_IN_TOKEN } from './datingCountConsent';

export function isOwnDatingOptIn(profile) {
  const m = profile?.onboarding_motivations;
  return Array.isArray(m) && m.includes(DATING_OPT_IN_TOKEN);
}

export function presenceSharingAllowed({ profile, crossedPathsOn } = {}) {
  if (crossedPathsOn === true) return true;
  if (crossedPathsOn === false) return false;
  if (!profile) return false;
  return isOwnDatingOptIn(profile) || profile.open_to_friend_discovery === true;
}

export function wideAreaAllowed({ profile } = {}) {
  return !!profile && isOwnDatingOptIn(profile);
}

// Whether the background location task should run at all.
export function backgroundTaskNeeded({ presenceAllowed, liveTrackingActive }) {
  return presenceAllowed === true || liveTrackingActive === true;
}
