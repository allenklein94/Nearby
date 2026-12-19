// Usage statistics (PostHog), the ONE place that decides what leaves the phone (owner F4, 2026-12-19).
// The identifier is PSEUDONYMOUS, not anonymous: a random id made on the phone, never an account id, shared by the events of
// one sign-in. Never describe it as anonymous: anyone holding both PostHog and our database could still compare times.
// What is done about that:
//  - a new random id (distinct, device and session id) at every sign-out and account deletion, so two accounts on one phone,
//    or one person before and after deletion, are not joined. The SDK keeps the DEVICE id across its own reset() unless told
//    otherwise; here it is dropped too.
//  - an allowlist: only the properties below are sent. Object ids (a gathering names its host in our database), link
//    addresses (an opened link can carry an invitation), which relationship topic someone opened, phone model, time zone and
//    language never are.
//  - no person profiles, no place from the IP address. Dropping the IP itself is a setting of the PostHog project
//    ("Discard client IP data"), not something an app can promise.
// The SDK's own storage keys (PostHogPersistedProperty), written out so this file needs no native module; test-checked.
export const KEPT_ACROSS_RESET = Object.freeze(['installed_app_build', 'installed_app_version']);

export const ANALYTICS_EVENT_PROPERTIES = Object.freeze(['source', 'status', 'service']);
const SDK_PROPERTIES = Object.freeze([
  'token', 'distinct_id', '$device_id', '$session_id', '$lib', '$lib_version', '$process_person_profile', '$geoip_disable',
  '$is_identified', '$app_build', '$app_version', '$os_name', '$device_type', 'version', 'build', 'previous_version', 'previous_build', 'from_background',
]);
const ALLOWED = new Set([...ANALYTICS_EVENT_PROPERTIES, ...SDK_PROPERTIES]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const IDENTITY_KEYS = new Set(['distinct_id', '$device_id', '$session_id', 'token']);

// PostHog's before_send: returns the event with only allowed properties. Person properties ($set) are never sent.
export function scrubAnalyticsEvent(event) {
  if (!event) return null;
  const properties = {};
  for (const [k, v] of Object.entries(event.properties || {})) {
    if (!ALLOWED.has(k)) continue;
    if (!IDENTITY_KEYS.has(k) && typeof v === 'string' && UUID.test(v)) continue;
    properties[k] = v;
  }
  const { $set, $set_once, ...rest } = event;
  return { ...rest, properties };
}

export const ANALYTICS_OPTIONS = Object.freeze({
  host: 'https://us.i.posthog.com',
  personProfiles: 'never',
  disableGeoip: true,
  disableRemoteFeatureFlags: true, // none are used; their requests would carry the id for nothing
  preloadFeatureFlags: false,
  disableSurveys: true,
  enableSessionReplay: false,
  setDefaultPersonProperties: false,
  before_send: scrubAnalyticsEvent,
});

// New random identifiers for whoever uses the phone next. Only the app-version markers stay (they describe the install, and
// without them the next launch would count as a new install). Never throws.
export function resetAnalyticsIdentity(client) {
  try {
    client?.reset?.([...KEPT_ACROSS_RESET]);
    return !!client?.reset;
  } catch {
    return false;
  }
}
