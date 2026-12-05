import { readFailure } from '../utils/loadParts';
import { writeWithOptionalColumns, isMissingColumnError } from '../utils/optionalProfileColumns';
import { relatedHobbyFor } from '../constants/hobbyRelations';
import { completedPlanFor } from '../utils/gatheringCompletion';
import { TRAVEL_SEARCH_MILES, boundedSearchMiles } from '../constants/searchRadius';
import { searchScope } from '../constants/categoryTree';
import { groupForTag } from '../constants/gatheringCategories';
import { formatApproxDistanceAway } from '../utils/formatDistance';
import { gatheringLocationProvenance } from '../utils/locationProvenance';
import { supabase } from './supabase';
import { readMyProfile } from './myProfile';
import { randomUUID } from 'expo-crypto';
import { createWithCreationRequest } from '../utils/creationRequest';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { getMyFriends } from './friends';
import { getMyCommunities } from './communities';
import { REASON_TEXT, becauseYouLikeReason, reasonText } from '../constants/recommendationReasonVocabulary';
import { SIGNAL_TIERS, tierVector, compareRanked } from '../constants/signalPriority';
import { isTrendingGathering } from '../constants/trending';
import { getUserLocation, requireUserLocation } from './userLocation';
import { isGatheringPast, isGatheringUpcoming } from '../utils/objectState';
import { attendeeTotal, attendingFigure, isGatheringFull } from '../utils/gatheringFullness';
import { cleanFeatures } from '../utils/gatheringPractical';
import { cleanAgeRange } from '../utils/suitedAges';
import { isValidCoordinate } from '../utils/planLogisticsActions';
import { resetExperienceFeedbackCache } from './experienceFeedback';
import { compareFamiliarity } from '../utils/hostFamiliarity';

function localArea(latitude, longitude) {
  const bucketLat = Math.round(latitude * 100) / 100;
  const bucketLng = Math.round(longitude * 100) / 100;
  return `${bucketLat},${bucketLng}`;
}

function wideArea(latitude, longitude) {
  const bucketLat = Math.round(latitude * 10) / 10;
  const bucketLng = Math.round(longitude * 10) / 10;
  return `${bucketLat},${bucketLng}`;
}

// Item 72 (CLAUDE.md): "Make invitations frictionless -- don't require
// everyone to download Nearby just to participate." Every existing share
// call site (GatheringConfirmationScreen, GatheringAttendingSection,
// InviteFriendsModal's own handleShareWithNonUser) used to share a bare
// `nearby://gathering/:id` deep link -- a custom URL scheme with no web
// fallback, so it silently does nothing for anyone without the app
// already installed. This is the one real URL all of them should share
// instead: a plain https link (docs/invite.html, backed by the public
// get_public_gathering_invite_preview RPC) that works for literally
// anyone -- view the plan with zero install, then "Open in Nearby" (if
// already installed) or "Get Nearby" for the full experience. Mirrors
// liveTracking.js's own identical `${GITHUB_PAGES_BASE}/track.html?...`
// pattern for the same reason ("the viewing link works for anyone").
const GITHUB_PAGES_BASE = 'https://allenklein94.github.io/Nearby';
export function gatheringInviteShareUrl(gatheringId) {
  return `${GITHUB_PAGES_BASE}/invite.html?g=${gatheringId}`;
}

const WIDE_TIER_MAX_MILES = 15;
// 'travel': only when a typed ask says the person is willing to travel (constants/distanceWillingness.js); bounded, never unlimited.
const TRAVEL_TIER_MAX_MILES = TRAVEL_SEARCH_MILES;
const tierMaxMiles = (tier) => boundedSearchMiles(tier === 'local' ? LOCAL_TIER_MAX_MILES : tier === 'travel' ? TRAVEL_TIER_MAX_MILES : WIDE_TIER_MAX_MILES);

// price_level/party_type: two real, optional, host-declared fields backing
// the new Price/People filters (CLAUDE.md "Category/filter taxonomy pass")
// -- both null by default, matching this schema's own "null means honestly
// unknown, never a guessed value" convention. Added here (the one shared
// select list every gathering-fetching function already reads from) so
// every caller starts returning them for free, no per-call-site change.
const SAFE_GATHERING_FIELDS = 'id, host_id, title, description, interest_tag, scheduled_at, area, wide_area, is_public, show_on_map, women_only, hosting_partner_id, recurrence_rule, energy_level, conversation_level, group_size_feel, beginner_friendly, timeline_steps, cover_photo_path, visibility, community_id, capacity, ask_local_businesses, price_level, party_type, show_group_insights, requires_approval, host_notifications, allow_attendee_invites, discoverable, equipment_provided, duration_minutes, genre, format, skill_level, effort_level, features, suited_age_min, suited_age_max, ticket_required, activity';

// ask_local_businesses only ever stores the host's real consent/intent at
// creation time -- it does NOT itself create a business_requests row. A
// real, previously-confirmed party-size bug (see CLAUDE.md, "Should the
// gathering-checkbox party-size bug be fixed?") existed because the old
// code fired create_business_request_for_gathering() synchronously right
// here, at creation, when zero real attendees exist yet -- party_size
// always computed as 1, and the RPC's own duplicate guard then
// permanently locked the gathering to that fabricated size. The real
// request is now created later, once real gathering state actually
// exists, from GatheringDetailScreen's own "Ready to see what's
// available?" banner (or the existing manual "Ask Local Businesses" link)
// -- see submitBusinessRequestForGathering() in businessFulfillment.js.
export async function createGathering({ title, description, interestTag, scheduledAt, isPublic = true, customLocation = null, showOnMap = true, womenOnly = false, recurrenceRule = null, visibility = 'everyone', communityId = null, capacity = null, askLocalBusinesses = false, priceLevel = null, partyType = null, showGroupInsights = true, requiresApproval = false, allowAttendeeInvites = true, hostNotifications = true, discoverable = true, equipmentProvided = null, ticketRequired = false, durationMinutes = null, genre = null, format = null, skillLevel = null, effortLevel = null, features = [], suitedAgeMin = null, suitedAgeMax = null, submissionId = null, locationSource = null, googlePlaceId = null, activity = null, cuisine = null, creationRequestId = null, hostingPartnerId = null }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const hostId = sessionData?.session?.user?.id;

  let lat, lng;

  if (customLocation) {
    lat = customLocation.latitude;
    lng = customLocation.longitude;
  } else {
    const location = await requireUserLocation('Location permission is needed to post a gathering.');
    lat = location.coords.latitude;
    lng = location.coords.longitude;
  }

  // 2026-11-27: cuisine (20270435) is sent only when there is one, and dropped once if the server predates the column, so
  // creating a gathering never fails on production before that migration is live.
  const row = {
      ...(cuisine ? { cuisine } : {}),
      host_id: hostId,
      title,
      description,
      interest_tag: interestTag,
      // Owner 2026-10-27: the pick it was started from; set once, never changed by a title edit (utils/gatheringActivity.js).
      activity: activity ?? null,
      area: localArea(lat, lng),
      wide_area: wideArea(lat, lng),
      precise_lat: lat,
      precise_lng: lng,
      // Owner 2026-10-22: how the point was reached + Google's place ID (both private, insert-only; utils/locationProvenance.js).
      ...gatheringLocationProvenance({ customLocation, locationSource, googlePlaceId }),
      scheduled_at: scheduledAt,
      is_public: isPublic,
      requires_approval: requiresApproval,
      show_on_map: showOnMap,
      women_only: womenOnly,
      recurrence_rule: recurrenceRule,
      recurring_series_id: recurrenceRule ? randomUUID() : null,
      visibility,
      // Link only exists only for Everyone visibility (also a DB CHECK).
      discoverable: visibility === 'everyone' ? discoverable !== false : true,
      community_id: visibility === 'community' ? communityId : null,
      capacity,
      ask_local_businesses: askLocalBusinesses,
      price_level: priceLevel,
      party_type: partyType,
      show_group_insights: showGroupInsights,
      allow_attendee_invites: allowAttendeeInvites,
      host_notifications: hostNotifications,
      equipment_provided: equipmentProvided ?? null,
      ticket_required: ticketRequired === true,
      features: cleanFeatures(features),
      suited_age_min: cleanAgeRange(suitedAgeMin, suitedAgeMax).min,
      suited_age_max: cleanAgeRange(suitedAgeMin, suitedAgeMax).max,
      duration_minutes: durationMinutes ?? null,
      genre: genre ?? null,
      format: format ?? null,
      skill_level: skillLevel ?? null,
      effort_level: effortLevel ?? null,
      // Flywheel gap 1: the typed ask this gathering was explicitly created from; the server keeps it only if it is the
      // host's own ask and never lets it change afterwards.
      ...(submissionId ? { submission_id: submissionId } : {}),
      // B1 (20270437): business-hosted only when Business Mode's "Host a Gathering" named its business; the server refuses
      // it unless the host acts for that business. Omitted = a personal gathering, whatever business the host manages.
      ...(hostingPartnerId ? { hosting_partner_id: hostingPartnerId } : {}),
  };
  // B3 (20270436): the draft's creation-request id makes a retry return the gathering already created (alreadyCreated).
  // Item 146: named columns, never `*` (precise_lat/lng are not client-readable; a bare select() is refused).
  return createWithCreationRequest({
    row,
    creationRequestId,
    insert: (r) => writeWithOptionalColumns((v) => supabase.from('gatherings').insert(v).select(SAFE_GATHERING_FIELDS).single(), r, GATHERING_CUISINE_COLUMNS),
    load: async (id) => {
      const g = await getGatheringById(id);
      if (!g) throw new Error('gathering_not_found');
      return g;
    },
  });
}

