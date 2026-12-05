import { readFailure } from '../utils/loadParts';
import { pulseNoteNeedsScreening, cleanNote } from '../utils/businessNoteScreening';
import { supabase, functionUrl } from './supabase';
import { functionFetch } from './functionFetch';
import { readMyProfile } from './myProfile';
import { expandSearchTerms } from '../constants/categorySynonyms';
import { searchScope } from '../constants/categoryTree';
import { serviceError } from '../utils/recoverableError';
import { getUserLocation } from './userLocation';
import { isGatheringUpcoming } from '../utils/objectState';
import { isNotFound } from '../utils/notFound';

// Callers that don't pass coordinates (Matches, Gatherings) used to get an unfiltered, location-blind
// offers list. Nearby knows where the user is, so fall back to the shared position -- passively, never
// prompting from a background list load. No position at all still means "unfiltered", as before.
async function resolveCoords(lat, lng) {
  if (lat != null && lng != null) return { lat, lng };
  const l = await getUserLocation({ ask: false });
  return l ? { lat: l.coords.latitude, lng: l.coords.longitude } : { lat: null, lng: null };
}

export async function getEstimatedAmountOwed(partnerId) {
  // Real per-partner contract terms (see partner_contracts), not a flat
  // guess — get_partner_billing_estimate() runs the same math the actual
  // monthly invoice generator uses, just against the current, still-open
  // month. Returns zeros if the partner has no active contract yet.
  const { data, error } = await supabase.rpc('get_partner_billing_estimate', {
    partner_id_param: partnerId,
  });

  if (error) {
    console.error('getEstimatedAmountOwed error', error);
    return { redemptionCount: 0, estimatedAmount: 0 };
  }

  const row = data?.[0];
  return {
    redemptionCount: row?.redemption_count ?? 0,
    estimatedAmount: row?.estimated_amount ?? 0,
    billingModel: row?.billing_model ?? null,
    includedUnits: row?.included_units ?? 0,
    billableCount: row?.billable_count ?? 0,
    monthlyFee: row?.monthly_fee ?? null,
    redemptionFee: row?.redemption_fee ?? null,
    baseFeeAmount: row?.base_fee_amount ?? 0,
    redemptionAmount: row?.redemption_amount ?? 0,
    capped: row?.capped ?? false,
  };
}

// Past invoices for the owner's own business (RLS: business_invoices is
// owner-SELECT only). Newest first; these are the finalized/settled figures,
// separate from the still-open month's estimate.
export async function getMyInvoices(partnerId, limit = 6) {
  const { data, error } = await supabase
    .from('business_invoices')
    .select('id, period_start, period_end, redemption_count, amount_due, status, paid_at')
    .eq('partner_id', partnerId)
    .order('period_start', { ascending: false })
    .limit(limit);
  if (error) {
    console.error('getMyInvoices error', error);
    return [];
  }
  return data ?? [];
}

export async function getRedemptionCounts(offerIds) {
  if (!offerIds || offerIds.length === 0) return {};
  // offer_redemptions' own RLS scopes SELECT to each person's own
  // rows only, so a direct table query here would only ever see the
  // current user's own redemption, never the true total. This RPC
  // returns aggregate counts only, without exposing who redeemed.
  const { data, error } = await supabase.rpc('get_offer_redemption_counts', { offer_ids: offerIds });
  if (error) {
    console.error('getRedemptionCounts error', error);
    return {};
  }
  const counts = {};
  (data ?? []).forEach((r) => {
    counts[r.offer_id] = Number(r.redemption_count);
  });
  return counts;
}

// With a known position, offers carry their real `distanceMiles` and come back nearest-first (the query's
// created_at order is kept among equals); without one, the list is returned untouched.
export function orderNearestFirst(offers, distanceById) {
  if (!distanceById) return offers;
  return offers
    .map((o) => ({ ...o, distanceMiles: distanceById.get(o.id) ?? null }))
    .sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity));
}

export async function getActiveOffers(lat = null, lng = null) {
  const { lat: myLat, lng: myLng } = await resolveCoords(lat, lng);
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  let myInterests = [];
  if (myId) {
    const { data: myProfile } = await readMyProfile('interests');
    myInterests = myProfile?.interests ?? [];
  }

  // Location filtering only applies when coordinates are actually
  // available — a business without an address set yet, or a caller
  // without location permission, still sees offers rather than
  // getting an empty list over a missing precondition.
  let nearbyOfferIds = null;
  if (myLat != null && myLng != null) {
    const { data: nearby } = await supabase.rpc('get_nearby_offer_distances', { my_lat: myLat, my_lng: myLng, radius_miles: 50 });
    nearbyOfferIds = new Map((nearby ?? []).map((n) => [n.id, n.distance_miles]));
  }

  const { data, error } = await supabase
    .from('brand_offers')
    .select('*, brand_partners(name, logo_url, description, category, subcategory, categories, cuisine, attributes, suited_age_min, suited_age_max, accommodates_party_types, weather_setting, operating_hours, availability_pulse, availability_pulse_updated_at, booking_mode)')
    .eq('active', true)
    .is('gathering_id', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('getActiveOffers error', error);
    return [];
  }

  // Targeted offers (e.g., a coffee shop's offer aimed at people who
  // like coffee) only show to people whose interests genuinely
  // match — untargeted offers with no target_interest_tag remain
  // visible to everyone, same as before.
  return orderNearestFirst(
    (data ?? []).filter((offer) => {
      if (nearbyOfferIds !== null && !nearbyOfferIds.has(offer.id)) return false;
      if (!offer.target_interest_tag) return true;
      return myInterests.some((i) => i.toLowerCase() === offer.target_interest_tag.toLowerCase());
    }),
    nearbyOfferIds
  );
}

