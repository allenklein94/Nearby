// R6-5a (Round 6, 2026-12-12): after an account is DELETED, nothing Nearby stored on the phone for that person stays behind
// (last known location, calendar choices, onboarding answers, drafts, saved searches, seen markers, hidden chats, ...).
// Only device settings that describe the phone, never the person, are kept (an allowlist: a new key is cleared unless it is
// added here on purpose). Ordinary sign-out is unchanged (drafts + saved searches only). Storage is injectable for tests.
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