// A gathering's cuisine (20270435), read and written on its own so the shared select list never names a column production
// may not have yet: missing column = no cuisine (null), never an error the screen shows.
export const GATHERING_CUISINE_COLUMNS = Object.freeze(['cuisine']);
export async function getGatheringCuisine(gatheringId) {
  if (!gatheringId) return null;
  const { data, error } = await supabase.from('gatherings').select('cuisine').eq('id', gatheringId).maybeSingle();
  if (error) return null;
  return data?.cuisine ?? null;
}
// Can this server store a gathering's cuisine yet (20270435 live)? Asked once per session (owner 2026-11-28: never let the
// screen imply a cuisine was saved when it can't be). A missing column = no; a failed read (offline) = not offered this
// time and asked again next time; only a clean read = yes.
let cuisineSupport = null;
export function gatheringCuisineSupported() {
  if (!cuisineSupport) {
    cuisineSupport = Promise.resolve(supabase.from('gatherings').select('cuisine').limit(1)).then(({ error }) => {
      if (!error) return true;
      if (!isMissingColumnError(error, GATHERING_CUISINE_COLUMNS)) cuisineSupport = null;
      return false;
    }, () => { cuisineSupport = null; return false; });
  }
  return cuisineSupport;
}
export function resetGatheringCuisineSupportForTests() { cuisineSupport = null; }

// Adds each listed gathering's declared cuisine (one read by ids) when the server has the column; otherwise the rows come
// back unchanged (cuisine unknown, never guessed). Used by Discover's typed asks.
export async function attachGatheringCuisines(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const ids = list.map((g) => g?.id).filter(Boolean);
  if (!ids.length || !(await gatheringCuisineSupported())) return list;
  const { data, error } = await supabase.from('gatherings').select('id, cuisine').in('id', ids);
  if (error || !Array.isArray(data)) return list;
  const byId = new Map(data.map((r) => [r.id, r.cuisine ?? null]));
  return list.map((g) => (byId.has(g.id) ? { ...g, cuisine: byId.get(g.id) } : g));
}

export async function setGatheringCuisine(gatheringId, cuisine) {
  const { error, available } = await writeWithOptionalColumns(
    (values) => supabase.from('gatherings').update(values).eq('id', gatheringId),
    { cuisine: cuisine ?? null },
    GATHERING_CUISINE_COLUMNS,
  );
  if (error) throw error;
  return available;
}

const LOCAL_TIER_MAX_MILES = 1;

const NEARBY_GATHERING_SELECT = `${SAFE_GATHERING_FIELDS}, host:profiles!gatherings_host_id_fkey(display_name, photo_url), attendees:gathering_interest(status, user_id, created_at, profiles(display_name, photo_url))`;

// Shared by getNearbyGatherings() and searchGatherings() so the two entry
// points can never drift on who's allowed to see what — blocks, women-only,
// and the Create 2.0 discovery-scope funnel (friends/community/invite_only)
// are all real, privacy-relevant checks that must apply identically
// regardless of whether the caller arrived via plain browse or via search.
// Item 108 (CLAUDE.md, "don't make the app socially noisy"): exported so
// any OTHER ambient/browse-style surface (not just getNearbyGatherings/
// searchGatherings below) can gate on the exact same rule instead of
// re-deriving its own copy that could drift and silently leak a
// friends/community/invite_only gathering -- see homeDashboard.js's own
// friendsActivity fix, the first real case this was needed for.
export async function fetchGatheringVisibilityContext(userId) {
  const [blockedByMeRes, blockedMeRes, profileRes, myFriends, myCommunities] = await Promise.all([
    supabase.from('blocks').select('blocked_id').eq('blocker_id', userId),
    supabase.from('blocks').select('blocker_id').eq('blocked_id', userId),
    readMyProfile('interests, gender, basics'),
    getMyFriends(),
    getMyCommunities(),
  ]);

  const excludedHostIds = new Set([
    ...(blockedByMeRes.data ?? []).map((b) => b.blocked_id),
    ...(blockedMeRes.data ?? []).map((b) => b.blocker_id),
  ]);
  const myInterests = profileRes.data?.interests ?? [];
  const myGender = (profileRes.data?.gender || profileRes.data?.basics?.gender || '').toLowerCase();
  const isWoman = ['female', 'woman'].includes(myGender);
  const friendIds = new Set(myFriends.map((f) => f.id));
  const communityIds = new Set(myCommunities.map((c) => c.id));

  return { excludedHostIds, myInterests, isWoman, friendIds, communityIds };
}

// invite_only is always excluded here; a shared link or accepted invite
// still works via getGatheringById, matching how "private" (is_public=false)
// gatherings have always behaved.
export function applyGatheringVisibilityFilters(rows, context) {
  return rows
    .filter((gathering) => !context.excludedHostIds.has(gathering.host_id))
    .filter((gathering) => !gathering.women_only || context.isWoman)
    // Item 74: a Link-only gathering is reachable by its link but never listed anywhere.
    .filter((gathering) => gathering.discoverable !== false)
    .filter((gathering) => {
      switch (gathering.visibility) {
        case 'friends': return context.friendIds.has(gathering.host_id);
        case 'community': return gathering.community_id && context.communityIds.has(gathering.community_id);
        case 'invite_only': return false;
        default: return true;
      }
    });
}

async function enrichGatheringsWithDistanceAndSort(filtered, myLat, myLng, myInterests, tier) {
  const gatheringIds = filtered.map((g) => g.id);
  let distanceById = {};
  if (gatheringIds.length > 0) {
    const { data: distances, error: distError } = await supabase.rpc('get_gathering_distances', {
      my_lat: myLat,
      my_lng: myLng,
      gathering_ids: gatheringIds,
    });
    if (distError) {
      console.error('get_gathering_distances error', distError);
    } else {
      distanceById = Object.fromEntries((distances ?? []).map((d) => [d.id, d]));
    }
  }

  const maxMiles = tierMaxMiles(tier);
  const { counts: approvedCounts, trending: trendingById } = await getApprovedCountsAndTrending(gatheringIds);

  return filtered
    .map((gathering) => {
      const approvedAttendees = (gathering.attendees ?? [])
        .filter((a) => a.status === 'approved')
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      const dist = distanceById[gathering.id];
      const distanceMiles = dist?.distance_miles ?? null;
      return {
        ...gathering,
        matchesYourInterests: gathering.interest_tag ? myInterests.includes(gathering.interest_tag) : false,
        // A tag only RELATED to a declared hobby (hobbyRelations.js); never set for a declared tag.
        relatedHobby: gathering.interest_tag ? relatedHobbyFor(gathering.interest_tag, myInterests) : null,
        distanceLabel: distanceMiles !== null
          ? formatApproxDistanceAway(distanceMiles)
          : 'Nearby',
        distanceMiles,
        latitude: gathering.show_on_map ? (dist?.fuzzed_lat ?? null) : null,
        longitude: gathering.show_on_map ? (dist?.fuzzed_lng ?? null) : null,
        approvedAttendees,
        approvedCount: approvedCounts[gathering.id] ?? null,
        isTrending: trendingById[gathering.id] === true,
      };
    })
    .filter((gathering) => gathering.is_public || gathering.distanceMiles === null || gathering.distanceMiles <= maxMiles)
    .sort((a, b) => (a.distanceMiles ?? 999) - (b.distanceMiles ?? 999));
}

// Bounded at the SQL level, not a full-table download — see
// 20260809_bounded_nearby_gatherings.sql. is_public gatherings are
// deliberately visible regardless of distance (commit dd576983: lower
// commitment, no approval needed, wide visibility is the intended design —
// still enforced below by enrichGatheringsWithDistanceAndSort()'s own
// `gathering.is_public || gathering.distanceMiles <= maxMiles` filter), so
// this can't be a plain radius query; get_bounded_nearby_gathering_ids()
// replicates that exact rule server-side (public rows pass regardless of
// distance, private/host-approval rows are geographically bounded) and caps
// everything with a hard row-count LIMIT ordered by soonest-upcoming, so
// the candidate-id fetch can never grow unbounded with the table. The
// second query below then only ever selects full row data (with joins) for
// those bounded candidate ids, not the entire table.
// Device test 2026-11-27: the same read, reporting a failure instead of an empty list, so Discover can show Try Again
// rather than "nothing nearby" (the UX audit's sibling-read pattern; getNearbyGatherings keeps its [] contract).
export async function getNearbyGatheringsResult(tier = 'local') {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const location = await getUserLocation();
  if (!location) return { data: [], error: null };
  const myLat = location.coords.latitude;
  const myLng = location.coords.longitude;

  const context = await fetchGatheringVisibilityContext(userId);
  const maxMiles = tierMaxMiles(tier);

  const { data: candidateRows, error: candidateError } = await supabase.rpc('get_bounded_nearby_gathering_ids', {
    my_lat: myLat,
    my_lng: myLng,
    max_miles: maxMiles,
  });
  if (candidateError) {
    console.error('get_bounded_nearby_gathering_ids error', candidateError);
    return { data: [], error: candidateError };
  }
  const candidateIds = (candidateRows ?? []).map((r) => r.id);
  if (candidateIds.length === 0) return { data: [], error: null };

  const { data, error } = await supabase
    .from('gatherings')
    .select(NEARBY_GATHERING_SELECT)
    .in('id', candidateIds)
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.error('getNearbyGatherings error', error);
    return { data: [], error };
  }

  const filtered = applyGatheringVisibilityFilters(data ?? [], context);
  return { data: enrichGatheringsWithDistanceAndSort(filtered, myLat, myLng, context.myInterests, tier), error: null };
}

