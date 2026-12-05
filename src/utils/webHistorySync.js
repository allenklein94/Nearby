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