// Real, indexed, server-side search across brand_offers.title/description
// AND brand_partners.name — closes the "non-indexed offers search" gap
// deliberately left out of the Aug 9 gatherings/communities search pass
// (see CLAUDE.md) because it's a genuine cross-table search PostgREST's
// .or() can't express in one request; search_offer_ids() (in
// 20260809_offers_indexed_search.sql) does the real join+ILIKE server-side,
// backed by trigram GIN indexes on all three columns. Reuses the exact same
// target-interest and nearby-radius filtering getActiveOffers() already
// applies, so a search result can never surface an offer plain browse would
// have excluded.
export async function searchOffers(queryText, lat = null, lng = null) {
  const term = (queryText ?? '').trim();
  if (!term) return [];
  const { lat: myLat, lng: myLng } = await resolveCoords(lat, lng);
  // Escape ILIKE's own wildcard characters so a literal % or _ typed by the
  // user is matched literally, not treated as a wildcard — same convention
  // searchGatherings()/searchPublicCommunities() already use.
  const escaped = term.replace(/[%_]/g, '\\$&');

  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  let myInterests = [];
  if (myId) {
    const { data: myProfile } = await readMyProfile('interests');
    myInterests = myProfile?.interests ?? [];
  }

  let nearbyOfferIds = null;
  if (myLat != null && myLng != null) {
    const { data: nearby } = await supabase.rpc('get_nearby_offer_distances', { my_lat: myLat, my_lng: myLng, radius_miles: 50 });
    nearbyOfferIds = new Map((nearby ?? []).map((n) => [n.id, n.distance_miles]));
  }

  // Synonyms (items 31/32): the person's own words plus the canonical tags they stand for ("cafe" -> Coffee).
  const searchTerms = expandSearchTerms(term).map((t) => t.replace(/[%_]/g, '\\$&'));
  // Item 76: the category tree. A group or tag also matches offers from businesses whose OWN declared type sits in it
  // (Food & Drink -> any food business's perk); a cuisine ("italian", "sushi") matches businesses that declared that cuisine.
  const scope = searchScope(term);
  const liveOffers = (q) => q.eq('active', true).is('gathering_id', null).or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`);
  const scopeQueries = [];
  if (scope.level === 'group') scopeQueries.push(liveOffers(supabase.from('brand_offers').select('id').in('target_interest_tag', scope.tags)));
  if (scope.level === 'group' || scope.level === 'tag') {
    scopeQueries.push(liveOffers(supabase.from('brand_offers').select('id, brand_partners!inner(subcategory)').in('brand_partners.subcategory', scope.tags)));
  }
  if (scope.level === 'cuisine') {
    scopeQueries.push(liveOffers(supabase.from('brand_offers').select('id, brand_partners!inner(cuisine)').eq('brand_partners.cuisine', scope.cuisine)));
  }
  const idResults = await Promise.all([
    ...searchTerms.map((q) => supabase.rpc('search_offer_ids', { query_text: q })),
    ...scopeQueries,
  ]);
  const firstError = idResults.find((r) => r.error)?.error;
  if (firstError && idResults.every((r) => r.error)) {
    console.error('search_offer_ids error', firstError);
    return [];
  }
  const ids = [...new Set(idResults.flatMap((r) => (r.data ?? []).map((row) => row.id)))];
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from('brand_offers')
    .select('*, brand_partners(name, logo_url, description, category, subcategory, categories, cuisine, attributes, suited_age_min, suited_age_max, accommodates_party_types, weather_setting, operating_hours, availability_pulse, availability_pulse_updated_at, booking_mode)')
    .in('id', ids)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('searchOffers error', error);
    return [];
  }

  return orderNearestFirst(
    (data ?? []).filter((offer) => {
      if (nearbyOfferIds !== null && !nearbyOfferIds.has(offer.id)) return false;
      if (!offer.target_interest_tag) return true;
      return myInterests.some((i) => i.toLowerCase() === offer.target_interest_tag.toLowerCase());
    }),
    nearbyOfferIds
  );
}

// Every nearby active business, not just ones currently running an offer —
// brand_partners' own RLS ("Anyone can view active partners") already makes
// active=true rows fully public, same justification GatheringsMapView's own
// comment already gives for plotting deals with real coordinates: a
// business address is a legitimate public location, not a private
// individual's whereabouts. No RPC needed (unlike offers/gatherings, which
// route distance math server-side to avoid ever shipping a person's exact
// coordinates to the client) — there's no such coordinate to protect here.
// Scalability audit step 9: was unbounded, downloading every active
// business with coordinates before filtering to radius client-side. Per
// the audit's own locked decision 5, this gets the lighter plain-`.limit()`
// fix (not a full geographic RPC like get_bounded_nearby_gathering_ids) —
// the business-partner count is expected to stay much smaller than
// gatherings for a long while (same reasoning as the Rewards/Billing
// sections). Ordered by created_at so the capped 300 is deterministic.
export async function getNearbyBusinesses(lat, lng, radiusMiles = 50) {
  const { lat: myLat, lng: myLng } = await resolveCoords(lat, lng);
  const { data, error } = await supabase
    .from('brand_partners')
    .select('id, name, logo_url, latitude, longitude, location_source, attributes, operating_hours, availability_pulse, availability_pulse_updated_at, booking_mode, category, subcategory, categories, cuisine, weather_setting')
    .eq('active', true)
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .order('created_at', { ascending: false })
    .limit(300);

  if (error) {
    console.error('getNearbyBusinesses error', error);
    return [];
  }

  if (myLat == null || myLng == null) return data ?? [];

  const milesPerDegreeLat = 69;
  return (data ?? [])
    .map((b) => {
      const dLat = (b.latitude - myLat) * milesPerDegreeLat;
      const dLng = (b.longitude - myLng) * milesPerDegreeLat * Math.cos((myLat * Math.PI) / 180);
      return { ...b, distanceMiles: Math.sqrt(dLat * dLat + dLng * dLng) };
    })
    .filter((b) => b.distanceMiles <= radiusMiles)
    .sort((a, b) => a.distanceMiles - b.distanceMiles);
}

// Name search for the business-partnership-request flow (services/
// businessPartnerships.js) — deliberately no location filter, since this is
// a deliberate name lookup, not proximity browsing like getNearbyBusinesses.
export async function getActivePartnersByName(query) {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const { data, error } = await supabase
    .from('brand_partners')
    .select('id, name, logo_url, category')
    .eq('active', true)
    .ilike('name', `%${trimmed}%`)
    .limit(20);

  if (error) {
    console.error('getActivePartnersByName error', error);
    return [];
  }
  return data ?? [];
}

// The default browse list for RequestBusinessPartnerScreen — every active
// business, alphabetical, so a business genuinely on the platform is
// discoverable without already knowing its name to search for. category is
// real, stored data now (20260811_business_partner_category.sql) — copied
// onto brand_partners from the applicant's own choice at approval time, or
// set later via the business owner's own Edit Profile screen — so the
// screen can group/filter by it instead of faking a grouping with no data
// behind it.
export async function getAllActivePartners() {
  const { data, error } = await supabase
    .from('brand_partners')
    .select('id, name, logo_url, category')
    .eq('active', true)
    .order('name', { ascending: true })
    .limit(100);

  if (error) {
    console.error('getAllActivePartners error', error);
    return [];
  }
  return data ?? [];
}

// Phase 4 of the "build everything" plan (see CLAUDE.md): the one real
// new fetch "Make a plan" needs -- a single perk, its own real
// latitude/longitude when set, and its business partner's real
// name/address/coordinates/declared types, so Create Gathering (fromBusiness) can seed a real
// gathering location without re-deriving anything already computed
// elsewhere. No explicit `.eq('active', true)` filter needed in the
// query itself -- brand_offers' own real SELECT RLS policy ("Anyone can
// view active offers", qual: active = true) already enforces this
// server-side, so an offer that's gone inactive between Home's fetch and
// this tap genuinely returns null here (handled as a real load error with
// a retry, not a silent proceed-with-stale-data).
export async function getOfferById(offerId) {
  const { data, error } = await supabase
    .from('brand_offers')
    .select('*, brand_partners(name, address, latitude, longitude, location_source, subcategory, categories)')
    .eq('id', offerId)
    .maybeSingle();

  if (error) {
    console.error('getOfferById error', error);
    return null;
  }
  return data;
}

export async function getGatheringOffer(gatheringId) {
  const { data, error } = await supabase
    .from('brand_offers')
    .select('*, brand_partners(name, logo_url)')
    .eq('gathering_id', gatheringId)
    .eq('active', true)
    .maybeSingle();

  if (error) {
    console.error('getGatheringOffer error', error);
    return null;
  }
  return data;
}

// Standing offers a business has scoped to this specific community via
// unlock_community_id (Rewards' group-unlock feature) — independent of
// whether the community itself is hosting_partner_id-linked to that same
// business, since a perk can target any community's member count.
export async function getCommunityOffers(communityId) {
  const { data, error } = await supabase
    .from('brand_offers')
    .select('*, brand_partners(name, logo_url)')
    .eq('unlock_community_id', communityId)
    .eq('active', true);

  if (error) {
    console.error('getCommunityOffers error', error);
    return [];
  }
  return data ?? [];
}

export async function getMyRedemptions() {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { data, error } = await supabase
    .from('offer_redemptions')
    .select('offer_id')
    .eq('user_id', userId);

  if (error) {
    console.error('getMyRedemptions error', error);
    return [];
  }
  return (data ?? []).map((r) => r.offer_id);
}

// The viewer's own redemption rows with the code and whether the business has confirmed the visit (RLS: own rows only),
// read by utils/perkRedemptionState.js so a claimed perk shows its code again and "Redeemed" appears only once confirmed.
export async function getMyRedemptionRows(offerIds = null) {
  let query = supabase.from('offer_redemptions').select('offer_id, confirmation_code, confirmed_at');
  if (Array.isArray(offerIds)) {
    if (offerIds.length === 0) return [];
    query = query.in('offer_id', offerIds);
  }
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function getMyRedemptionFor(offerId) {
  const rows = await getMyRedemptionRows([offerId]);
  return rows[0] ?? null;
}

export async function getBusinessMemberGatheringHistory(partnerId, memberId) {
  const { data, error } = await supabase.rpc('get_business_member_gathering_history', {
    partner_id_param: partnerId,
    member_id_param: memberId,
  });
  if (error) {
    console.error('getBusinessMemberGatheringHistory error', error);
    return [];
  }
  return data ?? [];
}

export async function getBusinessCustomerNote(partnerId, customerUserId) {
  const { data, error } = await supabase
    .from('business_customer_notes')
    .select('note, tags')
    .eq('partner_id', partnerId)
    .eq('customer_user_id', customerUserId)
    .maybeSingle();
  if (error) {
    console.error('getBusinessCustomerNote error', error);
    return null;
  }
  return data;
}

export async function saveBusinessCustomerNote(partnerId, customerUserId, note, tags) {
  const { error } = await supabase.rpc('upsert_business_customer_note', {
    partner_id_param: partnerId,
    customer_user_id_param: customerUserId,
    note_param: note || null,
    tags_param: tags ?? [],
  });
  if (error) throw error;
}

export async function deleteBusinessCustomerNote(partnerId, customerUserId) {
  const { error } = await supabase.rpc('delete_business_customer_note', {
    partner_id_param: partnerId,
    customer_user_id_param: customerUserId,
  });
  if (error) throw error;
}

export async function getBusinessTopMembers(partnerId) {
  const { data, error } = await supabase.rpc('get_business_top_members', { partner_id_param: partnerId });
  if (error) {
    console.error('getBusinessTopMembers error', error);
    return [];
  }
  return data ?? [];
}

export async function getBusinessVisitFrequency(partnerId) {
  const { data, error } = await supabase.rpc('get_business_visit_frequency', { partner_id_param: partnerId });
  if (error) {
    console.error('getBusinessVisitFrequency error', error);
    return null;
  }
  return data;
}

export async function getBusinessInsights(partnerId) {
  const { data, error } = await supabase.rpc('get_business_insights', { partner_id_param: partnerId });
  if (error) {
    console.error('getBusinessInsights error', error);
    return null;
  }
  return data?.[0] ?? null;
}

export async function postBusinessUpdate(partnerId, title, body) {
  const { error } = await supabase.from('business_updates').insert({ partner_id: partnerId, title, body });
  if (error) throw error;
}

export async function getFollowedBusinessUpdates() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data: followed } = await supabase.from('business_followers').select('brand_partner_id').eq('user_id', myId);
  const partnerIds = (followed ?? []).map((f) => f.brand_partner_id);
  if (partnerIds.length === 0) return [];

  const { data, error } = await supabase
    .from('business_updates')
    .select('id, title, body, created_at, partner_id, brand_partners(name)')
    .in('partner_id', partnerIds)
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) {
    console.error('getFollowedBusinessUpdates error', error);
    return [];
  }
  return data ?? [];
}

export async function getMyBusinessGatherings(partnerId) {
  const { data, error } = await supabase
    .from('gatherings')
    .select('id, title, scheduled_at, recurrence_rule, recurring_series_id')
    .eq('hosting_partner_id', partnerId)
    .order('scheduled_at', { ascending: false });
  if (error) {
    console.error('getMyBusinessGatherings error', error);
    return [];
  }

  // Group recurring series into a single entry (the soonest
  // upcoming instance, or most recent if none are upcoming) rather
  // than showing every generated week as its own row — a weekly
  // series should read as one ongoing thing, not dozens of entries.
  const now = new Date();
  const nonRecurring = (data ?? []).filter((g) => !g.recurring_series_id);
  const recurringBySeries = {};
  for (const g of data ?? []) {
    if (!g.recurring_series_id) continue;
    const existing = recurringBySeries[g.recurring_series_id];
    if (!existing) {
      recurringBySeries[g.recurring_series_id] = g;
      continue;
    }
    const gIsUpcoming = isGatheringUpcoming(g, now);
    const existingIsUpcoming = isGatheringUpcoming(existing, now);
    if (gIsUpcoming && (!existingIsUpcoming || new Date(g.scheduled_at) < new Date(existing.scheduled_at))) {
      recurringBySeries[g.recurring_series_id] = g;
    } else if (!gIsUpcoming && !existingIsUpcoming && new Date(g.scheduled_at) > new Date(existing.scheduled_at)) {
      recurringBySeries[g.recurring_series_id] = g;
    }
  }

  return [...nonRecurring, ...Object.values(recurringBySeries)].sort(
    (a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at)
  );
}

// Paginated, cursor-based fetch backing usePaginatedMessages — returns rows
// newest-first, capped at `limit`. Replaces the old unbounded
// getConversationWithBusiness() (see the Aug 10 2026 scalability audit),
// which downloaded a conversation's entire history on every load.
// conversationWithId is null for the customer's own screen (resolves to
// their own session), and explicit for the business owner's dashboard,
// which looks up a specific customer's thread.
export async function getBusinessMessagesPage(partnerId, conversationWithId = null, { limit = 50, beforeCreatedAt = null } = {}) {
  let targetUserId = conversationWithId;
  if (!targetUserId) {
    const { data: sessionData } = await supabase.auth.getSession();
    targetUserId = sessionData?.session?.user?.id;
  }

  let query = supabase
    .from('business_messages')
    .select('id, sender_id, from_business, body, created_at')
    .eq('partner_id', partnerId)
    .eq('conversation_with_id', targetUserId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (beforeCreatedAt) query = query.lt('created_at', beforeCreatedAt);

  const { data, error } = await query;
  if (error) {
    // Was swallowed into an empty array -- indistinguishable from a
    // genuinely empty/exhausted conversation to usePaginatedMessages, the
    // caller. Throw so the hook's own try/catch can surface a real error
    // state instead of a silent, misleading "nothing here."
    console.error('getBusinessMessagesPage error', error);
    throw error;
  }
  return data ?? [];
}

// 20270428: the one message a customer-message alert names, read under the owner's own access (RLS), so the dashboard can
// open its conversation. Anything unreadable = null (never an error the owner sees).
export async function getBusinessMessageConversation(messageId) {
  const { data, error } = await supabase.from('business_messages').select('partner_id, conversation_with_id').eq('id', messageId).maybeSingle();
  if (error) return null;
  return data ?? null;
}

export async function sendMessageToBusiness(partnerId, body) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  const { error } = await supabase.from('business_messages').insert({
    partner_id: partnerId, sender_id: myId, conversation_with_id: myId, from_business: false, body,
  });
  if (error) throw error;
}

// Was a plain client-side query downloading EVERY message across every
// conversation just to keep the first (most recent) per
// conversation_with_id in JS (see the Aug 10 2026 scalability audit) —
// the worst shape found in the whole audit, scaling with both customer
// count and history length at once. Replaced with a real server-side
// DISTINCT ON via get_business_conversations_summary(), which also
// returns each conversation's last-message from_business flag — the old
// version never carried that onto its returned objects even though
// loadNeedsAttention() (BusinessDashboardScreen.js) filtered on it, a
// real pre-existing bug (always-true `!undefined`) fixed as part of this
// pass since it's the exact field this rewrite now returns correctly.
export async function getBusinessConversations(partnerId, opts = {}) {
  const { data, error } = await supabase.rpc('get_business_conversations_summary', { partner_id_param: partnerId });

  if (error) return readFailure(error, 'getBusinessConversations', opts);

  return (data ?? []).map((row) => ({
    userId: row.conversation_with_id,
    displayName: row.display_name,
    lastMessage: row.last_message,
    lastAt: row.last_at,
    fromBusiness: row.last_from_business,
  }));
}

export async function replyAsBusinessOwner(partnerId, conversationWithId, body) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  const { error } = await supabase.from('business_messages').insert({
    partner_id: partnerId, sender_id: myId, conversation_with_id: conversationWithId, from_business: true, body,
  });
  if (error) throw error;
}

// Owner decisions 2026-10-22 (final, Option B): a business's point is never geocoded from its address (Google's coordinates
// may not be stored). Saving the address saves the words only; the point is the pin the business places itself on the map
// (SelectGatheringLocation -> setBusinessLocation, migration 20270336), with Google's place ID kept only as a reference.
export async function setBusinessLocation(partnerId, { latitude, longitude, locationSource, googlePlaceId = null }) {
  const { error } = await supabase.rpc('set_business_location', {
    partner_id_param: partnerId,
    latitude_param: latitude,
    longitude_param: longitude,
    location_source_param: locationSource,
    google_place_id_param: locationSource === 'host_pin' ? googlePlaceId : null,
  });
  if (error) throw error;
}

// brand_partners has no UPDATE RLS policy at all (confirmed live) -- both of
// these route through the update_business_profile() SECURITY DEFINER RPC
// (20260809_business_profile_self_edit.sql), which checks the caller's own
// managed_partner_id, rather than a raw client .update() that would silently
// no-op under RLS's default deny.
// The address words only; the point stays the business's own pin (unchanged here).
export async function updateBusinessAddress(partnerId, address) {
  const current = await getBusinessProfile(partnerId);
  const latitude = current?.latitude ?? null;
  const longitude = current?.longitude ?? null;
  const { error } = await supabase.rpc('update_business_profile', {
    partner_id_param: partnerId,
    name_param: current?.name,
    description_param: current?.description ?? null,
    address_param: address,
    latitude_param: latitude,
    longitude_param: longitude,
    logo_url_param: current?.logo_url ?? null,
    category_param: current?.category ?? null,
    // Intent engine vision, layer 2 (subcategory) first increment
    // (2026-09-06): update_business_profile's subcategory_param follows
    // category_param's own non-coalesce contract -- must always be
    // re-passed or it gets silently nulled out, same reasoning
    // category_param already required above.
    subcategory_param: current?.subcategory ?? null,
    // Intent engine vision, multi-classification businesses (resumed
    // 2026-09-10): categories_param follows the exact same non-coalesce
    // contract as subcategory_param above.
    categories_param: current?.categories ?? [],
  });
  if (error) throw error;
  return { latitude, longitude };
}

export async function updateBusinessProfile(partnerId, { name, description, address, logoUrl, category, attributes, cuisine, differentiator, subcategory, categories }) {
  const current = await getBusinessProfile(partnerId);
  // The point is the business's own pin (setBusinessLocation); an address edit never moves or geocodes it.
  const latitude = current?.latitude ?? null;
  const longitude = current?.longitude ?? null;

  const { error } = await supabase.rpc('update_business_profile', {
    partner_id_param: partnerId,
    name_param: name,
    description_param: description ?? null,
    address_param: address ?? null,
    latitude_param: latitude,
    longitude_param: longitude,
    logo_url_param: logoUrl ?? null,
    category_param: category ?? null,
    // The RPC's own contract: attributes_param non-null is what tells it
    // "the caller genuinely means to set both fields, including clearing
    // cuisine" -- always pass a real array (never omit it) so cuisine
    // clears correctly when the caller unsets it, matching what the Edit
    // Profile modal's own picker state actually represents.
    attributes_param: attributes ?? [],
    cuisine_param: cuisine ?? null,
    // Business DNA (see CLAUDE.md's "Business Story" plan) -- the
    // owner's own real free text, "what makes you different." coalesce()
    // on the server side, same shape as attributes -- omitting it here
    // (null) means "leave whatever's already there," never silently
    // wipes it.
    differentiator_param: differentiator ?? null,
    // Intent engine vision, layer 2 (subcategory) first increment
    // (2026-09-06): same non-coalesce contract as category_param above --
    // every caller of this wrapper must pass its own current/intended
    // subcategory (or explicitly null to clear it), never omit it.
    subcategory_param: subcategory ?? null,
    // Intent engine vision, multi-classification businesses (resumed
    // 2026-09-10): same non-coalesce contract -- every caller must pass
    // its own current/intended secondary categories array (or explicitly
    // [] to clear it), never omit it.
    categories_param: categories ?? [],
  });
  if (error) throw error;
}

// Decision 6, Phase 1 (CLAUDE.md's Aug 27 2026 plan) -- the real content-
// screening path for the one confirmed gap: handleSaveProfile()'s own
// name/description/differentiator free text, previously never checked at
// all. Deliberately NOT used by the other two update_business_profile()
// call sites (the AI category-suggestion confirm, the Teach Nearby
// confirm) -- neither of those introduces new free text, both only ever
// carry an already-published name/description/differentiator forward
// unchanged alongside a category/attribute value drawn from a fixed
// vocabulary, so there's nothing new to screen there.
//
// Address/lat/lng are deliberately not sent here at all -- this path never
// edits location (handleSaveProfile() itself always carries the current
// address through unchanged), so the Edge Function reads the real current
// row's own values server-side rather than trusting anything the client
// might claim.
//
// Returns the Edge Function's real response shape ({riskTier, published,
// blocked, screeningId, matchedCategories?, error?}) -- the caller decides
// what to say to the owner per tier, this never throws for an honest
// medium/uncertain/high result (those are real, expected outcomes, not
// failures) -- it only throws for a genuine network/auth/server error.
export async function submitBusinessProfileForScreening(partnerId, { name, description, logoUrl, category, attributes, cuisine, differentiator, subcategory, categories }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'business_profile',
      name,
      description: description ?? null,
      logoUrl: logoUrl ?? null,
      category: category ?? null,
      attributes: attributes ?? [],
      cuisine: cuisine ?? null,
      differentiator: differentiator ?? null,
      subcategory: subcategory ?? null,
      categories: categories ?? [],
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    throw serviceError(response, result, 'Could not save your changes right now.');
  }
  return result;
}

// Decision 6, Phase 2 (CLAUDE.md's Aug 27 2026 plan) -- the same real
// content-screening path, applied to Signature Experiences.
// experienceId: null when creating a genuinely new experience, or the
// real existing row's id when editing one -- both route through the
// identical shape, the write just targets create_business_experience()
// vs. update_business_experience() server-side depending on which.
// Deliberately NOT used by handleKeepSuggestion() (a kept suggestion's
// title/description are deterministically derived, never owner-typed
// free text) or handleToggleExperienceActive() (only flips `active`,
// carries the already-published fields forward unchanged) -- neither
// introduces new unscreened content.
export async function submitBusinessExperienceForScreening(partnerId, { experienceId, title, description, icon, attributes, priceLevel, partyType, mediaPath = null, mediaType = null, aiSuggested = false }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'experience',
      experienceId: experienceId ?? null,
      title,
      description: description ?? null,
      icon: icon ?? null,
      attributes: attributes ?? [],
      priceLevel: priceLevel ?? null,
      partyType: partyType ?? null,
      mediaPath,
      mediaType,
      aiSuggested: aiSuggested === true,
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    // The real ENTITLEMENT_LIMIT:signature_experiences string (when the
    // RPC's own cap check fires on a LOW-tier direct write) surfaces here
    // un-mangled -- parseEntitlementError() already recognizes it, no new
    // error shape introduced by routing through screening.
    throw serviceError(response, result, 'Could not save your changes right now.');
  }
  return result;
}

// Decision 6, Phase 3 (CLAUDE.md's Aug 27 2026 plan) -- the same real
// content-screening path, applied to standing offers (brand_offers).
// createBusinessOffer()'s own real gathering-linked expiry logic moved
// server-side into the Edge Function itself (it reads the gathering fresh
// at the real moment of publish, same reasoning updateBusinessAddress()
// already established for lat/lng) -- this wrapper just carries the same
// real fields through, never computes expiresAt client-side anymore.
export async function submitBusinessOfferForScreening(partnerId, { title, description, rewardType, redemptionInstructions, gatheringId = null, redemptionLimit = null, targetInterestTag = null, unlockScope = null, unlockCommunityId = null, unlockMinMembers = null }) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'offer',
      title,
      description: description ?? null,
      rewardType: rewardType ?? 'discount',
      redemptionInstructions: redemptionInstructions ?? null,
      gatheringId: gatheringId ?? null,
      redemptionLimit: redemptionLimit ?? null,
      targetInterestTag: targetInterestTag ?? null,
      unlockScope: unlockScope ?? null,
      unlockCommunityId: unlockCommunityId ?? null,
      unlockMinMembers: unlockMinMembers ?? null,
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    throw serviceError(response, result, 'Could not save your offer right now.');
  }
  return result;
}

// Same real content-screening path, applied to the broadcast-to-followers
// "business update" -- title AND body both screened, the confirmed gap
// the locked design names directly (only the title was ever checked
// before this phase).
export async function submitBusinessUpdateForScreening(partnerId, title, body) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');

  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      partnerId,
      targetType: 'update',
      title,
      body: body ?? null,
    }),
  });

  const result = await response.json();
  if (!response.ok && !result?.riskTier) {
    throw serviceError(response, result, 'Could not send your update right now.');
  }
  return result;
}

export async function getBusinessProfile(partnerId) {
  const { data, error } = await supabase.from('brand_partners').select('*').eq('id', partnerId).single();
  // Item 139: null means the business does not exist (or is not visible). Any other failure throws, so a screen can tell
  // "gone" from "couldn't load", and the profile-save paths below never write back blanks read from a failed lookup.
  if (error && isNotFound(error)) return null;
  if (error) throw new Error(error.message);
  return data;
}

// "Business Story" plan, Phase 2 -- Business Goals ("what we want more
// of"). A real, small, dedicated RPC distinct from updateBusinessProfile
// -- this is meant to be a lightweight, frequently-revisited toggle, not
// part of a full identity-edit form. priorityAttributes is a subset of
// the same curated BUSINESS_ATTRIBUTE_OPTIONS vocabulary -- no second
// taxonomy.
export async function setBusinessPriorityAttributes(partnerId, priorityAttributes) {
  const { error } = await supabase.rpc('set_business_priority_attributes', {
    partner_id_param: partnerId,
    priority_attributes_param: priorityAttributes ?? [],
  });
  if (error) throw error;
}

// "Business Profile Phase 1" addendum (see CLAUDE.md) -- "What You Can
// Accommodate." Reuses the exact same 'solo'/'friends'/'groups'/'date'
// party_type vocabulary gatherings/business_experiences already use --
// no second taxonomy. Same narrow-RPC shape as setBusinessPriorityAttributes.
export async function setBusinessAccommodations(partnerId, partyTypes) {
  const { error } = await supabase.rpc('set_business_accommodations', {
    partner_id_param: partnerId,
    party_types_param: partyTypes ?? [],
  });
  if (error) throw error;
}

// Same addendum -- the "Timing" half of "What You Want More Of." Reuses
// the exact 'morning'/'afternoon'/'evening'/'weekend' vocabulary
// utils/timeContext.js's getTimePeriod() already establishes client-side.
export async function setBusinessPriorityTimeWindows(partnerId, timeWindows) {
  const { error } = await supabase.rpc('set_business_priority_time_windows', {
    partner_id_param: partnerId,
    time_windows_param: timeWindows ?? [],
  });
  if (error) throw error;
}

// Owner item 56 follow-up: an optional, ADDITIVE exact time-of-day window ("4-7 PM") supplementing the coarse
// priority_time_windows buckets above -- a preference for the kind of opportunity to see ranked higher, never an
// availability promise. start/end are 'HH:MM' strings (or both null to clear); same narrow-RPC shape as its siblings.
export async function setBusinessPriorityTimeRange(partnerId, start, end) {
  const { error } = await supabase.rpc('set_business_priority_time_range', {
    partner_id_param: partnerId,
    start_param: start ?? null,
    end_param: end ?? null,
  });
  if (error) throw error;
}

// "Intelligent demand inbox" Phase 2 (CLAUDE.md, Sep 3 2026) -- business
// occasion-appetite preferences ("what would you like more customers
// for"). Reuses the exact same real OCCASION_OPTIONS vocabulary Phase 1's
// business_requests.occasion column already established -- no second
// taxonomy. Same narrow-RPC shape as setBusinessPriorityAttributes/
// setBusinessPriorityTimeWindows above.
// Item 86: "What do you want more of?" in ONE transaction (set_business_want_more, migration 20270227). A conflict, an invalid
// value or a failure in any part saves nothing.
export async function setBusinessWantMore(partnerId, { priorityAttributes, timeWindows, timeStart, timeEnd, occasions }) {
  const { error } = await supabase.rpc('set_business_want_more', {
    partner_id_param: partnerId,
    priority_attributes_param: priorityAttributes ?? [],
    time_windows_param: timeWindows ?? [],
    start_param: timeStart ?? null,
    end_param: timeEnd ?? null,
    occasions_param: occasions ?? [],
  });
  if (error) throw error;
}

export async function setBusinessPriorityOccasions(partnerId, occasions) {
  const { error } = await supabase.rpc('set_business_priority_occasions', {
    partner_id_param: partnerId,
    occasions_param: occasions ?? [],
  });
  if (error) throw error;
}

// "Occasions we offer" -- the explicit capability list (migration 20270101), separate from the
// "want more" appetite signal above.
export async function setBusinessOfferedOccasions(partnerId, occasions) {
  const { error } = await supabase.rpc('set_business_offered_occasions', {
    partner_id_param: partnerId,
    occasions_param: occasions ?? [],
  });
  if (error) throw error;
}

// Item 63: 'indoor' | 'outdoor' | 'weather_dependent' | null (= not said, no weather effect). Migration 20270162.
export async function setBusinessWeatherSetting(partnerId, setting) {
  const { error } = await supabase.rpc('set_business_weather_setting', {
    partner_id_param: partnerId,
    setting_param: setting ?? null,
  });
  if (error) throw error;
}

// Owner item 86: what the business does NOT accommodate (no_children / no_pets / adults_18_plus / adults_21_plus; [] clears). Migration 20270222.
// Item 86 (migration 20270226): the server's own rule, asked without saving. kind: 'profile' | 'experience' | 'package' |
// 'availability'; patch = the values being edited. Returns the exact conflict lines ([] = none). Never decides anything itself.
export async function checkBusinessSettingConflicts(partnerId, kind, patch) {
  const { data, error } = await supabase.rpc('check_business_setting_conflicts', {
    partner_id_param: partnerId, kind_param: kind, patch_param: patch ?? {},
  });
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

export async function setBusinessNotAccommodated(partnerId, keys) {
  const { error } = await supabase.rpc('set_business_not_accommodated', { partner_id_param: partnerId, keys_param: keys ?? [] });
  if (error) throw error;
}

// Item 86: the businesses that conflict with what the person's words state, decided by the server's ONE rule (_business_declines,
// migration 20270223; the same rule routing and auto-offers use). Map partnerId -> reason. Best-effort: a failure keeps everyone.
export async function getDeclinedBusinesses(partnerIds, facts) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))].slice(0, 100);
  if (ids.length === 0 || !facts) return new Map();
  const { data, error } = await supabase.rpc('get_declined_businesses', {
    partner_ids_param: ids,
    party_size_param: facts.partySize ?? null,
    children_param: !!facts.children,
    pets_param: !!facts.pets,
    wants_outdoor_param: !!facts.wantsOutdoor,
    wants_indoor_param: !!facts.wantsIndoor,
    walk_in_param: !!facts.walkIn,
  });
  if (error) return new Map();
  return new Map((data ?? []).map((r) => [r.partner_id, r.reason]));
}

// Owner item 72: how customers come in (walk_in / reservation_recommended / reservation_required / request_required; null clears).
// Drives the consumer CTA (utils/primaryAction.js businessPrimaryAction). Setting it also drops the legacy reservation_required attribute.
export async function setBusinessBookingMode(partnerId, mode) {
  const { error } = await supabase.rpc('set_business_booking_mode', { partner_id_param: partnerId, mode_param: mode ?? null });
  if (error) throw error;
}

// Owner item 71: the owner's declared weekly hours (null clears them -> "unknown", never "closed"). Validated server-side by the
// same rules as utils/operatingStatus.js operatingHoursProblem().
export async function setBusinessOperatingHours(partnerId, hours) {
  const { error } = await supabase.rpc('set_business_operating_hours', {
    partner_id_param: partnerId,
    hours_param: hours ?? null,
  });
  if (error) throw error;
}

// Business phone + website (migration 20270423): private to the business's managers (and admins), never on brand_partners.
// null = none saved yet. Throws on refusal (not a manager) or a network failure.
export async function getBusinessContactDetails(partnerId) {
  const { data, error } = await supabase.rpc('get_business_contact_details', { partner_id_param: partnerId });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

// Saves both (empty = cleared); returns what the server stored (normalised). Refusals carry hint invalid_phone /
// invalid_website / not_business_manager / account_suspended.
export async function setBusinessContactDetails(partnerId, { phone, website }) {
  const { data, error } = await supabase.rpc('set_business_contact_details', {
    partner_id_param: partnerId,
    phone_param: phone ?? null,
    website_param: website ?? null,
  });
  if (error) throw error;
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

// partnerId -> the partner row (name, place, attributes, hours, pulse, booking_mode) for the open-now resolver and the item-72 action on typed-ask
// business results. Best-effort: a failure is an empty map, which makes every business "unknown" (never "closed").
export async function getPartnerOperatingInfo(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase
    .from('brand_partners')
    .select('id, name, latitude, longitude, location_source, address, attributes, operating_hours, availability_pulse, availability_pulse_updated_at, booking_mode, max_group_size, private_room_capacity, outdoor_capacity, dietary_options, cuisine, accommodates_party_types, weather_setting')
    .in('id', ids);
  if (error) return new Map();
  return new Map((data ?? []).map((r) => [r.id, r]));
}

// partnerId -> weather_setting for the intent resolver's business results (item 63). Best-effort: a failure is an empty map
// (no weather effect), never a broken search. brand_partners is publicly readable for active partners.
export async function getPartnerWeatherSettings(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from('brand_partners').select('id, weather_setting').in('id', ids);
  if (error) return new Map();
  return new Map((data ?? []).filter((r) => r.weather_setting).map((r) => [r.id, r.weather_setting]));
}

// "Business Story" plan, Phase 3 -- a real, coarse, self-reported
// "how's business right now" signal (open/limited/full), deliberately
// not the deeper capacity-rules business_fulfillment_policies mechanism.
// updated_at is stamped server-side inside the RPC, never client-
// supplied, so a business can't forge freshness.
//
// 20270415: a new or changed note goes through Nearby's content check (the server refuses it otherwise) and returns the
// check's result ({ published, blocked }); a status tap with the same note, or no note, saves directly ({ published: true }).
export async function setBusinessAvailabilityPulse(partnerId, pulse, note = null, previousNote = null) {
  if (pulseNoteNeedsScreening(note, previousNote)) {
    return callNoteScreening({ partnerId, targetType: 'availability_note', pulse, note: cleanNote(note) }, "Couldn't save your status right now.");
  }
  const { error } = await supabase.rpc('set_business_availability_pulse', {
    partner_id_param: partnerId,
    pulse_param: pulse,
    note_param: cleanNote(note),
  });
  if (error) throw error;
  return { published: true, blocked: false };
}

export async function callNoteScreening(payload, fallbackMessage) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('You need to be signed in to do that.');
  const response = await functionFetch(functionUrl('screen-business-content'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok && !result?.riskTier) throw serviceError(response, result, fallbackMessage);
  return result;
}

// "Business Story" plan, Phase 6 -- Signature Experiences. One shared
// select, no separate "public" variant needed: business_experiences'
// own RLS policy already does the real work (active=true rows visible
// to anyone, inactive rows visible only to the owner) -- the dashboard
// calling this as the real owner naturally gets every experience
// (including inactive, so they can manage/reactivate them); the public
// BusinessProfileScreen calling this as any other viewer naturally only
// gets the active ones. Same "RLS is the actual enforcement, this is a
// thin wrapper" posture as everywhere else in this file.
export async function getBusinessExperiences(partnerId) {
  const { data, error } = await supabase
    .from('business_experiences')
    .select('*')
    .eq('partner_id', partnerId)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function createBusinessExperience(partnerId, { title, description, icon, attributes, priceLevel, partyType, aiSuggested = false, mediaPath = null, mediaType = null }) {
  const { data, error } = await supabase.rpc('create_business_experience', {
    partner_id_param: partnerId,
    title_param: title,
    description_param: description ?? null,
    icon_param: icon ?? null,
    attributes_param: attributes ?? [],
    price_level_param: priceLevel ?? null,
    party_type_param: partyType ?? null,
    ai_suggested_param: aiSuggested,
    media_path_param: mediaPath,
    media_type_param: mediaType,
  });
  if (error) throw error;
  return data;
}

// Editing (as opposed to creating) always drops ai_suggested to false
// server-side, inside the RPC itself -- matches the table's own real
// provenance rule (a kept-unmodified suggestion stays flagged, an edited
// one no longer honestly qualifies).
export async function updateBusinessExperience(experienceId, { title, description, icon, attributes, priceLevel, partyType, active = true, mediaPath = null, mediaType = null }) {
  const { error } = await supabase.rpc('update_business_experience', {
    experience_id_param: experienceId,
    title_param: title,
    description_param: description ?? null,
    icon_param: icon ?? null,
    attributes_param: attributes ?? [],
    price_level_param: priceLevel ?? null,
    party_type_param: partyType ?? null,
    active_param: active,
    media_path_param: mediaPath,
    media_type_param: mediaType,
  });
  if (error) throw error;
}

export async function deleteBusinessExperience(experienceId) {
  const { error } = await supabase.rpc('delete_business_experience', { experience_id_param: experienceId });
  if (error) throw error;
}

export async function getBusinessFollowerCount(partnerId) {
  // Deliberately calls the narrow get_business_follower_count() RPC, not
  // get_business_dashboard_stats — that one now checks the caller actually
  // owns the partner (see 20260807_business_rpc_ownership_check.sql) and
  // returns zero for anyone else, since it also carries redemption/repeat-
  // redeemer figures that are the owner's own business-performance metrics,
  // not something a regular user browsing a public profile should see.
  const { data, error } = await supabase.rpc('get_business_follower_count', { partner_id_param: partnerId });
  if (error) {
    console.error('getBusinessFollowerCount error', error);
    return 0;
  }
  return data ?? 0;
}

export async function getBusinessPublicGatherings(partnerId) {
  // Public profile only — a business's private/women-only gatherings
  // (if any) stay out of a page anyone can browse to.
  const { data, error } = await supabase
    .from('gatherings')
    .select('id, title, scheduled_at, interest_tag, cover_photo_path')
    .eq('hosting_partner_id', partnerId)
    .eq('is_public', true)
    .eq('discoverable', true)
    .gte('scheduled_at', new Date().toISOString())
    .order('scheduled_at', { ascending: true });
  if (error) {
    console.error('getBusinessPublicGatherings error', error);
    return [];
  }
  return data ?? [];
}

export async function getBusinessActiveOffers(partnerId) {
  const { data, error } = await supabase
    .from('brand_offers')
    .select('*')
    .eq('partner_id', partnerId)
    .eq('active', true)
    .is('gathering_id', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
    .order('created_at', { ascending: false });
  if (error) {
    console.error('getBusinessActiveOffers error', error);
    return [];
  }
  return data ?? [];
}

export async function getMyManagedPartner() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return null;

  const { data: profile } = await readMyProfile('managed_partner_id');
  if (!profile?.managed_partner_id) return null;

  const { data: partner } = await supabase.from('brand_partners').select('*').eq('id', profile.managed_partner_id).single();
  return partner;
}

// P2 remediation item 11 (CLAUDE.md): the real, previously-flagged gap --
// "the owner sees only the one-time 'Submitted for Review' alert, with no
// persistent state anywhere telling them a change is still pending once
// they navigate away." Closes it by reading the same
// business_content_screening_results table directly -- RLS already lets
// an owner SELECT their own rows (see
// 20260906_business_content_screening.sql's "Business owners can view
// their own screening history" policy), so this is a plain query, no new
// RPC needed.
//
// "Genuinely still pending" mirrors the exact fix the admin queue's own
// widened filter already established (CLAUDE.md, Decision 6 Phase 5):
// review_outcome is null alone isn't enough -- a real LOW-tier row is
// also review_outcome: null (it was never reviewed because it never
// needed to be, not because it's still pending). Only a submission-source
// medium/uncertain row (an edit genuinely not live yet) or a resweep-
// source high/medium/uncertain row (already-live content flagged for a
// human to look at, never auto-blocked for a resweep) counts.
export async function getMyPendingContentScreenings(partnerId) {
  if (!partnerId) return [];
  const { data, error } = await supabase
    .from('business_content_screening_results')
    .select('id, target_type, source, risk_tier, created_at')
    .eq('partner_id', partnerId)
    .is('review_outcome', null)
    .or('risk_tier.in.(medium,uncertain),and(source.eq.resweep,risk_tier.eq.high)')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('getMyPendingContentScreenings error', error);
    return [];
  }
  return data ?? [];
}

// Business Partner acquisition experience, Milestone 4 (see CLAUDE.md): a real, fire-and-forget
// log of the one honestly-distinguishable "how did they get here" signal this app has --
// deep_link (Milestone 3's nearby://business/:id link, QR or shared) vs in_app (anything else).
// Matches logBusinessAcquisitionEvent's own established non-critical-write philosophy exactly --
// a failed log call never blocks or surfaces an error on the profile screen it's attached to.
export async function logBusinessProfileView(partnerId, source) {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const myId = sessionData?.session?.user?.id;
    if (!myId) return;
    await supabase.from('business_profile_views').insert({ partner_id: partnerId, viewer_id: myId, source });
  } catch (e) {
    console.log('logBusinessProfileView failed (non-fatal):', e.message);
  }
}

export async function getBusinessDiscoveryStats(partnerId) {
  const { data, error } = await supabase.rpc('get_business_discovery_stats', { partner_id_param: partnerId });
  if (error) throw error;
  return data;
}

export async function getMyBusinessOffers(partnerId, opts = {}) {
  const { data, error } = await supabase
    .from('brand_offers')
    .select('*')
    .eq('partner_id', partnerId)
    .order('created_at', { ascending: false });

  if (error) return readFailure(error, 'getMyBusinessOffers', opts);
  return data ?? [];
}

export async function createBusinessOffer({ partnerId, title, description, rewardType, redemptionInstructions, gatheringId = null, redemptionLimit = null, targetInterestTag = null, unlockScope = null, unlockCommunityId = null, unlockMinMembers = null }) {
  // Gathering-specific rewards default to expiring 48 hours after
  // the gathering itself — without this, an offer attached to one
  // event would otherwise stay redeemable forever, since it has no
  // expiration tied to the event's own timing.
  let expiresAt = null;
  if (gatheringId) {
    const { data: gathering } = await supabase.from('gatherings').select('scheduled_at').eq('id', gatheringId).single();
    if (gathering?.scheduled_at) {
      expiresAt = new Date(new Date(gathering.scheduled_at).getTime() + 48 * 60 * 60 * 1000).toISOString();
    }
  }

  const { error } = await supabase
    .from('brand_offers')
    .insert({
      partner_id: partnerId,
      title,
      description,
      reward_type: rewardType,
      redemption_instructions: redemptionInstructions,
      active: true,
      gathering_id: gatheringId,
      expires_at: expiresAt,
      redemption_limit: redemptionLimit,
      target_interest_tag: targetInterestTag,
      unlock_scope: unlockScope,
      unlock_community_id: unlockScope === 'community' ? unlockCommunityId : null,
      unlock_min_members: unlockScope ? unlockMinMembers : null,
    });

  if (error) throw error;
}

export async function toggleOfferActive(offerId, active) {
  const { error } = await supabase.from('brand_offers').update({ active }).eq('id', offerId);
  if (error) throw error;
}

export async function isFollowingBusiness(partnerId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return false;

  const { data } = await supabase
    .from('business_followers')
    .select('id')
    .eq('user_id', myId)
    .eq('brand_partner_id', partnerId)
    .maybeSingle();

  return !!data;
}

export async function unfollowBusiness(partnerId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  const { error } = await supabase
    .from('business_followers')
    .delete()
    .eq('user_id', myId)
    .eq('brand_partner_id', partnerId);

  if (error) throw error;
}

export async function followBusiness(brandPartnerId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;

  const { error } = await supabase
    .from('business_followers')
    .insert({ user_id: myId, brand_partner_id: brandPartnerId });

  // Already following is fine, not an error
  if (error && error.code !== '23505') throw error;
}

export async function redeemOffer(offerId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  // A claim isn't proof a redemption actually happened — the returned
  // confirmation_code is what the business owner enters (via
  // confirmOfferRedemption) to attest the visit was real. Only confirmed
  // redemptions count toward billing (see get_partner_billing_estimate /
  // generate_monthly_invoices).
  const { data, error } = await supabase
    .from('offer_redemptions')
    .insert({ offer_id: offerId, user_id: userId })
    .select('confirmation_code')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new Error('ALREADY_REDEEMED');
    }
    if (error.message?.includes('REDEMPTION_LIMIT_REACHED')) {
      throw new Error('REDEMPTION_LIMIT_REACHED');
    }
    throw error;
  }

  return { confirmationCode: data.confirmation_code };
}

export async function confirmOfferRedemption(code) {
  const { data, error } = await supabase.rpc('confirm_offer_redemption', { code_param: code.trim() });
  if (error) throw error;
  return data;
}

// Item 40: 'free' | '$' | '$$' | '$$$' | null (= not said, no price effect). Migration 20270192.
export async function setBusinessPriceLevel(partnerId, level) {
  const { error } = await supabase.rpc('set_business_price_level', { partner_id_param: partnerId, level_param: level ?? null });
  if (error) throw error;
}

// Item 80: largest group the business can host, total people (1-5000), or null = not said. Migration 20270216.
// Item 82: typical spend per person, whole dollars 1-1000, or null = not said. Migration 20270218.
export async function setBusinessTypicalSpend(partnerId, amount) {
  const { error } = await supabase.rpc('set_business_typical_spend', { partner_id_param: partnerId, amount_param: amount ?? null });
  if (error) throw error;
}

export async function setBusinessMaxGroupSize(partnerId, size) {
  const { error } = await supabase.rpc('set_business_max_group_size', { partner_id_param: partnerId, max_group_size_param: size ?? null });
  if (error) throw error;
}

// Item 81: a space's capacity ('private_room' | 'outdoor'), total people, or null. Needs that capability declared. Migration 20270217.
export async function setBusinessSpaceCapacity(partnerId, space, size) {
  const { error } = await supabase.rpc('set_business_space_capacity', { partner_id_param: partnerId, space_param: space, capacity_param: size ?? null });
  if (error) throw error;
}

// Item 88: the dietary options the business DECLARES it offers (the request dietary vocabulary; [] clears). Migration 20270230.
export async function setBusinessDietaryOptions(partnerId, keys) {
  const { error } = await supabase.rpc('set_business_dietary_options', { partner_id_param: partnerId, keys_param: Array.isArray(keys) ? keys : [] });
  if (error) throw error;
}

// Item 50 (age range): a descriptive suited-age range, 0..17 (item 87 lock), either bound may be null. Migration 20270199.
export async function setBusinessSuitedAges(partnerId, min, max) {
  const { error } = await supabase.rpc('set_business_suited_ages', { partner_id_param: partnerId, min_param: min ?? null, max_param: max ?? null });
  if (error) throw error;
}

// partnerId -> { ageMin, ageMax } for the intent resolver's business results. Best-effort: a failure is an empty map (no nudge).
export async function getPartnerSuitedAges(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from('brand_partners').select('id, suited_age_min, suited_age_max').in('id', ids);
  if (error) return new Map();
  return new Map((data ?? []).filter((r) => r.suited_age_min != null || r.suited_age_max != null).map((r) => [r.id, { ageMin: r.suited_age_min, ageMax: r.suited_age_max }]));
}

// partnerId -> price_level for the intent resolver's business results. Best-effort: a failure is an empty map (no nudge).
export async function getPartnerPriceInfo(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from('brand_partners').select('id, price_level, typical_spend_per_person').in('id', ids);
  if (error) return new Map();
  return new Map((data ?? []).filter((r) => r.price_level || r.typical_spend_per_person)
    .map((r) => [r.id, { level: r.price_level ?? null, spend: r.typical_spend_per_person ?? null }]));
}