export async function getNearbyGatherings(tier = 'local') {
  return (await getNearbyGatheringsResult(tier)).data;
}

// Real, indexed, server-side search — used by DiscoverHubScreen's search box
// instead of downloading every future gathering and filtering it client-side
// with a plain .includes() substring check. The ILIKE queries below are
// backed by the trigram GIN indexes added in
// 20260809_indexed_text_search.sql. Reuses the exact same
// applyGatheringVisibilityFilters() pipeline as getNearbyGatherings() so a
// search can never surface a gathering plain browse would have excluded
// (a blocked host, a friends/community-only gathering the caller doesn't
// qualify for, an invite_only gathering).
export async function searchGatherings(queryText, tier = 'wide') {
  const term = (queryText ?? '').trim();
  if (!term) return [];
  // Escape ILIKE's own wildcard characters so a literal % or _ typed by the
  // user is matched literally, not treated as a wildcard.
  const escaped = term.replace(/[%_]/g, '\\$&');

  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const location = await getUserLocation();
  if (!location) return [];
  const myLat = location.coords.latitude;
  const myLng = location.coords.longitude;

  const context = await fetchGatheringVisibilityContext(userId);

  const baseQuery = () => supabase
    .from('gatherings')
    .select(NEARBY_GATHERING_SELECT)
    .neq('host_id', userId)
    .gt('scheduled_at', new Date().toISOString());

  // Three separate ILIKE queries merged client-side, rather than one
  // .or(...) string built from user input — PostgREST's .or() filter
  // syntax gives comma/parenthesis special meaning, and building that
  // string out of raw search text is an unnecessary parsing/injection
  // surface to introduce for what a plain .ilike() call already does
  // safely per-column.
  //
  // Taxonomy audit reply (CLAUDE.md, "Categories are actually a major
  // strategic issue," P1 item 15): this search used to only ever match
  // title/description, completely blind to interest_tag -- a gathering
  // tagged 'Yoga' titled "Morning Stretch Session" was invisible to
  // someone searching "yoga." Adding a third ILIKE query on interest_tag
  // itself (same real single-canonical-taxonomy field every other engine
  // already reads, gatheringCategories.js's own CATEGORY_GROUPS) closes
  // that gap with no new matching logic to maintain -- a real tag value
  // is itself a real, searchable English phrase.
  // Synonyms (items 31/32): "cafe" also finds gatherings tagged Coffee, "gym" Gyms/Fitness. Exact canonical tags only.
  // Item 76: broad or narrow through the category tree -- a group name ("Food & Drink") searches every tag in it, a tag or
  // synonym just that tag; a cuisine ("italian") adds no tag here (only businesses declare a cuisine), so it stays literal.
  const synonymTags = searchScope(term).tags;
  const [titleRes, descriptionRes, tagRes, ...synonymRes] = await Promise.all([
    baseQuery().ilike('title', `%${escaped}%`),
    baseQuery().ilike('description', `%${escaped}%`),
    baseQuery().ilike('interest_tag', `%${escaped}%`),
    ...(synonymTags.length ? [baseQuery().in('interest_tag', synonymTags)] : []),
  ]);
  if (titleRes.error) console.error('searchGatherings title error', titleRes.error);
  if (descriptionRes.error) console.error('searchGatherings description error', descriptionRes.error);
  if (tagRes.error) console.error('searchGatherings interest_tag error', tagRes.error);

  const byId = new Map();
  for (const row of [...(titleRes.data ?? []), ...(descriptionRes.data ?? []), ...(tagRes.data ?? []), ...synonymRes.flatMap((r) => r.data ?? [])]) byId.set(row.id, row);

  const filtered = applyGatheringVisibilityFilters([...byId.values()], context);
  return enrichGatheringsWithDistanceAndSort(filtered, myLat, myLng, context.myInterests, tier);
}


export async function getMyGatherings() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data: blockedByMe } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', userId);
  const { data: blockedMe } = await supabase
    .from('blocks')
    .select('blocker_id')
    .eq('blocked_id', userId);

  const excludedUserIds = new Set([
    ...(blockedByMe ?? []).map((b) => b.blocked_id),
    ...(blockedMe ?? []).map((b) => b.blocker_id),
  ]);

  const { data, error } = await supabase
    .from('gatherings')
    .select('id, title, description, interest_tag, scheduled_at, duration_minutes, show_on_map, hosting_partner_id, energy_level, conversation_level, group_size_feel, beginner_friendly, skill_level, effort_level, timeline_steps, cover_photo_path, interested:gathering_interest(id, user_id, status, profiles(display_name, photo_url))')
    .eq('host_id', userId)
    .order('scheduled_at', { ascending: true });

  if (error) {
    console.error('getMyGatherings error', error);
    return { upcoming: [], past: [] };
  }

  const all = (data ?? []).map((gathering) => ({
    ...gathering,
    interested: (gathering.interested ?? []).filter((i) => !excludedUserIds.has(i.user_id)),
  }));

  const now = new Date();
  const upcoming = all.filter((g) => isGatheringUpcoming(g, now)).sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
  const past = all.filter((g) => isGatheringPast(g, now)).sort((a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at));

  const upcomingWithCoords = await attachFuzzedCoordinates(upcoming);

  return { upcoming: upcomingWithCoords, past };
}

async function attachApprovedAttendees(gatheringList) {
  if (gatheringList.length === 0) return gatheringList;

  const { data, error } = await supabase
    .from('gathering_interest')
    .select('gathering_id, user_id, status')
    .in('gathering_id', gatheringList.map((g) => g.id))
    .eq('status', 'approved');

  if (error) {
    console.error('attachApprovedAttendees error', error);
    return gatheringList;
  }

  const byGathering = {};
  for (const row of data ?? []) {
    if (!byGathering[row.gathering_id]) byGathering[row.gathering_id] = [];
    byGathering[row.gathering_id].push(row);
  }

  const { counts: approvedCounts, trending: trendingById } = await getApprovedCountsAndTrending(gatheringList.map((g) => g.id));
  return gatheringList.map((g) => ({ ...g, approvedAttendees: byGathering[g.id] ?? [], approvedCount: approvedCounts[g.id] ?? null, isTrending: trendingById[g.id] === true }));
}

// "Interested" (I might go): private, non-committal, separate from attendance (gathering_interest). It never counts
// toward capacity or shows in attendee lists; joining supersedes it server-side (see 20270115_gathering_interested.sql).
export async function setGatheringInterested(gatheringId, interested) {
  const { data, error } = await supabase.rpc('set_gathering_interested', { gathering_id_param: gatheringId, interested_param: interested });
  if (error) throw error;
  return { interested: !!data?.interested, alreadyJoined: !!data?.already_joined };
}

// Item 143: the viewer's own waitlist promotion for this gathering ({ promoted_at, seen_at }), recorded by the server when
// their attendance went waitlisted -> approved (migration 20270319); null when there is none or the read fails.
export async function getMyWaitlistPromotion(gatheringId) {
  const { data, error } = await supabase.rpc('get_my_waitlist_promotion', { gathering_id_param: gatheringId });
  if (error) return null;
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

// Item 143: stamps that promotion seen, so the moment shows once per gathering (a failure only means it may show again).
export async function markMyWaitlistPromotionSeen(gatheringId) {
  const { error } = await supabase.rpc('mark_my_waitlist_promotion_seen', { gathering_id_param: gatheringId });
  return !error;
}

export async function isGatheringInterested(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return false;
  const { data } = await supabase
    .from('gathering_interested')
    .select('gathering_id')
    .eq('gathering_id', gatheringId)
    .eq('user_id', userId)
    .maybeSingle();
  return !!data;
}

// Anonymous-demand disclosure + opt-in (profiles.share_interest_in_demand / interested_demand_disclosure_ack_at). Idea 356:
// sharing is OFF unless the person turned it on; a missing value is OFF.
export async function getInterestedDemandPrefs() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return { share: false, acknowledged: true };
  const { data } = await readMyProfile('share_interest_in_demand, interested_demand_disclosure_ack_at');
  return { share: data?.share_interest_in_demand === true, acknowledged: !!data?.interested_demand_disclosure_ack_at };
}

export async function acknowledgeInterestedDisclosure() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return;
  await supabase.from('profiles').update({ interested_demand_disclosure_ack_at: new Date().toISOString() }).eq('id', userId);
}

// Host-only count, no identities.
export async function getGatheringInterestedCount(gatheringId) {
  const { data, error } = await supabase.rpc('get_gathering_interested_count', { gathering_id_param: gatheringId });
  if (error) return null;
  return data ?? 0;
}

// The ids the caller marked Interested (their own rows only, RLS). null on failure: unknown is never "none".
export async function getMyInterestedGatheringIds() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return null;
  const { data, error } = await supabase.from('gathering_interested').select('gathering_id').eq('user_id', userId);
  if (error) return null;
  return new Set((data ?? []).map((r) => r.gathering_id));
}

