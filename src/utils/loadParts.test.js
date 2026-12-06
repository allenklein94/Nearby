// Owner 2026-12-05: a failed read is never shown as "nothing" (friend requests, host join requests, community gatherings,
// the invite sheet's friends, Plans' Interested row, + the same defect found by the audit). ONE rule: utils/loadParts.js.
const fs = require('fs');
const path = require('path');
const { loadParts, mergeParts, loadOutcome, showEmptyState, readFailure } = require('./loadParts');

const src = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('the rule', () => {
  test('loadParts: one failing part never stops the others; values only for loaded parts', async () => {
    const r = await loadParts({ a: async () => [1], b: async () => { throw new Error('x'); }, c: () => [] });
    expect(r.values).toEqual({ a: [1], c: [] });
    expect(r.failed).toEqual(['b']);
  });

  test('loadParts: a reader that throws synchronously is a failed part, not a crash', async () => {
    const r = await loadParts({ a: () => { throw new Error('sync'); } });
    expect(r.failed).toEqual(['a']);
  });

  test('mergeParts: a failed part keeps what it showed; a loaded part takes the new value (empty included)', () => {
    const prev = { friends: [{ id: 1 }], pending: [{ id: 2 }] };
    expect(mergeParts(prev, { values: { pending: [] }, failed: ['friends'] })).toEqual({ friends: [{ id: 1 }], pending: [] });
    expect(mergeParts({}, { values: {}, failed: ['friends'] }, { friends: [] })).toEqual({ friends: [] });
  });

  test('loadOutcome: the whole-screen error only when every part failed and nothing was ever shown', () => {
    const keys = ['a', 'b'];
    expect(loadOutcome({ failed: ['a', 'b'], keys, everLoaded: false })).toBe('error');
    expect(loadOutcome({ failed: ['a', 'b'], keys, everLoaded: true })).toBe('ready');
    expect(loadOutcome({ failed: ['a'], keys, everLoaded: false })).toBe('ready');
    expect(loadOutcome({ failed: [], keys, everLoaded: false })).toBe('ready');
  });

  test('showEmptyState: only for a part that loaded and is genuinely empty', () => {
    expect(showEmptyState('friends', [], [])).toBe(true);
    expect(showEmptyState('friends', ['friends'], [])).toBe(false);
    expect(showEmptyState('friends', [], [{ id: 1 }])).toBe(false);
    expect(showEmptyState('friends', ['pending'], [])).toBe(true);
  });

  test('readFailure: strict throws (with the read named), lenient logs and returns the old fallback', () => {
    expect(() => readFailure({ message: 'boom' }, 'getX', { strict: true })).toThrow('boom');
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(readFailure({ message: 'boom' }, 'getX', {})).toEqual([]);
    spy.mockRestore();
  });
});

