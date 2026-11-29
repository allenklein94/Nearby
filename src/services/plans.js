import { supabase } from './supabase';
import { screenForGuestPage } from './userContentScreening';
import { isTemplateNightTitle } from '../utils/guestPageText';
import { multiObjectParent } from '../utils/planDestination';
import { stopDatePrefill } from '../utils/nightDate';
import { tr } from '../i18n/translate';
import { experienceStopDestination } from '../utils/primaryAction';

// Item 52 ("Build a universal Plan object", CLAUDE.md) -- the first real
// client consumer of the `plans` table (Phase G,
// 20260914_plans_unified_object.sql). That table has existed since Sep 14
// 2026, populated additively by triggers on gatherings/business_requests/
// date_proposals, but was read by nothing in the client at all until now
// (confirmed live: the Item 51 migration, 20261014_cancellation_lifecycle_
// propagation.sql, explicitly re-verified "no `.from('plans')` call exists
// anywhere in src/" as of that pass).
//
// Locked scope, a direct user decision ("wire the client first" over
// completing the data model or building a dedicated new Plans screen):
// reuse the existing PlansScreen surface (no new navigation destination),
// and read real `plans` rows only for the two plan_types that screen had
// ZERO visibility into before this -- a solo business request (asked but
// never merged into a Group Plan) and a dating date proposal. Both used to
// be entirely invisible on "your complete commitment calendar," the exact
// ad-hoc-query gap the user's own advisor called out.
//
// Deliberately NOT touched: gathering-sourced plans. PlansScreen's existing
// getMyAttendingGatherings()/getMyGatherings() queries stay exactly as they
// are -- attending a gathering someone else hosts has no `plans` row at
// all (RLS is `created_by`-only; there's no participant concept on this
// table yet), and inventing one now would be exactly the speculative
// schema complexity the locked decision says not to add in this pass.
export async function getMyStandaloneBusinessRequestPlans() {
  const { data, error } = await supabase
    .from('plans')
    .select(
      'id, title, scheduled_at, party_size, budget_max, status, resulting_business_request_id, ' +
        'business_requests!plans_resulting_business_request_id_fkey(category, group_plan_id, status, date, time_window_start, expires_at, ' +
        'gatherings!business_requests_gathering_id_fkey(scheduled_at), business_request_offers!business_request_offers_request_id_fkey(status, proposed_time)), ' +
        // a table embedding itself takes the COLUMN hint: PostgREST rejects the constraint name here (PGRST200, checked
        // against the live API 2026-10-24), which failed this whole read and with it Plans' load
        'parent:plans!parent_plan_id(plan_type)'
    )
    .eq('plan_type', 'business_request')
    .not('resulting_business_request_id', 'is', null)
    .order('scheduled_at', { ascending: true, nullsFirst: false });
  if (error) throw new Error(error.message);

  // A request already merged into a Group Plan is already shown via
  // getMyGroupPlans() (services/groupPlans.js) -- excluded here so it
  // isn't rendered twice. business_requests.group_plan_id is not synced
  // onto plans.status (a real, disclosed gap in the Phase G migration's
  // own header comment), so this has to be checked directly rather than
  // inferred from status.
  // A request that is a stop of an experience Plan is shown under that Plan, not again here.
  // Idea "397": 'cancelled' plan rows are read too (an expired request's plan is stored 'cancelled' and stays so after
  // Reopen); utils/planHistory.js businessPlanPlacement decides from the request's own state which are listed, and where.
  return (data ?? []).filter((row) => !row.business_requests?.group_plan_id && row.parent?.plan_type !== 'experience');
}