// Upcoming gatherings the caller marked Interested and has not (yet) joined.
export async function getMyInterestedGatherings(opts = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return [];
  const { data, error } = await supabase
    .from('gathering_interested')
    .select('created_at, gatherings(id, title, description, interest_tag, scheduled_at, duration_minutes, show_on_map, host_id, hosting_partner_id)')
    .eq('user_id', userId);
  if (error) return readFailure(error, 'getMyInterestedGatherings', opts);
  const now = new Date();
  return (data ?? [])
    .map((row) => row.gatherings)
    .filter((g) => g && isGatheringUpcoming(g, now))
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
}

export async function getMyAttendingGatherings() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data, error } = await supabase
    .from('gathering_interest')
    .select('id, status, gatherings(id, title, description, interest_tag, scheduled_at, duration_minutes, show_on_map, host_id, hosting_partner_id, energy_level, conversation_level, group_size_feel, beginner_friendly, skill_level, effort_level, timeline_steps, cover_photo_path, host:profiles!gatherings_host_id_fkey(display_name, photo_url))')
    .eq('user_id', userId)
    .eq('status', 'approved')
    .order('id', { ascending: false });

  if (error) {
    console.error('getMyAttendingGatherings error', error);
    return { upcoming: [], past: [] };
  }

  const now = new Date();
  const all = (data ?? []).filter((row) => row.gatherings).map((row) => row.gatherings);

  const upcoming = all
    .filter((g) => isGatheringUpcoming(g, now))
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));

  const past = all
    .filter((g) => isGatheringPast(g, now))
    .sort((a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at));

  const upcomingWithCoords = await attachFuzzedCoordinates(upcoming);
  const upcomingWithAttendees = await attachApprovedAttendees(upcomingWithCoords);

  return { upcoming: upcomingWithAttendees, past };
}

async function attachFuzzedCoordinates(gatheringList) {
  if (gatheringList.length === 0) return gatheringList;

  const location = await getUserLocation();
  if (!location) return gatheringList.map((g) => ({ ...g, latitude: null, longitude: null }));

  const { data: distances, error } = await supabase.rpc('get_gathering_distances', {
    my_lat: location.coords.latitude,
    my_lng: location.coords.longitude,
    gathering_ids: gatheringList.map((g) => g.id),
  });

  if (error) {
    console.error('attachFuzzedCoordinates error', error);
    return gatheringList.map((g) => ({ ...g, latitude: null, longitude: null }));
  }

  const distanceById = Object.fromEntries((distances ?? []).map((d) => [d.id, d]));

  return gatheringList.map((g) => ({
    ...g,
    latitude: g.show_on_map !== false ? (distanceById[g.id]?.fuzzed_lat ?? null) : null,
    longitude: g.show_on_map !== false ? (distanceById[g.id]?.fuzzed_lng ?? null) : null,
  }));
}

export async function getFellowAttendees(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data: blockedByMe } = await supabase
    .from('blocks')
    .select('blocked_id')
    .eq('blocker_id', userId);
  const { data: blockedMe } = await supabase
    .from('blocks')
    .select('blocker_id')
    .eq('blocked_id', userId);

  const excludedUserIds = new Set([
    userId,
    ...(blockedByMe ?? []).map((b) => b.blocked_id),
    ...(blockedMe ?? []).map((b) => b.blocker_id),
  ]);

  const { data, error } = await supabase
    .from('gathering_interest')
    .select('user_id, profiles(id, display_name, photo_url)')
    .eq('gathering_id', gatheringId)
    .eq('status', 'approved');

  if (error) {
    console.error('getFellowAttendees error', error);
    return [];
  }

  return (data ?? []).filter((row) => row.profiles && !excludedUserIds.has(row.user_id));
}

// Capacity-aware join, replacing the old client-side branching (public
// vs. host-approval) — join_gathering() now decides approved/pending/
// waitlisted server-side, atomically, under a row lock (see CLAUDE.md's
// "Outstanding: Capacity / Waitlist" section). All the safety checks that
// used to happen here client-side (self-join, blocks) now live inside the
// RPC too, since it needs to hold the lock across all of them anyway.
export async function expressInterest(gatheringId) {
  const { data, error } = await supabase.rpc('join_gathering', { gathering_id_param: gatheringId });
  if (error) throw error;
  return { status: data.status, matchId: data.match_id, autoApproved: data.status === 'approved' };
}

// Host-only read of one gathering's join requests + attendees (same
// gathering_interest rows the Gatherings hosting list reads, minus blocked users).
// opts.strict: a failed read (incl. either blocks read, which would otherwise let a blocked person into the list) throws.
export async function getGatheringRequestsForHost(gatheringId, opts = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;
  const [{ data: blockedByMe, error: blockErrA }, { data: blockedMe, error: blockErrB }] = await Promise.all([
    supabase.from('blocks').select('blocked_id').eq('blocker_id', userId),
    supabase.from('blocks').select('blocker_id').eq('blocked_id', userId),
  ]);
  if (opts.strict && (blockErrA || blockErrB)) readFailure(blockErrA || blockErrB, 'getGatheringRequestsForHost blocks', opts);
  const excluded = new Set([
    ...(blockedByMe ?? []).map((b) => b.blocked_id),
    ...(blockedMe ?? []).map((b) => b.blocker_id),
  ]);
  const { data, error } = await supabase
    .from('gathering_interest')
    .select('id, user_id, status, profiles(display_name)')
    .eq('gathering_id', gatheringId);
  if (error) return readFailure(error, 'getGatheringRequestsForHost', opts);
  return (data ?? []).filter((i) => !excluded.has(i.user_id));
}

// Host declines a pending/waitlisted request or removes an attendee (host-only RPC; promotes the waitlist if a spot frees).
export async function hostRemoveAttendee(interestId) {
  const { data, error } = await supabase.rpc('host_remove_gathering_attendee', { interest_id_param: interestId });
  if (error) throw error;
  return data;
}

// Return shape changed from a bare match-id uuid to { status, match_id } —
// approving a pending request can now honestly result in 'waitlisted'
// (the gathering filled up between the request and the host's review),
// not just 'approved'. Callers should check `status` before assuming success.
export async function approveInterest(interestId) {
  const { data, error } = await supabase.rpc('approve_gathering_interest', { interest_id: interestId });
  if (error) throw error;
  return data;
}

// New: previously there was no way for anyone to leave a gathering once
// approved/pending/waitlisted anywhere in this app. If capacity is set and
// the caller was 'approved', the earliest waitlisted person is
// automatically promoted (server-side, see leave_gathering()'s own
// locking). Only allowed before the gathering happens.
export async function leaveGathering(gatheringId) {
  const { data, error } = await supabase.rpc('leave_gathering', { gathering_id_param: gatheringId });
  if (error) throw error;
  return data;
}

export async function submitGatheringFeedback(gatheringId, { feltWelcoming = null, wouldAttendAgain = null, satisfactionRating = null, greatBecause = null } = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  const { error } = await supabase
    .from('gathering_feedback')
    .upsert({
      gathering_id: gatheringId,
      reviewer_id: myId,
      felt_welcoming: feltWelcoming,
      would_attend_again: wouldAttendAgain,
      satisfaction_rating: satisfactionRating,
      great_because: greatBecause,
    });
  if (error) throw error;
  if (satisfactionRating) resetExperienceFeedbackCache(); // item 35: the new word ranks the next recommendations
}

export async function getMostRecentUnratedGathering() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return null;

  const now = new Date();
  const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);

  const { data: attended } = await supabase
    .from('gathering_interest')
    .select('gatherings!inner(id, title, scheduled_at, duration_minutes, interest_tag, hosting_partner_id)')
    .eq('user_id', myId)
    .eq('status', 'approved')
    .lt('gatherings.scheduled_at', now.toISOString())
    .gt('gatherings.scheduled_at', threeDaysAgo.toISOString())
    .order('gatherings(scheduled_at)', { ascending: false })
    .limit(5);

  if (!attended || attended.length === 0) return null;

  const { data: existingFeedback } = await supabase
    .from('gathering_feedback')
    .select('gathering_id')
    .eq('reviewer_id', myId)
    .in('gathering_id', attended.map((a) => a.gatherings.id));

  const ratedIds = new Set((existingFeedback ?? []).map((f) => f.gathering_id));
  // Item 34: only a gathering that is really over (utils/gatheringCompletion.js), never one still going.
  const unrated = attended.map((a) => a.gatherings).find((g) => !ratedIds.has(g.id) && completedPlanFor(g, now));

  return unrated ?? null;
}

export async function hasSubmittedFeedback(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  const { data } = await supabase
    .from('gathering_feedback')
    .select('id')
    .eq('gathering_id', gatheringId)
    .eq('reviewer_id', myId)
    .maybeSingle();

  return !!data;
}

export async function getHostStats(hostId) {
  const { data, error } = await supabase.rpc('get_host_stats', { host_id_param: hostId });
  if (error) {
    console.error('getHostStats error', error);
    return null;
  }
  return data?.[0] ?? null;
}

