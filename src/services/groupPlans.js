import { readFailure } from '../utils/loadParts';
import { supabase } from './supabase';
import { throwSingleError } from '../utils/notFound';

// "Nearby V3/V4" plan, Phase D (see CLAUDE.md) -- group intent becoming a
// real, jointly-consented business request. Every write here goes through
// a SECURITY DEFINER RPC, matching this schema's own established "no
// direct client INSERT/UPDATE on a lifecycle table" convention. No new
// social surface: every candidate participant still has to come from a
// real, already-open business_requests row belonging to someone the
// caller is genuinely connected to -- the exact same connected-set
// definition Tier 2 / Layer 3 already use, re-validated server-side, not
// trusted from the client.

// Real people you're connected to who already have a real, open request
// in the same category (and, when the source request has one, the same
// date) -- the actual candidate list for "make this a group plan?".
// Reuses the existing Tier 2 RPC verbatim rather than inventing a second
// "who could join a group plan" query.
export async function getGroupPlanCandidates({ category, date = null } = {}) {
  const { data, error } = await supabase.rpc('get_connected_open_business_requests', {
    category_param: category,
    date_start_param: date,
    date_end_param: date,
  });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Finding G.1 (Aug 15 2026 connectivity audit): group plans had no
// aggregate visibility surface anywhere -- the only way to discover one
// was a push notification tap. Real commitments only: every accepted-
// participant's own confirmed proposal, with the real resulting
// business_requests row it produced (still open, or already fulfilled) --
// no fabricated status, no pending/invited-only rows (those belong on the
// pending-invites count, not "your plans").
export async function getMyGroupPlans() {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data: participations } = await supabase
    .from('group_plan_participants')
    .select('proposal_id')
    .eq('user_id', myId)
    .eq('status', 'accepted');
  const proposalIds = (participations ?? []).map((row) => row.proposal_id);
  if (proposalIds.length === 0) return [];

  const { data: requests } = await supabase
    .from('business_requests')
    .select('id, raw_text, category, status, date, party_size, group_plan_id')
    .in('group_plan_id', proposalIds)
    .in('status', ['open', 'fulfilled']);

  return requests ?? [];
}

// Finding G.1's other real half: a pending group-plan invite (rule 1,
// explicit per-participant consent) had no path into Activity's own
// "Needs Your Attention" cluster, the exact place every other pending
// invite/request in this app already surfaces.
export async function getMyPendingGroupPlanInvites(opts = {}) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];

  const { data, error } = await supabase
    .from('group_plan_participants')
    .select('proposal_id, group_plan_proposals!inner(status, category, profiles!group_plan_proposals_initiator_id_fkey(display_name))')
    .eq('user_id', myId)
    .eq('status', 'invited')
    .eq('group_plan_proposals.status', 'pending');
  if (error) return readFailure(error, 'getMyPendingGroupPlanInvites', opts);

  return (data ?? []).map((row) => ({
    proposalId: row.proposal_id,
    category: row.group_plan_proposals?.category,
    initiatorName: row.group_plan_proposals?.profiles?.display_name ?? 'Someone you know',
  }));
}

export async function proposeGroupPlan(sourceRequestId, inviteeSourceRequestIds) {
  const { data, error } = await supabase.rpc('propose_group_plan', {
    source_request_id_param: sourceRequestId,
    invitee_source_request_ids_param: inviteeSourceRequestIds,
  });
  if (error) throw new Error(error.message);
  return data; // proposal id
}

// Item 36 chain 1 ("I want dinner" -> restaurants -> friends/match ->
// availability -> plan -> reservation, CLAUDE.md): the counterpart to
// proposeGroupPlan() above for the far more common case -- inviting a
// specific connected friend or match into a request you've ALREADY
// submitted, rather than only merging with someone who happened to
// already have their own open request in the same category. Reuses the
// exact same underlying group-plan consent architecture (see
// invite_to_business_request's own migration comment,
// 20261007_invite_to_business_request.sql).
export async function inviteToBusinessRequest(requestId, inviteeIds) {
  const { data, error } = await supabase.rpc('invite_to_business_request', {
    request_id_param: requestId,
    invitee_ids_param: inviteeIds,
  });
  if (error) throw new Error(error.message);
  return data; // { proposalId, invitedCount }
}