// A date_proposal-sourced plan has no scheduled_at (a proposal is a real
// invite with a plan_text, not a fixed timestamp yet -- create_plan_from_
// date_proposal() never sets one), so there's no "upcoming vs past" split
// to make here the same way gathering rows get one; every non-cancelled
// row is just "still a live plan."
//
// Item 59 fix ("Thursday acceptance test", Journey B): a date-proposal
// row can be plan_type 'friend_hangout' now, not just 'dating_date'
// (20261015_friend_sourced_plan_type_fix.sql -- a "Plan Something
// Together" made from a Friends-tab connection is not a romantic date).
// Both are fetched here since resulting_date_proposal_id already scopes
// this query to proposal-sourced rows only (a gathering-sourced
// friend_hangout plan has resulting_gathering_id set instead, never this
// column) -- plan_type is also selected so the caller can render the
// right icon/label instead of assuming "date proposal" always means
// romantic.
export async function getMyDateProposalPlans() {
  const { data, error } = await supabase
    .from('plans')
    .select(
      'id, title, plan_type, status, resulting_date_proposal_id, ' +
        'date_proposals!plans_resulting_date_proposal_id_fkey(match_id)'
    )
    .in('plan_type', ['dating_date', 'friend_hangout'])
    .not('resulting_date_proposal_id', 'is', null)
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Universal Plan read layer (20261203_plan_read_layer.sql). `plans` is the aggregation identity: occasions and group
// occasion plans now have their own rows, and downstream gathering/business-request plans hang under them via
// parent_plan_id. get_plan_overview returns everything about ONE plan in one response -- who, occasion, group plan,
// activity, business request, offers, reservation, children, and a lifecycle of real facts. New Plan functionality
// should read through this instead of building another ad-hoc union across the underlying tables.
// Returns null when the caller has no access to the plan (or it doesn't exist).
export function normalizePlanOverview(raw) {
  if (!raw || !raw.plan) return null;
  const who = raw.who || {};
  const lifecycle = raw.lifecycle || {};
  return {
    plan: raw.plan,
    who: {
      host: who.host || null,
      forName: who.for_name || null,
      organizers: who.organizers || [],
      participants: who.participants || [],
      guestCount: who.guest_count || 0,
      attendeeCount: who.attendee_count || 0,
    },
    match: raw.match || null,
    occasion: raw.occasion || null,
    groupPlan: raw.group_plan || null,
    activity: raw.activity || null,
    businessRequest: raw.business_request || null,
    dateProposalId: raw.date_proposal_id || null,
    offers: raw.offers || [],
    reservation: raw.reservation || null,
    parent: raw.parent || null,
    children: raw.children || [],
    lifecycle: {
      status: lifecycle.status || raw.plan.status,
      hasActivity: !!lifecycle.has_activity,
      hasBusiness: !!lifecycle.has_business,
      hasOffer: !!lifecycle.has_offer,
      hasAcceptedOffer: !!lifecycle.has_accepted_offer,
      hasReservation: !!lifecycle.has_reservation,
      reservationStatus: lifecycle.reservation_status || null,
    },
  };
}

export async function getPlanOverview(planId) {
  const { data, error } = await supabase.rpc('get_plan_overview', { plan_id_param: planId });
  if (error) throw new Error(error.message);
  return normalizePlanOverview(data);
}

// Resolves the plans row behind a dating/friend match for either participant (get_plan_id_for_match; plans RLS is
// creator-only). Null when the caller isn't in the match.
export async function getPlanIdForMatch(matchId) {
  const { data, error } = await supabase.rpc('get_plan_id_for_match', { match_id_param: matchId });
  if (error) throw new Error(error.message);
  return data ?? null;
}

// Resolves the plans row behind a standalone gathering or business request for anyone who may view that plan
// (get_plan_id_for_resource -- host/requester, approved attendees, group-plan/match participants). kind is
// 'gathering' | 'business_request'. Null when there is no plan or the caller can't see it.
export async function getPlanIdForResource(kind, resourceId) {
  const { data, error } = await supabase.rpc('get_plan_id_for_resource', { kind_param: kind, resource_id_param: resourceId });
  if (error) throw new Error(error.message);
  return data ?? null;
}

// The plan that combines this gathering / request with other things (a night out, an occasion), for its "Part of:" link
// (screen-reduction audit B2). Null when there is none, it is a match's plan (the match is its chat), or the lookup fails:
// the link is extra context, so a failure just leaves it out.
export async function getMultiObjectParent(kind, resourceId) {
  try {
    const planId = await getPlanIdForResource(kind, resourceId);
    if (!planId) return null;
    return multiObjectParent(await getPlanOverview(planId));
  } catch (e) {
    console.error('getMultiObjectParent failed', e);
    return null;
  }
}

// Resolves the plans row behind an occasion (creator only -- plans RLS is creator-only) or an occasion group plan
// (host or any invited participant, via get_plan_id_for_group_plan).
export async function getPlanIdForOccasion({ occasionId = null, groupPlanId = null }) {
  if (groupPlanId) {
    const { data, error } = await supabase.rpc('get_plan_id_for_group_plan', { group_plan_id_param: groupPlanId });
    if (error) throw new Error(error.message);
    return data ?? null;
  }
  const { data, error } = await supabase.from('plans').select('id').eq('occasion_id', occasionId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

// Experience plans (20270113_experience_plans.sql): one Plan holding the stops a person picked from a "Make it a night" /
// occasion Experience, one per component. Stops point at REAL supply (an active availability posting or a gathering);
// titles/partners are resolved server-side. Nothing is booked here -- each stop continues through its own existing flow.
export async function createExperiencePlan({ title, stops, partySize = null }) {
  if (!isTemplateNightTitle(title)) await screenForGuestPage([title]);  // 20270447: a custom night title shows on the shared-night guest page only once screened
  const { data, error } = await supabase.rpc('create_experience_plan', {
    title_param: title,
    stops_param: stops.map((s) => ({
      component_key: s.componentKey,
      component_label: s.componentLabel,
      stop_type: s.stopType,
      ref_id: s.refId,
    })),
    party_size_param: partySize,
  });
  if (error) throw new Error(error.message);
  return data;
}

// partnerId -> { booking_mode, attributes } (brand_partners is publicly readable for active partners). Failure = empty map.
async function getPartnerBookingModes(partnerIds) {
  const ids = [...new Set((partnerIds ?? []).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.from('brand_partners').select('id, booking_mode, attributes').in('id', ids);
  if (error) return new Map();
  return new Map((data ?? []).map((r) => [r.id, r]));
}

export async function getPlanStops(planId) {
  const { data, error } = await supabase.rpc('get_plan_stops', { plan_id_param: planId });
  if (error) throw new Error(error.message);
  // The business's declared booking mode names a not-yet-requested stop's link (idea "383"); best-effort: none = "Request".
  const partners = await getPartnerBookingModes((data ?? []).map((s) => s.partner_id));
  return (data ?? []).map((s) => ({
    id: s.id,
    order: s.sort_order,
    componentKey: s.component_key,
    componentLabel: s.component_label,
    stopType: s.stop_type,
    refId: s.ref_id,
    partnerId: s.partner_id,
    title: s.title,
    subtitle: s.subtitle,
    category: s.category,
    requestId: s.request_id,
    state: s.stop_state,
    bookingMode: partners.get(s.partner_id)?.booking_mode ?? null,
    partnerAttributes: partners.get(s.partner_id)?.attributes ?? null,
  }));
}

// Called by AskBusiness right after a stop's request is created: binds the request to the stop so the stop (and the
// experience's status) follow that request. Best-effort by the caller -- a failure never blocks the request itself.
export async function linkExperienceStop(stopId, requestId) {
  const { error } = await supabase.rpc('link_experience_stop_request', { stop_id_param: stopId, request_id_param: requestId });
  if (error) throw new Error(error.message);
}

export const EXPERIENCE_STOP_STATE_LABEL = {
  chosen: 'Not requested yet',
  requested: 'Waiting for the business',
  offer_received: 'A business responded', // item 121/122: the reply may be availability, not an offer
  booked: "You're booked",
  done: 'Done',
  cancelled: 'Cancelled',
};
// The label in the person's language (ui.planDetail.stopState.<state>); English = the table above. Unknown state = ''.
export function experienceStopStateLabel(state) {
  return EXPERIENCE_STOP_STATE_LABEL[state] ? tr(`ui.planDetail.stopState.${state}`) : '';
}

export async function getMyExperiencePlans() {
  const { data, error } = await supabase
    .from('plans')
    .select('id, title, status, scheduled_at')
    .eq('plan_type', 'experience')
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// What a picked Experience item becomes: only real, plannable supply can be a stop (never a perk/community/etc.).
export function experienceStopFromItem(component, item) {
  if (!item || (item.type !== 'business_availability' && item.type !== 'gathering')) return null;
  const refId = item.type === 'business_availability' ? item.matchedAvailability?.availabilityId ?? item.id : item.id;
  return { componentKey: component.key, componentLabel: component.label, stopType: item.type, refId, title: item.title };
}

// Where a stop continues: the same existing flow tapping that supply anywhere else already opens.
export function navigateToExperienceStop(navigation, stop, { partySize = null, nightDate = null } = {}) {
  const destination = experienceStopDestination(stop);
  if (destination === 'gathering') {
    navigation.navigate('GatheringDetail', { gatheringId: stop.refId });
    return;
  }
  // Already requested: go see where it stands rather than asking twice.
  if (destination === 'request') {
    navigation.navigate('BusinessRequestDetail', { requestId: stop.requestId });
    return;
  }
  navigation.navigate('AskBusiness', {
    experienceStopId: stop.id ?? null,
    prefillText: '',
    prefillCategory: stop.category ?? null,
    prefillPartySize: partySize,
    ...stopDatePrefill(nightDate),
    matchedAvailability: { availabilityId: stop.refId, partnerName: stop.subtitle ?? stop.title, title: stop.title },
  });
}

// Owner-only edits to a night's stops. Reorder is cosmetic (never touches a request). Remove cancels only that stop's own
// request/reservation through the existing cancellation path, server-side (remove_experience_stop, migration 20270131).
export async function reorderExperienceStops(planId, orderedStopIds) {
  const { error } = await supabase.rpc('reorder_experience_stops', { plan_id_param: planId, ordered_stop_ids: orderedStopIds });
  if (error) throw new Error(error.message);
}

// One owner-set date for the whole night ('YYYY-MM-DD', or null to clear). Each stop's request starts from it (prefill only).
export async function setExperienceNightDate(planId, dateStr) {
  const { error } = await supabase.rpc('set_experience_night_date', { plan_id_param: planId, date_param: dateStr });
  if (error) throw new Error(error.message);
}

export async function removeExperienceStop(stopId) {
  const { data, error } = await supabase.rpc('remove_experience_stop', { stop_id_param: stopId });
  if (error) throw new Error(error.message);
  return { removed: !!data?.removed, cancelledRequest: !!data?.cancelled_request };
}

// ---- Sharing a night (view-only; migration 20270132) ----
// Owner: share with a friend/match (server refuses anyone not already connected), or make a named, expiring, revocable
// guest link for someone not on Nearby. Viewers and guests can only READ a narrow projection of the night.
const SHARE_PAGES_BASE = 'https://allenklein94.github.io/Nearby';
export function sharedNightGuestUrl(guestToken) {
  return `${SHARE_PAGES_BASE}/shared-night.html?t=${guestToken}`;
}

export async function shareExperienceWithFriend(planId, friendId) {
  const { data, error } = await supabase.rpc('share_experience_with_friend', { plan_id_param: planId, friend_id_param: friendId });
  if (error) throw new Error(error.message);
  return { alreadyShared: !!data?.alreadyShared };
}

export async function createExperienceGuestLink(planId, guestName) {
  const { data, error } = await supabase.rpc('create_experience_guest_link', { plan_id_param: planId, guest_name_param: guestName });
  if (error) throw new Error(error.message);
  return { shareId: data.shareId, guestToken: data.guestToken, guestName: data.guestName, expiresAt: data.expiresAt };
}

export async function revokeExperienceShare(shareId) {
  const { data, error } = await supabase.rpc('revoke_experience_share', { share_id_param: shareId });
  if (error) throw new Error(error.message);
  return !!data;
}

export async function leaveSharedExperience(planId) {
  const { data, error } = await supabase.rpc('leave_shared_experience', { plan_id_param: planId });
  if (error) throw new Error(error.message);
  return !!data;
}

export async function getExperienceShares(planId) {
  const { data, error } = await supabase.rpc('get_experience_shares', { plan_id_param: planId });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    kind: r.kind,
    userId: r.user_id,
    displayName: r.display_name,
    guestName: r.guest_name,
    guestToken: r.guest_token,
    expiresAt: r.expires_at,
  }));
}

// null = not shared with you (or the connection ended).
export async function getSharedNight(planId) {
  const { data, error } = await supabase.rpc('get_shared_night', { plan_id_param: planId });
  if (error) throw new Error(error.message);
  return data ?? null;
}

export async function getSharedExperiencePlans() {
  const { data, error } = await supabase.rpc('get_shared_experience_plans');
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({ id: r.id, title: r.title, status: r.status, hostName: r.host_display_name }));
}