export async function getUpcomingReminders() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  // Same-day nudge window (~12h), not a general "upcoming plans" list —
  // Home's "Your Plans" section already owns the full, un-time-boxed view
  // of every upcoming commitment. This is Activity's own narrower job:
  // "what needs my attention right now," not a second calendar.
  const now = new Date();
  const in12h = new Date(now.getTime() + 12 * 60 * 60 * 1000);

  const { data: attending } = await supabase
    .from('gathering_interest')
    .select('gatherings!inner(id, title, scheduled_at, host_id, profiles!gatherings_host_id_fkey(display_name))')
    .eq('user_id', myId)
    .eq('status', 'approved')
    .gte('gatherings.scheduled_at', now.toISOString())
    .lte('gatherings.scheduled_at', in12h.toISOString());

  const { data: hosting } = await supabase
    .from('gatherings')
    .select('id, title, scheduled_at')
    .eq('host_id', myId)
    .gte('scheduled_at', now.toISOString())
    .lte('scheduled_at', in12h.toISOString());

  const attendingItems = (attending ?? []).map((a) => ({
    id: a.gatherings.id,
    title: a.gatherings.title,
    scheduledAt: a.gatherings.scheduled_at,
    role: `Hosted by ${a.gatherings.profiles?.display_name ?? 'someone'}`,
    isHost: false,
    hostName: a.gatherings.profiles?.display_name ?? null,
  }));
  const hostingItems = (hosting ?? []).map((g) => ({
    id: g.id,
    title: g.title,
    scheduledAt: g.scheduled_at,
    role: "You're hosting",
    isHost: true,
    hostName: null,
  }));

  return [...attendingItems, ...hostingItems].sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
}

export async function getAllPendingRequests(opts = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data, error } = await supabase
    .from('gathering_interest')
    .select('id, gathering_id, created_at, gatherings!inner(title, host_id), profiles(id, display_name, photo_url)')
    .eq('status', 'pending')
    .eq('gatherings.host_id', myId)
    .order('created_at', { ascending: false });

  if (error) return readFailure(error, 'getAllPendingRequests', opts);
  return data ?? [];
}

// Host changes the maximum attendees (null = no limit). Raising or removing the limit seats the waitlist server-side;
// lowering below the people already attending is refused with a clear message.
export async function setGatheringCapacity(gatheringId, capacity) {
  const { data, error } = await supabase.rpc('set_gathering_capacity', { gathering_id_param: gatheringId, capacity_param: capacity });
  if (error) throw new Error(error.message);
  return data;
}

export async function updateGathering(gatheringId, { title, description, scheduledAt, energyLevel, conversationLevel, groupSizeFeel, beginnerFriendly, timelineSteps, showGroupInsights, requiresApproval, askLocalBusinesses, hostNotifications, allowAttendeeInvites, discoverable, equipmentProvided, ticketRequired, durationMinutes, genre, format, skillLevel, effortLevel, features, suitedAgeMin, suitedAgeMax }) {
  const { error } = await supabase
    .from('gatherings')
    .update({
      ...(discoverable === undefined ? {} : { discoverable }),
      ...(requiresApproval === undefined ? {} : { requires_approval: requiresApproval }),
      ...(askLocalBusinesses === undefined ? {} : { ask_local_businesses: askLocalBusinesses }),
      ...(hostNotifications === undefined ? {} : { host_notifications: hostNotifications }),
      ...(allowAttendeeInvites === undefined ? {} : { allow_attendee_invites: allowAttendeeInvites }),
      ...(equipmentProvided === undefined ? {} : { equipment_provided: equipmentProvided }),
      ...(ticketRequired === undefined ? {} : { ticket_required: ticketRequired === true }),
      ...(features === undefined ? {} : { features: cleanFeatures(features) }),
      ...(suitedAgeMin === undefined && suitedAgeMax === undefined ? {} : { suited_age_min: cleanAgeRange(suitedAgeMin, suitedAgeMax).min, suited_age_max: cleanAgeRange(suitedAgeMin, suitedAgeMax).max }),
      ...(durationMinutes === undefined ? {} : { duration_minutes: durationMinutes }),
      ...(genre === undefined ? {} : { genre }),
      ...(format === undefined ? {} : { format }),
      ...(skillLevel === undefined ? {} : { skill_level: skillLevel }),
      ...(effortLevel === undefined ? {} : { effort_level: effortLevel }),
      title,
      description,
      scheduled_at: scheduledAt,
      energy_level: energyLevel,
      conversation_level: conversationLevel,
      group_size_feel: groupSizeFeel,
      ...(beginnerFriendly === undefined ? {} : { beginner_friendly: beginnerFriendly }),
      timeline_steps: timelineSteps,
      show_group_insights: showGroupInsights,
    })
    .eq('id', gatheringId);

  if (error) throw error;
}

// Item 64 follow-up: fill in a MISSING category (5 of 25 gatherings predate the required category). Only ever sets it when
// it is currently NULL (an atomic `is null` guard), never changes an existing one: a change would silently rewrite the
// gathering's Interested demand, the business request already routed by category, and the reasons people were shown.
// Returns true when it set one, false when there was nothing to fill (already tagged, or not the host).
export async function setGatheringCategoryIfMissing(gatheringId, interestTag) {
  if (!groupForTag(interestTag)) throw new Error('Pick a real category.');
  const { data, error } = await supabase
    .from('gatherings')
    .update({ interest_tag: interestTag })
    .eq('id', gatheringId)
    .is('interest_tag', null)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64ToUint8Array(base64) {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = BASE64_CHARS.indexOf(clean[i]);
    if (c === -1) continue;
    buffer = (buffer << 6) | c;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

export async function pickGatheringCoverPhoto() {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error('Photo library access is needed to choose a cover photo.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsEditing: true,
    aspect: [16, 9],
    quality: 0.8,
  });

  if (result.canceled) return null;
  return result.assets[0];
}

export async function uploadGatheringCoverPhoto(gatheringId, asset) {
  const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });

  if (!base64 || base64.length === 0) {
    throw new Error('Could not read the selected photo. Please try a different one.');
  }

  const bytes = base64ToUint8Array(base64);
  const path = `${gatheringId}/cover-${Date.now()}.jpg`;

  const { error: uploadError } = await supabase.storage
    .from('gathering-photos')
    .upload(path, bytes, { contentType: 'image/jpeg' });

  if (uploadError) throw uploadError;

  await supabase.from('gatherings').update({ cover_photo_path: path }).eq('id', gatheringId);

  return path;
}

export async function getSignedGatheringPhotoUrl(path) {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from('gathering-photos')
    .createSignedUrl(path, 3600);
  if (error) return null;
  return data.signedUrl;
}

export async function getGatheringQuestions(gatheringId) {
  const { data, error } = await supabase
    .from('gathering_questions')
    .select('id, question_body, answer_body, answered_at, created_at, asker_id, asker:profiles!gathering_questions_asker_id_fkey(display_name)')
    .eq('gathering_id', gatheringId)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('getGatheringQuestions error', error);
    return [];
  }
  return data ?? [];
}

export async function askGatheringQuestion(gatheringId, questionBody) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data: gathering } = await supabase
    .from('gatherings')
    .select('host_id')
    .eq('id', gatheringId)
    .single();

  const { data: blockedByMe } = await supabase
    .from('blocks')
    .select('id')
    .eq('blocker_id', userId)
    .eq('blocked_id', gathering?.host_id)
    .maybeSingle();

  const { data: blockedMe } = await supabase
    .from('blocks')
    .select('id')
    .eq('blocker_id', gathering?.host_id)
    .eq('blocked_id', userId)
    .maybeSingle();

  if (blockedByMe || blockedMe) {
    throw new Error("You can't ask a question on this gathering.");
  }

  const { error } = await supabase
    .from('gathering_questions')
    .insert({ gathering_id: gatheringId, asker_id: userId, question_body: questionBody });

  if (error) throw error;
}

export async function answerGatheringQuestion(questionId, answerBody) {
  const { error } = await supabase
    .from('gathering_questions')
    .update({ answer_body: answerBody, answered_at: new Date().toISOString() })
    .eq('id', questionId);

  if (error) throw error;
}

export async function setGatheringIntent(gatheringId, intent) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { error } = await supabase
    .from('gathering_intents')
    .upsert({ gathering_id: gatheringId, user_id: userId, intent }, { onConflict: 'gathering_id,user_id' });

  if (error) throw error;
}

export async function getMyGatheringIntent(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data } = await supabase
    .from('gathering_intents')
    .select('intent')
    .eq('gathering_id', gatheringId)
    .eq('user_id', userId)
    .maybeSingle();

  return data?.intent ?? null;
}

