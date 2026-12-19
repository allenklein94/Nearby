// R6-5a (Round 6, 2026-12-12): after an account is DELETED, nothing Nearby stored on the phone for that person stays behind
// (last known location, calendar choices, onboarding answers, drafts, saved searches, seen markers, hidden chats, ...).
// Only device settings that describe the phone, never the person, are kept (an allowlist: a new key is cleared unless it is
// added here on purpose). Storage is injectable for tests.
// Ordinary sign-out (owner, 2026-12-12, Round 6): the same clearing runs at every sign-out, so the next person on this phone
// sees nothing of the previous account (location, calendar choices, drafts, onboarding answers, hidden chats, pending links,
// cached choices). Device settings stay. The once-only "already shown" markers (Completed, a match celebration, a progress
// glow, ...) are kept by ACCOUNT: saved to the server before signing out (20270464, save_my_seen_markers) and restored at
// that account's next sign-in, so nothing replays. If the save can't reach the server (offline, an older server), they are
// parked under that account's id (ids only, never content) and uploaded at its next sign-in.
import AsyncStorage from '@react-native-async-storage/async-storage';

export const DEVICE_SETTING_KEYS = Object.freeze([
  'nearby-language-preference', // app language (LanguageContext)
  'nearby-theme-preference', // System / Light / Dark (appearancePreference)
  'nearby.soundCues.enabled.v1', // idea "169" switch, kept on the phone
  'category_taxonomy_cache_v2', // public category list snapshot
  'category_synonyms_cache_v1', // public synonym snapshot
  'nearby-app-update-dismissed-latest', // which optional update the phone was told about
  'has_requested_app_review', // Apple's review prompt is per device
  'tab_header_actions_hint_seen', // a UI hint
]);
const DEVICE_SETTING_PREFIXES = Object.freeze(['nearby-app-version-policy:']); // public update policy cache

export function isDeviceSettingKey(key) {
  return DEVICE_SETTING_KEYS.includes(key) || DEVICE_SETTING_PREFIXES.some((p) => key.startsWith(p));
}

// Returns how many keys were removed. Never throws: the deletion itself already happened on the server.
export async function clearDeviceDataAfterDeletion(storage = AsyncStorage) {
  try {
    const keys = (await storage.getAllKeys()) || [];
    const remove = keys.filter((k) => !isDeviceSettingKey(k));
    if (remove.length) await storage.multiRemove(remove);
    return remove.length;
  } catch {
    return 0;
  }
}

// ---- "already shown" markers, kept per account (20270464) ----
export const SEEN_MARKER_KEYS = Object.freeze([
  'nearby.friendsPlanningSeen.v1', 'nearby.noticedActivitySeen.v1', 'nearby.completionMomentPlayed.v1',
  'nearby.plansThisMonthSeen.v1', 'home_weather_shift_seen',
]);
export const SEEN_MARKER_PREFIXES = Object.freeze([
  'nearby-seen-match-ids-', 'nearby-confidence-mode-dismissed-', 'visit_confirmed_shown:', 'biz_offer_progress_shown:',
  'biz_opportunity_arrived:', 'business_dashboard_welcome_seen_', 'business_category_suggestion_dismissed_',
  'dining_prompt_dismissed_',
]);
export const PENDING_MARKERS_PREFIX = 'nearby.pendingSeenMarkers:';
const SERVER_KEY = /^[A-Za-z0-9._:-]{1,160}$/; // the server's own check (save_my_seen_markers)

export function isSeenMarkerKey(key) {
  return SEEN_MARKER_KEYS.includes(key) || SEEN_MARKER_PREFIXES.some((p) => key.startsWith(p));
}

async function collectSeenMarkers(storage) {
  const keys = ((await storage.getAllKeys()) || []).filter((k) => isSeenMarkerKey(k) && SERVER_KEY.test(k));
  if (!keys.length) return {};
  const pairs = await storage.multiGet(keys);
  const out = {};
  for (const [k, v] of pairs || []) if (typeof v === 'string') out[k] = v;
  return out;
}

