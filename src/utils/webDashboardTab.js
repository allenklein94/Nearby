// F2 (owner, 2026-11-29; built 2026-12-04): a browser refresh keeps the business dashboard tab the owner was on.
// The tab lives in the page address as ?tab=<key> (Home = no parameter), written with replaceState, so:
//   - refresh (or a refresh while a secondary screen like a conversation is open) comes back to that tab,
//   - switching tabs never adds browser history entries (Back keeps meaning "the previous page", as before),
//   - other parameters (an alert email's n/r/b) are left alone.
// Web only: the phone apps never read or write it. Sign-out removes it (services/webSignOut.js). Never throws.
export const DASHBOARD_TAB_PARAM = 'tab';
export const DASHBOARD_TABS = Object.freeze(['home', 'opportunities', 'bookings', 'offers', 'profile']);

function currentWindow(win) {
  if (win !== undefined) return win;
  return typeof window !== 'undefined' ? window : null;
}

// The tab named in the address, or null (none, unknown, or no browser).
export function readDashboardTab(win) {
  const w = currentWindow(win);
  try {
    const value = new URLSearchParams(w?.location?.search || '').get(DASHBOARD_TAB_PARAM);
    return DASHBOARD_TABS.includes(value) ? value : null;
  } catch {
    return null;
  }
}

function replaceTab(w, key) {
  const q = new URLSearchParams(w.location.search || '');
  if (key) q.set(DASHBOARD_TAB_PARAM, key);
  else q.delete(DASHBOARD_TAB_PARAM);
  const rest = q.toString();
  const next = `${w.location.pathname}${rest ? `?${rest}` : ''}${w.location.hash || ''}`;
  if (next !== `${w.location.pathname}${w.location.search || ''}${w.location.hash || ''}`) w.history?.replaceState?.(w.history.state ?? null, '', next);
}

// Records the tab now shown. Home (the default) and anything unknown leave no parameter.
export function writeDashboardTab(key, win) {
  const w = currentWindow(win);
  if (!w?.location) return;
  try {
    replaceTab(w, DASHBOARD_TABS.includes(key) && key !== 'home' ? key : null);
  } catch { /* address bar unchanged: harmless */ }
}

export function clearDashboardTab(win) {
  writeDashboardTab(null, win);
}

// The dashboard's first tab: an explicit destination (push / email link / "view it") wins, then the address, then Home.
export function initialDashboardTab(explicit, fromAddress) {
  return explicit ?? fromAddress ?? 'home';
}