export async function getGatheringById(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data, error } = await supabase
    .from('gatherings')
    .select(`${SAFE_GATHERING_FIELDS}, host:profiles!gatherings_host_id_fkey(id, display_name, photo_url), attendees:gathering_interest(status, user_id, created_at, on_my_way_at, checked_in_at, profiles(id, display_name, photo_url, interests)), community:communities(id, name, is_public)`)
    .eq('id', gatheringId)
    .single();

  if (error) {
    console.error('getGatheringById error', error);
    return null;
  }
  // 2026-11-27: the cuisine (20270435) on its own read, so a server without the column reads as none.
  data.cuisine = await getGatheringCuisine(gatheringId);

  const { data: myProfile } = userId
    ? await readMyProfile('interests')
    : { data: null };
  const myInterests = myProfile?.interests ?? [];

  const approvedAttendees = (data.attendees ?? [])
    .filter((a) => a.status === 'approved')
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  const myInterest = (data.attendees ?? []).find((a) => a.user_id === userId) ?? null;
  const isHost = data.host_id === userId;
  const approvedCounts = await getApprovedCounts([gatheringId]);
  const approvedCount = approvedCounts[gatheringId] ?? null;
  const isFull = isGatheringFull(data, approvedCount ?? approvedAttendees.length);
  // Only accurate for the host or the caller's own row — RLS only
  // surfaces other people's non-approved rows to the host (see
  // "Users see own interest or gatherings they host" on gathering_interest),
  // so a non-host, non-waitlisted viewer's `attendees` array has no other
  // waitlisted rows to count here. Not shown to non-host viewers for that
  // reason (see GatheringDetailScreen).
  const waitlistCount = (data.attendees ?? []).filter((a) => a.status === 'waitlisted').length;

  // Create 2.0's invite_only visibility: RLS deliberately doesn't block a
  // direct fetch-by-id (matches how "private" is_public=false gatherings
  // have always worked — see the migration's own comment), so the Join CTA
  // itself is the real gate here, client-side, same enforcement posture as
  // everywhere else in this schema. A real accepted social_invites row (or
  // being the host) is required; nothing else grants access.
  let hasInviteOnlyAccess = true;
  if (data.visibility === 'invite_only' && !isHost) {
    hasInviteOnlyAccess = false;
    if (userId) {
      const { data: acceptedInvite } = await supabase
        .from('social_invites')
        .select('id')
        .eq('invite_type', 'gathering')
        .eq('target_id', gatheringId)
        .eq('invitee_id', userId)
        .eq('status', 'accepted')
        .maybeSingle();
      hasInviteOnlyAccess = !!acceptedInvite;
    }
  }

  let distanceLabel = null;
  let distanceMiles = null;
  let latitude = null;
  let longitude = null;
  {
    const location = await getUserLocation({ ask: false });
    if (location) {
      const { data: distances } = await supabase.rpc('get_gathering_distances', {
        my_lat: location.coords.latitude,
        my_lng: location.coords.longitude,
        gathering_ids: [gatheringId],
      });
      distanceMiles = distances?.[0]?.distance_miles ?? null;
      distanceLabel = distanceMiles !== null
        ? formatApproxDistanceAway(distanceMiles)
        : null;
      // Same fuzzed coordinates the map view already uses (never the
      // real precise_lat/lng) — good enough for a local weather lookup,
      // which doesn't need house-level precision.
      latitude = distances?.[0]?.fuzzed_lat ?? null;
      longitude = distances?.[0]?.fuzzed_lng ?? null;
    }
  }

  const myInterested = !isHost && !myInterest ? await isGatheringInterested(gatheringId) : false;
  const interestedCount = isHost ? await getGatheringInterestedCount(gatheringId) : null;

  return {
    ...data,
    approvedAttendees,
    approvedCount,
    myInterested,
    interestedCount,
    myStatus: myInterest?.status ?? null,
    myAttendee: myInterest,
    isHost,
    isFull,
    waitlistCount,
    hasInviteOnlyAccess,
    matchesYourInterests: data.interest_tag ? myInterests.includes(data.interest_tag) : false,
    distanceLabel,
    distanceMiles,
    latitude,
    longitude,
    myInterests,
  };
}

// Honest, derivable "first timer" signal: someone who has no other
// *past* approved gathering anywhere — not a fabricated stat. Read through
// member-only / aggregate server functions (20270172), not gathering_interest.
export async function getFirstTimerAttendeeIds(gatheringId, attendeeUserIds) {
  if (!attendeeUserIds || attendeeUserIds.length === 0) return [];
  // Member-only server function (host / approved attendee): other people's past attendance is no longer readable
  // through gathering_interest for a non-member (item 75), so this asks the server.
  const { data, error } = await supabase.rpc('get_gathering_first_timer_ids', { gathering_id_param: gatheringId });
  if (error) {
    console.error('getFirstTimerAttendeeIds error', error);
    return [];
  }
  const firstTimers = new Set((data ?? []).map((r) => r.user_id));
  return attendeeUserIds.filter((id) => firstTimers.has(id));
}

// Aggregate for any signed-in viewer: how many approved attendees have no earlier attendance. No identities.
export async function getGatheringFirstTimerCount(gatheringId) {
  const { data, error } = await supabase.rpc('get_gathering_first_timer_count', { gathering_id_param: gatheringId });
  if (error) {
    console.error('getGatheringFirstTimerCount error', error);
    return 0;
  }
  return typeof data === 'number' ? data : 0;
}

// Shared by the Home screen's single "best pick" and the gathering
// detail screen's "Why this fits you" section — real signals only
// (attendance, distance, interest match, real flags), never an
// invented percentage or preference claim.
// Unified ranking (constants/signalPriority.js): every signal is also a named part with its tier, and `rankVector` orders
// candidates by the one ladder (friends 3 > room to join 4 > today 5 > declared interest 6 > attendance 9 > distance 10).
// `score` keeps its old meaning (the 0-22 sum Discover's hero/standard thresholds and Best Pick's "clears 5" eligibility read);
// "has room" is rank-only so those thresholds are unchanged.
export const GATHERING_FIT_TIER = {
  friends_attending: SIGNAL_TIERS.planFriend,
  has_room: SIGNAL_TIERS.availability,
  today: SIGNAL_TIERS.time,
  interest_match: SIGNAL_TIERS.interest,
  attendance: SIGNAL_TIERS.popularity,
  close_distance: SIGNAL_TIERS.discovery,
  first_timers: SIGNAL_TIERS.discovery,
};
// Idea 42: the old attendance cap (min(count, 10)), now given whole only when the server says Trending.
export const POPULARITY_POINTS = 10;
const HAS_ROOM_POINTS = 4; // rank-only; the same availability credit typed search gives a gathering with room

export function getGatheringFitReasons(gathering, { firstTimerCount = 0, friendAttendeeCount = 0 } = {}) {
  const reasons = [];
  const parts = [];
  const add = (code, delta, reason = null, { rankOnly = false } = {}) => {
    parts.push({ code, tier: GATHERING_FIT_TIER[code], delta, rankOnly });
    if (reason) reasons.push(reason);
  };
  const attendeeCount = attendeeTotal(gathering);

  if (attendeeCount > 0) {
    // The words count the host too (item 28 follow-up), so never "1 person" once someone joined; the reason line still shows
    // the real "N attending" figure.
    // Popularity needs established attendees (owner idea 42, 2026-11-12, option 1): the POINTS are the server's Trending
    // yes/no (20270409: 5+ established approved attendees, never the host), full credit or none, never the raw count. New
    // accounts joining can't raise a gathering's popularity rank, fit score or Discover tile size; the server never sends how
    // many attendees are established, so no new data leaves it. A missing answer = not trending = no points.
    add('attendance', isTrendingGathering(gathering) ? POPULARITY_POINTS : 0, reasonText('peopleAttending', { count: attendingFigure(gathering, attendeeCount) }));
  }
  if (gathering.matchesYourInterests) {
    // P1 item 4 (CLAUDE.md, Aug 28 Full Coherence Audit): shared,
    // canonical text -- reused verbatim by homeRecommendations.js's own
    // scoreGathering(), so the two surfaces can never silently drift.
    add('interest_match', 5, becauseYouLikeReason(gathering.interest_tag));
  }
  if (friendAttendeeCount > 0) {
    // Group Insights plan (2026-09-18): a real, already-connected-only signal (accepted friends among the approved attendees).
    add('friends_attending', 4, friendAttendeeCount === 1 ? reasonText('oneFriendAttending') : reasonText('friendsAttending', { count: friendAttendeeCount }));
  }
  if (gathering.distanceMiles !== null && gathering.distanceMiles !== undefined && gathering.distanceMiles < 2 && gathering.distanceLabel) {
    // Deliberately NOT the shared REASON_TEXT constant -- distanceLabel
    // is a real, more specific formatted string ("0.3 mi away") than any
    // shared generic text could honestly say; still classified as a
    // real DISTANCE reason by categorizeReasonText() wherever it's
    // rendered (see ReasonList.js).
    add('close_distance', 3, gathering.distanceLabel);
  }
  const scheduled = new Date(gathering.scheduled_at);
  const now = new Date();
  const isToday = scheduled.getFullYear() === now.getFullYear() && scheduled.getMonth() === now.getMonth() && scheduled.getDate() === now.getDate();
  if (isToday) add('today', 2, REASON_TEXT.HAPPENING_TODAY.text);
  if (firstTimerCount > 0) {
    add('first_timers', 1, firstTimerCount === 1 ? reasonText('oneFirstTimer') : reasonText('firstTimers', { count: firstTimerCount }));
  }
  // Can it actually happen: a gathering with room (a full one offers only a waitlist spot). Rank-only, no reason line.
  if (!isGatheringFull(gathering, attendeeCount)) add('has_room', HAS_ROOM_POINTS, null, { rankOnly: true });

  const score = parts.filter((p) => !p.rankOnly).reduce((n, p) => n + p.delta, 0);
  return { score, reasons, parts, rankVector: tierVector(parts) };
}

// Home's Trending list order (owner idea 42): every gathering in it is already Trending (equal popularity), so it is ordered by
// the same fit ladder as everything else, never by the raw attendee count (new accounts joining can't move it up). Ties keep
// their incoming order (stable sort).
export function compareTrendingOrder(a, b) {
  return compareRanked(getGatheringFitReasons(a), getGatheringFitReasons(b));
}