export async function respondToGroupPlan(proposalId, accept) {
  const { data, error } = await supabase.rpc('respond_to_group_plan', {
    proposal_id_param: proposalId,
    accept_param: accept,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Never a silent average -- the caller must pass a real number within the
// real range the group's own individual budgets support (or null to
// clear it back to "not yet decided"). Changing it after someone already
// accepted resets their consent server-side; the client doesn't need to
// do anything extra for that, just be ready for a participant's status to
// go back to 'invited' on the next fetch.
export async function setGroupPlanBudget(proposalId, agreedBudgetMax) {
  const { data, error } = await supabase.rpc('set_group_plan_budget', {
    proposal_id_param: proposalId,
    agreed_budget_max_param: agreedBudgetMax,
  });
  if (error) throw new Error(error.message);
  return data;
}

// excludeUserIds: participants to explicitly leave out even if they
// already accepted ("continue without Sarah"). Anyone who never accepted
// at all is automatically left out server-side -- no need to list them.
export async function confirmGroupPlan(proposalId, excludeUserIds = []) {
  const { data, error } = await supabase.rpc('confirm_group_plan', {
    proposal_id_param: proposalId,
    exclude_user_ids_param: excludeUserIds,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function cancelGroupPlan(proposalId) {
  const { data, error } = await supabase.rpc('cancel_group_plan', { proposal_id_param: proposalId });
  if (error) throw new Error(error.message);
  return data;
}

export async function leaveGroupPlan(proposalId) {
  const { data, error } = await supabase.rpc('leave_group_plan', { proposal_id_param: proposalId });
  if (error) throw new Error(error.message);
  return data;
}

// Closes the disclosed gap named in CLAUDE.md's Group Plans sections: the
// existing exclude-picker (confirmGroupPlan's own excludeUserIds) only ever
// takes effect at the moment of confirming -- this removes someone right
// now, while the proposal is still pending and the initiator isn't ready
// to confirm yet. Initiator-only, pending-proposals-only, server-enforced.
export async function removeGroupPlanParticipant(proposalId, targetUserId) {
  const { data, error } = await supabase.rpc('remove_group_plan_participant', {
    proposal_id_param: proposalId,
    target_user_id_param: targetUserId,
  });
  if (error) throw new Error(error.message);
  return data;
}

// One confirmation per (offer, participant). Returns allConfirmed=false
// with the running count until every currently-accepted participant has
// confirmed -- the real accept only fires on the last one. Item 119: on a two-time reply each participant confirms a
// time too (chosenTime; confirming again changes it) and it books only when everyone chose the same time.
// Item 118: seenRevision = the offer revision this participant saw (a revision clears every earlier confirmation).
export async function confirmGroupPlanOffer(proposalId, offerId, chosenTime = null, seenRevision = 0) {
  const { data, error } = await supabase.rpc('confirm_group_plan_offer', {
    proposal_id_param: proposalId,
    offer_id_param: offerId,
    chosen_time_param: chosenTime,
    seen_revision_param: Number(seenRevision ?? 0),
  });
  if (error) throw new Error(error.message);
  return data;
}

// Full detail for the GroupPlan screen: the proposal itself, every real
// participant (with their display name/photo, resolved via a join --
// RLS already scopes group_plan_participants to the caller's own group,
// so this is safe to fetch broadly), and, once confirmed, the resulting
// request's own offers plus who has confirmed each one so far.
export async function getGroupPlanDetail(proposalId) {
  const { data: proposal, error: proposalError } = await supabase
    .from('group_plan_proposals')
    .select('*')
    .eq('id', proposalId)
    .single();
  throwSingleError(proposalError); // a deleted/invisible proposal reads as not found (item 139)

  const { data: participants, error: participantsError } = await supabase
    .from('group_plan_participants')
    .select('*, profiles(display_name, photo_url)')
    .eq('proposal_id', proposalId)
    .order('created_at', { ascending: true });
  if (participantsError) throw new Error(participantsError.message);

  let offers = [];
  let confirmations = [];
  // "The Offer System" Phase 4 (see CLAUDE.md's own plan, Decision 3):
  // the first shipped Social Offer surface -- a confirmed participant's
  // real offer on this exact group plan's own shared request, visible to
  // the whole roster via social_offers' own additive group-plan RLS
  // policy.
  let socialOffers = [];
  if (proposal.resulting_request_id) {
    const { data: offerRows, error: offersError } = await supabase
      .from('business_request_offers')
      .select('*, brand_partners(name, logo_url)')
      .eq('request_id', proposal.resulting_request_id)
      .order('created_at', { ascending: true });
    if (offersError) throw new Error(offersError.message);
    offers = offerRows ?? [];

    const { data: confirmRows, error: confirmError } = await supabase
      .from('group_plan_offer_confirmations')
      .select('offer_id, user_id, chosen_time')
      .eq('proposal_id', proposalId);
    if (confirmError) throw new Error(confirmError.message);
    confirmations = confirmRows ?? [];

    const { data: socialOfferRows, error: socialOffersError } = await supabase
      .from('social_offers')
      .select('*, profiles(display_name, photo_url)')
      .eq('request_id', proposal.resulting_request_id)
      .order('created_at', { ascending: true });
    if (socialOffersError) throw new Error(socialOffersError.message);
    socialOffers = socialOfferRows ?? [];
  }

  return { proposal, participants: participants ?? [], offers, confirmations, socialOffers };
}

// Each participant declares their OWN dietary needs (owner-only table; never visible to other participants). When the
// initiator confirms, the union of accepted participants' needs goes on the one request businesses see, unattributed.
export async function getMyGroupPlanDietary(proposalId) {
  const { data: sessionData } = await supabase.auth.getSession();
  const myId = sessionData?.session?.user?.id;
  if (!myId) return [];
  const { data, error } = await supabase
    .from('group_plan_participant_dietary')
    .select('dietary')
    .eq('proposal_id', proposalId)
    .eq('user_id', myId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.dietary ?? [];
}

export async function setMyGroupPlanDietary(proposalId, dietary) {
  const { error } = await supabase.rpc('set_my_group_plan_dietary', {
    proposal_id_param: proposalId,
    dietary_param: dietary,
  });
  if (error) throw new Error(error.message);
}