const parse = (v) => { try { return JSON.parse(v); } catch { return undefined; } };
const union = (a, b) => [...a, ...b.filter((x) => !a.some((y) => JSON.stringify(y) === JSON.stringify(x)))];
// Two stored values of one marker: lists are joined (nothing shown before is forgotten), objects joined field by field
// (their lists joined), anything else = the phone's own value.
export function mergeMarkerValue(local, remote) {
  if (local == null) return remote;
  if (remote == null) return local;
  const a = parse(local);
  const b = parse(remote);
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(union(a, b));
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const m = { ...b, ...a };
    for (const k of Object.keys(m)) if (Array.isArray(a[k]) && Array.isArray(b[k])) m[k] = union(a[k], b[k]);
    return JSON.stringify(m);
  }
  return local;
}
export function mergeMarkers(local = {}, remote = {}) {
  const out = { ...remote };
  for (const [k, v] of Object.entries(local)) out[k] = mergeMarkerValue(v, remote[k]);
  return out;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
let savedFor = null; // the account whose markers reached the server in prepareSignOut
const deletedAccounts = new Set(); // deleted here: nothing of theirs is parked

// Account deletion calls this before signing out, so the SIGNED_OUT clearing never parks the deleted account's markers.
export function markAccountDeleted(userId) {
  if (userId) deletedAccounts.add(userId);
}

// Before signing out, while still signed in: the markers to the server, and this phone's push token off the account (so the
// phone stops getting that account's notifications; 20270464 also moves the token when the next account registers it).
// Never throws and never blocks sign-out for long.
export async function prepareSignOut({ client, userId, storage = AsyncStorage, timeoutMs = 4000 } = {}) {
  if (!client || !userId) return { markersSaved: false };
  let markersSaved = false;
  try {
    const markers = await collectSeenMarkers(storage);
    const { error } = await withTimeout(client.rpc('save_my_seen_markers', { p_markers: markers }), timeoutMs);
    markersSaved = !error;
  } catch { /* offline: parked at SIGNED_OUT */ }
  savedFor = markersSaved ? userId : null;
  try {
    await withTimeout(client.from('profiles').update({ expo_push_token: null }).eq('id', userId), timeoutMs);
  } catch { /* the next account's registration removes it (20270464) */ }
  // A live location share stops being updated once this phone signs out (the background task stops): end it now, so the
  // trusted contact sees it ended rather than a frozen last position. Offline: it ends at its own end time (max 3 h, 0455).
  try {
    await withTimeout(client.from('live_tracking_sessions').update({ active: false })
      .eq('user_id', userId).eq('active', true), timeoutMs);
  } catch { /* ends by itself */ }
  return { markersSaved };
}

// At SIGNED_OUT (every path: Settings, the website, an expired session). Never throws.
export async function clearDeviceDataAfterSignOut(previousUserId, storage = AsyncStorage) {
  try {
    if (previousUserId && deletedAccounts.has(previousUserId)) {
      await storage.removeItem(PENDING_MARKERS_PREFIX + previousUserId);
    } else if (previousUserId && savedFor !== previousUserId) {
      const markers = await collectSeenMarkers(storage);
      if (Object.keys(markers).length) {
        const key = PENDING_MARKERS_PREFIX + previousUserId;
        const parked = parse(await storage.getItem(key)) || {};
        await storage.setItem(key, JSON.stringify(mergeMarkers(markers, parked)));
      }
    }
    savedFor = null;
    const keys = (await storage.getAllKeys()) || [];
    const remove = keys.filter((k) => !isDeviceSettingKey(k) && !k.startsWith(PENDING_MARKERS_PREFIX));
    if (remove.length) await storage.multiRemove(remove);
    return remove.length;
  } catch {
    return 0;
  }
}

// At sign-in, before the signed-in screens read their markers: the account's markers from the server (+ any parked on this
// phone) back into storage; parked ones are uploaded and then removed. A failure = the phone starts without markers.
export async function restoreSeenMarkers({ client, userId, storage = AsyncStorage, timeoutMs = 3000 } = {}) {
  if (!client || !userId) return 0;
  try {
    const pendingKey = PENDING_MARKERS_PREFIX + userId;
    const parked = parse(await storage.getItem(pendingKey)) || {};
    let remote = {};
    try {
      const { data, error } = await withTimeout(client.rpc('get_my_seen_markers'), timeoutMs);
      if (!error && data && typeof data === 'object') remote = data;
    } catch { /* offline: parked + phone markers only */ }
    const local = await collectSeenMarkers(storage);
    const merged = mergeMarkers(mergeMarkers(local, parked), remote);
    const pairs = Object.entries(merged).filter(([k, v]) => isSeenMarkerKey(k) && typeof v === 'string');
    if (pairs.length) await storage.multiSet(pairs);
    if (Object.keys(parked).length) {
      try {
        const { error } = await withTimeout(client.rpc('save_my_seen_markers', { p_markers: merged }), timeoutMs);
        if (!error) await storage.removeItem(pendingKey);
      } catch { /* stays parked for the next sign-in */ }
    }
    return pairs.length;
  } catch {
    return 0;
  }
}

// ---- the phone's account owner, checked at every launch and sign-in (Round 6, 2026-12-12) ----
// FOUND: the clearing ran only on the SIGNED_OUT event. If the app was closed or crashed while clearing, the next launch had no
// session, so no event fired and the next account could find leftovers. The phone now records whose data it holds (an account
// id only, removed with everything else at sign-out); at launch and at every sign-in, data belonging to anyone else (or to
// nobody, when signed out) is cleared before any screen reads it. Markers found then are parked under the recorded owner.
export const DEVICE_OWNER_KEY = 'nearby.deviceDataOwner';

export async function reconcileDeviceOwner(currentUserId, storage = AsyncStorage) {
  try {
    const owner = await storage.getItem(DEVICE_OWNER_KEY);
    let cleared = 0;
    if (owner && owner !== currentUserId) {
      cleared = await clearDeviceDataAfterSignOut(owner, storage);
    } else if (!owner && !currentUserId) {
      const keys = (await storage.getAllKeys()) || [];
      if (keys.some((k) => !isDeviceSettingKey(k) && !k.startsWith(PENDING_MARKERS_PREFIX))) {
        cleared = await clearDeviceDataAfterSignOut(null, storage); // signed out with unattributed leftovers: cleared, nothing parked
      }
    }
    if (currentUserId && owner !== currentUserId) await storage.setItem(DEVICE_OWNER_KEY, currentUserId);
    return cleared;
  } catch {
    return 0;
  }
}

// ---- what lives outside storage, cleared at sign-out (Round 6, 2026-12-12) ----
// Scheduled local notifications (the date check-in reminder names the match), notifications still shown, the app badge, the
// background location task (Crossed Paths presence / live share), and the account memory caches. Dependencies are injected
// so this is testable; AuthContext passes the real ones. Never throws.
export async function clearAccountRuntime({ notifications, stopBackgroundLocation, resetMemory, resetAnalytics } = {}) {
  const steps = [
    () => notifications?.cancelAllScheduledNotificationsAsync?.(),
    () => notifications?.dismissAllNotificationsAsync?.(),
    () => notifications?.setBadgeCountAsync?.(0),
    () => stopBackgroundLocation?.(),
    () => resetMemory?.(),
    () => resetAnalytics?.(),
  ];
  let done = 0;
  for (const step of steps) {
    try { await step(); done += 1; } catch { /* the rest still run */ }
  }
  return done;
}