// Home's Best Pick: ONE gathering. Eligibility is the surface's own rule (a pick must clear a fit score of 5, so an ordinary
// night has no pick); among the eligible, the one ranking ladder picks (compareRanked on the tier vector). Friends attending are
// counted from the approved attendees the viewer can already see, accepted friends only.
// Item 112 reopened narrowly (owner, 2026-10-19, with idea "291"): the score establishes fit, not personal relevance, so a pick
// ALSO needs a personal reason: a declared interest, accepted friends attending, or an accepted friend hosting. "Close by" +
// "Happening today" (3 + 2) alone reach 5 but never make a Best Pick. Score, threshold, reasons and ranking are unchanged.
export const BEST_PICK_MIN_SCORE = 5;
export const BEST_PICK_PERSONAL_CODES = Object.freeze(['interest_match', 'friends_attending']);
export function pickBestGathering(pool, { friendIds = null, myUserId = null, familiarHosts = null } = {}) {
  const friends = friendIds instanceof Set ? friendIds : new Set(friendIds ?? []);
  const scored = (pool ?? []).map((g) => {
    const friendAttendeeCount = (g?.approvedAttendees ?? []).filter((a) => a?.user_id && a.user_id !== myUserId && friends.has(a.user_id)).length;
    return { gathering: g, ...getGatheringFitReasons(g, { friendAttendeeCount }) };
  }).filter((x) => x.score >= BEST_PICK_MIN_SCORE)
    .filter((x) => x.parts.some((p) => BEST_PICK_PERSONAL_CODES.includes(p.code)) || (!!x.gathering?.host_id && x.gathering.host_id !== myUserId && friends.has(x.gathering.host_id)));
  // Host familiarity (owner, 2026-11-11, utils/hostFamiliarity.js): only between picks that tie on the whole ladder; it never
  // makes a gathering eligible (score + personal reason above are unchanged).
  const top = scored.sort((a, b) => compareRanked(a, b) || compareFamiliarity(a, b, familiarHosts, (x) => x.gathering?.host_id))[0];
  return top ? { ...top.gathering, reasons: top.reasons } : null;
}

export async function stopRecurringSeries(gatheringId) {
  const { error } = await supabase.from('gatherings').update({ series_stopped: true }).eq('id', gatheringId);
  if (error) throw error;
}

// Still a real delete under the hood (via the cancel_gathering RPC), so
// the existing notify_gathering_cancelled / deactivate_offer_on_gathering_
// delete BEFORE DELETE triggers keep firing unchanged. The RPC adds the
// ownership/existence/not-already-past guard and cascades any still-open
// business_requests/offers tied to this gathering.
export async function cancelGathering(gatheringId) {
  const { error } = await supabase.rpc('cancel_gathering', { gathering_id_param: gatheringId });
  if (error) throw error;
}

// Gathering Hub: the live, day-of experience shown after joining. See
// 20260807_gathering_hub.sql — self-reported taps only, no GPS tracking.
export async function setGatheringOnMyWay(gatheringId) {
  const { error } = await supabase.rpc('set_gathering_on_my_way', { gathering_id_param: gatheringId });
  if (error) throw error;
}

// Aug 30 2026 -- a real undo for the above: tapping "I'm On My Way" used to
// be a one-way action with no way back if it was tapped by mistake or plans
// changed before checking in.
export async function unsetGatheringOnMyWay(gatheringId) {
  const { error } = await supabase.rpc('unset_gathering_on_my_way', { gathering_id_param: gatheringId });
  if (error) throw error;
}

export async function checkInToGathering(gatheringId) {
  const { error } = await supabase.rpc('check_in_to_gathering', { gathering_id_param: gatheringId });
  if (error) throw error;
}

// Exact coordinates, gated server-side to the host or an approved
// attendee — see get_gathering_meetup_point's own comment for why this
// is a deliberate, narrow exception to "the client never gets
// precise_lat/lng" rather than a change to that rule.
export async function getGatheringMeetupPoint(gatheringId) {
  const { data, error } = await supabase.rpc('get_gathering_meetup_point', { gathering_id_param: gatheringId });
  if (error) {
    console.error('getGatheringMeetupPoint error', error);
    return null;
  }
  const point = data?.[0];
  if (!point || point.latitude == null || point.longitude == null) return null;
  // Item 145: a point off the globe (or not a number) is no point: no map, Uber or directions link to a broken destination.
  const latitude = Number(point.latitude);
  const longitude = Number(point.longitude);
  if (!isValidCoordinate(latitude, longitude)) return null;
  return { latitude, longitude };
}

// Group Insights plan (2026-09-18): thin wrapper over a SECURITY DEFINER
// RPC that does 100% of the age/gender aggregation and privacy-tiering
// server-side (never a raw per-attendee row) -- same shape as
// getPartnerDeclinePatterns() in businessFulfillment.js. Client renders
// whatever tier ('none'/'coarse'/'precise') comes back; it never
// re-derives or re-thresholds anything itself.
export async function getGatheringGroupInsights(gatheringId) {
  const { data, error } = await supabase.rpc('get_gathering_group_insights', {
    gathering_id_param: gatheringId,
  });
  if (error) {
    console.error('getGatheringGroupInsights error', error);
    return null;
  }
  return data?.[0] ?? null;
}

// The true approved-attendee counts, by gathering id. Server-side because a
// client read of gathering_interest hides a blocked person (RLS), so a count
// taken from the visible rows can be short; join_gathering counts every
// approved row. A failed lookup returns {} -- callers then fall back to the
// visible rows (see utils/gatheringFullness.js `attendeeTotal`).
// The same read also carries the server's Trending answer (20270409): `trending` = 5+ established approved attendees, a yes/no
// only. `trending[id]` is true only when the server said so; a missing column (older database) or a failed read = not trending.
export async function getApprovedCountsAndTrending(gatheringIds) {
  const ids = [...new Set((gatheringIds ?? []).filter(Boolean))];
  if (ids.length === 0) return { counts: {}, trending: {} };
  const { data, error } = await supabase.rpc('get_gathering_approved_counts', { gathering_ids: ids });
  if (error) {
    console.error('get_gathering_approved_counts error', error);
    return { counts: {}, trending: {} };
  }
  const counts = Object.fromEntries((data ?? []).map((r) => [r.gathering_id, r.approved_count]));
  const trending = Object.fromEntries((data ?? []).map((r) => [r.gathering_id, r.trending === true]));
  // A gathering with no approved rows is simply absent from the RPC result.
  return {
    counts: Object.fromEntries(ids.map((id) => [id, counts[id] ?? 0])),
    trending: Object.fromEntries(ids.map((id) => [id, trending[id] === true])),
  };
}

export async function getApprovedCounts(gatheringIds) {
  return (await getApprovedCountsAndTrending(gatheringIds)).counts;
}

// null (unknown) when the lookup fails, never a fabricated 0.
export async function getApprovedAttendeeCount(gatheringId) {
  const counts = await getApprovedCounts([gatheringId]);
  return counts[gatheringId] ?? null;
}

// A genuine "is this really your first one" check for the join-success
// celebration — counts the caller's own total approved gathering_interest
// rows (across every gathering, not just this one). Called right after a
// join succeeds, so a count of exactly 1 means the row that was just
// created is the only one that's ever existed for this person.
export async function isFirstGatheringJoin() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return false;

  const { count, error } = await supabase
    .from('gathering_interest')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', myId)
    .eq('status', 'approved');

  if (error) return false;
  return (count ?? 0) === 1;
}

// Same idea for hosting — counts every gathering the caller has ever
// created, called right after a create succeeds.
export async function isFirstGatheringHosted() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return false;

  const { count, error } = await supabase
    .from('gatherings')
    .select('id', { count: 'exact', head: true })
    .eq('host_id', myId);

  if (error) return false;
  return (count ?? 0) === 1;
}

export async function getPendingInterestCount(gatheringId) {
  const { count, error } = await supabase
    .from('gathering_interest')
    .select('id', { count: 'exact', head: true })
    .eq('gathering_id', gatheringId)
    .eq('status', 'pending');

  // A failed lookup is unknown (null), never "0 requests" (the host's command center leaves an unknown out).
  if (error) return null;
  return count ?? 0;
}

// The invitations the HOST sent for one of their gatherings, with each invitee's name where the host may read it
// (verified profiles; else null and the screen says "A friend"). Attendees' own invitations are not included: those
// are theirs (social_invites RLS = inviter or invitee). Feeds the host command center (utils/hostCommandCenter.js).
export async function getHostSentInvitations(gatheringId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId || !gatheringId) return [];
  const { data, error } = await supabase
    .from('social_invites')
    .select('invitee_id, status, created_at')
    .eq('inviter_id', myId)
    .eq('invite_type', 'gathering')
    .eq('target_id', gatheringId);
  if (error) throw new Error(error.message);
  const ids = [...new Set((data ?? []).map((r) => r.invitee_id))];
  if (ids.length === 0) return [];
  const { data: people } = await supabase.from('profiles').select('id, display_name').in('id', ids);
  const names = new Map((people ?? []).map((p) => [p.id, p.display_name]));
  return (data ?? []).map((r) => ({ ...r, name: names.get(r.invitee_id) ?? null }));
}

