// Round 6 ordinary sign-out (owner, 2026-12-12): account data leaves the phone, device settings stay, once-only markers are
// kept per account (server, else parked under the account id) and come back at that account's next sign-in.
import {
  prepareSignOut, clearDeviceDataAfterSignOut, restoreSeenMarkers, markAccountDeleted, mergeMarkerValue,
  PENDING_MARKERS_PREFIX, isSeenMarkerKey,
} from './deviceAccountData';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getAllKeys: async () => [...m.keys()],
    getItem: async (k) => (m.has(k) ? m.get(k) : null),
    setItem: async (k, v) => { m.set(k, v); },
    removeItem: async (k) => { m.delete(k); },
    multiGet: async (ks) => ks.map((k) => [k, m.has(k) ? m.get(k) : null]),
    multiSet: async (pairs) => { for (const [k, v] of pairs) m.set(k, v); },
    multiRemove: async (ks) => { for (const k of ks) m.delete(k); },
  };
}
function fakeServer({ offline = false } = {}) {
  const store = {};
  const calls = [];
  const client = {
    rpc: async (fn, args) => {
      calls.push(fn);
      if (offline) throw new Error('network');
      if (fn === 'save_my_seen_markers') { store.m = args.p_markers; return { error: null }; }
      if (fn === 'get_my_seen_markers') return { data: store.m || {}, error: null };
      return { error: { message: 'unknown' } };
    },
    from: () => ({ update: (row) => ({ eq: async () => { calls.push(['token', row.expo_push_token]); if (offline) throw new Error('network'); return { error: null }; } }) }),
  };
  return { client, store, calls };
}
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const accountData = () => ({
  'nearby-language-preference': 'fr', 'nearby-theme-preference': 'dark', // device settings
  nearby_last_location: '{"lat":26.6}', nearby_selected_calendar_ids_v1: '["c1"]', pending_onboarding_answers: '{}',
  hidden_gathering_chats: '["g9"]', 'draft:v1:x:offer': '{}', pending_notification_tap: '{}', discover_last_mode: 'people',
  'nearby.completionMomentPlayed.v1': '["g1"]', [`nearby-seen-match-ids-${A}`]: '["m1"]', [`visit_confirmed_shown:${A}`]: '["o1"]',
});

test('signing out (online): markers to the server, token off, account data gone, device settings kept, nothing parked', async () => {
  const st = memStorage(accountData());
  const srv = fakeServer();
  expect((await prepareSignOut({ client: srv.client, userId: A, storage: st })).markersSaved).toBe(true);
  expect(srv.calls).toContainEqual(['token', null]);
  await clearDeviceDataAfterSignOut(A, st);
  expect([...st.m.keys()].sort()).toEqual(['nearby-language-preference', 'nearby-theme-preference']);
  expect(srv.store.m['nearby.completionMomentPlayed.v1']).toBe('["g1"]');
});

test('the same account signs back in: markers return, nothing replays', async () => {
  const st = memStorage(accountData());
  const srv = fakeServer();
  await prepareSignOut({ client: srv.client, userId: A, storage: st });
  await clearDeviceDataAfterSignOut(A, st);
  await restoreSeenMarkers({ client: srv.client, userId: A, storage: st });
  expect(st.m.get('nearby.completionMomentPlayed.v1')).toBe('["g1"]');
  expect(st.m.get(`nearby-seen-match-ids-${A}`)).toBe('["m1"]');
  expect(st.m.get('nearby_last_location')).toBeUndefined(); // account data never comes back from the phone
});

test('a different account signs in: sees none of A\'s data or markers', async () => {
  const st = memStorage(accountData());
  const a = fakeServer();
  await prepareSignOut({ client: a.client, userId: A, storage: st });
  await clearDeviceDataAfterSignOut(A, st);
  const b = fakeServer();
  await restoreSeenMarkers({ client: b.client, userId: B, storage: st });
  expect([...st.m.keys()].sort()).toEqual(['nearby-language-preference', 'nearby-theme-preference']);
});

