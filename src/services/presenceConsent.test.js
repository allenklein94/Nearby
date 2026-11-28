// Presence minimisation (owner, 2026-11-28): the phone sends its presence cell only for someone in a Crossed Paths pool (or with
// the Crossed Paths switch on once 20270384 is live), wide_area only for Dating, and the background task runs only while it has
// something it may send. Drives the real proximity.js against fakes; the rule itself is utils/presenceConsent.js.
const mockState = { profile: null, crossed: null, crossedThrows: false, live: null, sent: [], wide: [], started: false, stops: 0, bgAsked: 0 };

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestBackgroundPermissionsAsync: jest.fn(async () => { mockState.bgAsked += 1; return { status: 'granted' }; }),
  hasStartedLocationUpdatesAsync: jest.fn(async () => mockState.started),
  startLocationUpdatesAsync: jest.fn(async () => { mockState.started = true; }),
  stopLocationUpdatesAsync: jest.fn(async () => { mockState.started = false; mockState.stops += 1; }),
  Accuracy: { Balanced: 3 },
}));
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('./userLocation', () => ({ getUserLocation: jest.fn(async () => ({ coords: { latitude: 26.61234, longitude: -80.05678 } })) }));
jest.mock('./liveTracking', () => ({ getMyActiveLiveTrackingSession: jest.fn(async () => mockState.live) }));
jest.mock('./myProfile', () => ({ readMyProfile: jest.fn(async () => ({ data: mockState.profile, error: null })) }));
jest.mock('./crossedPathsSharing', () => ({
  getMyCrossedPathsSharing: jest.fn(async () => { if (mockState.crossedThrows) throw new Error('offline'); return mockState.crossed; }),
}));
jest.mock('./functionFetch', () => ({ functionFetch: jest.fn(async (url, init) => { mockState.sent.push(JSON.parse(init.body)); return { ok: true }; }) }));
jest.mock('./supabase', () => ({
  functionUrl: (n) => `https://x/functions/v1/${n}`,
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'me' }, access_token: 't' } } }) },
    from: () => ({
      update(v) { return { eq: () => ({ then: (r) => { if ('wide_area' in v) mockState.wide.push(v.wide_area); return Promise.resolve({ error: null }).then(r); } }) }; },
      select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: null }),
    }),
    rpc: async () => ({ data: [], error: null }),
  },
}));

const { reportPresence, startBackgroundPresenceReporting } = require('./proximity');
const { presenceSharingAllowed, wideAreaAllowed, backgroundTaskNeeded } = require('../utils/presenceConsent');
const { DATING_OPT_IN_TOKEN } = require('../utils/datingCountConsent');

const DATING = { onboarding_motivations: [DATING_OPT_IN_TOKEN], open_to_friend_discovery: false };
const FRIENDS = { onboarding_motivations: ['Make friends'], open_to_friend_discovery: true };
const NEITHER = { onboarding_motivations: ['Find things to do'], open_to_friend_discovery: false };

beforeEach(() => Object.assign(mockState, { profile: null, crossed: null, crossedThrows: false, live: null, sent: [], wide: [], started: false, stops: 0, bgAsked: 0 }));

describe('presenceSharingAllowed (the rule)', () => {
  test('before 20270384 (switch null): Dating or friend discovery only', () => {
    expect(presenceSharingAllowed({ profile: DATING, crossedPathsOn: null })).toBe(true);
    expect(presenceSharingAllowed({ profile: FRIENDS, crossedPathsOn: null })).toBe(true);
    expect(presenceSharingAllowed({ profile: NEITHER, crossedPathsOn: null })).toBe(false);
  });
  test('once the switch exists it alone decides', () => {
    expect(presenceSharingAllowed({ profile: DATING, crossedPathsOn: false })).toBe(false);
    expect(presenceSharingAllowed({ profile: NEITHER, crossedPathsOn: true })).toBe(true);
  });
  test('unknown profile = nothing (fail closed); wide_area = Dating only', () => {
    expect(presenceSharingAllowed({ profile: null, crossedPathsOn: null })).toBe(false);
    expect(presenceSharingAllowed()).toBe(false);
    expect(wideAreaAllowed({ profile: DATING })).toBe(true);
    expect(wideAreaAllowed({ profile: FRIENDS })).toBe(false);
    expect(wideAreaAllowed({ profile: null })).toBe(false);
  });
  test('background task only for presence or live tracking', () => {
    expect(backgroundTaskNeeded({ presenceAllowed: false, liveTrackingActive: false })).toBe(false);
    expect(backgroundTaskNeeded({ presenceAllowed: false, liveTrackingActive: true })).toBe(true);
    expect(backgroundTaskNeeded({ presenceAllowed: true, liveTrackingActive: false })).toBe(true);
  });
});

describe('proximity.js sends only what the person allows', () => {
  test('someone in neither pool: no presence call, no wide_area, but Discovery still knows location is on', async () => {
    mockState.profile = NEITHER;
    await expect(reportPresence()).resolves.toBe(true);
    expect(mockState.sent).toEqual([]);
    expect(mockState.wide).toEqual([]);
  });
  test('Dating person: presence + wide_area', async () => {
    mockState.profile = DATING;
    await reportPresence();
    expect(mockState.sent).toHaveLength(1);
    expect(mockState.wide).toHaveLength(1);
  });
  test('friend discovery only: presence, never wide_area', async () => {
    mockState.profile = FRIENDS;
    await reportPresence();
    expect(mockState.sent).toHaveLength(1);
    expect(mockState.wide).toEqual([]);
  });
  test('Crossed Paths switch off (20270384 live) stops presence even for Dating', async () => {
    mockState.profile = DATING; mockState.crossed = false;
    await reportPresence();
    expect(mockState.sent).toEqual([]);
  });
  test('switch read fails: treated as off, nothing sent', async () => {
    mockState.profile = DATING; mockState.crossedThrows = true;
    await reportPresence();
    expect(mockState.sent).toEqual([]);
  });
  test('unreadable profile: nothing sent', async () => {
    mockState.profile = null;
    await reportPresence();
    expect(mockState.sent).toEqual([]);
  });
});

describe('background task follows the rule', () => {
  test('neither pool, no live tracking: never asks for background permission, stops a running task', async () => {
    mockState.profile = NEITHER; mockState.started = true;
    await startBackgroundPresenceReporting();
    expect(mockState.bgAsked).toBe(0);
    expect(mockState.started).toBe(false);
  });
  test('neither pool but live tracking active: task runs', async () => {
    mockState.profile = NEITHER; mockState.live = { id: 's1' };
    await startBackgroundPresenceReporting();
    expect(mockState.started).toBe(true);
  });
  test('Dating person: task runs', async () => {
    mockState.profile = DATING;
    await startBackgroundPresenceReporting();
    expect(mockState.started).toBe(true);
  });
});