// Count-only, for the host command center's Message action -- a real number without pulling any message body or sender
// down. Read through gathering_messages RLS (host + approved attendees, blocked senders excluded either way), so it is
// exactly the chat the caller can open. A failed lookup is unknown (null), never "0 messages".
// The gathering chat header's when line (idea "244"): just the two fields the shared when engine reads
// (displayGatheringWhen), through the same RLS-scoped gatherings read. null = no line.
export async function getGatheringWhenFields(gatheringId) {
  const { data, error } = await supabase
    .from('gatherings')
    .select('scheduled_at, duration_minutes')
    .eq('id', gatheringId)
    .maybeSingle();

  if (error || !data) return null;
  return data;
}

export async function getGatheringMessageCount(gatheringId) {
  const { count, error } = await supabase
    .from('gathering_messages')
    .select('id', { count: 'exact', head: true })
    .eq('gathering_id', gatheringId);

  if (error) return null;
  return count ?? 0;
}

// Calls onChange (with nothing) whenever this gathering's chat changes, so a caller can re-read
// getGatheringMessageCount. The realtime payload is deliberately dropped: the count always comes from the RLS-scoped
// read, never from an event's body or sender. Returns the unsubscribe function.
export function subscribeToGatheringMessageChanges(gatheringId, onChange) {
  const channel = supabase
    .channel(`gathering_message_count:${gatheringId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'gathering_messages', filter: `gathering_id=eq.${gatheringId}` }, () => onChange())
    .subscribe();
  return () => supabase.removeChannel(channel);
}

// Item 15 (2026-10-10): the host's live join update. Host RLS decides which join rows reach this channel; the event is
// never read, a change only triggers a re-read of the stored attendance (GatheringDetail's load). Removed on blur.
export function subscribeToGatheringJoinChanges(gatheringId, onChange) {
  const channel = supabase
    .channel(`gathering_joins:${gatheringId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'gathering_interest', filter: `gathering_id=eq.${gatheringId}` }, () => onChange())
    .subscribe();
  return () => supabase.removeChannel(channel);
}

// Confirmation screen's "Invite Connections" — friends only (locked
// decision #3: no proximity/stranger surfacing here, ever), enriched
// with real shared-context where it honestly exists: a shared
// community, or a past gathering both the organizer and that friend
// were approved attendees of. Never fabricated, never "nearby."
export async function getFriendsWithSharedContext(hostId) {
  const friends = await getMyFriends();
  if (friends.length === 0) return [];
  const friendIds = friends.map((f) => f.id);

  const [{ data: hostCommunities }, { data: friendCommunities }, { data: hostPastGatherings }, { data: friendPastGatherings }] = await Promise.all([
    supabase.from('community_members').select('community_id, communities(name)').eq('user_id', hostId),
    supabase.from('community_members').select('community_id, user_id').in('user_id', friendIds),
    supabase.from('gathering_interest').select('gathering_id, gatherings(title)').eq('user_id', hostId).eq('status', 'approved'),
    supabase.from('gathering_interest').select('gathering_id, user_id').in('user_id', friendIds).eq('status', 'approved'),
  ]);

  const hostCommunityNameById = Object.fromEntries((hostCommunities ?? []).filter((r) => r.communities).map((r) => [r.community_id, r.communities.name]));
  const hostGatheringTitleById = Object.fromEntries((hostPastGatherings ?? []).filter((r) => r.gatherings).map((r) => [r.gathering_id, r.gatherings.title]));

  const sharedCommunityByFriend = {};
  for (const row of friendCommunities ?? []) {
    if (hostCommunityNameById[row.community_id]) {
      sharedCommunityByFriend[row.user_id] = hostCommunityNameById[row.community_id];
    }
  }
  const sharedGatheringByFriend = {};
  for (const row of friendPastGatherings ?? []) {
    if (hostGatheringTitleById[row.gathering_id]) {
      sharedGatheringByFriend[row.user_id] = hostGatheringTitleById[row.gathering_id];
    }
  }

  return friends.map((f) => {
    const communityName = sharedCommunityByFriend[f.id];
    const gatheringTitle = sharedGatheringByFriend[f.id];
    let context = null;
    if (communityName) context = `You both belong to ${communityName}`;
    else if (gatheringTitle) context = `You attended ${gatheringTitle} together`;
    return { ...f, sharedContext: context };
  });
}

// A lightweight companion to getMyGatherings/getMyAttendingGatherings (both
// heavier — fuzzed coordinates, full attendee lists — more than a chat-list
// row needs) for Inbox's Messages tab, which previously had no way to reach
// gathering group chats at all (only reachable from deep inside
// GatheringDetail (+ its attending section)/GatheringsScreen). Covers gatherings from
// the last 7 days through anything upcoming — a chat can still be live
// shortly after the event, not just before it.
export async function getMyGatheringChats() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [{ data: hosting }, { data: attending }] = await Promise.all([
    supabase.from('gatherings').select('id, title, scheduled_at, duration_minutes').eq('host_id', myId).gte('scheduled_at', since),
    supabase.from('gathering_interest').select('gatherings(id, title, scheduled_at, duration_minutes)').eq('user_id', myId).eq('status', 'approved'),
  ]);

  const byId = new Map();
  for (const g of hosting ?? []) byId.set(g.id, g);
  for (const row of attending ?? []) {
    if (row.gatherings && new Date(row.gatherings.scheduled_at) >= new Date(since)) byId.set(row.gatherings.id, row.gatherings);
  }

  return [...byId.values()].sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
}

// "The Plan Engine" Phase 2 (see CLAUDE.md, Aug 23 2026): the caller's own
// real upcoming hosted gatherings that genuinely have no confirmed venue
// yet. No new RPC needed -- reuses the exact same real, already-RLS-scoped
// tables GatheringDetailScreen's own 4-state host banner already reads,
// just aggregated across every one of the host's own upcoming gatherings
// instead of one at a time. Deliberately does NOT create or submit
// anything itself -- Home's only job is surfacing that it's still pending;
// the actual decision/submit step stays owned by GatheringDetailScreen.
//
// A real correction made while building this, caught by live-verifying
// against production rather than assumed: gatherings.hosting_partner_id is
// NOT the "has a venue" signal it might sound like -- it's auto-set at
// creation time for any host who manages a business (set_hosting_partner_
// from_host(), unrelated to whether *this* gathering secured a venue via
// Ask Local Businesses) and by the separate "Request a Business Partner"
// sponsorship flow. The real Ask Local Businesses flow this phase targets
// never touches hosting_partner_id at all -- a confirmed venue there is
// signaled by a real accepted/completed business_request_offers row, the
// same real field getAcceptedOfferForRequest() already reads. So
// hosting_partner_id is null is kept only as a real, legitimate reason to
// skip a gathering entirely (it's already business-owned/sponsored, a
// different category this nudge isn't about) -- it is NOT treated as
// proof a venue is missing.
export async function getMyGatheringsNeedingVenue() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data: candidates } = await supabase
    .from('gatherings')
    .select('id, title, ask_local_businesses, scheduled_at')
    .eq('host_id', myId)
    .is('hosting_partner_id', null)
    .gt('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true });

  if (!candidates || candidates.length === 0) return [];

  const { data: requests } = await supabase
    .from('business_requests')
    .select('id, gathering_id')
    .in('gathering_id', candidates.map((g) => g.id));

  const requestByGathering = new Map((requests ?? []).map((r) => [r.gathering_id, r]));

  let acceptedRequestIds = new Set();
  if (requests && requests.length > 0) {
    const { data: acceptedOffers } = await supabase
      .from('business_request_offers')
      .select('request_id')
      .in('request_id', requests.map((r) => r.id))
      .in('status', ['accepted', 'completed']);
    acceptedRequestIds = new Set((acceptedOffers ?? []).map((o) => o.request_id));
  }

  return candidates
    .filter((g) => {
      const request = requestByGathering.get(g.id);
      // A real accepted/completed offer means the venue is genuinely
      // confirmed -- exclude entirely, matching GatheringDetailScreen's
      // own "Local Business Confirmed" state.
      return !(request && acceptedRequestIds.has(request.id));
    })
    .map((g) => ({ ...g, requestId: requestByGathering.get(g.id)?.id ?? null }));
}

// "The Plan Engine" Phase 3 (CLAUDE.md) -- the RSVP-only slice of "plan
// health," deliberately scoped down from the fuller (transportation/
// weather included) multi-signal widget the doc's own text flags as a
// materially larger, still-deferred piece. No new RPC needed -- reuses
// social_invites' already-live RLS policy ("Users can view invites they
// sent or received", auth.uid() = inviter_id or invitee_id), the exact
// same table both InviteFriendsModal and invite_friend_to_gathering()
// already write real rows into. A gathering with zero pending invites is
// correctly excluded -- nothing to check in on.
export async function getMyGatheringsWithOutstandingRsvps() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data: candidates } = await supabase
    .from('gatherings')
    .select('id, title, scheduled_at')
    .eq('host_id', myId)
    .gt('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true });

  if (!candidates || candidates.length === 0) return [];

  const { data: invites } = await supabase
    .from('social_invites')
    .select('target_id')
    .eq('inviter_id', myId)
    .eq('invite_type', 'gathering')
    .eq('status', 'pending')
    .in('target_id', candidates.map((g) => g.id));

  const pendingCountByGathering = new Map();
  for (const invite of invites ?? []) {
    pendingCountByGathering.set(invite.target_id, (pendingCountByGathering.get(invite.target_id) ?? 0) + 1);
  }

  return candidates
    .filter((g) => pendingCountByGathering.has(g.id))
    .map((g) => ({ ...g, pendingCount: pendingCountByGathering.get(g.id) }));
}
