// Owner 2026-12-06: a failed block read fails SAFE. "Couldn't check blocks" is never read as "nobody is blocked", so a
// possibly blocked person is never shown or acted on. One reader (getBlockedEitherWayIds); every client filter uses it.
const fs = require('fs');
const path = require('path');

const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

function mockSupabase({ blocksFail, rows = {} }) {
  const query = (table) => {
    const q = { _filters: {} };
    for (const m of ['select', 'order', 'in', 'neq', 'or', 'gte', 'limit']) q[m] = () => q;
    q.eq = (col, val) => { q._filters[col] = val; return q; };
    q.single = () => q;
    q.maybeSingle = () => q;
    q.then = (res) => {
      if (table === 'blocks' && blocksFail) return Promise.resolve({ data: null, error: { message: 'blocks down' } }).then(res);
      if (table === 'blocks') {
        const key = q._filters.blocker_id === 'me' ? 'byMe' : 'ofMe';
        return Promise.resolve({ data: rows[key] ?? [], error: null }).then(res);
      }
      return Promise.resolve({ data: rows[table] ?? [], error: null }).then(res);
    };
    return q;
  };
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
      from: (t) => query(t),
      rpc: async () => ({ data: [], error: null }),
    },
  };
}

function setup(opts) {
  jest.resetModules();
  jest.doMock('expo-location', () => ({}));
  jest.doMock('expo-crypto', () => ({ randomUUID: jest.fn() }));
  jest.doMock('expo-image-picker', () => ({}));
  jest.doMock('expo-file-system/legacy', () => ({}));
  jest.doMock('expo-constants', () => ({ expoConfig: { extra: {} } }));
  jest.doMock('react-native', () => ({ Linking: { openURL: jest.fn() }, Platform: { OS: 'ios' } }));
  jest.doMock('./userLocation', () => ({ getUserLocation: jest.fn(async () => ({ coords: { latitude: 1, longitude: 1 } })), requireUserLocation: jest.fn() }));
  jest.doMock('./supabase', () => mockSupabase(opts));
}

describe('getBlockedEitherWayIds', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  test('returns both directions when the reads work', async () => {
    setup({ rows: { byMe: [{ blocked_id: 'a' }], ofMe: [{ blocker_id: 'b' }] } });
    const { getBlockedEitherWayIds } = require('./blockedUsers');
    expect([...(await getBlockedEitherWayIds('me'))].sort()).toEqual(['a', 'b']);
  });

  test('throws when either read fails (never an empty "nobody blocked")', async () => {
    setup({ blocksFail: true });
    const { getBlockedEitherWayIds } = require('./blockedUsers');
    await expect(getBlockedEitherWayIds('me')).rejects.toThrow('blocks down');
  });
});

describe('callers fail safe when blocks cannot be read', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  test('host join requests throw for every caller, strict or not', async () => {
    setup({ blocksFail: true });
    const g = require('./gatherings');
    await expect(g.getGatheringRequestsForHost('g1')).rejects.toThrow();
    await expect(g.getGatheringRequestsForHost('g1', { strict: true })).rejects.toThrow();
  });

  test('host join requests leave out a person blocked either way', async () => {
    setup({ rows: { byMe: [{ blocked_id: 'x' }], ofMe: [{ blocker_id: 'y' }], gathering_interest: [{ user_id: 'x' }, { user_id: 'y' }, { user_id: 'ok' }] } });
    const g = require('./gatherings');
    expect((await g.getGatheringRequestsForHost('g1')).map((r) => r.user_id)).toEqual(['ok']);
  });

  test('hosted gatherings and fellow attendees throw instead of showing an unfiltered list', async () => {
    setup({ blocksFail: true });
    const g = require('./gatherings');
    await expect(g.getMyGatherings()).rejects.toThrow();
    await expect(g.getFellowAttendees('g1')).rejects.toThrow();
  });

  test('gathering visibility context throws; nearby browse reports a failed read, not results', async () => {
    setup({ blocksFail: true });
    const g = require('./gatherings');
    await expect(g.fetchGatheringVisibilityContext('me')).rejects.toThrow();
    const r = await g.getNearbyGatheringsResult();
    expect(r.data).toEqual([]);
    expect(r.error).toBeTruthy();
    await expect(g.searchGatherings('coffee')).rejects.toThrow();
  });

  test('asking a question never goes through an unchecked block', async () => {
    setup({ blocksFail: true, rows: { gatherings: { host_id: 'h' } } });
    const g = require('./gatherings');
    await expect(g.askGatheringQuestion('g1', 'Hi?')).rejects.toThrow();
  });
});

describe('screens', () => {
  test('Activity: blocks unreadable = no notices + the notice line', () => {
    const s = src('screens/ActivityScreen.js');
    expect(s).toMatch(/const blocksUnknown = !!\(blockErrA \|\| blockErrB\);/);
    expect(s).toMatch(/if \(blocksUnknown\) failed\.push\('notices'\);/);
    expect(s).toMatch(/const filteredNotices = blocksUnknown \? \[\] :/);
    expect(src('utils/homeLoadNotice.js')).toMatch(/notices: 'notices'/);
  });

  test('Who you\'ll meet: nobody until blocks (either way) are known; a failure shows Try again', () => {
    const s = src('components/GatheringAttendingSection.js');
    expect(s).toMatch(/useState\(null\);\n  const \[blocksFailed/);
    expect(s).toMatch(/const others = blockedIds \? .* : \[\];/);
    expect(s).toMatch(/getBlockedEitherWayIds/);
    expect(s).not.toMatch(/getMyBlockedUsers/);
    expect(s).toMatch(/blocksFailed && <LoadNotice/);
  });

  test('Home friends line stays off when visibility could not be checked', () => {
    expect(src('services/homeDashboard.js')).toMatch(/fetchGatheringVisibilityContext\(myId\)\.catch\(\(\) => null\);\n    if \(visibilityContext\)/);
  });

  test('no client filter reads blocks on its own and treats a failure as nobody blocked', () => {
    // The only direct blocks reads left: the shared reader, the Blocked users list, and askGatheringQuestion's
    // pairwise check (which throws on either error) + Activity (which hides notices on error).
    for (const rel of ['services/gatherings.js', 'components/GatheringAttendingSection.js', 'services/homeDashboard.js']) {
      const s = src(rel);
      expect(s).not.toMatch(/\(blockedByMe \?\? \[\]\)/);
    }
  });
});

describe('earlier results never outlive a failed block re-check (owner 2026-12-06)', () => {
  test('host attendee manager clears its rows when the block-checked reload fails', () => {
    const s = src('components/HostAttendeeManager.js');
    expect(s).toMatch(/catch \(e\) \{\n\s+if \(seq === loadSeq\.current\) \{ setRows\(null\); setLoadFailed\(true\); \}/);
  });
  test("Who you'll meet shows nobody until blocks are known again", () => {
    const s = src('components/GatheringAttendingSection.js');
    expect(s).toMatch(/setBlockedIds\(blocked\);/);
    expect(s).toMatch(/const others = blockedIds \? .* : \[\];/);
  });
  test('Activity drops notices when blocks are unknown (feed rebuilt, nothing kept)', () => {
    const s = src('screens/ActivityScreen.js');
    expect(s).toMatch(/const filteredNotices = blocksUnknown \? \[\]/);
  });
});
