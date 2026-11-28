// W4b (owner, 2026-11-28): when the business dashboard refreshes, and what a refresh may do to the page.
// - A full reload runs on focus or when the business (its id) changes; never because one of its settings was saved.
// - The page spinner and the page-wide error appear only before a business's first successful load. Later refreshes keep
//   the page mounted (scroll position, open tab, half-typed fields elsewhere stay as they are) and a failed refresh keeps
//   what is already shown.
// - A saved setting refreshes only what reads the settings (the match fit), once per burst of saves.

export const SETTINGS_REFRESH_DELAY_MS = 600;

export function isFirstLoad(loadedForId, partnerId) {
  return loadedForId !== partnerId;
}

// Everything about the business the owner can change. Any change in it = a settings change (cheap: one small object).
export function partnerSettingsKey(partner) {
  if (!partner) return null;
  const { id, ...rest } = partner;
  const keys = Object.keys(rest).sort();
  return `${id}|${JSON.stringify(keys.map((k) => [k, rest[k]]))}`;
}

// True only for a real change to the SAME business. The first value and a switch to another business are a full reload's
// job (the focus effect), never a settings refresh.
export function settingsChanged(prevKey, nextKey) {
  if (!prevKey || !nextKey) return false;
  const prevId = prevKey.slice(0, prevKey.indexOf('|'));
  const nextId = nextKey.slice(0, nextKey.indexOf('|'));
  return prevId === nextId && prevKey !== nextKey;
}
