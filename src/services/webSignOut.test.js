// W5 (owner, 2026-11-28): business website sign-out regression tests.
import fs from 'fs';
import path from 'path';
import { createDraftStore, draftKey } from './formDrafts';

jest.mock('./supabase', () => ({ supabase: { auth: {} } }));
const { signOutOfWebsite } = require('./webSignOut');
const { BUSINESS_WEB_LINK_KEY } = require('../utils/businessWebLink');

function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    map: m,
    getItem: async (k) => (m.has(k) ? m.get(k) : null),
    setItem: async (k, v) => { m.set(k, v); },
    removeItem: async (k) => { m.delete(k); },
    getAllKeys: async () => [...m.keys()],
    multiRemove: async (ks) => { ks.forEach((k) => m.delete(k)); },
  };
}
function fakeAuth({ userId = 'u1', error = null, throws = false } = {}) {
  const calls = [];
  return {
    calls,
    getSession: async () => ({ data: { session: userId ? { user: { id: userId } } : null } }),
    signOut: async (opts) => { calls.push(opts); if (throws && calls.length === 1) throw new Error('network'); return { error }; },
  };
}
function fakeWin(link = '{"type":"business_request_received","requestId":null}') {
  const s = new Map([[BUSINESS_WEB_LINK_KEY, link]]);
  return { sessionStorage: { removeItem: (k) => s.delete(k), getItem: (k) => s.get(k) ?? null }, s };
}

describe('signOutOfWebsite', () => {
  test('ends only this browser session on the server (scope local)', async () => {
    const auth = fakeAuth();
    const r = await signOutOfWebsite({ auth, drafts: createDraftStore(memoryStorage()), win: fakeWin() });
    expect(auth.calls).toEqual([{ scope: 'local' }]);
    expect(r.serverConfirmed).toBe(true);
  });

  test("removes this user's drafts, keeps another user's", async () => {
    const storage = memoryStorage({
      [draftKey('u1', 'offer:abc')]: '{}',
      [draftKey('u1', 'createGathering')]: '{}',
      'draft:v0:u1:old': '{}',
      [draftKey('u2', 'offer:abc')]: '{}',
      'something:u1:else': 'x',
    });
    const r = await signOutOfWebsite({ auth: fakeAuth(), drafts: createDraftStore(storage), win: fakeWin() });
    expect(r.removedDrafts).toBe(3);
    expect([...storage.map.keys()].sort()).toEqual([draftKey('u2', 'offer:abc'), 'something:u1:else'].sort());
  });

  test('clears a pending alert-email link', async () => {
    const win = fakeWin();
    await signOutOfWebsite({ auth: fakeAuth(), drafts: createDraftStore(memoryStorage()), win });
    expect(win.s.has(BUSINESS_WEB_LINK_KEY)).toBe(false);
  });

  test('server unreachable: reported, never claimed as confirmed', async () => {
    const r = await signOutOfWebsite({ auth: fakeAuth({ error: { status: 0, message: 'Failed to fetch' } }), drafts: createDraftStore(memoryStorage()), win: fakeWin() });
    expect(r.serverConfirmed).toBe(false);
  });

  test('a thrown sign-out is retried once so the local session is removed', async () => {
    const auth = fakeAuth({ throws: true });
    const r = await signOutOfWebsite({ auth, drafts: createDraftStore(memoryStorage()), win: fakeWin() });
    expect(auth.calls.length).toBe(2);
    expect(r.serverConfirmed).toBe(false);
  });

  test('already signed out: no drafts touched, still safe', async () => {
    const storage = memoryStorage({ [draftKey('u2', 'x')]: '{}' });
    const r = await signOutOfWebsite({ auth: fakeAuth({ userId: null }), drafts: createDraftStore(storage), win: null });
    expect(r.removedDrafts).toBe(0);
    expect(storage.map.size).toBe(1);
  });
});

describe('wiring', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  test('website dashboard, admin review and website home all carry the sign-out', () => {
    const nav = read('navigation/BusinessWebNavigator.js');
    // W4: the website header (components/WebPageHeader.js) carries it: dashboard + admin review.
    expect((nav.match(/webPageOptions\('[^']+', \(\) => <BusinessSignOutButton/g) || []).length).toBe(2);
    const home = read('screens/BusinessWebHomeScreen.js');
    expect((home.match(/<BusinessSignOutButton/g) || []).length).toBe(2);
  });
  test('the button takes one tap at a time with a ref, not state alone', () => {
    const btn = read('components/BusinessSignOutButton.js');
    expect(btn).toMatch(/if \(busy\.current\) return;\s*busy\.current = true;/);
  });
  test('every language has the two new strings', () => {
    const s = read('i18n/ui/settings.js');
    expect((s.match(/signedOutHere:/g) || []).length).toBe(11);
    expect((s.match(/signedOutHereBody:/g) || []).length).toBe(11);
  });
});