test('offline sign-out: markers parked under the account (ids only), uploaded + removed at its next sign-in; B never gets them', async () => {
  const st = memStorage(accountData());
  const off = fakeServer({ offline: true });
  expect((await prepareSignOut({ client: off.client, userId: A, storage: st, timeoutMs: 50 })).markersSaved).toBe(false);
  await clearDeviceDataAfterSignOut(A, st);
  const parked = JSON.parse(st.m.get(PENDING_MARKERS_PREFIX + A));
  expect(Object.keys(parked).every(isSeenMarkerKey)).toBe(true);
  expect(st.m.get('nearby_last_location')).toBeUndefined();
  const b = fakeServer();
  await restoreSeenMarkers({ client: b.client, userId: B, storage: st });
  expect(st.m.get('nearby.completionMomentPlayed.v1')).toBeUndefined();
  await clearDeviceDataAfterSignOut(B, st); // B signs out; A's parked copy stays
  const a = fakeServer();
  await restoreSeenMarkers({ client: a.client, userId: A, storage: st });
  expect(st.m.get('nearby.completionMomentPlayed.v1')).toBe('["g1"]');
  expect(a.store.m['nearby.completionMomentPlayed.v1']).toBe('["g1"]');
  expect(st.m.has(PENDING_MARKERS_PREFIX + A)).toBe(false);
});

test('an expired session (no prepare) parks instead of losing markers; offline restore uses the parked copy', async () => {
  const st = memStorage(accountData());
  await clearDeviceDataAfterSignOut(A, st);
  const off = fakeServer({ offline: true });
  await restoreSeenMarkers({ client: off.client, userId: A, storage: st, timeoutMs: 50 });
  expect(st.m.get(`visit_confirmed_shown:${A}`)).toBe('["o1"]');
  expect(st.m.has(PENDING_MARKERS_PREFIX + A)).toBe(true); // still parked until the upload succeeds
});

test('a failed sign-in attempt changes nothing on the phone (no SIGNED_IN, no clearing)', async () => {
  const st = memStorage({ 'nearby-language-preference': 'fr', [PENDING_MARKERS_PREFIX + A]: '{"nearby.completionMomentPlayed.v1":"[\\"g1\\"]"}' });
  const before = new Map(st.m);
  // nothing calls restore or clear without an auth event; restore without a user id does nothing
  expect(await restoreSeenMarkers({ client: fakeServer().client, userId: null, storage: st })).toBe(0);
  expect(st.m).toEqual(before);
});

test('a deleted account parks nothing', async () => {
  const st = memStorage(accountData());
  markAccountDeleted(A);
  await clearDeviceDataAfterSignOut(A, st);
  expect([...st.m.keys()].sort()).toEqual(['nearby-language-preference', 'nearby-theme-preference']);
});

test('merging two copies of a marker never forgets what was shown', () => {
  expect(JSON.parse(mergeMarkerValue('["a","b"]', '["b","c"]')).sort()).toEqual(['a', 'b', 'c']);
  expect(JSON.parse(mergeMarkerValue('{"userId":"x","keys":["k1"]}', '{"userId":"x","keys":["k2"]}')).keys.sort()).toEqual(['k1', 'k2']);
  expect(mergeMarkerValue(null, '1')).toBe('1');
});

test('every once-only store the app writes is a recognised marker (a new one must be added on purpose)', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  for (const [file, key] of [
    ['utils/friendsPlanningMoment.js', 'nearby.friendsPlanningSeen.v1'], ['utils/noticedActivity.js', 'nearby.noticedActivitySeen.v1'],
    ['utils/gatheringCompletion.js', 'nearby.completionMomentPlayed.v1'], ['utils/plansThisMonth.js', 'nearby.plansThisMonthSeen.v1'],
  ]) {
    expect(read(file)).toContain(`'${key}'`);
    expect(isSeenMarkerKey(key)).toBe(true);
  }
  expect(read('services/matchCelebration.js')).toContain('nearby-seen-match-ids-');
  expect(read('services/offerProgressShown.js')).toContain('visit_confirmed_shown:');
  expect(read('context/AuthContext.js')).toMatch(/clearDeviceDataAfterSignOut\(previousUserId\)/);
  expect(read('screens/SettingsScreen.js')).toMatch(/prepareSignOut\(\{ client: supabase/);
});