describe('the reads: strict throws, every other caller keeps its behaviour', () => {
  const failingQuery = () => {
    const q = {};
    for (const m of ['select', 'eq', 'neq', 'or', 'order', 'in']) q[m] = () => q;
    q.then = (res) => Promise.resolve({ data: null, error: { message: 'network down' } }).then(res);
    return q;
  };
  beforeEach(() => {
    jest.resetModules();
    // native modules the services import (same stand-ins as the other service tests)
    jest.doMock('expo-location', () => ({}));
    jest.doMock('expo-crypto', () => ({ randomUUID: jest.fn() }));
    jest.doMock('expo-image-picker', () => ({}));
    jest.doMock('expo-file-system/legacy', () => ({}));
    jest.doMock('expo-constants', () => ({ expoConfig: { extra: {} } }));
    jest.doMock('react-native', () => ({ Linking: { openURL: jest.fn() }, Platform: { OS: 'ios' } }));
    jest.doMock('../services/userLocation', () => ({ getUserLocation: jest.fn(), requireUserLocation: jest.fn() }));
    jest.doMock('../services/supabase', () => ({
      supabase: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
        from: () => failingQuery(),
        rpc: async () => ({ data: null, error: { message: 'network down' } }),
      },
    }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  const cases = [
    ['../services/friends', 'getPendingFriendRequests', []],
    ['../services/friends', 'getMyFriends', []],
    ['../services/friends', 'getSuggestedFriends', []],
    ['../services/gatherings', 'getAllPendingRequests', []],
    ['../services/gatherings', 'getMyInterestedGatherings', []],
    // getGatheringRequestsForHost: blocks failing now throws for every caller (blockedFailSafe.test.js).
    ['../services/communities', 'getCommunityGatherings', ['c1']],
    ['../services/invites', 'getMyReceivedInvites', []],
    ['../services/groupPlans', 'getMyPendingGroupPlanInvites', []],
  ];
  test.each(cases)('%s %s', async (mod, fn, args) => {
    const svc = require(mod);
    await expect(svc[fn](...args, { strict: true })).rejects.toThrow('network down');
    await expect(svc[fn](...args)).resolves.toEqual([]);
  });
});

describe('the five screens: a failed read is named with Try again, never shown as empty', () => {
  test('Activity: friend requests, join requests, invitations are strict parts; the empty state waits for them', () => {
    const s = src('screens/ActivityScreen.js');
    expect(s).toMatch(/getAllPendingRequests\(\{ strict: true \}\)/);
    expect(s).toMatch(/getPendingFriendRequests\(\{ strict: true \}\)/);
    expect(s).toMatch(/getMyReceivedInvites\(\{ strict: true \}\)/);
    expect(s).toMatch(/getMyPendingGroupPlanInvites\(\{ strict: true \}\)/);
    expect(s).toMatch(/ListEmptyComponent=\{\(hasAnyGroupContent \|\| allLoadFailures\.length > 0\) \? null/);
    expect(s).toMatch(/<LoadNotice\s+text=\{activityLoadNotice\(allLoadFailures\)\}/);
  });

  test('Friends: three strict parts; kept lists on failure; "add friends" empty state only after a real empty load', () => {
    const s = src('screens/FriendsScreen.js');
    expect(s).toMatch(/getMyFriends\(\{ strict: true \}\)/);
    expect(s).toMatch(/getPendingFriendRequests\(\{ strict: true \}\)/);
    expect(s).toMatch(/'friends' in values \? values\.friends : shown\.friends/);
    expect(s).toMatch(/showEmptyState\('friends', loadFailures, friends\)/);
    expect(s).toMatch(/<LoadNotice text=\{friendsLoadNotice\(loadFailures\)\}/);
  });

  test('Plans: the Interested row is its own part, kept on failure; Upcoming never claims empty while it failed', () => {
    const s = src('screens/PlansScreen.js');
    expect(s).toMatch(/getMyInterestedGatherings\(\{ strict: true \}\)/);
    expect(s).not.toMatch(/\n\s+getMyInterestedGatherings\(\),/);
    expect(s).toMatch(/if \(r\.ok\) setInterestedList\(r\.list\)/);
    expect(s).toMatch(/tab === 'upcoming' && loadFailures\.includes\('interested'\)\) \? null/);
  });

  test('Community: a failed gatherings read shows the notice in place of "no upcoming gatherings"', () => {
    const s = src('screens/CommunityDetailScreen.js');
    expect(s).toMatch(/getCommunityGatherings\(communityId, \{ strict: true \}\)/);
    expect(s).toMatch(/gatheringsFailed\s*\?\s*<LoadNotice/);
    expect(s).toMatch(/if \(upcoming\.ok\) setGatherings/);
  });

  test('Invite sheet: a failed friends read never shows "No friends to invite yet"', () => {
    const s = src('components/InviteFriendsModal.js');
    expect(s).toMatch(/getMyFriends\(\{ strict: true \}\)/);
    expect(s).toMatch(/ListEmptyComponent=\{friendsFailed \? null : <EmptyCopy id="no_friends_to_invite" \/>\}/);
  });

  test('Host join requests: a failed read keeps the rows and says so; GatheringDetail never resets its join baseline', () => {
    const m = src('components/HostAttendeeManager.js');
    expect(m).toMatch(/getGatheringRequestsForHost\(gatheringId, \{ strict: true \}\)/);
    expect(m).toMatch(/singleLoadNotice\('joinRequests'\)/);
    const d = src('screens/GatheringDetailScreen.js');
    expect(d).toMatch(/getGatheringRequestsForHost\(gatheringId, \{ strict: true \}\)\.catch\(\(\) => null\)/);
    expect(d).toMatch(/if \(joinRows != null\) joinBaselineRef\.current =/);
    // the blocks reads that keep blocked people out of the host's list now throw for every caller (owner 2026-12-06)
    const g = src('services/gatherings.js');
    expect(g).toMatch(/const excluded = await getBlockedEitherWayIds\(userId\);/);
  });
});

// Audit 2026-12-05: screens that already had a "couldn't load" state their read made unreachable (the read swallowed its
// error, so the empty state showed instead), plus Business Mode's lists. Each now reads strictly.
describe('audit: the same defect elsewhere', () => {
  const strictCalls = [
    ['screens/ChemistryDiaryListScreen.js', /getMyChemistryEntries\(\{ strict: true \}\)/],
    ['screens/GoodbyeArchiveListScreen.js', /getMyGoodbyeEntries\(\{ strict: true \}\)/],
    ['screens/LegacyLibraryScreen.js', /getLegacyEntries\(30, \{ strict: true \}\)/],
    ['screens/OccasionsScreen.js', /getMyOccasions\(\{ strict: true \}\),\s*getMyOccasionGroupPlans\(\{ strict: true \}\)/],
    ['components/BlockedUsersSection.js', /getMyBlockedUsers\(\{ strict: true \}\)/],
    ['components/EmergencyContactsSection.js', /getMyEmergencyContacts\(\{ strict: true \}\)/],
    ['components/MyCommunitiesSection.js', /getMyCommunities\(\{ strict: true \}\)/],
    ['screens/CommunityDetailScreen.js', /getMyCommunities\(\{ strict: true \}\)/],
    ['screens/FriendDiscoveryScreen.js', /getFriendCrossedPaths\(\{ strict: true \}\)/],
    ['screens/FriendDiscoveryScreen.js', /getFriendDiscoveryCandidates\(20, \{ strict: true \}\)/],
    ['screens/MemoryVaultScreen.js', /getMemoryItems\(matchId, \{ strict: true \}\)/],
    ['screens/SharedPlaylistScreen.js', /getPlaylistItems\(matchId, \{ strict: true \}\)/],
    ['screens/BusinessDashboardScreen.js', /getMyBusinessOffers\(partnerId, \{ strict: true \}\)/],
    ['screens/BusinessDashboardScreen.js', /getBusinessConversations\(partnerId, \{ strict: true \}\)/],
    ['screens/BusinessDashboardScreen.js', /getPendingPartnershipRequestsForPartner\(partnerId, \{ strict: true \}\)/],
  ];
  test.each(strictCalls)('%s reads strictly (%s)', (file, re) => {
    expect(src(file)).toMatch(re);
  });

  test('Business Mode: no "No opportunities / messages / offers" while that list failed to load', () => {
    const s = src('screens/BusinessDashboardScreen.js');
    expect(s).toMatch(/scoredOpportunities\.length === 0 \? \(opportunitiesLoaded === false \? null/);
    expect(s).toMatch(/bizLoadFailures\.includes\('businessMessages'\) && conversations\.length === 0 \? \(\s*<LoadNotice/);
    expect(s).toMatch(/offers\.length === 0 \? \(bizLoadFailures\.includes\('businessOffers'\) \? null/);
    expect(s).toMatch(/bizLoadFailures\.includes\('partnershipRequests'\) && \(\s*<LoadNotice/);
  });

  test('Memory vault + shared playlist: first failed load = Try Again, never the empty list', () => {
    expect(src('screens/MemoryVaultScreen.js')).toMatch(/if \(loadFailed && !everLoaded\) \{/);
    expect(src('screens/SharedPlaylistScreen.js')).toMatch(/ListEmptyComponent=\{loadFailed \? \(everLoaded \? null : <LoadErrorState/);
  });

  test('every notice part used by a screen has wording in all 11 languages', () => {
    const { ui } = (() => { try { return { ui: require('../i18n/ui/homeParts.js') }; } catch (e) { return { ui: null }; } })();
    const text = src('i18n/ui/homeParts.js');
    for (const part of ['friends', 'friendRequests', 'joinRequests', 'invitations', 'communityGatherings', 'businessOpportunities', 'businessMessages', 'businessOffers', 'partnershipRequests']) {
      expect((text.match(new RegExp(`[ ,{]${part}: "`, 'g')) || []).length).toBeGreaterThanOrEqual(11);
    }
    expect((text.match(/single: "/g) || []).length).toBe(11);
    expect(ui).not.toBeNull();
  });
});
