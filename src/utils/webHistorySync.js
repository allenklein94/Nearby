// Browser Back / Forward on the business website (staging browser run, 2026-12-05).
// The website keeps one page address for every screen on purpose (BusinessWebNavigator: no `linking`, so a refresh never
// 404s on GitHub Pages). Before this rule, opening a secondary screen (Host a Gathering, a conversation, the AI assistant,
// a gathering) added no browser history entry, so the browser's Back button LEFT THE WEBSITE instead of closing the screen.
//
// The one rule:
//   - each screen opened on top of the stack adds one history entry with the SAME address (pushState; only
//     history.state.nearbyDepth records how deep it is), so the address bar, ?tab= and email-link parameters never change;
//   - browser Back pops the stack to the depth of the entry the browser moved to; the in-app back button / a screen closing
//     itself moves the browser back by the same number of entries, so the two never disagree;
//   - browser Forward can't rebuild a closed screen (its parameters are gone): it is undone, never shown half-built;
//   - after a refresh the stack starts at the dashboard, so a stale depth on the current entry is reset to 0.
// Web only (BusinessWebNavigator); the phone apps never load it. Never throws.
export const DEPTH_KEY = 'nearbyDepth';

function depthOf(state) {
  const d = state && typeof state === 'object' ? Number(state[DEPTH_KEY]) : 0;
  return Number.isInteger(d) && d > 0 ? d : 0;
}

function withDepth(state, depth) {
  return { ...(state && typeof state === 'object' ? state : {}), [DEPTH_KEY]: depth };
}

// win: the browser window (injectable for tests). pop(n): close the top n screens of the stack.
export function createWebHistorySync({ win, pop } = {}) {
  const w = win !== undefined ? win : (typeof window !== 'undefined' ? window : null);
  if (!w?.history || typeof w.addEventListener !== 'function') return { onIndex() {}, dispose() {} };
  let historyDepth = 0;
  let stackIndex = 0;
  let ignorePops = 0; // popstate events caused by our own history.go()

  try {
    // A refresh (or a first load) always starts the stack at its first screen.
    if (depthOf(w.history.state) !== 0) w.history.replaceState(withDepth(w.history.state, 0), '');
  } catch { /* never throws */ }

  function go(delta) {
    if (!delta) return;
    ignorePops += 1;
    try { w.history.go(delta); } catch { ignorePops -= 1; }
  }

  function onPopState(event) {
    if (ignorePops > 0) { ignorePops -= 1; historyDepth = depthOf(event?.state ?? w.history.state); return; }
    const target = depthOf(event?.state ?? w.history.state);
    if (target < stackIndex) {
      historyDepth = target;
      try { pop?.(stackIndex - target); } catch { /* never throws */ }
    } else if (target > stackIndex) {
      // Forward into a screen that was closed: step the browser back to where the stack really is.
      historyDepth = target;
      go(stackIndex - target);
      historyDepth = stackIndex;
    } else {
      historyDepth = target;
    }
  }
  w.addEventListener('popstate', onPopState);

  return {
    // Call with the root stack's index after every navigation state change.
    onIndex(index) {
      const next = Number.isInteger(index) && index > 0 ? index : 0;
      stackIndex = next;
      try {
        if (next > historyDepth) {
          for (let d = historyDepth + 1; d <= next; d += 1) w.history.pushState(withDepth(w.history.state, d), '');
          historyDepth = next;
        } else if (next < historyDepth) {
          const delta = next - historyDepth;
          historyDepth = next;
          go(delta);
        }
      } catch { /* never throws */ }
    },
    dispose() {
      try { w.removeEventListener('popstate', onPopState); } catch { /* never throws */ }
    },
  };
}

// The root stack index of a navigation state (the website's root navigator is one stack).
export function rootStackIndex(state) {
  return Number.isInteger(state?.index) ? state.index : 0;
}

// ---- Overlays (sheets, the inbox view): browser Back closes the top one instead of leaving the website ----
// Same idea as the stack: an overlay that opens adds one same-address entry (history.state.nearbyOverlay = its id); browser
// Back closes every overlay opened after the entry the browser moved to (newest first); closing an overlay in the app moves
// the browser back off its entry (only while that entry is still the current one). Ids only grow, so "opened after" = a
// larger id. Forward onto a closed overlay's entry changes nothing on screen (one extra Back press; never a half-shown overlay).
// Installed once by BusinessWebNavigator as window.__nearbyOverlayHistory; react-native-web's Modal (patches/
// react-native-web+0.21.2.patch) and useWebOverlay call it. Absent = nothing happens (the phone apps never install it).
export const OVERLAY_KEY = 'nearbyOverlay';
export const OVERLAY_GLOBAL = '__nearbyOverlayHistory';

function overlayOf(state) {
  const v = state && typeof state === 'object' ? Number(state[OVERLAY_KEY]) : 0;
  return Number.isInteger(v) && v > 0 ? v : 0;
}

export function createWebOverlayHistory({ win } = {}) {
  const w = win !== undefined ? win : (typeof window !== 'undefined' ? window : null);
  if (!w?.history || typeof w.addEventListener !== 'function') return { open: () => () => {}, dispose() {} };
  let seq = overlayOf(w.history.state);
  const openList = []; // { id, close } oldest first
  let ignore = 0;
  function back() { ignore += 1; try { w.history.back(); } catch { ignore -= 1; } }
  function onPopState(event) {
    if (ignore > 0) { ignore -= 1; return; }
    const cur = overlayOf(event?.state ?? w.history.state);
    for (let i = openList.length - 1; i >= 0; i -= 1) {
      if (openList[i].id <= cur) break;
      const [o] = openList.splice(i, 1);
      try { o.close(); } catch { /* never throws */ }
    }
  }
  w.addEventListener('popstate', onPopState);
  return {
    // Returns release(): call when the overlay closes (any reason). close(): what Back does (onRequestClose).
    open(close) {
      seq += 1;
      const id = seq;
      const depth = depthOf(w.history.state);
      try { w.history.pushState({ ...(w.history.state && typeof w.history.state === 'object' ? w.history.state : {}), [OVERLAY_KEY]: id }, ''); } catch { return () => {}; }
      openList.push({ id, close });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const i = openList.findIndex((o) => o.id === id);
        if (i !== -1) openList.splice(i, 1);
        if (overlayOf(w.history.state) === id && depthOf(w.history.state) === depth) back();
      };
    },
    dispose() { try { w.removeEventListener('popstate', onPopState); } catch { /* never throws */ } },
  };
}

// Registers an in-screen overlay (not a Modal) while `open`; Back calls onBack. No-op where nothing is installed.
export function registerWebOverlay(onBack, win) {
  const w = win !== undefined ? win : (typeof window !== 'undefined' ? window : null);
  const h = w && w[OVERLAY_GLOBAL];
  return h && typeof h.open === 'function' ? h.open(onBack) : () => {};
}
