// "Group planning for an Occasion" (CLAUDE.md, direct user follow-up to the
// Occasion rename/simplify pass). User's own example: "Sarah's 30th
// Birthday," invite 8 friends, everyone proposes/votes on what to do
// (Italian dinner / Bowling / Concert), Nearby turns the winner into a real
// plan via the existing business pipeline
// (CelebrateSomethingScreen.js's own 'options' step -- see
// resolveDecidedGroupPlanParams below). DB layer:
// supabase/migrations/20261020_occasion_group_plans.sql. Every write here
// goes through a SECURITY DEFINER RPC, same "no direct client INSERT/UPDATE
// on a lifecycle table" convention this schema always uses.
import { supabase } from './supabase';
import { screenForGuestPage } from './userContentScreening';
import { notFoundError } from '../utils/notFound';

export async function createOccasionGroupPlan({
  occasionType,
  title,
  whoForName = null,
  whoForFriendId = null,
  whenPreset = null,
  scheduledDate = null,
  inviteeIds = [],
  surpriseMode = false,
  // Item 66 (CLAUDE.md, "Add collaborative planning"): a real, explicit,
  // per-person budget range -- never AI-inferred, honestly null when the
  // organizer leaves it unset.
  budgetMin = null,
  budgetMax = null,
  // Item 95 (CLAUDE.md, "Ask 'How important is the occasion?'"): a real,
  // explicit 'simple'/'special'/'go_all_out' answer -- never AI-inferred,
  // honestly null when the organizer leaves it unset.
  experienceLevel = null,
}) {
  await screenForGuestPage([title]);  // 20270447: shown on the guest invite page only once screened
  const { data, error } = await supabase.rpc('create_occasion_group_plan', {
    occasion_type_param: occasionType,
    title_param: title,
    who_for_name_param: whoForName,
    who_for_friend_id_param: whoForFriendId,
    when_preset_param: whenPreset,
    scheduled_date_param: scheduledDate,
    invitee_ids_param: inviteeIds,
    surprise_mode_param: surpriseMode,
    budget_min_param: budgetMin,
    budget_max_param: budgetMax,
    experience_level_param: experienceLevel,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Item 66: the host can promote any joined participant to co-organizer --
// gains exactly one real new power (inviteMoreToOccasionGroupPlan below),
// never decide/cancel authority. Passing false demotes back to a plain
// guest.
export async function setOccasionGroupPlanOrganizer(planId, userId, isOrganizer) {
  const { error } = await supabase.rpc('set_occasion_group_plan_organizer', {
    plan_id_param: planId,
    user_id_param: userId,
    is_organizer_param: isOrganizer,
  });
  if (error) throw new Error(error.message);
}

// Item 66: host or a joined organizer can invite more real friends/matches
// to vote, mid-voting -- same eligibility/surprise-mode-skip rules
// createOccasionGroupPlan's own initial invite already applies.
export async function inviteMoreToOccasionGroupPlan(planId, inviteeIds) {
  const { data, error } = await supabase.rpc('invite_more_to_occasion_group_plan', {
    plan_id_param: planId,
    invitee_ids_param: inviteeIds,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function respondToOccasionGroupPlan(planId, accept) {
  const { error } = await supabase.rpc('respond_to_occasion_group_plan', {
    plan_id_param: planId,
    accept,
  });
  if (error) throw new Error(error.message);
}

export async function proposeOccasionOption(planId, activityType, label = null) {
  await screenForGuestPage([label]);  // 20270447: the decided option's label on the guest invite page
  const { data, error } = await supabase.rpc('propose_occasion_option', {
    plan_id_param: planId,
    activity_type_param: activityType,
    label_param: label,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function castOccasionVote(optionId, voting) {
  const { error } = await supabase.rpc('cast_occasion_vote', {
    option_id_param: optionId,
    voting_param: voting,
  });
  if (error) throw new Error(error.message);
}

export async function getOccasionGroupPlanDetail(planId) {
  const { data, error } = await supabase.rpc('get_occasion_group_plan_detail', {
    plan_id_param: planId,
  });
  // The server answers a deleted plan, or one this person is no longer part of, with this one refusal (item 139).
  if (error && /not part of this plan/i.test(error.message ?? '')) throw notFoundError();
  if (error) throw new Error(error.message);
  if (!data) throw notFoundError();
  return data;
}

// Returns the same decided-plan shape CelebrateSomethingScreen's own
// resolveDecidedGroupPlanParams() consumes (occasionType/title/whoForName/
// whoForFriendId/whenPreset/scheduledDate/activityType/label/partySize) --
// the host is the only one who can call this (enforced server-side).
export async function decideOccasionGroupPlan(planId, optionId) {
  const { data, error } = await supabase.rpc('decide_occasion_group_plan', {
    plan_id_param: planId,
    option_id_param: optionId,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Item 67 (CLAUDE.md, "Let the group vote on businesses"): when the group's
// decided activity type is business-destined (dinner/night_out/activity),
// decideOccasionGroupPlan above moves the plan to 'voting_business' instead
// of 'decided' -- the host's device then fetches real live candidates via
// resolveIntent() (celebrateSomething.js's extractBusinessCandidateIds) and
// proposes them here. Every id is re-verified live server-side before being
// stored as a votable option -- never trusted blindly.
export async function proposeOccasionBusinessOptions(planId, availabilityIds) {
  const { data, error } = await supabase.rpc('propose_occasion_business_options', {
    plan_id_param: planId,
    availability_ids_param: availabilityIds,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Host-only, finalizes the business round -- the winning business_
// availability is re-verified live for real availability before the plan
// moves to 'decided'. The client (GroupOccasionPlanScreen's "Book It")
// still has to call the real submitBusinessRequest(preferredAvailabilityId)
// itself right after this succeeds -- this RPC only records the group's
// decision, since only the client has the host's own real device location
// submitBusinessRequest needs.
export async function decideOccasionGroupPlanBusiness(planId, optionId) {
  const { data, error } = await supabase.rpc('decide_occasion_group_plan_business', {
    plan_id_param: planId,
    option_id_param: optionId,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Escape hatch, host-only: when Nearby finds zero genuine businesses nearby
// for the decided activity type (or the host just wants to browse
// personally), falls back to exactly the pre-Item-67 behavior -- finalizes
// on the original activity-type choice. Returns the same shape
// decideOccasionGroupPlan returns for a non-business destination, so the
// caller can still hand off into CelebrateSomethingScreen via
// resolveDecidedGroupPlanParams.
export async function skipOccasionGroupPlanBusinessVote(planId) {
  const { data, error } = await supabase.rpc('skip_occasion_group_plan_business_vote', {
    plan_id_param: planId,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function cancelOccasionGroupPlan(planId) {
  const { error } = await supabase.rpc('cancel_occasion_group_plan', {
    plan_id_param: planId,
  });
  if (error) throw new Error(error.message);
}

// Item 96 (CLAUDE.md, "Add surprise mode... Eventually: Reveal plan becomes
// an action"): host-only, mirrors decide/cancel's own single-decider
// authority. Flips surprise_mode off, clears it on any real resulting
// business_requests row(s) too, and lets the previously-excluded person in
// -- a real 'invited' participant row plus a real push, server-side.
export async function revealOccasionGroupPlan(planId) {
  const { data, error } = await supabase.rpc('reveal_occasion_group_plan', {
    plan_id_param: planId,
  });
  if (error) throw new Error(error.message);
  return data;
}

// "Occasion architecture should not be a silo" (CLAUDE.md, direct user
// request): links a decided group plan to the real `plans` row that its
// downstream gathering/business_request creation already produced --
// transitions the plan's own status to 'fulfilled' once linked. Best-
// effort by design; see link_occasion_group_plan_to_plan's own SQL comment.
export async function linkOccasionGroupPlanToPlan({ groupPlanId, resultingGatheringId = null, resultingBusinessRequestId = null }) {
  const { error } = await supabase.rpc('link_occasion_group_plan_to_plan', {
    group_plan_id_param: groupPlanId,
    resulting_gathering_id_param: resultingGatheringId,
    resulting_business_request_id_param: resultingBusinessRequestId,
  });
  if (error) console.error('linkOccasionGroupPlanToPlan error', error);
}

// Item 99 (CLAUDE.md, "Let Nearby recommend when to celebrate"): host-only,
// adds up to 6 total real candidate dates (the occasion's own known target
// date, if any, is already auto-seeded as candidate #1 by
// createOccasionGroupPlan itself). Never AI-inferred -- the host picks
// these through a real native date picker.
export async function proposeOccasionGroupPlanDates(planId, dates) {
  const { data, error } = await supabase.rpc('propose_occasion_group_plan_dates', {
    plan_id_param: planId,
    dates_param: dates,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Any joined participant marks themselves free (or un-marks) for one
// specific candidate date -- the exact same insert-or-delete toggle shape
// castOccasionVote already uses for "vote"/"un-vote."
export async function markOccasionDateAvailability(dateOptionId, available) {
  const { error } = await supabase.rpc('mark_occasion_date_availability', {
    date_option_id_param: dateOptionId,
    available_param: available,
  });
  if (error) throw new Error(error.message);
}

// Host-only -- the real "Plan for Saturday?" action. Sets the plan's own
// real scheduled_date and notifies every other joined participant.
export async function setOccasionGroupPlanDate(planId, scheduledDate) {
  const { error } = await supabase.rpc('set_occasion_group_plan_date', {
    plan_id_param: planId,
    scheduled_date_param: scheduledDate,
  });
  if (error) throw new Error(error.message);
}

// Items 105 & 106 (CLAUDE.md, "make invitations frictionless" extended to
// Occasion plans): host/organizer invites someone by name who isn't (yet)
// a Nearby user. Returns a real, unique per-guest token immediately so the
// caller can build and share the link right away -- occasionGroupPlanGuest
// InviteShareUrl below builds the exact URL docs/occasion-invite.html reads.
export async function inviteGuestToOccasionGroupPlan(planId, guestName) {
  const { data, error } = await supabase.rpc('invite_guest_to_occasion_group_plan', {
    plan_id_param: planId,
    guest_name_param: guestName,
  });
  if (error) throw new Error(error.message);
  return data;
}

const GITHUB_PAGES_BASE = 'https://allenklein94.github.io/Nearby';

export function occasionGroupPlanGuestInviteShareUrl(guestToken) {
  return `${GITHUB_PAGES_BASE}/occasion-invite.html?t=${guestToken}`;
}

export async function getMyOccasionGroupPlans() {
  const { data, error } = await supabase.rpc('get_my_occasion_group_plans');
  if (error) {
    console.error('getMyOccasionGroupPlans error', error);
    return [];
  }
  return data ?? [];
}
