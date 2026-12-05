// Browser Back / Forward on the business website (utils/webHistorySync.js). A fake browser history with real semantics:
// entries, an index, pushState drops forward entries, go() fires popstate asynchronously-in-order (here: at once).
import fs from 'fs';
import path from 'path';
import { createWebHistorySync, DEPTH_KEY, rootStackIndex } from './webHistorySync';

function fakeWindow(initialState = null) {
  const listeners = new Set();
  const h = { entries: [{ state: initialState, url: '/business/?tab=bookings' }], i: 0 };
  const fire = () => listeners.forEach((fn) => fn({ state: h.entries[h.i].state }));
  const w = {
    location: { pathname: '/business/', search: '?tab=bookings', hash: '' },
    history: {
      get state() { return h.entries[h.i].state; },
      get length() { return h.entries.length; },
      pushState(state) { h.entries = h.entries.slice(0, h.i + 1); h.entries.push({ state, url: h.entries[h.i].url }); h.i += 1; },
      replaceState(state) { h.entries[h.i] = { ...h.entries[h.i], state }; },
      go(delta) { const n = Math.max(0, Math.min(h.entries.length - 1, h.i + delta)); if (n !== h.i) { h.i = n; fire(); } },
      back() { this.go(-1); },
      forward() { this.go(1); },
    },
    addEventListener: (t, fn) => t === 'popstate' && listeners.add(fn),
    removeEventListener: (t, fn) => t === 'popstate' && listeners.delete(fn),
    h,
  };
  return w;
}

// A stack whose pop() reports its new index back, like NavigationContainer's onStateChange.
function setup(initialState) {
  const w = fakeWindow(initialState);
  const stack = { index: 0 };
  const sync = createWebHistorySync({ win: w, pop: (n) => { stack.index = Math.max(0, stack.index - n); sync.onIndex(stack.index); } });
  const open = () => { stack.index += 1; sync.onIndex(stack.index); };
  const closeInApp = () => { stack.index -= 1; sync.onIndex(stack.index); };
  sync.onIndex(0);
  return { w, stack, sync, open, closeInApp };
}

describe('browser Back / Forward on the website', () => {
  test('opening a screen adds one same-address entry; browser Back closes it and stays on the website', () => {
    const { w, stack, open } = setup();
    open();
    expect(w.history.length).toBe(2);
    expect(w.h.entries[1].url).toBe(w.h.entries[0].url);
    expect(w.history.state[DEPTH_KEY]).toBe(1);
    w.history.back();
    expect(stack.index).toBe(0);
    expect(w.h.i).toBe(0); // still on the website's first entry, not before it
  });

  test('two screens deep: each Back closes one', () => {
    const { w, stack, open } = setup();
    open(); open();
    expect(w.history.length).toBe(3);
    w.history.back();
    expect(stack.index).toBe(1);
    w.history.back();
    expect(stack.index).toBe(0);
  });

  test('the in-app back button moves the browser back too, so a later browser Back leaves no dead entry', () => {
    const { w, stack, open, closeInApp } = setup();
    open();
    closeInApp();
    expect(w.h.i).toBe(0);
    expect(stack.index).toBe(0);
    open(); // a new screen replaces the forward entry
    expect(w.history.length).toBe(2);
    w.history.back();
    expect(stack.index).toBe(0);
  });

  test('browser Forward into a closed screen is undone, never half-shown', () => {
    const { w, stack, open } = setup();
    open();
    w.history.back();
    expect(stack.index).toBe(0);
    w.history.forward();
    expect(stack.index).toBe(0);
    expect(w.h.i).toBe(0);
  });

  test('a jump of several entries (long-press Back) pops that many screens', () => {
    const { w, stack, open } = setup();
    open(); open(); open();
    w.history.go(-3);
    expect(stack.index).toBe(0);
  });

  test('sign-out (stack back to one screen) returns the browser to the first entry', () => {
    const { w, stack, sync, open } = setup();
    open(); open();
    stack.index = 0; sync.onIndex(0);
    expect(w.h.i).toBe(0);
  });

  test('a refresh on a secondary screen resets the stale depth; other state keys kept', () => {
    const { w } = setup({ [DEPTH_KEY]: 2, other: 'kept' });
    expect(w.history.state).toEqual({ [DEPTH_KEY]: 0, other: 'kept' });
  });

  test('the tab parameter writer (replaceState keeping state) does not lose the depth', () => {
    const { w, open } = setup();
    open();
    w.history.replaceState(w.history.state ?? null, '', '/business/?tab=profile');
    expect(w.history.state[DEPTH_KEY]).toBe(1);
  });

  test('no browser = no-op, never throws', () => {
    const s = createWebHistorySync({ win: null });
    expect(() => { s.onIndex(3); s.dispose(); }).not.toThrow();
  });

  test('rootStackIndex reads the root index, 0 otherwise', () => {
    expect(rootStackIndex({ index: 2 })).toBe(2);
    expect(rootStackIndex(undefined)).toBe(0);
  });

  test('BusinessWebNavigator wires it (ref + onStateChange); the native navigator never imports it', () => {
    const web = fs.readFileSync(path.join(__dirname, '../navigation/BusinessWebNavigator.js'), 'utf8');
    expect(web).toMatch(/createWebHistorySync\(/);
    expect(web).toMatch(/onStateChange=\{onNavState\}/);
    expect(web).toMatch(/StackActions\.pop\(n\)/);
    const native = fs.readFileSync(path.join(__dirname, '../navigation/RootNavigator.js'), 'utf8');
    expect(native).not.toMatch(/webHistorySync/);
  });
});
