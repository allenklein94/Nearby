// F5 (owner, 2026-12-04): one appearance preference everywhere (app + business website): System, Light or Dark.
// System is the default for anyone who never chose; an explicit choice already stored ('light' / 'dark', written by the
// old Dark Mode switch) is kept as it is. Pure, so ThemeContext and its tests share it.
export const APPEARANCE_STORAGE_KEY = 'nearby-theme-preference'; // the old switch's key: existing choices carry over
export const APPEARANCE_PREFERENCES = Object.freeze(['system', 'light', 'dark']);

export function storedPreference(value) {
  return APPEARANCE_PREFERENCES.includes(value) ? value : 'system';
}

// The device / browser appearance as React Native reports it ('dark' | 'light' | null | undefined): unknown = light.
export function resolveIsDark(preference, systemScheme) {
  const p = storedPreference(preference);
  if (p === 'dark') return true;
  if (p === 'light') return false;
  return systemScheme === 'dark';
}

// What native controls (date pickers, alerts, keyboards) are told, so they match the app: an explicit choice is forced,
// System releases them back to the device ('unspecified').
export function nativeSchemeFor(preference) {
  const p = storedPreference(preference);
  return p === 'system' ? 'unspecified' : p;
}
