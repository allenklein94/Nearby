import { recordAcceptBehavior } from '../services/behaviorSignals';
import { hasMapPin } from '../utils/businessLocationMode';
import { rankReplies, fittingTime } from '../utils/replyFit';
import { hasTwoTimes, canBookWith, timeToBook } from '../utils/offerTimes';
import { offerAcceptButtonState } from '../utils/offerAcceptLock';
import { isOfferChangedError } from '../utils/offerRevision';
import { useLanguage } from '../context/LanguageContext';
import { displayClock, displayWeekdayDate } from '../i18n/display';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { presentRecoverableError } from '../utils/recoverableError';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, ScrollView, ActivityIndicator, Alert, Image, Platform, Linking, Dimensions } from 'react-native';
import * as Calendar from 'expo-calendar';
import { NLoader, SuccessAnimation, ModeTransition, OfferAcceptedMorph, RequestPulse, VisitConfirmed, RespondingStatus, showSuccessToast } from '../motion';
import { getRespondingBusinesses, subscribeToRespondingChanges, nextRespondingCheckMs } from '../services/offerResponding';
import { OfferProgressGlow } from '../motion/OfferProgressSteps';
import { SEQUENCES } from '../motion/motionBudget';
import { progressKey, visitConfirmationsToAnimate, offerStage } from '../utils/offerProgress';
import { canMarkDone, isVisitConfirmed, isMarkDoneRefusal } from '../utils/visitConfirmation';
import { loadShown, saveShown, visitConfirmedKey } from '../services/offerProgressShown';
import { acceptedWhenLine, bookedPartySize } from '../utils/acceptedBooking';
import { offerToPlanMergeNow, planMergeScroll, planTogetherYieldsToMerge, mergeTravelPath } from '../utils/offerToPlanMerge';
import { MergeTravelChip, PlanMergeLanding, PlanAssemblyLine, PlanAssemblyLogo, PlanJoinRail } from '../motion/OfferToPlanMerge';
import useReduceMotion from '../hooks/useReduceMotion';
import { useFocusEffect } from '@react-navigation/native';
import { subscribeViewedArrivals } from '../services/offerArrivals';
import { isOfferTravelPending, reportOfferTravelTarget, startOfferTravel, replyToTravel, rectInWindow, landOfferTravel, measureInWindowAsync } from '../motion/offerTravel';
import { useStripe, initStripe } from '@stripe/stripe-react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import CancellationReasonSheet from '../components/CancellationReasonSheet';
import { isAllDeclined } from '../utils/requestOutcome';
import { requestTimeline, timelineStepLine, requestNextStep, justSentLine } from '../utils/requestTimeline';
import { getBusinessRequestWithOffers, acceptBusinessOffer, cancelBusinessRequest, reopenBusinessRequest, completeBusinessReservation, cancelBusinessReservation, getPartnerAvgResponseTime, getPartnerOfferReputation, formatPartnerReliabilityLine, markBusinessOfferViewed, getSignedBusinessOfferMediaUrl, createPlanAddonRequest, getPlanAddons, removePlanAddon, setPlanItemTime, getPlanOrganizers, addPlanOrganizer, removePlanOrganizer } from '../services/businessFulfillment';
import { getPlanChatInfo } from '../services/planChat';
import { getMultiObjectParent } from '../services/plans';
import { relevantAddonTypesForOccasion, planAddonIcon, planAddonType } from '../constants/planAddons';
import useCategoryNames from '../hooks/useCategoryNames';
import { occasionIcon, occasionLabel } from '../constants/businessAttributes';
import { buildPlanTimeline, summarizePlanTimelineReadiness, buildPlanSummary, addonStateCopy, isPlanFullyConfirmed, planComesTogetherNow } from '../utils/planAddonReadiness';
import PlanComesTogether, { PlanPiece } from '../motion/PlanComesTogether';
import { buildPlanCalendarEvent, buildDirectionsUrl } from '../utils/planLogisticsActions';
import { buildOccasionPlanShareCaption } from '../utils/occasionPlanShareCard';
import { stripTrailingCelebrationIcon, buildPlanHeaderChangeKey } from '../utils/livingPlanHeader';
import OccasionPlanShareCard from '../components/OccasionPlanShareCard';
import CelebrationHeaderIcon from '../components/CelebrationHeaderIcon';
import OfferMedia from '../components/OfferMedia';
import ReportBlockModal from '../components/ReportBlockModal';
import OfferAssembly, { AssemblyStep, AssemblyGlow } from '../components/OfferAssembly';
import OfferCustomerBody, { formatProposedTime } from '../components/OfferCustomerBody';
import { presentOffer } from '../utils/offerPresentationEngine';
import { validityLabel, isOfferExpired, availableWindowLabel, nextValidityRefreshMs } from '../utils/offerMedia';
import { canDo, offerLifecycleState } from '../utils/objectLifecycle';
import { expiredRequestAction, askAgainTomorrowParams, isReopenTimePassedError } from '../utils/requestAskAgain';
import { getGatheringById } from '../services/gatherings';
import { consumerOfferAction } from '../utils/primaryAction';
import { offerCloseRefusal } from '../utils/offerCloseClock';
import useOfferCloseClock from '../hooks/useOfferCloseClock';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { sharedRequestFactsLine } from '../utils/sharedRequestFacts';
import { getGroupPlanCandidates, proposeGroupPlan, inviteToBusinessRequest } from '../services/groupPlans';
import { getConnectedPeopleWithInterests } from '../services/surpriseMe';
import { recordIntentSelection } from '../services/intentOutcomes';
import { createBusinessPaymentIntent, isStripeConfigured, STRIPE_PUBLISHABLE_KEY } from '../services/stripeConnect';
import { openUberToDestination } from '../utils/uberDeepLink';
import { PICK_DATE_KEY } from './AskBusinessScreen';
import { NearbyMark } from '../components/brand';
import { supabase } from '../services/supabase';
import LoadErrorState from '../components/LoadErrorState';
import OfferOutcomeModal from '../components/OfferOutcomeModal';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import { offerPriceLabel } from '../utils/outcomeDisplay';
import { acceptedReplyTitle, businessReplyKind, isFirstEverReply, respondingLine } from '../utils/offerCopy';
import { fetchFirstRedemptionId, fetchFirstReplyState } from '../services/offerArrivalSource';
import { isNotFound } from '../utils/notFound';
import UnavailableState from '../components/UnavailableState';
import BusinessLogoMark from '../components/BusinessLogoMark';
import { getScreenedLogos } from '../services/businessLogos';
import { logoFor } from '../utils/businessLogo';
import { SOUND_CUES } from '../utils/soundCues';
import { offerCardStyleSpec } from '../components/offerCardStyles';
import { disabledButtonStyle } from '../constants/buttonStates';

// Wording lives in ui.requestDetail.status.<status> / offerStatus.<status> / offerType.<type>; these list the known keys.
const STATUS_COPY = {
  open: { color: null },
  fulfilled: { color: 'success' }, // label comes from acceptedReplyTitle (item 121)
  expired: { color: null },
  cancelled: { color: null },
  merged: { color: 'info' },
};

// An offer's status line comes from the Offer Presentation Engine (utils/offerPresentationEngine.js, item 21).

// Offer System Phase 3 (see CLAUDE.md's own plan, Gap 3): offer_type was
// already real and stored (never hard-coded to a discount, per the
// original locked decisions) but had never actually been rendered
// anywhere on this screen -- part of Phase 3's "clearer per-offer terms
// summary."
const OFFER_TYPE_LABELS = { standard: true, discount: true, perk: true, upgrade: true, alt_time: true };

// business_request_offers.proposed_time was previously collected nowhere
// (the "Alt. time" offer-type chip had no time input attached to it at
// all) and rendered nowhere -- PRODUCT_AUDIT/
// INTENT_LAYER_UX_WALKTHROUGH_2026-08-14.md, finding 3. Now that
// BusinessDashboardScreen's "Make an Offer" modal actually collects it,
// render it here too, both before and after acceptance.

// Phase 4 (media upload, CLAUDE.md) -- a real uploaded offer photo,
// rendered INSIDE this screen's own existing offer card, never as a
// standalone card. Video shown as an honest label, not a fabricated
// inline player -- no video player component exists elsewhere in this
// codebase to mirror.


// The consumer-side offer-review/accept screen -- Phase 2 of the Intent
// Layer plan (CLAUDE.md). Reached right after submitting a request
// (AskBusinessScreen) and, later, via a real push notification
// (business_offer_received/business_offer_accepted) when a business
// responds -- no separate "My Requests" list screen was built this pass,
// matching the plan's own "a consumer-side offer-review/accept screen"
// (singular) scope; revisiting a request relies on the push deep link,
// same as this app's established gathering_invite precedent.
// How long the focus scroll takes before the offer card's on-screen position is read for the offer travel.
const OFFER_SCROLL_SETTLE_MS = 380;
// Item 25 #4: plans whose coming-together already played in this session (never twice for the same plan).
const PLAN_TOGETHER_PLAYED = new Set();
// Item 32: offers whose merge into Your Plan already played in this session (once per offer).
const MERGE_PLAYED = new Set();

export default function BusinessRequestDetailScreen({ navigation, route }) {
  const { t, language } = useLanguage();
  const names = useCategoryNames();
  const addonName = (key) => (planAddonType(key) ? t(`ui.requestDetail.plan.addon.${key}`) : key);
  const { colors, shadow, isDark } = useTheme();
  const styles = getStyles(colors, shadow);
  const requestId = route.params?.requestId;
  const justSubmitted = route.params?.justSubmitted ?? false;
  const notifiedCount = route.params?.notifiedCount ?? 0;
  // Marketplace moment 6 ("Visit confirmed"): which offers just reached `completed` while this screen was open.
  const [visitPlayKeys, setVisitPlayKeys] = useState(() => new Set());
  const visitPrevRef = useRef(null);
  const visitShownRef = useRef({ userId: null, list: null });
  const liveReloadRef = useRef(false);
  const targetPartnerName = route.params?.targetPartnerName ?? null;
  const isDuplicate = route.params?.duplicate ?? false;
  // Item 55 fast-follow ("deep links should preserve context too" --
  // CLAUDE.md): a business_offer_received/business_offer_withdrawn/
  // business_reservation_cancelled notification tap already carries the
  // real reason (the push's own body text) -- see notifications.js. No
  // forced action here (unlike GatheringDetail's Invite Friends case): the
  // offer list right below is already the obvious next thing to look at,
  // so a second competing CTA would just be noise.
  const notificationReason = route.params?.notificationReason ?? null;
  const [showReasonBanner, setShowReasonBanner] = useState(!!notificationReason);
  // "ok do it" (CLAUDE.md): the Occasion wizard's own real "Involve" step
  // now precedes a business-destined ask's "Options" step -- these are
  // that real selection carried forward, same shape
  // GatheringConfirmationScreen's suggestedInviteeIds already established.
  // Never auto-invited: pre-highlights + pre-checks the boxes below, but
  // sending still requires the explicit "Send Invite" tap it already did.
  const suggestedInviteeIds = route.params?.suggestedInviteeIds ?? null;
  const suggestedInviteeLabel = route.params?.suggestedInviteeLabel ?? null;
  // load() re-runs on every focus (useFocusEffect below) -- this ref
  // makes the pre-selection below a one-time seed, not something that
  // silently re-clobbers the user's own later edits (unchecking a
  // suggestion, adding someone else, or closing the panel) every time
  // they navigate away and back to this same screen.
  const suggestionAppliedRef = useRef(false);
  const [request, setRequest] = useState(null);
  // Idea "395": an expired gathering request reopens only while its gathering is ahead (its start time, read when expired);
  // a refusal the server still gives ("time has passed") switches a plain request to "Ask again for tomorrow".
  const [linkedGatheringStartsAt, setLinkedGatheringStartsAt] = useState(null);
  const [reopenRefused, setReopenRefused] = useState(false);
  // Finding 4: the original ask's own fields, carried forward so "Try a
  // Wider Radius" can push a fresh, pre-filled AskBusiness instead of
  // sending the user back to a blank form. Item 56 ("no dead ends"): a
  // revisit that never carried these route.params at all (e.g. a push tap,
  // which only ever carries requestId + notificationReason) used to fall
  // through to a blank AskBusiness -- now falls back to the real fetched
  // request row's own fields (loaded below), so "Try a Wider Radius" is
  // never a dead retry.
  const prefillFields = {
    prefillText: route.params?.prefillText ?? request?.raw_text ?? null,
    prefillCategory: route.params?.prefillCategory ?? request?.category ?? null,
    prefillPartySize: route.params?.prefillPartySize ?? request?.party_size ?? null,
    prefillBudgetMax: route.params?.prefillBudgetMax ?? request?.budget_max ?? null,
    prefillDateWindow: route.params?.prefillDateWindow ?? (request?.date ? PICK_DATE_KEY : null),
    // P0 #2 fix (CLAUDE.md, Aug 29 2026): carry a real picked date forward
    // too, not just its dateWindow key -- without this, a retry after
    // picking a specific date would silently lose it and fall back to
    // "flexible" (PICK_DATE_KEY alone means nothing without the ISO
    // string next to it).
    prefillPickedDateISO: route.params?.prefillPickedDateISO ?? (request?.date ? new Date(request.date).toISOString() : null),
    prefillOccasion: route.params?.prefillOccasion ?? null,
    prefillSubmissionId: route.params?.prefillSubmissionId ?? null,
    gatheringId: route.params?.gatheringId ?? null,
    gatheringTitle: route.params?.gatheringTitle ?? null,
    gatheringPartySize: route.params?.gatheringPartySize ?? null,
    matchId: route.params?.matchId ?? null,
    matchName: route.params?.matchName ?? null,
    communityId: route.params?.communityId ?? null,
    communityName: route.params?.communityName ?? null,
  };
  const priorRadiusMiles = route.params?.prefillRadiusMiles ?? request?.radius_miles ?? 15;
  const widerRadiusMiles = priorRadiusMiles < 30 ? 30 : 50;

  function handleTryWiderRadius() {
    navigation.push('AskBusiness', { ...prefillFields, prefillRadiusMiles: widerRadiusMiles });
  }

  // Stripe Connect direct-charge payment collection (CLAUDE.md's 2026-08-27
  // locked Decision 2). Safe to call unconditionally regardless of whether
  // isStripeConfigured() is true -- this SDK's hooks don't throw for a
  // missing StripeProvider, they just fail at actual call time, which is
  // why collectPayment() below explicitly gates on isStripeConfigured()
  // before ever calling initPaymentSheet/presentPaymentSheet.
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const [collectingPayment, setCollectingPayment] = useState(false);

  const [offers, setOffers] = useState([]);
  const rawTextRef = useRef(null); // item 23: where "what you asked" is on screen, for the in-place reply travel
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // Item 139: the object was deleted or is no longer visible (often opened from a push or link): say so, never retry.
  const [unavailable, setUnavailable] = useState(false);
  const [actingOfferId, setActingOfferId] = useState(null);
  // 20270372: the reply being reported (⋯ -> Report this offer); the server decides who the report is about.
  const [reportingOfferId, setReportingOfferId] = useState(null);
  // Item 119: the time picked on each two-time reply (offer id -> ISO), until "I'll take this one" books it.
  const [pickedTimes, setPickedTimes] = useState({});
  const [cancelling, setCancelling] = useState(false);
  // Success state (per the Nearby Motion Language): accepting an offer used to be a
  // silent state re-render (CLAUDE.md Item 57's own disclosed, unbuilt gap) -- now a
  // brief, self-clearing celebration, distinct from the Plan Status pill's own
  // permanent "Confirmed" label just below it (that one stays forever; this one is
  // the one-time moment of it becoming true).
  // The offer the person just took in this visit: its card morphs in place once (item 12). Never reset, so a reload
  // keeps the settled card and never replays the morph (it decides at mount).
  const [justAcceptedOfferId, setJustAcceptedOfferId] = useState(null);
  const acceptingRef = useRef(false);
  // 10/10 roadmap Part 5 (see CLAUDE.md's "10/10 roadmap" plan) --
  // partnerId -> { reputation, responseTime }, fetched for every partner
  // with a real offer showing, so the consumer isn't blind to whether a
  // business actually follows through before deciding whether to accept.
  const [partnerStats, setPartnerStats] = useState({});
  // partnerId -> screened logo URL (only logos that passed screening; utils/businessLogo.js). Missing = no mark.
  const [partnerLogos, setPartnerLogos] = useState({});
  // "Nearby V3/V4" plan, Phase D (see CLAUDE.md) -- group intent -> a real
  // jointly-consented request. Three real, independent signals sourced
  // from this exact request, none fabricated: real connected people with
  // a real open request in the same category (candidates to invite),
  // whether this exact request is itself someone else's invite waiting
  // on the caller (myPendingGroupPlanId), and whether this request was
  // already combined into a confirmed group plan (via superseded_by_
  // group_plan_id / group_plan_id, both plain columns on `request`).
  const [myId, setMyId] = useState(null);
  const [groupPlanCandidates, setGroupPlanCandidates] = useState([]);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState([]);
  const [myPendingGroupPlanId, setMyPendingGroupPlanId] = useState(null);
  const [proposingGroupPlan, setProposingGroupPlan] = useState(false);
  // Item 36 chain 1 (CLAUDE.md): "Invite someone" -- deliberately separate
  // from groupPlanCandidates above. That list only ever covers people who
  // already, coincidentally, have their own open request in this same
  // category; this covers ANY real connection (accepted friend or active
  // match), invited directly into THIS request via invite_to_business_
  // request -- the actual gap the chain-1 audit found. An inline
  // expand-in-place section (Progressive Depth doctrine), not a new
  // screen.
  // Item 80 ("Make it special," CLAUDE.md), extended by Item 81 ("One
  // Plan can contain multiple businesses") into a real chronological
  // timeline: real, independent add-on business_requests attached to
  // this primary request. addonActionKey tracks which specific entry is
  // mid-action (add/retry/remove/retime), for a per-row spinner -- never
  // a screen-wide loading lock, since one add-on's action must never
  // block another's independent lifecycle.
  const [addons, setAddons] = useState([]);
  // Item 25 #4: the plan coming together is judged only once the add-ons have really loaded (before that the timeline is
  // missing pieces); the first judged read is the baseline.
  const addonsLoadedRef = useRef(false);
  const planReadyRef = useRef(null);
  const [planTogetherKey, setPlanTogetherKey] = useState(0);
  const [addonActionKey, setAddonActionKey] = useState(null);
  // The one shared inline "add a new entry" / "retime an existing one"
  // compose panel -- only one open at a time, per this app's own
  // Progressive Depth doctrine (expand in place, never a new screen for
  // a small structured input). mode 'add' carries `type`; mode 'edit'
  // carries `requestId` + the entry's current label/time to prefill.
  const [timelineForm, setTimelineForm] = useState(null);
  const [timelineFormLabel, setTimelineFormLabel] = useState('');
  const [timelineFormTime, setTimelineFormTime] = useState(null);
  const [showTimelineTimePicker, setShowTimelineTimePicker] = useState(false);
  const [showInviteSomeone, setShowInviteSomeone] = useState(false);
  const [connections, setConnections] = useState([]);
  const [selectedInviteeIds, setSelectedInviteeIds] = useState([]);
  const [invitingSomeone, setInvitingSomeone] = useState(false);
  // Item 88 (CLAUDE.md, "Let multiple people organize the same occasion"):
  // null until a successful get_plan_organizers() -- the RPC itself only
  // ever returns for someone who's genuinely authorized (host or an
  // already-added co-organizer), so a non-null value here IS "I organize
  // this plan," with no separate flag needed. A rejected fetch (any other
  // viewer of this screen -- a match participant, a gathering-interest-
  // approved attendee) just means the whole Organizers section, and the
  // broadened Invite/add-on authority below, stay off for them.
  const [planOrganizerInfo, setPlanOrganizerInfo] = useState(null);
  const [showOrganizers, setShowOrganizers] = useState(false);
  const [organizerActionBusy, setOrganizerActionBusy] = useState(false);
  // Item 89 ("Give the occasion a single shared conversation"): same
  // "presence is the gate" shape as planOrganizerInfo above -- null until
  // a successful get_plan_chat_info(), which only ever succeeds for a
  // real participant of the plan behind this request (host, organizer, or
  // an accepted invitee). A rejected fetch just means no chat link shows.
  const [planChatInfo, setPlanChatInfo] = useState(null);
  const [selectedNewOrganizerId, setSelectedNewOrganizerId] = useState(null);
  // Offer System outcome capture (CLAUDE.md, Aug 23 2026): the real "did it
  // go well?" step, asked right after a real completeBusinessReservation()
  // success -- never before, matching GatheringFeedbackInline's own "only
  // ask after it actually happened" convention.
  const [outcomeModalOfferId, setOutcomeModalOfferId] = useState(null);
  // The first-ever business reply (owner, 2026-10-10): its card says "Your first reply from a local business" instead of
  // "Heard your request". Decided from the server's reply history BEFORE this screen marks anything viewed, and kept for the
  // rest of this visit (a reload here never takes it away mid-view; the next visit reads the history again = normal).
  const [firstReplyOfferId, setFirstReplyOfferId] = useState(null);
  const firstReplyDecided = useRef(false);
  // Item 52: the person's first-ever redemption (their earliest offer whose visit the BUSINESS confirmed, from the server;
  // 20270430). Once known it never moves (set once), so it is read only until found, and only while this request has a
  // business-confirmed offer of theirs.
  const [firstRedemptionOfferId, setFirstRedemptionOfferId] = useState(null);
  const firstRedemptionRef = useRef(null);
  const [reasonAsk, setReasonAsk] = useState(null);

  // "Nearby V3/V4" plan, Phase C: order the consumer's own offer list by
  // the same real completion-rate signal Phase C's fan-out now prefers,
  // once several live offers exist to actually choose between -- reusing
  // the already-fetched partnerStats, no new query. Deliberately scoped
  // to just the 'offered' rows (the ones a consumer is genuinely deciding
  // between) rather than re-sorting the whole timeline -- pending/
  // declined/accepted/expired/completed rows keep their existing
  // created_at position, matching the plan's own "a partner below the
  // threshold is never penalized -- it's ordered exactly where it would
  // have landed today" for every row this reordering doesn't touch.
  // Validity text on open offers updates on its own while this screen stays open ("Valid until 7 PM" -> "Ends in 30 min" ->
  // ... -> expired, and the button follows): one re-render at each real change. The text never animates; item 47's countdown
  // bar (shown.countdown) eases to its new length on each of these re-renders.
  const [, setValidityTick] = useState(0);
  useEffect(() => {
    const delay = nextValidityRefreshMs(offers);
    if (delay == null) return undefined;
    const id = setTimeout(() => setValidityTick((n) => n + 1), delay);
    return () => clearTimeout(id);
  });

  // Item 63: the ONE ordering + "Our pick" rule (utils/replyFit.js): replies that meet what the customer stated (time,
  // budget) come first, track record only breaks ties, unknown never counts; the pick needs both. Cards stay identical.
  const ranking = useMemo(() => rankReplies(offers, request, partnerStats), [offers, request, partnerStats]);
  const displayOffers = ranking.offers;
  const pickOfferId = ranking.pickOfferId;
  const fitsTimeText = (r) => {
    const [y, m, d] = (r.date ?? '').split('-').map(Number);
    const at = r.date ? new Date(y, m - 1, d) : new Date();
    if (r.startMin != null) at.setHours(Math.floor(r.startMin / 60), r.startMin % 60, 0, 0);
    const label = r.startMin != null ? displayClock(at.toISOString(), language) : displayWeekdayDate(at.toISOString(), language);
    return label ? t('ui.requestDetail.pickFitsTime', { time: label }) : null;
  };
  // Item 119: on a two-time pick, "Fits 7 PM" sits beside the one time that matches (pickTimeNotes), not on the line.
  const pickOffer = useMemo(() => displayOffers.find((o) => o.id === pickOfferId) ?? null, [displayOffers, pickOfferId]);
  const pickFitIso = pickOffer && hasTwoTimes(pickOffer) ? fittingTime(request, pickOffer) : null;
  const pickReasonsLine = useMemo(() => ranking.pickReasons.map((r) => {
    if (r.kind === 'budget') return t('ui.requestDetail.pickWithinBudget');
    if (pickFitIso) return null;
    return fitsTimeText(r);
  }).filter(Boolean).join(' · ') || null, [ranking, language, pickFitIso]);
  const pickTimeNotes = useMemo(() => {
    const r = ranking.pickReasons.find((x) => x.kind === 'time');
    const text = r && pickFitIso ? fitsTimeText(r) : null;
    return text ? { [pickFitIso]: text } : {};
  }, [ranking, language, pickFitIso]);

  // Plays only a confirmation that arrived live (a realtime-triggered re-read saw accepted -> completed); the first read
  // of this visit is the baseline, and anything already played on this device is never replayed.
  async function noteVisitConfirmations(uid, list) {
    const live = liveReloadRef.current;
    liveReloadRef.current = false;
    try {
      const previous = visitPrevRef.current;
      visitPrevRef.current = new Map((list ?? []).map((o) => [o.id, offerStage(o)]));
      if (!uid || !previous) return;
      if (visitShownRef.current.userId !== uid || !visitShownRef.current.list) {
        visitShownRef.current = { userId: uid, list: await loadShown(visitConfirmedKey(uid)) };
      }
      const toPlay = visitConfirmationsToAnimate(list, { previous, live, shown: new Set(visitShownRef.current.list) });
      if (toPlay.length === 0) return;
      const keys = toPlay.map(progressKey);
      visitShownRef.current.list = await saveShown(visitConfirmedKey(uid), visitShownRef.current.list, keys);
      setVisitPlayKeys((prev) => new Set([...prev, ...keys]));
    } catch {
      // never blocks the screen: worst case the line appears without its animation
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData?.session?.user?.id ?? null;
      setMyId(uid);

      const result = await getBusinessRequestWithOffers(requestId);
      // Motion amplifies correct data (owner rule, 2026-10-11): a reply card assembles (the signature moment) the moment its
      // offers are set, so what that assembly shows -- the business's screened logo and the "heard your request" wording
      // (first-ever reply or not) -- is resolved FIRST, in one parallel read, and lands in the same update as the offers.
      // Before this, the logo popped in and the heard line could switch wording while the card was building.
      // Logos also for a visited (completed) booking: the settled plan keeps its business's logo in the place line.
      const logoIds = [...new Set(result.offers.filter((o) => ['offered', 'accepted', 'completed'].includes(o.status)).map((o) => o.partner_id))];
      const unviewed = result.offers.filter((o) => o.status === 'offered' && !o.viewed_at);
      const decideFirst = !firstReplyDecided.current && unviewed.length > 0 && result.request.requester_id === uid;
      if (decideFirst) firstReplyDecided.current = true;
      // Item 52: read with the offers, so "✓ Visit confirmed" and its first-time line arrive together (never a line popping in).
      const askFirstRedemption = !firstRedemptionRef.current && result.request.requester_id === uid
        && result.offers.some(isVisitConfirmed);
      const [logos, replyHistory, firstRedemptionId] = await Promise.all([
        logoIds.length > 0 ? getScreenedLogos(logoIds).catch(() => null) : null,
        decideFirst ? fetchFirstReplyState(uid) : null, // null on failure = normal wording
        askFirstRedemption ? fetchFirstRedemptionId(uid) : null, // null on failure = the normal card
      ]);
      if (logos) setPartnerLogos(logos);
      if (firstRedemptionId) {
        firstRedemptionRef.current = firstRedemptionId;
        setFirstRedemptionOfferId(firstRedemptionId);
      }
      if (decideFirst) {
        const first = unviewed.find((o) => isFirstEverReply(o.id, replyHistory));
        if (first) setFirstReplyOfferId(first.id);
      }
      // Owner item 23: a reply that arrived while this request was already on screen travels from the request line ("what
      // you asked") into its card ("who answered"), then builds itself in. Asked before the card mounts so its assembly waits
      // for the travel; never on first open (the request is not on screen yet) and never when the line is scrolled away.
      const travelOfferId = replyToTravel(result.offers);
      if (travelOfferId && rawTextRef.current) {
        const from = await measureInWindowAsync(rawTextRef.current);
        if (rectInWindow(from, Dimensions.get('window').height)) startOfferTravel({ offerId: travelOfferId, from, origin: 'request' });
      }
      setRequest(result.request);
      if (result.request.gathering_id && result.request.status === 'expired') {
        getGatheringById(result.request.gathering_id).then((g) => setLinkedGatheringStartsAt(g?.scheduled_at ?? null)).catch(() => setLinkedGatheringStartsAt(null));
      }
      setOffers(result.offers);
      noteVisitConfirmations(uid, result.offers);
      setLoadError(false);

      // Item 88: awaited (not fire-and-forget) because the Invite-Someone
      // and add-on-authority checks just below need to know organizer
      // status synchronously, not after a later re-render. A rejection
      // here (any viewer who isn't the host or an already-added organizer)
      // is expected and silent -- it just means those sections stay off.
      let organizerInfo = null;
      try {
        organizerInfo = await getPlanOrganizers(requestId);
      } catch (e) {
        organizerInfo = null;
      }
      setPlanOrganizerInfo(organizerInfo);
      const isOrganizerNow = !!organizerInfo;

      // Item 89: same best-effort, silent-on-rejection shape as the
      // organizer fetch just above -- most viewers of this screen aren't
      // part of the plan's chat and that's expected, not an error.
      try {
        setPlanChatInfo(await getPlanChatInfo(requestId));
      } catch (e) {
        setPlanChatInfo(null);
      }

      // Item 80: an add-on's own detail view never gets its own nested
      // "Make it special" section (no addon-of-addon) -- only a primary
      // request fetches its real add-ons.
      if (!result.request.addon_type) {
        getPlanAddons(requestId)
          .then((rows) => { addonsLoadedRef.current = true; setAddons(rows); })
          .catch((e) => console.error('getPlanAddons failed', e));
      } else {
        setAddons([]);
      }

      // Phase 3: a real, honest read receipt -- the requester's own
      // session is genuinely looking at every currently-offered row on
      // this exact screen right now, so mark each one viewed. The RPC
      // is idempotent (only ever sets viewed_at once) and internally
      // scoped to the real requester, so this is safe to fire
      // unconditionally regardless of who's viewing.
      unviewed.forEach((o) => markBusinessOfferViewed(o.id));

      const partnerIds = [...new Set(result.offers.filter((o) => o.status === 'offered' || o.status === 'accepted').map((o) => o.partner_id))];
      if (partnerIds.length > 0) {
        Promise.all(
          partnerIds.map(async (id) => [id, await Promise.all([getPartnerOfferReputation(id), getPartnerAvgResponseTime(id)])])
        )
          .then((entries) => setPartnerStats(Object.fromEntries(entries.map(([id, [reputation, responseTime]]) => [id, { reputation, responseTime }]))))
          .catch((e) => console.error('getPartnerOfferReputation/getPartnerAvgResponseTime failed', e));
      }

      // Real candidates to invite into a group plan: connected people who
      // already have a real, open request in the same category. Only
      // worth fetching for the caller's own open request -- no signal
      // to compute if it's someone else's, already resolved, or has no
      // category at all.
      if (result.request.status === 'open' && result.request.requester_id === uid && result.request.category) {
        getGroupPlanCandidates({ category: result.request.category, date: result.request.date })
          .then((candidates) => setGroupPlanCandidates(candidates.filter((c) => c.id !== requestId)))
          .catch((e) => console.error('getGroupPlanCandidates failed', e));
      } else {
        setGroupPlanCandidates([]);
      }

      // Item 36 chain 1: who could the owner invite into this exact
      // request? Real connections only, gated the same way as the
      // candidates list above (own, still-open, real-category request),
      // plus excluding a request that's already the resulting row of a
      // confirmed group plan -- invite_to_business_request only makes
      // sense pre-confirmation.
      // Item 88: broadened from "only the requester" to "the requester OR
      // any real co-organizer of the plan" -- "everyone can help... invite
      // people" is one of this item's own concrete examples. Also now the
      // one real candidate pool the host's own "+ Add Co-Organizer" picker
      // below reuses, so it's fetched whenever the caller organizes this
      // plan at all, not just for an open, categorized, non-merged request
      // -- that narrower gate still independently controls whether the
      // Invite Someone section itself renders, further down.
      if (isOrganizerNow || (result.request.status === 'open' && result.request.requester_id === uid && result.request.category && !result.request.group_plan_id)) {
        getConnectedPeopleWithInterests()
          .then((people) => {
            setConnections(people);
            // "ok do it" (CLAUDE.md): pre-check + auto-expand for a real
            // wizard-suggested selection -- intersected against this
            // request's own real connections (both draw from the same
            // getMyFriends()/getMyMatches() universe, so this is never a
            // stale or foreign id), never trusted blindly. Still requires
            // the existing explicit "Send Invite" tap below.
            if (!suggestionAppliedRef.current && suggestedInviteeIds && suggestedInviteeIds.length > 0) {
              suggestionAppliedRef.current = true;
              const validIds = suggestedInviteeIds.filter((id) => people.some((p) => p.id === id));
              if (validIds.length > 0) {
                setSelectedInviteeIds(validIds);
                setShowInviteSomeone(true);
              }
            }
          })
          .catch((e) => console.error('getConnectedPeopleWithInterests failed', e));
      } else {
        setConnections([]);
        setShowInviteSomeone(false);
      }

      // Is this exact request itself an invite someone else sent the
      // caller, still waiting on a response?
      if (uid) {
        supabase
          .from('group_plan_participants')
          .select('proposal_id')
          .eq('source_request_id', requestId)
          .eq('user_id', uid)
          .eq('status', 'invited')
          .maybeSingle()
          .then(({ data }) => setMyPendingGroupPlanId(data?.proposal_id ?? null))
          .catch((e) => console.error('group_plan_participants pending-invite check failed', e));
      }
    } catch (e) {
      if (isNotFound(e)) setUnavailable(true);
      else setLoadError(true);
    }
    setLoading(false);
  }, [requestId]);

  function toggleGroupPlanCandidate(id) {
    setSelectedCandidateIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  // A request is its own plan, so there is no "whole plan" screen for it (screen-reduction audit B2). Only when it is part
  // of something bigger (a stop of a night out, an occasion) does it link up to that plan.
  const [parentPlan, setParentPlan] = useState(null);
  const requestIdForPlan = request?.id ?? null;
  useEffect(() => {
    if (!requestIdForPlan) { setParentPlan(null); return undefined; }
    let cancelled = false;
    getMultiObjectParent('business_request', requestIdForPlan).then((p) => { if (!cancelled) setParentPlan(p); });
    return () => { cancelled = true; };
  }, [requestIdForPlan]);

  async function handleProposeGroupPlan() {
    if (selectedCandidateIds.length === 0) return;
    setProposingGroupPlan(true);
    try {
      const proposalId = await proposeGroupPlan(requestId, selectedCandidateIds);
      // Phase 3 item 2 (CLAUDE.md): the propose-time group-plan moment,
      // previously invisible to the funnel -- only confirm-time was
      // logged (see GroupPlanScreen.js's handleConfirm/handleConfirmOffer).
      // No submissionId here either, same honest reasoning as those two
      // call sites: a group plan is formed from several participants'
      // own separate asks, not one single originating submission.
      recordIntentSelection({
        rawText: null,
        category: request?.category ?? null,
        dateWindow: request?.date ?? null,
        resultType: 'group_plan_proposed',
        resultId: proposalId,
        resultTitle: t('ui.requestDetail.groupPlanProposed', { category: request?.category ?? 'shared request' }),
      });
      navigation.replace('GroupPlan', { proposalId });
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleProposeGroupPlan() });
    }
    setProposingGroupPlan(false);
  }

  function toggleInviteeSelection(id) {
    setSelectedInviteeIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleInviteSomeone() {
    if (selectedInviteeIds.length === 0) return;
    setInvitingSomeone(true);
    try {
      const { proposalId } = await inviteToBusinessRequest(requestId, selectedInviteeIds);
      recordIntentSelection({
        rawText: null,
        category: request?.category ?? null,
        dateWindow: request?.date ?? null,
        resultType: 'group_plan_proposed',
        resultId: proposalId,
        resultTitle: t('ui.requestDetail.invitedSomeone', { category: request?.category ?? 'shared request' }),
      });
      navigation.navigate('GroupPlan', { proposalId });
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleInviteSomeone() });
    }
    setInvitingSomeone(false);
  }

  // Item 88 ("Let multiple people organize the same occasion," CLAUDE.md):
  // host-only -- reuses the same `connections` list already loaded for
  // Invite Someone above (both draw from the same real accepted-friend/
  // active-match universe), so no second fetch is needed.
  async function handleAddOrganizer() {
    if (!selectedNewOrganizerId) return;
    setOrganizerActionBusy(true);
    try {
      await addPlanOrganizer(requestId, selectedNewOrganizerId);
      setSelectedNewOrganizerId(null);
      const refreshed = await getPlanOrganizers(requestId);
      setPlanOrganizerInfo(refreshed);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleAddOrganizer() });
    }
    setOrganizerActionBusy(false);
  }

  async function handleRemoveOrganizer(userId, displayName) {
    Alert.alert(
      t('ui.requestDetail.removeCoOrganizer'),
      t('ui.requestDetail.willNoLongerBeAble', { name: displayName ?? 'This person' }),
      [
        { text: t('ui.requestDetail.cancel'), style: 'cancel' },
        {
          text: t('ui.requestDetail.remove'),
          style: 'destructive',
          onPress: async () => {
            setOrganizerActionBusy(true);
            try {
              await removePlanOrganizer(requestId, userId);
              const refreshed = await getPlanOrganizers(requestId);
              setPlanOrganizerInfo(refreshed);
            } catch (e) {
              presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleRemoveOrganizer(userId, displayName) });
            }
            setOrganizerActionBusy(false);
          },
        },
      ]
    );
  }

  // Item 81 ("One Plan can contain multiple businesses," CLAUDE.md):
  // each handler acts on exactly one entry's own independent lifecycle --
  // adding a second Transportation entry (a different time/label) never
  // touches the first, and vice versa. The shared compose panel
  // (timelineForm) drives both "add a new entry" and "retime an existing
  // one" through the same small UI.
  function openAddForm(typeKey) {
    setTimelineForm({ mode: 'add', type: typeKey });
    setTimelineFormLabel('');
    setTimelineFormTime(null);
  }

  function openEditForm(entry) {
    setTimelineForm({ mode: 'edit', requestId: entry.requestId, addonType: entry.addonType });
    setTimelineFormLabel(entry.rawLabel ?? '');
    if (entry.hasTime && entry.planTime) {
      const [h, m] = entry.planTime.split(':').map((n) => parseInt(n, 10));
      const d = new Date();
      d.setHours(h, m, 0, 0);
      setTimelineFormTime(d);
    } else {
      setTimelineFormTime(null);
    }
  }

  function closeTimelineForm() {
    setTimelineForm(null);
    setTimelineFormLabel('');
    setTimelineFormTime(null);
    setShowTimelineTimePicker(false);
  }

  function timelineFormTimeString() {
    if (!timelineFormTime) return null;
    return `${String(timelineFormTime.getHours()).padStart(2, '0')}:${String(timelineFormTime.getMinutes()).padStart(2, '0')}`;
  }

  async function submitTimelineForm() {
    if (!timelineForm) return;
    const busyKey = timelineForm.mode === 'add' ? timelineForm.type : timelineForm.requestId;
    setAddonActionKey(busyKey);
    try {
      const label = timelineFormLabel.trim() || null;
      const timeStr = timelineFormTimeString();
      if (timelineForm.mode === 'add') {
        const result = await createPlanAddonRequest(requestId, timelineForm.type, label, timeStr);
        const rows = await getPlanAddons(requestId);
        setAddons(rows);
        if (result.notifiedCount === 0) {
          Alert.alert(t('ui.requestDetail.added'), t('ui.requestDetail.weCouldntFindANearby'));
        }
      } else {
        await setPlanItemTime(timelineForm.requestId, timeStr, label, label === null);
        const rows = await getPlanAddons(requestId);
        setAddons(rows);
        await load();
      }
      closeTimelineForm();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => submitTimelineForm() });
    }
    setAddonActionKey(null);
  }

  async function handleRemoveEntry(entry) {
    setAddonActionKey(entry.requestId);
    try {
      await removePlanAddon(entry.requestId);
      const rows = await getPlanAddons(requestId);
      setAddons(rows);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleRemoveEntry(entry) });
    }
    setAddonActionKey(null);
  }

  async function handleRetryEntry(entry) {
    setAddonActionKey(entry.requestId);
    try {
      // Only a still-'open' declined attempt needs cancelling first --
      // an already-terminal (expired) attempt doesn't block a fresh
      // create_plan_addon_request call at all.
      if (entry.state === 'declined') {
        await removePlanAddon(entry.requestId);
      }
      const result = await createPlanAddonRequest(requestId, entry.addonType, entry.rawLabel, entry.hasTime ? entry.planTime : null);
      const rows = await getPlanAddons(requestId);
      setAddons(rows);
      if (result.notifiedCount === 0) {
        Alert.alert(t('ui.requestDetail.added'), t('ui.requestDetail.weCouldntFindANearby'));
      }
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleRetryEntry(entry) });
    }
    setAddonActionKey(null);
  }

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Idea "393": at the instant a shown offer stops being acceptable (its valid_until or this request's deadline, whichever is
  // first) and on return to the foreground, re-render so "I'll take this one" goes and the closed card says why. Same
  // context consumerOfferAction gets below; re-armed whenever the offers or the request change.
  useOfferCloseClock(
    offers,
    { request, hasWinner: offers.some((o) => o.status === 'accepted' || o.status === 'completed'), isGroupPlanRequest: !!request?.group_plan_id },
    `${request?.status}|${request?.expires_at}|${offers.map((o) => `${o.id}:${o.status}:${o.valid_until}`).join(',')}`,
  );

  // Marketplace moment 6: the business confirming the visit reaches this card live while the screen is in front.
  // Realtime only says "one of this request's offer rows changed" (requester RLS; the payload is never read) and the
  // screen re-reads the stored state, which stays the truth; the focus reload above covers anything missed. Removed on
  // blur. Same pattern as the business dashboard (owner item 13).
  useFocusEffect(useCallback(() => {
    let timer = null;
    const channel = supabase
      .channel(`visit_confirmed:${requestId}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'business_request_offers', filter: `request_id=eq.${requestId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => { liveReloadRef.current = true; load(); }, 700);
      })
      .subscribe();
    return () => {
      clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [requestId, load]));
  // Owner item 16 (2026-10-10, LOCKED): "Coastal Coffee is responding…" for the requester while a reply that business SENT
  // is being checked, read from the server (get_responding_businesses), never from a timer or from a business opening the
  // request (item 39). A submission change pings this request (requester RLS; the event is never read) -> re-read. When a
  // business that was responding drops out the whole screen re-reads too, so a published reply appears and builds in
  // (OfferAssembly); a held / refused / failed check just leaves the line quietly. The one timer re-reads at the server's
  // own stall boundary (stale_at), so a check that died never keeps "responding…" on screen. Removed on blur.
  const [responding, setResponding] = useState([]);
  const respondingRef = useRef([]);
  const watchResponding = !!request && request.status === 'open' && !!myId && request.requester_id === myId;
  useFocusEffect(useCallback(() => {
    if (!watchResponding) { respondingRef.current = []; setResponding([]); return undefined; }
    let cancelled = false;
    let debounce = null;
    let staleTimer = null;
    const read = async () => {
      const rows = await getRespondingBusinesses(requestId);
      if (cancelled) return;
      const now = new Set(rows.map((r) => r.partnerId));
      const dropped = respondingRef.current.some((r) => !now.has(r.partnerId));
      respondingRef.current = rows;
      setResponding(rows);
      clearTimeout(staleTimer);
      const wait = nextRespondingCheckMs(rows);
      if (wait != null) staleTimer = setTimeout(read, wait);
      if (dropped) { liveReloadRef.current = true; load(); }
    };
    read();
    const unsubscribe = subscribeToRespondingChanges(requestId, () => {
      clearTimeout(debounce);
      debounce = setTimeout(read, 400);
    });
    return () => {
      cancelled = true;
      clearTimeout(debounce);
      clearTimeout(staleTimer);
      unsubscribe();
    };
  }, [watchResponding, requestId, load]));

  // Offer arrival signal (services/offerArrivals.js): a reply that lands on THIS request while it is on screen is not
  // announced with a signal; the screen just reloads in place.
  useEffect(() => subscribeViewedArrivals((id) => { if (id === requestId) load(); }), [requestId, load]);

  async function handleAccept(offerId) {
    // Item 119: a two-time reply books the time picked on its card (utils/offerTimes.js); a one-time reply sends none.
    const chosenTime = timeToBook(offers.find((x) => x.id === offerId), pickedTimes[offerId] ?? null);
    // One accept in flight: a second tap before the button re-renders as disabled does nothing (the server also refuses a
    // second accept: the offer is no longer 'offered').
    if (acceptingRef.current) return;
    acceptingRef.current = true;
    setActingOfferId(offerId);
    try {
      // Item 118: the revision on the card the person tapped; the server refuses if the business changed it since.
      const result = await acceptBusinessOffer(offerId, chosenTime, offers.find((x) => x.id === offerId)?.revision ?? 0);
      recordAcceptBehavior(request?.id, request?.category); // item 95: private ranking signal, never a profile edit
      // Item 12: the card morphs only from the stored state the reload brings back (accepted + its reservation), never on
      // the tap alone. Only that card animates its own change (owner, 2026-10-12): the rest of the screen updates without a
      // screen-wide layout animation; item 32's gentle scroll to Your Plan is navigation and stays.
      touchedSinceAcceptRef.current = false; // item 32: a touch from here on stops the merge's scroll
      setJustAcceptedOfferId(offerId);
      await load();
      // accept_business_offer() itself already confirmed the real
      // reservation ('nearby' provider) regardless of payment -- this is
      // purely the follow-up payment-collection step, never a condition
      // for the accept/reservation itself succeeding.
      if (result?.paymentRequired) {
        await collectPayment(offerId);
      }
    } catch (e) {
      // Re-read so the card shows what is true now (expired, taken, request closed) rather than a stale button; a refused
      // offer gets the server's reason with no Try again, a service failure keeps the offer and offers Try again.
      load().catch(() => {});
      // Item 118: the business changed this offer after it was shown: the re-read shows the current terms to decide on.
      if (isOfferChangedError(e)) Alert.alert(t('ui.requestDetail.offerUpdated'), t('ui.requestDetail.offerJustChanged'));
      // Idea "393": the deadline passed between render and tap: the existing words, no Try Again.
      else if (offerCloseRefusal(e)) Alert.alert(offerCloseRefusal(e));
      else presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleAccept(offerId) });
    } finally {
      acceptingRef.current = false;
    }
    setActingOfferId(null);
  }


  // The real Stripe Connect direct-charge flow: create_business_payment_intent
  // returns a real client_secret scoped to the accepting business's own
  // connected account; PaymentSheet confirms it against that account, so
  // the charge (and any dispute) lands on the business, not Nearby -- only
  // Nearby's own application fee is collected automatically on the side.
  async function collectPayment(offerId) {
    if (!isStripeConfigured()) {
      Alert.alert(
        t('ui.requestDetail.paymentNotYetAvailable'),
        t('ui.requestDetail.youreStillBookedPayingThrough')
      );
      return;
    }
    setCollectingPayment(true);
    try {
      const { clientSecret, stripeAccountId, amount } = await createBusinessPaymentIntent(offerId);
      await initStripe({ publishableKey: STRIPE_PUBLISHABLE_KEY, stripeAccountId });
      const { error: initError } = await initPaymentSheet({
        paymentIntentClientSecret: clientSecret,
        merchantDisplayName: 'Nearby',
      });
      if (initError) throw new Error(initError.message);
      const { error: presentError } = await presentPaymentSheet();
      if (presentError) {
        if (presentError.code !== 'Canceled') {
          Alert.alert(t('ui.requestDetail.paymentNotCompleted'), presentError.message);
        }
        return;
      }
      showSuccessToast(t('ui.requestDetail.paymentSent'), t('ui.requestDetail.yourPaymentIsOnIts', { amount: Number(amount).toFixed(2) }));
      await load();
    } catch (e) {
      Alert.alert(t('ui.requestDetail.paymentError'), e.message);
    }
    setCollectingPayment(false);
  }

  async function handleComplete(offerId) {
    setActingOfferId(offerId);
    try {
      await completeBusinessReservation(offerId);
      await load();
      setOutcomeModalOfferId(offerId);
    } catch (e) {
      // V10: one neutral line (never reveals a business's private no-show record), no Try Again; then re-read the real state.
      if (isMarkDoneRefusal(e)) {
        Alert.alert(t('ui.shared.errors.didntGoThrough'), t('ui.requestDetail.cantMarkDone'));
        load();
      } else {
        presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleComplete(offerId) });
      }
    }
    setActingOfferId(null);
  }

  // Item 50 (CLAUDE.md) fix 5: "this fell through" -- either party may
  // cancel a confirmed reservation. The RPC's own "already paid, contact
  // the business" rejection surfaces here unchanged.
  function handleCancelReservation(offerId) {
    Alert.alert(t('ui.requestDetail.cancelThisReservation'), t('ui.requestDetail.theBusinessWillBeNotified'), [
      { text: t('ui.requestDetail.neverMind'), style: 'cancel' },
      {
        text: t('ui.requestDetail.cancelReservation'), style: 'destructive', onPress: async () => {
          setActingOfferId(offerId);
          try {
            await cancelBusinessReservation(offerId);
            await load();
            setReasonAsk({ entityType: 'business_reservation', entityId: offerId, role: 'requester' });
          } catch (e) {
            presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleCancelReservation(offerId) });
          }
          setActingOfferId(null);
        },
      },
    ]);
  }

  async function handleReopen() {
    setCancelling(true);
    try {
      await reopenBusinessRequest(requestId);
      await load();
    } catch (e) {
      // the server is the final authority on "still ahead": its refusal never leaves a dead button behind
      if (isReopenTimePassedError(e)) setReopenRefused(true);
      else presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleReopen() });
    }
    setCancelling(false);
  }

  // Idea "395": the existing form, prefilled; Tomorrow comes from this tap; Send runs normal matching (a new request).
  function handleAskAgainTomorrow() {
    navigation.push('AskBusiness', askAgainTomorrowParams(request));
  }

  async function handleCancel() {
    Alert.alert(t('ui.requestDetail.cancelThisRequest'), t('ui.requestDetail.businessesWillNoLongerBe'), [
      { text: t('ui.requestDetail.neverMind'), style: 'cancel' },
      {
        text: t('ui.requestDetail.cancelRequest'), style: 'destructive', onPress: async () => {
          setCancelling(true);
          try {
            await cancelBusinessRequest(requestId);
            await load();
            setReasonAsk({ entityType: 'business_request', entityId: requestId, role: 'requester' });
          } catch (e) {
            presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleCancel() });
          }
          setCancelling(false);
        },
      },
    ]);
  }

  // Every hook runs before the early returns below (rules of hooks: a screen that first renders its loader and then the
  // request must call the same hooks both times). Moved here 2026-10-11 (item 25 #4); each is null-safe for the loader pass.
  const planTimeline = useMemo(
    () => (request ? buildPlanTimeline({ primary: request, primaryOffers: offers, addons }) : []),
    [request, offers, addons]
  );
  const planReady = isPlanFullyConfirmed(planTimeline);
  // Owner item 32: the offer the person just accepted merges into Your Plan (utils/offerToPlanMerge.js decides). Only the
  // primary request has the plan card; an add-on's own screen has none.
  // The booked business's screened logo for the plan's place line (only once the plan is settled; no logo = the pin).
  const planBookedOffer = offers.find((o) => o.status === 'accepted' || o.status === 'completed') ?? null;
  const mergeOffer = justAcceptedOfferId ? offers.find((o) => o.id === justAcceptedOfferId) ?? null : null;
  const mergeDue = offerToPlanMergeNow({
    justAcceptedOfferId, offer: mergeOffer,
    hasPlanCard: !!request && !request.addon_type, played: MERGE_PLAYED,
  });
  useEffect(() => {
    if (!addonsLoadedRef.current || request?.addon_type) return;
    if (planComesTogetherNow({ previousReady: planReadyRef.current, ready: planReady, planId: request?.id, played: PLAN_TOGETHER_PLAYED })) {
      PLAN_TOGETHER_PLAYED.add(request.id);
      // Item 32 decision C: one moment per action. When this same accept merges into the plan, the merge is the moment.
      if (!planTogetherYieldsToMerge({ mergeOwnAccept: mergeDue })) setPlanTogetherKey((k) => k + 1);
    }
    planReadyRef.current = planReady;
  }, [planReady, addons]); // eslint-disable-line react-hooks/exhaustive-deps
  // Item 90 ("the Plan itself becomes the source of truth" -- CLAUDE.md):
  // one real, single canonical summary block -- shown only on the
  // primary's own screen, same as "Your Plan" below, since an add-on
  // already links back to the full plan via the banner above.
  const planSummary = useMemo(
    () => (!request || request.addon_type ? null : buildPlanSummary({
      primary: request,
      primaryOffers: offers,
      planTitle: planChatInfo?.title ?? null,
      // Item 32: an occasion's title is deliberate and stays; otherwise a booked plan reads "Coffee at Coastal Coffee".
      planTitleIsDeliberate: !!planChatInfo?.occasionType,
      // Item 120 ("Plan creation should feel like a major achievement"): the mock's own Who,
      // sourced from the plan's own already-fetched real roster/occasion who-for -- never a new
      // query.
      participants: planChatInfo?.participants ?? null,
      myId,
      whoForName: planChatInfo?.whoForName ?? null,
    })),
    [request, offers, planChatInfo, myId]
  );
  // A logo that fails to load falls back to the pin (never a place line with neither).
  const [planLogoFailedUri, setPlanLogoFailedUri] = useState(null);
  const planLogoCandidate = planSummary?.joinLine === 'settled' && planBookedOffer ? logoFor(partnerLogos, planBookedOffer.partner_id) : null;
  const planLogoUri = planLogoCandidate && planLogoCandidate !== planLogoFailedUri ? planLogoCandidate : null;

  // Item 112 follow-up (CLAUDE.md, "the finished plan could have a living
  // header... 🎂 Sarah's 30th Birthday"): only once the plan is genuinely
  // finished (statusKind 'confirmed', the same gate the share-card action
  // below already uses) -- a plan still in progress keeps the plain
  // static title, since "finished" is the whole premise of this treatment.
  const planHeaderIcon = useMemo(
    () => occasionIcon(planChatInfo?.occasionType ?? request?.occasion ?? null) ?? '🎉',
    [planChatInfo, request?.occasion]
  );
  const planHeaderLabel = useMemo(
    () => (planSummary ? stripTrailingCelebrationIcon(planSummary.title, planHeaderIcon) : ''),
    [planSummary, planHeaderIcon]
  );
  const planHeaderChangeKey = useMemo(() => buildPlanHeaderChangeKey(planSummary), [planSummary]);
  const shareCardRef = useRef(null);
  const [sharingPlanCard, setSharingPlanCard] = useState(false);
  const scrollViewRef = useRef(null);
  const organizersSectionYRef = useRef(0);
  const focusScrolledRef = useRef(false);
  const focusCardRef = useRef(null);
  const cardRefs = useRef({});
  const [addingToCalendar, setAddingToCalendar] = useState(false);
  // Item 32: the merge. Measured once the booked card is on screen (startDelayMs, while its ✓ settles): the chip travels
  // from it into the plan card in content coordinates, and the screen scrolls gently to the plan unless the person has
  // touched the screen since the accept (decision A). No path (unmeasured, Reduce Motion) = the plan card lands alone.
  const reduceMotion = useReduceMotion();
  const scrollYRef = useRef(0);
  const touchedSinceAcceptRef = useRef(false);
  const planCardRef = useRef(null);
  const planCardYRef = useRef(null);
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);
  const [mergeChip, setMergeChip] = useState(null);
  const [planMergeKey, setPlanMergeKey] = useState(0);
  // Confirmed-plan look (owner, 2026-10-11): while the chip is on its way the plan holds its assembly's start (the logo and
  // the connecting line wait for it); the landing plays the assembly. Never under Reduce Motion (the finished card at once).
  const [mergeHolding, setMergeHolding] = useState(false);
  useEffect(() => {
    if (!mergeDue) return;
    const offer = mergeOffer;
    MERGE_PLAYED.add(offer.id);
    if (!reduceMotion) setMergeHolding(true);
    // Not cancelled when mergeDue turns false on the next render (it does, by design: played once); only on unmount.
    setTimeout(async () => {
      if (!aliveRef.current) return;
      const [from, to] = await Promise.all([measureInWindowAsync(cardRefs.current[offer.id]), measureInWindowAsync(planCardRef.current)]);
      if (!aliveRef.current) return;
      const label = offer.brand_partners?.name ?? null;
      const path = label && !reduceMotion ? mergeTravelPath({ fromWindowY: from?.y, toWindowY: to?.y, planContentY: planCardYRef.current }) : null;
      const scroll = planMergeScroll({ planY: planCardYRef.current, scrollY: scrollYRef.current, interrupted: touchedSinceAcceptRef.current, reduceMotion, gap: spacing.lg });
      if (scroll) scrollViewRef.current?.scrollTo?.(scroll);
      if (path) setMergeChip({ key: offer.id, label, ...path });
      else { setMergeHolding(false); setPlanMergeKey((k) => k + 1); }
    }, reduceMotion ? 0 : SEQUENCES.offerToPlan.startDelayMs);
  }, [mergeDue]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !request) {
    return (
      <SafeAreaView style={styles.container}>
        <NLoader fullScreen={false} />
      </SafeAreaView>
    );
  }

  if (unavailable || (!loadError && !loading && !request)) {
    return <SafeAreaView style={styles.container}><UnavailableState navigation={navigation} /></SafeAreaView>;
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.container}>
        <LoadErrorState message={t('ui.requestDetail.couldntLoadThisRequest')} onRetry={load} />
      </SafeAreaView>
    );
  }

  if (!request) return null;
  // Idea "395": ONE rule decides the expired request's action (utils/requestAskAgain.js); null = the line alone, no dead button.
  const expiredLine = canDo('request', request.status, 'reopen') && request.requester_id === myId;
  const expiredAction = expiredLine
    ? expiredRequestAction(request, { viewerId: myId, gatheringStartsAt: linkedGatheringStartsAt, serverRefusedReopen: reopenRefused })
    : null;

  const winningOffer = offers.find((o) => o.status === 'accepted' || o.status === 'completed');
  const hasWinner = !!winningOffer;
  // Item 121: the booked header names what was chosen (availability / suggested time / offer), never "an offer" for a plain reply.
  const statusCopy = request.status === 'fulfilled'
    ? { ...STATUS_COPY.fulfilled, label: winningOffer ? acceptedReplyTitle(winningOffer.brand_partners?.name, winningOffer) : t('ui.requestDetail.youreBooked') }
    : (STATUS_COPY[request.status] ? { ...STATUS_COPY[request.status], label: t(`ui.requestDetail.status.${request.status}`) } : { label: request.status, color: null });
  const isGroupPlanRequest = !!request.group_plan_id;
  const isMergedIntoGroupPlan = request.status === 'merged' && !!request.superseded_by_group_plan_id;
  // Offer System Phase 3 (see CLAUDE.md's own plan): the real evidence
  // bar per Decision 1 -- Request -> 0..N Offers was already the live
  // model, this just decides when it's genuinely worth a comparison
  // treatment. Below 2 concurrent live offers (the common case for a
  // long while), the screen renders exactly as it always has -- no
  // fabricated "comparison" of one thing against nothing.
  const offeredCount = offers.filter((o) => o.status === 'offered').length;
  const showComparison = offeredCount >= 2;

  // Item 80 ("Make it special"), extended by Item 81 into a real
  // chronological timeline: a relevant, occasion-aware add-on type list
  // for the primary request only (relevantAddonTypesForOccasion is a
  // pure, deterministic lookup -- no AI, never shown for an add-on's own
  // detail view), plus the actual sorted timeline of the primary + every
  // live (non-cancelled) add-on. canAddAddons gates new add/retry
  // actions on the primary still being genuinely open -- existing
  // entries stay visible and viewable regardless. Unlike Item 80's
  // original one-slot-per-type model, a type already in the timeline
  // stays offered in "Add to your plan" -- a second Transportation entry
  // at a different time is a real, intended case now, not a mistake to
  // block.
  const relevantAddonTypes = relevantAddonTypesForOccasion(request.occasion ?? null);
  const planReadinessLabel = summarizePlanTimelineReadiness(planTimeline);
  // Item 88: this used to be visible to ANY viewer who could load this
  // screen at all (including a match participant or gathering-interest-
  // approved attendee who could never actually succeed at the underlying
  // RPC) -- a real, disclosed pre-existing gap this item's own
  // organizer-authority check happens to close for free. Now genuinely
  // matches who can succeed: the requester (planOrganizerInfo resolves for
  // them too, since is_plan_organizer treats the plan's own created_by as
  // an implicit organizer) or a real added co-organizer.
  const isOrganizer = !!planOrganizerInfo;
  const canAddAddons = request.status === 'open' && isOrganizer;

  // Item 107 (CLAUDE.md): "Build the occasion around a beautiful
  // shareable card" -- once the plan is genuinely finalized (Item 91's
  // 'confirmed' status, the same real state this card's own pill already
  // shows), render it off-screen and let the user share the captured
  // image through the native share sheet ("Messages, text, etc.").
  // Item 120 ("Plan creation should feel like a major achievement"): "Invite / Share Plan"
  // co-located as the finale's two actions. Share already existed; Invite is real and unblocked
  // regardless of status via add_plan_organizer (organizing authority, not "grow the reservation
  // size" -- the actual invite_to_business_request RPC is hard-gated to status='open' server-side
  // for good reason, since a confirmed reservation is already sized for a specific party and
  // silently letting more people claim a seat on it would misrepresent a real booking to the
  // business). This quick-link reuses that already-built, already-safe Organizers section below
  // rather than inventing a second invite mechanism.
  // Destination contract (item 136): an offer row or offer push opens this screen ON that offer -- scrolled to it once and
  // outlined, so "Coastal Coffee made you an offer" lands on Coastal Coffee's offer, not the top of the request.
  const focusOfferId = route.params?.focusOfferId ?? null;
  function onOfferLayout(offerId, e) {
    // Item 23: an in-place reply's travel lands on its card if the card is on screen; below the fold it simply ends (the
    // card builds in at once). Only a travel that started from the request line; the arrival signal's keeps its path below.
    if (isOfferTravelPending(offerId)) {
      requestAnimationFrame(() => {
        measureInWindowAsync(cardRefs.current[offerId]).then((rect) => landOfferTravel(offerId, rect, Dimensions.get('window').height));
      });
    }
    if (!focusOfferId || offerId !== focusOfferId || focusScrolledRef.current) return;
    focusScrolledRef.current = true;
    const y = e.nativeEvent.layout.y;
    requestAnimationFrame(() => scrollViewRef.current?.scrollTo?.({ y: Math.max(y - spacing.lg, 0), animated: true }));
    // Offer travel (motion/offerTravel.js): once the scroll has settled, say where the card is so the offer can travel
    // into it. Nothing here waits on it; no travel pending = nothing happens.
    if (isOfferTravelPending(offerId)) {
      setTimeout(() => focusCardRef.current?.measureInWindow?.((x, cy, width, height) => reportOfferTravelTarget(offerId, { x, y: cy, width, height })), OFFER_SCROLL_SETTLE_MS);
    }
  }
  function goInviteFromAchievementCard() {
    setShowOrganizers(true);
    requestAnimationFrame(() => {
      scrollViewRef.current?.scrollTo?.({ y: Math.max(organizersSectionYRef.current - spacing.lg, 0), animated: true });
    });
  }

  // Item 121 ("Business offer acceptance should feel equally tangible"): Add to Calendar / Get
  // Directions / Get an Uber, appearing immediately once a plan is genuinely confirmed. Add to
  // Calendar uses createEventInCalendarAsync -- the native OS compose UI, where the USER
  // themselves reviews and taps Save -- never a silent background write, honoring the spirit of
  // CLAUDE.md's own locked "Calendar = when, Nearby = what+who+where+how" read-only boundary (a
  // single, user-confirmed export of one already-real commitment, not Nearby becoming a calendar
  // management surface).
  async function handleAddToCalendar() {
    const event = buildPlanCalendarEvent({
      title: planSummary?.title,
      rawDate: planSummary?.rawDate,
      rawTime: planSummary?.rawTime,
      businessAddress: planSummary?.businessAddress,
      location: planSummary?.location,
    });
    if (!event) {
      Alert.alert(t('ui.requestDetail.couldntAddToCalendar'), t('ui.requestDetail.thisPlanDoesntHaveA'));
      return;
    }
    setAddingToCalendar(true);
    try {
      await Calendar.createEventInCalendarAsync(event);
    } catch (e) {
      Alert.alert(t('ui.requestDetail.couldntOpenYourCalendar'), e.message ?? t('ui.requestDetail.pleaseTryAgain'));
    }
    setAddingToCalendar(false);
  }

  function handleGetDirections() {
    const url = buildDirectionsUrl({
      latitude: planSummary?.businessLatitude,
      longitude: planSummary?.businessLongitude,
      address: planSummary?.businessAddress,
    });
    if (!url) return;
    Linking.openURL(url).catch(() => Alert.alert(t('ui.requestDetail.error'), t('ui.requestDetail.couldntOpenMaps')));
  }

  function handleGetUberForPlan() {
    if (planSummary?.businessLatitude == null || planSummary?.businessLongitude == null) return;
    openUberToDestination({
      latitude: planSummary.businessLatitude,
      longitude: planSummary.businessLongitude,
      nickname: planSummary.location,
      address: planSummary.businessAddress,
    }).catch(() => Alert.alert(t('ui.requestDetail.error'), t('ui.requestDetail.couldntOpenUber')));
  }

  async function handleSharePlanCard() {
    if (!planSummary || !shareCardRef.current) return;
    setSharingPlanCard(true);
    try {
      const uri = await captureRef(shareCardRef, { format: 'png', quality: 1 });
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert(t('ui.requestDetail.sharingIsntAvailableOnThis'));
        return;
      }
      await Sharing.shareAsync(`file://${uri}`, {
        mimeType: 'image/png',
        dialogTitle: planSummary.title,
      });
    } catch (e) {
      Alert.alert(t('ui.requestDetail.error'), t('ui.requestDetail.couldntCreateTheShareableCard'));
    }
    setSharingPlanCard(false);
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={{ padding: spacing.lg }}
        scrollEventThrottle={32}
        onScroll={(e) => { scrollYRef.current = e.nativeEvent.contentOffset.y; }}
        onTouchStart={() => { touchedSinceAcceptRef.current = true; }}
        onScrollBeginDrag={() => { touchedSinceAcceptRef.current = true; }}
      >
        {/* Item 122 ("Don't overanimate the business experience"): accepting a business's offer
            is a reservation locking in -- a business TRANSACTION, not an occasion-creation
            moment -- so it should feel fast + trustworthy + reassuring, not festive. Reverted
            from Item 120's "It's happening. 🎉" (which was calibrated for the plan-CREATION
            moment, still correct below at justSubmitted) back to the plain "Reservation
            confirmed. ✓" phrasing GroupPlanScreen already uses for this exact same real
            moment, with tone="business" (skips the ✨ discovery beat, settles fast, no
            springy bounce). */}
        {/* Item 12 (2026-10-10): the booking moment is the offer card itself morphing in place (OfferAcceptedMorph below);
            no separate card above the offers. */}
        {request && parentPlan && (
          <TouchableOpacity onPress={() => navigation.navigate('PlanDetail', { planId: parentPlan.id })} accessibilityRole="button" accessibilityLabel={t('ui.planDetail.partOf', { title: parentPlan.title || t('ui.planDetail.yourNight') })}>
            <Text style={{ color: colors.primaryText, fontWeight: '700', marginBottom: spacing.sm }}>{t('ui.planDetail.partOf', { title: parentPlan.title || t('ui.planDetail.yourNight') })} →</Text>
          </TouchableOpacity>
        )}
        {planSummary && (
          <View collapsable={false} ref={planCardRef} style={styles.planSummaryCardSlot} onLayout={(e) => { planCardYRef.current = e.nativeEvent.layout.y; }}>
          <PlanMergeLanding playKey={planMergeKey} holding={mergeHolding || mergeDue} color={colors.success} radius={radius.lg}>
          <View style={styles.planSummaryCard}>
            {/* Item 32 polish: the card names what it is, above the plan's own title (unless the title already is it). */}
            {!planSummary.titleIsGeneric ? (
              <Text style={styles.planSummaryEyebrow}>{t('ui.requestDetail.plan.yourPlan')}</Text>
            ) : null}
            {/* Confirmed-plan look (owner, 2026-10-11): the plan's four lines (activity, time, place, people), joined on the left
                by one thin line: faint and broken while the plan comes together, solid success green once booked, for good
                (planSummary.joinLine, from the plan's own status). Item 32's moment assembles them in order (PlanAssemblyLine). */}
            <View style={planSummary.joinLine ? styles.planJoined : null}>
              <PlanJoinRail state={planSummary.joinLine} color={colors.success} faintColor={colors.border} />
              <PlanAssemblyLine index={0}>
                <View style={styles.planSummaryHeaderRow}>
                  {planSummary.statusKind === 'confirmed' ? (
                    <View style={styles.planSummaryTitleRow}>
                      <CelebrationHeaderIcon
                        icon={planHeaderIcon}
                        changeKey={planHeaderChangeKey}
                        size={20}
                        style={styles.planSummaryTitleIcon}
                      />
                      <Text style={styles.planSummaryTitle} numberOfLines={2}>{planHeaderLabel}</Text>
                    </View>
                  ) : (
                    <Text style={styles.planSummaryTitle} numberOfLines={2}>{planSummary.title}</Text>
                  )}
                  <View
                    style={[
                      styles.planSummaryStatusPill,
                      planSummary.statusKind === 'confirmed' && styles.planSummaryStatusPillConfirmed,
                      planSummary.statusKind === 'cancelled' && styles.planSummaryStatusPillCancelled,
                      (planSummary.statusKind === 'option_selected' || planSummary.statusKind === 'booking_pending') && styles.planSummaryStatusPillInProgress,
                      planSummary.statusKind === 'completed' && styles.planSummaryStatusPillCompleted,
                    ]}
                  >
                    <Text
                      style={[
                        styles.planSummaryStatusText,
                        planSummary.statusKind === 'confirmed' && styles.planSummaryStatusTextConfirmed,
                        planSummary.statusKind === 'cancelled' && styles.planSummaryStatusTextCancelled,
                        (planSummary.statusKind === 'option_selected' || planSummary.statusKind === 'booking_pending') && styles.planSummaryStatusTextInProgress,
                        planSummary.statusKind === 'completed' && styles.planSummaryStatusTextCompleted,
                      ]}
                    >
                      {planSummary.statusLabel}
                    </Text>
                  </View>
                </View>
              </PlanAssemblyLine>
              {/* Item 32 polish: day and time as one contextual line (shared whenLabel engine); without both, as before. */}
              {planSummary.whenLine ? (
                <PlanAssemblyLine index={1}>
                  <Text style={styles.planSummaryLine}>📅 {planSummary.whenLine}</Text>
                </PlanAssemblyLine>
              ) : (planSummary.dateLabel || planSummary.timeLabel) ? (
                <PlanAssemblyLine index={1}>
                  <Text style={styles.planSummaryLine}>
                    📅 {planSummary.dateLabel ?? t('ui.requestDetail.dateNotSet')}{planSummary.timeLabel ? `  🕖 ${planSummary.timeLabel}` : ''}
                  </Text>
                </PlanAssemblyLine>
              ) : null}
              {/* The place; once booked, the business's screened logo sits in it (in place of the pin). */}
              {planSummary.location && (
                <PlanAssemblyLine index={2} style={styles.planPlaceRow}>
                  {planLogoUri ? (
                    <PlanAssemblyLogo><BusinessLogoMark uri={planLogoUri} size={18} onFailed={setPlanLogoFailedUri} /></PlanAssemblyLogo>
                  ) : null}
                  <Text style={[styles.planSummaryLine, styles.planPlaceText]}>{planLogoUri ? '' : '📍 '}{planSummary.location}</Text>
                </PlanAssemblyLine>
              )}
              {/* People: who (item 120) and how many. */}
              {(planSummary.who || planSummary.partySize != null) && (
                <PlanAssemblyLine index={3}>
                  {planSummary.who && <Text style={styles.planSummaryLine}>👤 {planSummary.who}</Text>}
                  {planSummary.partySize != null && <Text style={styles.planSummaryLine}>👥 {t('ui.common.count.people', { count: planSummary.partySize })}</Text>}
                </PlanAssemblyLine>
              )}
            </View>
            {planSummary.statusKind === 'confirmed' && (
              <View style={styles.planSummaryActionsRow}>
                {planOrganizerInfo?.isHost && (
                  <TouchableOpacity
                    style={styles.sharePlanCardLink}
                    onPress={goInviteFromAchievementCard}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={t('ui.requestDetail.inviteSomeoneToThisPlanA11y')}
                  >
                    <Text style={styles.sharePlanCardLinkText}>{t('ui.requestDetail.invite')}</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.sharePlanCardLink}
                  onPress={handleSharePlanCard}
                  disabled={sharingPlanCard}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={t('ui.requestDetail.shareThisPlanA11y', { caption: buildOccasionPlanShareCaption(planSummary).replace(/\n/g, ', ') })}
                >
                  <Text style={styles.sharePlanCardLinkText}>{sharingPlanCard ? t('ui.requestDetail.creatingCard') : t('ui.requestDetail.shareThisPlan')}</Text>
                </TouchableOpacity>
                {/* Item 121 ("Business offer acceptance should feel equally tangible"): "Add to
                    Calendar / Get Directions / Get an Uber... should appear immediately" once
                    genuinely booked -- co-located here with Invite/Share rather than buried in
                    the per-offer card further down. */}
                <TouchableOpacity
                  style={styles.sharePlanCardLink}
                  onPress={handleAddToCalendar}
                  disabled={addingToCalendar}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={t('ui.requestDetail.addThisPlanToYourA11y')}
                >
                  <Text style={styles.sharePlanCardLinkText}>{addingToCalendar ? t('ui.requestDetail.opening') : t('ui.requestDetail.addToCalendar')}</Text>
                </TouchableOpacity>
                {(planSummary.businessLatitude != null || planSummary.businessAddress) && (
                  <TouchableOpacity
                    style={styles.sharePlanCardLink}
                    onPress={handleGetDirections}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={t('ui.requestDetail.getDirectionsA11y')}
                  >
                    <Text style={styles.sharePlanCardLinkText}>{t('ui.requestDetail.getDirections')}</Text>
                  </TouchableOpacity>
                )}
                {planSummary.businessLatitude != null && planSummary.businessLongitude != null && (
                  <TouchableOpacity
                    style={styles.sharePlanCardLink}
                    onPress={handleGetUberForPlan}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={t('ui.requestDetail.getAnUberThereA11y')}
                  >
                    <Text style={styles.sharePlanCardLinkText}>{t('ui.requestDetail.getAnUber')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
          </PlanMergeLanding>
          </View>
        )}
        {planSummary && planSummary.statusKind === 'confirmed' && (
          // Off-screen, always-mounted so the ref is ready to capture the
          // moment the user taps Share -- never rendered visibly (view-shot
          // captures this ref directly regardless of on-screen position).
          <View style={styles.hiddenShareCardWrap} pointerEvents="none">
            <OccasionPlanShareCard
              ref={shareCardRef}
              title={planSummary.title}
              dateLabel={planSummary.dateLabel}
              timeLabel={planSummary.timeLabel}
              location={planSummary.location}
              partySize={planSummary.partySize}
            />
          </View>
        )}
        {!!request.addon_type && (
          <View style={styles.groupPlanBanner}>
            <Text style={styles.groupPlanBannerText}>{planAddonIcon(request.addon_type)} {addonName(request.addon_type)}{' '}{t('ui.requestDetail.partOfABiggerPlan')}</Text>
            <TouchableOpacity
              style={styles.groupPlanBannerButton}
              onPress={() => navigation.push('BusinessRequestDetail', { requestId: request.parent_request_id })}
              accessibilityLabel={t('ui.requestDetail.viewTheFullPlanA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.groupPlanBannerButtonText}>{t('ui.requestDetail.viewTheFullPlan')}</Text>
            </TouchableOpacity>
          </View>
        )}
        {planChatInfo?.whoForName && myId && request.requester_id !== myId && (
          <View style={styles.occasionContextBanner}>
            <Text style={styles.occasionContextText}>
              {occasionIcon(planChatInfo.occasionType) ?? '🎉'}{' '}{t('ui.requestDetail.youreHelpingPlanFor', { name: planChatInfo.whoForName, occasion: planChatInfo.occasionType ? (language === 'de' ? (x) => x : (x) => x.toLowerCase())(names.occasion(planChatInfo.occasionType, occasionLabel(planChatInfo.occasionType))) : t('ui.requestDetail.planWord') })}
            </Text>
          </View>
        )}
        {showReasonBanner && notificationReason && (
          <View style={styles.notificationReasonBanner}>
            <Text style={styles.notificationReasonText}>{notificationReason}</Text>
            <TouchableOpacity
              onPress={() => setShowReasonBanner(false)}
              accessibilityLabel={t('ui.requestDetail.dismissA11y')}
              accessibilityRole="button"
              style={styles.notificationReasonDismiss}
            >
              <Text style={styles.notificationReasonDismissText}>✕</Text>
            </TouchableOpacity>
          </View>
        )}
        {justSubmitted && (
          <View style={styles.banner}>
            {/* Item 112 follow-up (CLAUDE.md, "take it beyond the
                occasion-selection screen... when the plan is successfully
                created"): only the genuine success case (a real business
                was actually asked) gets the N -> ✨ -> ✓ celebration --
                the duplicate case ("here it is again") and the
                zero-notified case (nothing has actually happened yet,
                still needs a wider-radius retry) aren't real "it's
                happening" moments, so they keep the plain informational
                line only. Applies to every real caller of this screen's
                justSubmitted param (AskBusinessScreen, the Occasion
                wizard's business-destined submit, GroupOccasionPlanScreen's
                "Book It") -- one shared success moment, not three copies. */}
            {!isDuplicate && notifiedCount > 0 && <SuccessAnimation haptic />}
            {/* Marketplace moment 1: the request going out. Rings only when it really reached a business (never for a
                duplicate or nobody reached); the line itself shows at once and never waits for them. */}
            <RequestPulse play={!isDuplicate && notifiedCount > 0} color={colors.info}>
            <Text style={styles.bannerText}>
              {isDuplicate
                ? t('ui.requestDetail.youAlreadyHaveAnOpen')
                : notifiedCount > 0
                ? justSentLine(notifiedCount, targetPartnerName)
                : t('ui.requestDetail.weCouldntFindANearby2', { priorRadiusMiles: priorRadiusMiles })}
            </Text>
            </RequestPulse>
            {!isDuplicate && notifiedCount === 0 && (
              <TouchableOpacity
                style={styles.widerRadiusButton}
                onPress={handleTryWiderRadius}
                accessibilityLabel={t('ui.requestDetail.tryAWiderRadiusMilesA11y', { widerRadiusMiles: widerRadiusMiles })}
                accessibilityRole="button"
              >
                <Text style={styles.widerRadiusButtonText}>{t('ui.requestDetail.tryAWiderRadius')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <Text ref={rawTextRef} style={styles.rawText}>{request.raw_text}</Text>
        <Text style={[styles.statusLine, statusCopy.color !== 'muted' && colors[statusCopy.color] && { color: colors[statusCopy.color] }]}>{statusCopy.label}</Text>

        {/* Request sent -> the reply (by kind) -> You're booked: only steps that really happened, no "viewed" step; then Next. */}
        <View style={styles.timeline} accessibilityLabel={t('ui.requestDetail.requestProgressA11y')}>
          {requestTimeline(request, offers).map((step) => (
            <View key={step.key} style={styles.timelineStep}>
              <Text style={styles.timelineLabel}>✓ {step.label}</Text>
              {timelineStepLine(step) ? <Text style={styles.timelineDetail}>{timelineStepLine(step)}</Text> : null}
            </View>
          ))}
          {/* Owner item 16: only while a sent reply is really being checked; keyed per set so it fades in once. */}
          {watchResponding && respondingLine(responding) ? (
            <RespondingStatus key={responding.map((r) => r.partnerId).join(',')} label={respondingLine(responding)} />
          ) : null}
          {requestNextStep(request, offers) ? (
            <Text style={styles.timelineDetail}>{t('ui.requestDetail.next')}{' '}{requestNextStep(request, offers)}</Text>
          ) : null}
        </View>

        {myPendingGroupPlanId && (
          <View style={styles.groupPlanBanner}>
            <Text style={styles.groupPlanBannerText}>{t('ui.requestDetail.someoneWantsToMakeThis')}</Text>
            <TouchableOpacity
              style={styles.groupPlanBannerButton}
              onPress={() => navigation.navigate('GroupPlan', { proposalId: myPendingGroupPlanId })}
              accessibilityLabel={t('ui.requestDetail.viewGroupPlanInviteA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.groupPlanBannerButtonText}>{t('ui.requestDetail.viewRespond')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {isMergedIntoGroupPlan && (
          <View style={styles.groupPlanBanner}>
            <Text style={styles.groupPlanBannerText}>{t('ui.requestDetail.thisRequestBecamePartOf')}</Text>
            <TouchableOpacity
              style={styles.groupPlanBannerButton}
              onPress={() => navigation.navigate('GroupPlan', { proposalId: request.superseded_by_group_plan_id })}
              accessibilityLabel={t('ui.requestDetail.viewGroupPlanA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.groupPlanBannerButtonText}>{t('ui.requestDetail.viewGroupPlan')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {isGroupPlanRequest && (
          <View style={styles.groupPlanBanner}>
            <Text style={styles.groupPlanBannerText}>{t('ui.requestDetail.thisIsASharedGroup')}</Text>
            <TouchableOpacity
              style={styles.groupPlanBannerButton}
              onPress={() => navigation.navigate('GroupPlan', { proposalId: request.group_plan_id })}
              accessibilityLabel={t('ui.requestDetail.viewGroupPlanA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.groupPlanBannerButtonText}>{t('ui.requestDetail.viewGroupPlan')}</Text>
            </TouchableOpacity>
          </View>
        )}

        {offers.length === 0 ? (
          <View>
            {/* Item 57 ("N mark as product language, but don't overdo it"):
                a small muted mark on this one real, self-contained empty-
                state block -- not the many inline single-line empty texts
                elsewhere in this app that don't read as their own moment. */}
            <NearbyMark size={24} style={{ opacity: 0.3, marginBottom: spacing.xs }} />
            <EmptyCopy id="request_no_responses" />
            {/* Item 56 ("no dead ends"): the original justSubmitted banner
                only ever offered this retry once, right after submitting,
                and only when notifiedCount was already 0 -- a request that
                genuinely never got any takers (or a revisit via push tap,
                which carries none of the original route.params) had no way
                back to a retry at all. request.status === 'open' matches
                this screen's own existing "still actionable" gate used
                everywhere else on this file. */}
            {!justSubmitted && request.status === 'open' && (
              <TouchableOpacity
                style={styles.widerRadiusButton}
                onPress={handleTryWiderRadius}
                accessibilityLabel={t('ui.requestDetail.tryAWiderRadiusMilesA11y', { widerRadiusMiles: widerRadiusMiles })}
                accessibilityRole="button"
              >
                <Text style={styles.widerRadiusButtonText}>{t('ui.requestDetail.tryAWiderRadius')}</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : (
          <>
          {isAllDeclined(request, offers) && (
            <View style={styles.groupPlanBanner}>
              <Text style={styles.groupPlanBannerText}>{t('ui.requestDetail.nobodyWeAskedIsAvailable')}</Text>
              <TouchableOpacity
                style={styles.groupPlanBannerButton}
                onPress={handleTryWiderRadius}
                accessibilityLabel={t('ui.requestDetail.tryAWiderRadiusMilesA11y', { widerRadiusMiles: widerRadiusMiles })}
                accessibilityRole="button"
              >
                <Text style={styles.groupPlanBannerButtonText}>{t('ui.requestDetail.tryAWiderRadius')}</Text>
              </TouchableOpacity>
            </View>
          )}
          {showComparison && (
            <View style={styles.comparisonHeaderRow}>
              <Text style={styles.comparisonHeaderText}>{t('ui.requestDetail.nearbyFoundOptions', { count: offeredCount })}</Text>
              <Text style={styles.comparisonHeaderSubtext}>
                {pickOfferId ? t('ui.requestDetail.heresWhatEachCanDo') : t('ui.requestDetail.heresWhatEachBusinessCan')}
              </Text>
            </View>
          )}
          {/* Item 15 (2026-10-10): no per-card cascade; each new reply builds itself in place (OfferAssembly). */}
          {displayOffers.map((o, offerIndex) => {
            const stats = partnerStats[o.partner_id];
            const reputationLine = formatPartnerReliabilityLine(stats?.reputation, stats?.responseTime);
            // Item 21: the Offer Presentation Engine decides which card this reply is and how it is presented (static,
            // building itself in, or the booked confirmation); this screen only lays out what it returns.
            const shown = presentOffer(o, {
              business: { name: o.brand_partners?.name ?? null, logoUri: logoFor(partnerLogos, o.partner_id) },
              context: { isFirstEverReply: firstReplyOfferId === o.id, isFirstRedemption: firstRedemptionOfferId === o.id, justAccepted: justAcceptedOfferId === o.id },
            });
            // The business head (logo, name, title, record): the assembly's first step on an open reply, and the line under
            // "You're booked" once accepted (item 12). One copy, two placements.
            const businessHead = (
              <>
              {/* The business's screened logo beside its name, nothing else of its brand: the card stays the same for every
                  business so offers can be compared fairly. No logo = the name alone, exactly as before. */}
              <View style={styles.offerPartnerRow}>
                <BusinessLogoMark uri={logoFor(partnerLogos, o.partner_id)} />
                <Text style={[styles.offerPartnerName, styles.offerPartnerNameFlex]}>{o.brand_partners?.name ?? t('ui.requestDetail.aBusiness')}</Text>
                {/* 20270372: a quiet ⋯ on a reply the business really sent: Report this offer (the only item). */}
                {o.status !== 'pending' && o.offer_description ? (
                  <TouchableOpacity
                    style={styles.offerMoreButton}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    accessibilityRole="button"
                    accessibilityLabel={t('ui.requestDetail.offerMoreA11y', { name: o.brand_partners?.name ?? t('ui.requestDetail.aBusiness') })}
                    onPress={() => Alert.alert(o.brand_partners?.name ?? t('ui.requestDetail.aBusiness'), undefined, [
                      { text: t('ui.requestDetail.reportThisOffer'), onPress: () => setReportingOfferId(o.id) },
                      { text: t('ui.reportBlock.cancel'), style: 'cancel' },
                    ])}
                  >
                    <Text style={styles.offerMoreText}>⋯</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
              {/* Item 92 ("Businesses should be able to respond specifically to
                  the occasion", CLAUDE.md): a real, named offer title -- "Special
                  Birthday Offer" -- rendered as its own headline, distinct from
                  the business's own name above it. Null for a plain generic
                  offer with no title, same as it always rendered before. */}
              {pickOfferId === o.id && offerLifecycleState(o) === 'offered' ? <Text style={styles.offerReputationLine}>{t('ui.requestDetail.ourPick')}</Text> : null}
              {pickOfferId === o.id && offerLifecycleState(o) === 'offered' && pickReasonsLine ? <Text style={styles.offerReputationLine}>{pickReasonsLine}</Text> : null}
              {o.offer_title && o.status !== 'offered' ? <Text style={styles.offerTitleHeadline}>{o.offer_title}</Text> : null}
              {reputationLine && (offerLifecycleState(o) === 'offered' || o.status === 'accepted') ? (
                <Text style={styles.offerReputationLine}>{reputationLine}</Text>
              ) : null}
              </>
            );
            return (
            // Keyed on pending vs replied: a row that was waiting (pending) and becomes a reply while this screen is open
            // mounts fresh, so the reply builds itself in (item 16: "responding…" -> the reveal). Later status changes keep
            // the same card (the accepted morph is its own one-time moment).
            <OfferAssembly key={`${o.id}:${o.status === 'pending' ? 'pending' : 'reply'}`} offer={o}>
            <View collapsable={false} ref={(el) => { cardRefs.current[o.id] = el; if (focusOfferId === o.id) focusCardRef.current = el; }} style={[styles.offerCard, focusOfferId === o.id && styles.offerCardFocused]} onLayout={(e) => onOfferLayout(o.id, e)}>
            {/* The finish: one coral outline glow (~300 ms) as the card completes; nothing at all outside an assembly. */}
            <AssemblyGlow color={colors.primary} radius={radius.lg} inset={focusOfferId === o.id ? 2 : 1} />
            {isVisitConfirmed(o) ? (
              <OfferProgressGlow key={progressKey(o)} play={visitPlayKeys.has(progressKey(o))} color={colors.success} radius={radius.lg} timing={SEQUENCES.visitConfirmed} />
            ) : null}
            <View>
              {/* An open reply assembles itself once, when newly received (components/OfferAssembly.js): business ->
                  "Heard your request" -> what they said -> order -> price -> when, then the button settles in as the
                  final slot (always visible and tappable) while the outline glows once. */}
              {shown.confirmation ? (() => {
                // Item 12: the same card, now booked. Heading from the stored reservation (the engine's confirmation), then
                // the business, then the real facts; the button's place below goes to the business's own redeem instructions.
                const confirmation = shown.confirmation;
                // Item 32: where Your Plan is on this screen, the booking's day, time and party size live there only (the card
                // merged into it); an add-on's own screen has no plan card, so its card keeps them.
                const factsInPlan = !!planSummary;
                const whenLine = factsInPlan ? null : acceptedWhenLine({ proposedTimeLabel: o.proposed_time ? formatProposedTime(o.proposed_time, language) : null, dateLabel: null, timeLabel: null });
                const partySize = factsInPlan ? null : bookedPartySize(request, o);
                return (
                  <OfferAcceptedMorph
                    title={t(confirmation.titleKey)}
                    booked={confirmation.booked}
                    warn={confirmation.warn}
                    play={confirmation.plays}
                    haptic
                    soundCue={SOUND_CUES.offerAccepted}
                  >
                    {businessHead}
                    {whenLine ? <Text style={styles.acceptedFact}>{whenLine}</Text> : null}
                    {partySize != null ? <Text style={styles.acceptedFact}>{t('ui.common.count.people', { count: partySize })}</Text> : null}
                    {/* Marketplace moment 6: the business confirmed the visit. A fact, never something to do. Item 52: on the
                        person's first-ever redemption, one more line says what they just did (words only). */}
                    {confirmation.visitConfirmed ? (
                      <VisitConfirmed key={progressKey(o)} label={t('ui.requestDetail.visitConfirmed')} note={confirmation.firstVisitNote} play={visitPlayKeys.has(progressKey(o))} soundCue={SOUND_CUES.visitConfirmed} />
                    ) : null}
                    {/* 20270430: the person's own "Mark as done" is personal: a plain fact, never "Visit confirmed" (only the
                        business confirms a visit). */}
                    {confirmation.markedDone ? (
                      <Text style={styles.acceptedFact}>{`✓ ${t('ui.requestDetail.markedAsDone')}`}</Text>
                    ) : null}
                  </OfferAcceptedMorph>
                );
              })() : (
              <AssemblyStep step="business">
              {businessHead}
              </AssemblyStep>
              )}
              {shown.heard ? (
                <AssemblyStep step="heard"><Text style={styles.offerReputationLine}>{shown.heard}</Text></AssemblyStep>
              ) : null}
              {/* Item 121 ("Business offer acceptance should feel equally tangible"): "Offer
                  Accepted ✓ -> details slide into place" -- a brief dip/recover on the whole
                  status-dependent block whenever o.status actually changes (offered -> accepted),
                  the same cause-and-effect confirmation ModeTransition already gives mode/filter
                  switches (Items 114-117), applied here to a single offer card's own real state
                  transition. */}
              <ModeTransition activeKey={o.status}>
              {shown.statusLine ? (
              <AssemblyStep step="status">
              <Text style={styles.offerStatus}>{shown.statusLine}</Text>
              </AssemblyStep>
              ) : null}
              {o.status === 'offered' && (
                <>
                  {o.offer_title ? <AssemblyStep step="order"><Text style={styles.offerTitleHeadline}>{o.offer_title}</Text></AssemblyStep> : null}
                  <OfferCustomerBody offer={o}
                    countdown={shown.countdown}
                    showTypeLabel={showComparison}
                    typeLabel={OFFER_TYPE_LABELS[o.offer_type] ? t(`ui.requestDetail.offerType.${o.offer_type}`) : o.offer_type}
                    pickedTime={pickedTimes[o.id] ?? null}
                    onPickTime={shown.pickTime && consumerOfferAction(o, { request, hasWinner, isGroupPlanRequest }).kind === 'accept_offer' ? (iso) => setPickedTimes((prev) => ({ ...prev, [o.id]: iso })) : null}
                    pickDisabled={actingOfferId === o.id}
                    timeNotes={pickOfferId === o.id ? pickTimeNotes : {}}
                    updated={shown.updated}
                    partySize={request.party_size ?? null}
                  />
                  {showComparison && o.viewed_at ? (
                    <Text style={styles.offerViewedIndicator}>{t('ui.requestDetail.youveSeenThis')}</Text>
                  ) : null}
                  {/* Item 73: the button comes from the offer's and the request's state (utils/primaryAction.js
                      consumerOfferAction), including the request's own deadline -- never a raw status check here. */}
                  {(() => {
                    const action = consumerOfferAction(o, { request, hasWinner, isGroupPlanRequest });
                    if (action.kind === 'confirm_with_group') {
                      return (
                        <AssemblyStep step="action">
                        <TouchableOpacity
                          style={styles.acceptButton}
                          onPress={() => navigation.navigate('GroupPlan', { proposalId: request.group_plan_id })}
                          accessibilityLabel={t('ui.requestDetail.confirmThisOfferWithTheA11y')}
                          accessibilityRole="button"
                        >
                          <Text style={styles.acceptButtonText}>{action.label}</Text>
                        </TouchableOpacity>
                        </AssemblyStep>
                      );
                    }
                    // Idea "393": a card that still reads open but can't be taken (the request's own deadline passed before
                    // the sweep) says so with the table's existing status word; a closed card already carries its reason.
                    if (action.kind !== 'accept_offer') return shown.card === 'open' && action.status ? <Text style={styles.offerStatus}>{action.status}</Text> : null;
                    // Item 119: a two-time reply books only once a time is picked (the button waits, never guesses).
                    const bookable = canBookWith(o, pickedTimes[o.id] ?? null);
                    // Idea "193": while any offer is booking, the others are visibly unavailable too.
                    const acceptState = offerAcceptButtonState(o.id, actingOfferId, bookable);
                    return (
                      <AssemblyStep step="action">
                      <TouchableOpacity
                        style={[styles.acceptButton, acceptState.dimmed && styles.acceptButtonWaiting, (acceptState.disabled) && disabledButtonStyle(colors)]}
                        onPress={() => handleAccept(o.id)}
                        disabled={acceptState.disabled}
                        accessibilityState={{ disabled: acceptState.disabled, busy: acceptState.busy }}
                        accessibilityLabel={businessReplyKind(o) === 'offer' ? t('ui.requestDetail.acceptOfferFromA11y', { name: o.brand_partners?.name ?? 'this business' }) : t('ui.requestDetail.chooseA11y', { name: o.brand_partners?.name ?? 'this business' })}
                        accessibilityRole="button"
                      >
                        {acceptState.busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.acceptButtonText}>{action.label}</Text>}
                      </TouchableOpacity>
                      </AssemblyStep>
                    );
                  })()}
                </>
              )}
              {o.status === 'accepted' && (
                <>
                  {o.offer_description ? <Text style={styles.offerDescription}>{o.offer_description}</Text> : null}
                  {(o.included_items ?? []).map((item, index) => (
                    <Text key={index} style={styles.offerIncludedItem}>✓ {item}</Text>
                  ))}
                  {offerPriceLabel(o.offer_price, o.price_is_per_person) ? <Text style={styles.offerPrice}>{offerPriceLabel(o.offer_price, o.price_is_per_person)}</Text> : null}
                  <OfferMedia path={o.media_path} type={o.media_type} posterPath={o.media_poster_path} />
                  {/* Item 12: where "I'll take this one" was, the business's own instructions; none given = nothing here. */}
                  {shown.redemption ? (
                    <View style={styles.redeemCallout}>
                      <Text style={styles.redeemCalloutLabel}>{t('ui.requestDetail.howToRedeem')}</Text>
                      <Text style={styles.redeemCalloutText}>{shown.redemption}</Text>
                    </View>
                  ) : null}
                  {hasMapPin(o.brand_partners) && (
                    <TouchableOpacity
                      onPress={() => openUberToDestination({
                        latitude: o.brand_partners.latitude,
                        longitude: o.brand_partners.longitude,
                        nickname: o.brand_partners.name,
                        address: o.brand_partners.address,
                      })}
                      accessibilityLabel={t('ui.requestDetail.getAnUberThereA11y')}
                      accessibilityRole="button"
                    >
                      <Text style={styles.uberLinkText}>{t('ui.requestDetail.getAnUberThere')}</Text>
                    </TouchableOpacity>
                  )}
                  {(() => {
                    const payment = o.business_reservations?.[0]?.business_payments?.[0];
                    if (!payment || payment.status === 'not_required') return null;
                    if (payment.status === 'captured') {
                      return <Text style={styles.helperText}>{t('ui.requestDetail.paymentSentToTheBusiness')}</Text>;
                    }
                    if (payment.status === 'failed') {
                      return (
                        <>
                          <Text style={styles.helperText}>{t('ui.requestDetail.paymentDidntGoThrough')}{payment.failure_reason ? `: ${payment.failure_reason}` : '.'}</Text>
                          <TouchableOpacity
                            style={[styles.acceptButton, (collectingPayment) && disabledButtonStyle(colors)]}
                            onPress={() => collectPayment(o.id)}
                            disabled={collectingPayment}
                            accessibilityLabel={t('ui.requestDetail.tryPaymentAgainA11y')}
                            accessibilityRole="button"
                          >
                            {collectingPayment ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.acceptButtonText}>{t('ui.requestDetail.tryPaymentAgain')}</Text>}
                          </TouchableOpacity>
                        </>
                      );
                    }
                    if (payment.status === 'refunded') {
                      return <Text style={styles.helperText}>{t('ui.requestDetail.thisPaymentWasRefunded')}</Text>;
                    }
                    // 'pending' -- accept_business_offer() already created this row,
                    // but no PaymentIntent has actually been confirmed yet (the
                    // in-app payment sheet was skipped, cancelled, or failed to load).
                    return (
                      <>
                        <Text style={styles.helperText}>{t('ui.requestDetail.thisOfferNeedsAReal')}</Text>
                        <TouchableOpacity
                          style={[styles.acceptButton, (collectingPayment) && disabledButtonStyle(colors)]}
                          onPress={() => collectPayment(o.id)}
                          disabled={collectingPayment}
                          accessibilityLabel={t('ui.requestDetail.completePaymentA11y')}
                          accessibilityRole="button"
                        >
                          {collectingPayment ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.acceptButtonText}>{t('ui.requestDetail.completePayment')}</Text>}
                        </TouchableOpacity>
                      </>
                    );
                  })()}
                  {canMarkDone({ ...o, business_requests: o.business_requests ?? request }) && (
                  <TouchableOpacity
                    style={styles.completeButton}
                    onPress={() => handleComplete(o.id)}
                    disabled={actingOfferId === o.id}
                    accessibilityLabel={t('ui.requestDetail.markAsDoneA11y')}
                    accessibilityRole="button"
                  >
                    {actingOfferId === o.id ? <ActivityIndicator color={colors.primaryText} size="small" /> : <Text style={styles.completeButtonText}>{t('ui.requestDetail.markAsDone')}</Text>}
                  </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.cancelReservationButton}
                    onPress={() => handleCancelReservation(o.id)}
                    disabled={actingOfferId === o.id}
                    accessibilityLabel={t('ui.requestDetail.cancelThisReservationA11y')}
                    accessibilityRole="button"
                  >
                    <Text style={styles.cancelReservationButtonText}>{t('ui.requestDetail.cancelReservation')}</Text>
                  </TouchableOpacity>
                </>
              )}
              </ModeTransition>
            </View>
            </View>
            </OfferAssembly>
            );
          })}
          </>
        )}

        {/* Item 89 ("Give the occasion a single shared conversation,"
            CLAUDE.md): shown for both a primary and an add-on's own
            screen, same reasoning as the Organizers section right below --
            the chat belongs to the whole plan, not to whichever specific
            request row happens to be on screen. planChatInfo is only
            ever non-null for a real participant (get_plan_chat_info's own
            authorization check), so its presence is the render gate. */}
        {planChatInfo && (
          <TouchableOpacity
            style={styles.groupChatLink}
            onPress={() => navigation.navigate('PlanChat', { businessRequestId: requestId, initialTitle: planChatInfo.title })}
            accessibilityLabel={t('ui.requestDetail.openGroupChatA11y', { countLabel: t('ui.common.count.people', { count: planChatInfo.participants?.length ?? 0 }) })}
            accessibilityRole="button"
          >
            <Text style={styles.groupChatLinkText}>{t('ui.requestDetail.groupChat', { n: planChatInfo.participants?.length ?? 0 })}</Text>
          </TouchableOpacity>
        )}

        {/* Item 88 ("Let multiple people organize the same occasion,"
            CLAUDE.md): shown for both a primary and an add-on's own
            screen -- organizing authority applies plan-wide either way.
            planOrganizerInfo is only ever non-null for someone genuinely
            authorized (the host, or an already-added co-organizer), so its
            mere presence is the render gate -- no separate check needed. */}
        {planOrganizerInfo && (
          <View
            style={styles.groupPlanSection}
            onLayout={(e) => { organizersSectionYRef.current = e.nativeEvent.layout.y; }}
          >
            <Text style={styles.groupPlanSectionTitle}>{t('ui.requestDetail.organizers')}</Text>
            <Text style={styles.candidateText}>👑 {planOrganizerInfo.hostName ?? t('ui.requestDetail.host')}{' '}{t('ui.requestDetail.host2')}</Text>
            {planOrganizerInfo.organizers.map((o) => (
              <View key={o.id} style={styles.organizerRow}>
                <Text style={styles.candidateText}>🎗️ {o.displayName ?? t('ui.requestDetail.coOrganizer')}</Text>
                {planOrganizerInfo.isHost && (
                  <TouchableOpacity
                    onPress={() => handleRemoveOrganizer(o.id, o.displayName)}
                    disabled={organizerActionBusy}
                    accessibilityLabel={t('ui.requestDetail.removeAsACoOrganizerA11y', { name: o.displayName ?? t('ui.requestDetail.thisPersonA11y') })}
                    accessibilityRole="button"
                  >
                    <Text style={styles.addonRemoveText}>{t('ui.requestDetail.remove')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}

            {planOrganizerInfo.isHost && !showOrganizers && (
              <TouchableOpacity
                style={styles.inviteSomeoneLink}
                onPress={() => setShowOrganizers(true)}
                accessibilityLabel={t('ui.requestDetail.addACoOrganizerA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.inviteSomeoneLinkText}>{t('ui.requestDetail.addCoOrganizer')}</Text>
              </TouchableOpacity>
            )}

            {planOrganizerInfo.isHost && showOrganizers && (
              <>
                <Text style={styles.helperText}>{t('ui.requestDetail.coOrganizersCanHelpFind')}</Text>
                {connections
                  .filter((c) => !planOrganizerInfo.organizers.some((o) => o.id === c.id))
                  .map((c) => {
                    const selected = selectedNewOrganizerId === c.id;
                    return (
                      <TouchableOpacity
                        key={c.id}
                        style={[styles.candidateRow, selected && styles.candidateRowSelected]}
                        onPress={() => setSelectedNewOrganizerId(selected ? null : c.id)}
                        accessibilityLabel={t('ui.requestDetail.makeACoOrganizerA11y', { name: c.name ?? t('ui.requestDetail.thisPersonA11y') })}
                        accessibilityRole="button"
                      >
                        <Text style={styles.candidateName}>{selected ? '●' : '○'} {c.name ?? t('ui.requestDetail.someoneYouKnow')}</Text>
                      </TouchableOpacity>
                    );
                  })}
                <TouchableOpacity
                  style={[styles.groupPlanButton, !selectedNewOrganizerId && disabledButtonStyle(colors)]}
                  onPress={handleAddOrganizer}
                  disabled={!selectedNewOrganizerId || organizerActionBusy}
                  accessibilityLabel={t('ui.requestDetail.confirmAddCoOrganizerA11y')}
                  accessibilityRole="button"
                >
                  {organizerActionBusy ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={styles.groupPlanButtonText}>{t('ui.requestDetail.addCoOrganizer2')}</Text>}
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {!request.addon_type && (
          <View style={styles.groupPlanSection}>
            {/* Item 81 ("One Plan can contain multiple businesses,"
                CLAUDE.md): the real chronological itinerary -- the
                primary plus every live add-on, sorted by whichever time
                is actually known (a manually-set plan_time, else a real
                accepted offer's own proposed_time, else honestly
                "Anytime"). Two entries of the same type (two rides, at
                two different times) each get their own row. */}
            <Text style={styles.groupPlanSectionTitle}>{t('ui.requestDetail.yourPlan')}</Text>
            {/* Item 25 #4: the plan comes together -- its pieces settle in one after another, then one success glow. */}
            <PlanComesTogether playKey={planTogetherKey} pieces={planTimeline.length} color={colors.success} radius={radius.md}>
            <Text style={[styles.helperText, planReady && { color: colors.success }]}>{planReadinessLabel}</Text>
            {planTimeline.map((entry, entryIndex) => {
              const busy = addonActionKey === entry.requestId;
              const copy = addonStateCopy(entry.state);
              return (
                <PlanPiece key={entry.id} index={entryIndex}>
                <View style={styles.timelineRow}>
                  <View style={styles.timelineTimeCol}>
                    <Text style={[styles.timelineTimeText, !entry.hasTime && styles.timelineTimeTextMuted]}>{entry.planTimeLabel}</Text>
                  </View>
                  <View style={styles.timelineBody}>
                    <View style={styles.addonRowHeader}>
                      <Text style={styles.candidateName}>{entry.icon} {entry.label}</Text>
                      <Text style={styles.candidateText}>{copy.short}</Text>
                    </View>
                    {entry.businessName && <Text style={styles.candidateText}>with {entry.businessName}</Text>}
                    <View style={styles.addonRowActions}>
                      {entry.kind === 'addon' && (
                        <TouchableOpacity
                          onPress={() => navigation.push('BusinessRequestDetail', { requestId: entry.requestId })}
                          accessibilityLabel={t('ui.requestDetail.viewA11y', { label: entry.label })}
                          accessibilityRole="button"
                        >
                          <Text style={styles.addonActionText}>{t('ui.requestDetail.view')}</Text>
                        </TouchableOpacity>
                      )}
                      {canAddAddons && entry.state !== 'confirmed' && (
                        <TouchableOpacity
                          onPress={() => openEditForm(entry)}
                          disabled={busy}
                          accessibilityLabel={t('ui.requestDetail.setATimeForA11y', { label: entry.label })}
                          accessibilityRole="button"
                        >
                          <Text style={styles.addonActionText}>🕐 {entry.hasTime ? t('ui.requestDetail.editTime') : t('ui.requestDetail.setATime')}</Text>
                        </TouchableOpacity>
                      )}
                      {entry.kind === 'addon' && entry.canRetry && canAddAddons && (
                        <TouchableOpacity
                          onPress={() => handleRetryEntry(entry)}
                          disabled={busy}
                          accessibilityLabel={t('ui.requestDetail.tryAgainForA11y', { label: entry.label })}
                          accessibilityRole="button"
                        >
                          {busy ? <ActivityIndicator size="small" color={colors.primaryText} /> : <Text style={styles.addonActionText}>{t('ui.requestDetail.tryAgain')}</Text>}
                        </TouchableOpacity>
                      )}
                      {entry.kind === 'addon' && (entry.state === 'pending' || entry.state === 'offered') && (
                        <TouchableOpacity
                          onPress={() => handleRemoveEntry(entry)}
                          disabled={busy}
                          accessibilityLabel={t('ui.requestDetail.removeA11y', { label: entry.label })}
                          accessibilityRole="button"
                        >
                          {busy ? <ActivityIndicator size="small" color={colors.textTertiary} /> : <Text style={styles.addonRemoveText}>{t('ui.requestDetail.remove')}</Text>}
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                </View>
                </PlanPiece>
              );
            })}
            </PlanComesTogether>

            {canAddAddons && (
              <>
                <Text style={[styles.groupPlanSectionTitle, { marginTop: spacing.md }]}>{t('ui.requestDetail.makeItSpecial')}</Text>
                <Text style={styles.helperText}>{t('ui.requestDetail.addAnotherBusinessToThis')}</Text>
                <View style={styles.chipRow}>
                  {relevantAddonTypes.map((type) => (
                    <TouchableOpacity
                      key={type.key}
                      style={styles.chip}
                      onPress={() => openAddForm(type.key)}
                      accessibilityLabel={t('ui.requestDetail.addA11y', { label: addonName(type.key) })}
                      accessibilityRole="button"
                    >
                      <Text style={styles.chipText}>{type.icon} {addonName(type.key)}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}

            {!!timelineForm && (
              <View style={styles.timelineFormCard}>
                <Text style={styles.candidateName}>
                  {timelineForm.mode === 'add' ? t('ui.requestDetail.add', { label: timelineForm.type ? addonName(timelineForm.type) : '' }) : t('ui.requestDetail.setATime2')}
                </Text>
                <TextInput
                  style={styles.timelineFormInput}
                  placeholder={t('ui.requestDetail.labelOptionalEGRide')}
                  placeholderTextColor={colors.textTertiary}
                  value={timelineFormLabel}
                  onChangeText={setTimelineFormLabel}
                />
                <TouchableOpacity
                  style={styles.timelineFormTimeButton}
                  onPress={() => setShowTimelineTimePicker(true)}
                  accessibilityLabel={t('ui.requestDetail.pickATimeA11y')}
                  accessibilityRole="button"
                >
                  <Text style={styles.timelineFormTimeButtonText}>
                    🕐 {timelineFormTime ? displayClock(timelineFormTime.toISOString(), language) : t('ui.requestDetail.pickATimeOptional')}
                  </Text>
                </TouchableOpacity>
                {showTimelineTimePicker && (
                  <DateTimePicker
                    value={timelineFormTime ?? new Date()}
                    mode="time"
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    themeVariant={isDark ? 'dark' : 'light'}
                    onChange={(event, selected) => {
                      setShowTimelineTimePicker(Platform.OS === 'ios');
                      if (selected) setTimelineFormTime(selected);
                    }}
                  />
                )}
                <View style={styles.timelineFormActions}>
                  <TouchableOpacity onPress={closeTimelineForm} accessibilityLabel={t('ui.requestDetail.cancelA11y')} accessibilityRole="button">
                    <Text style={styles.addonRemoveText}>{t('ui.requestDetail.cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.timelineFormSubmitButton, (!!addonActionKey) && disabledButtonStyle(colors)]}
                    onPress={submitTimelineForm}
                    disabled={!!addonActionKey}
                    accessibilityLabel={timelineForm.mode === 'add' ? t('ui.requestDetail.addToPlanA11y') : t('ui.requestDetail.saveA11y')}
                    accessibilityRole="button"
                  >
                    {addonActionKey ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Text style={styles.timelineFormSubmitButtonText}>{timelineForm.mode === 'add' ? t('ui.requestDetail.add2') : t('ui.requestDetail.save')}</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}

        {request.status === 'open' && groupPlanCandidates.length > 0 && (
          <View style={styles.groupPlanSection}>
            <Text style={styles.groupPlanSectionTitle}>{t('ui.requestDetail.peopleYouKnowAreAlso')}</Text>
            <Text style={styles.helperText}>{t('ui.requestDetail.doThisTogetherEveryoneYou')}</Text>
            {groupPlanCandidates.map((c) => {
              const selected = selectedCandidateIds.includes(c.id);
              return (
                <TouchableOpacity
                  key={c.id}
                  style={[styles.candidateRow, selected && styles.candidateRowSelected]}
                  onPress={() => toggleGroupPlanCandidate(c.id)}
                  accessibilityLabel={t(selected ? 'ui.requestDetail.removeFromGroupPlanA11y' : 'ui.requestDetail.addToGroupPlanA11y', { name: c.requester_display_name ?? t('ui.requestDetail.thisPersonA11y') })}
                  accessibilityRole="button"
                >
                  <Text style={styles.candidateName}>{selected ? '☑' : '☐'} {c.requester_display_name ?? t('ui.requestDetail.someoneYouKnow')}</Text>
                  {/* Item 93: structured facts only (category · day · party size), never the friend's own words. */}
                  {sharedRequestFactsLine(c) ? <Text style={styles.candidateText} numberOfLines={1}>{sharedRequestFactsLine(c)}</Text> : null}
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              style={[styles.groupPlanButton, selectedCandidateIds.length === 0 && disabledButtonStyle(colors)]}
              onPress={handleProposeGroupPlan}
              disabled={selectedCandidateIds.length === 0 || proposingGroupPlan}
              accessibilityLabel={t('ui.requestDetail.makeThisAGroupPlanA11y')}
              accessibilityRole="button"
            >
              {proposingGroupPlan ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={styles.groupPlanButtonText}>{t('ui.requestDetail.makeItAGroupPlan')}</Text>}
            </TouchableOpacity>
          </View>
        )}

        {request.status === 'open' && !isGroupPlanRequest && connections.length > 0 && !showInviteSomeone && (
          <TouchableOpacity
            style={styles.inviteSomeoneLink}
            onPress={() => setShowInviteSomeone(true)}
            accessibilityLabel={t('ui.requestDetail.inviteSomeoneToThisRequestA11y')}
            accessibilityRole="button"
          >
            <Text style={styles.inviteSomeoneLinkText}>{t('ui.requestDetail.inviteSomeone')}</Text>
          </TouchableOpacity>
        )}

        {request.status === 'open' && !isGroupPlanRequest && showInviteSomeone && (
          <View style={styles.groupPlanSection}>
            <Text style={styles.groupPlanSectionTitle}>{t('ui.requestDetail.inviteSomeone2')}</Text>
            {/* "ok do it" (CLAUDE.md): same "✨ People you may want to
                invite" framing GatheringConfirmationScreen already uses for
                its own suggestedInviteeIds -- one convention, not two. */}
            {suggestedInviteeIds && suggestedInviteeIds.length > 0 && (
              <Text style={styles.suggestedInviteeHeader}>
                {t('ui.requestDetail.peopleYouMayWantTo')}{suggestedInviteeLabel ? ` — ${suggestedInviteeLabel}` : ''}
              </Text>
            )}
            <Text style={styles.helperText}>{t('ui.requestDetail.bringAFriendOrMatch')}</Text>
            {[...connections]
              .sort((a, b) => (suggestedInviteeIds?.includes(b.id) ? 1 : 0) - (suggestedInviteeIds?.includes(a.id) ? 1 : 0))
              .map((c) => {
              const selected = selectedInviteeIds.includes(c.id);
              const isSuggested = !!suggestedInviteeIds?.includes(c.id);
              return (
                <TouchableOpacity
                  key={c.id}
                  style={[styles.candidateRow, selected && styles.candidateRowSelected]}
                  onPress={() => toggleInviteeSelection(c.id)}
                  accessibilityLabel={t(selected ? 'ui.requestDetail.removeFromInviteA11y' : 'ui.requestDetail.addToInviteA11y', { name: c.name ?? t('ui.requestDetail.thisPersonA11y') })}
                  accessibilityRole="button"
                >
                  <Text style={styles.candidateName}>{selected ? '☑' : '☐'} {isSuggested ? '🤝 ' : ''}{c.name ?? t('ui.requestDetail.someoneYouKnow')}</Text>
                </TouchableOpacity>
              );
            })}
            <TouchableOpacity
              style={[styles.groupPlanButton, selectedInviteeIds.length === 0 && disabledButtonStyle(colors)]}
              onPress={handleInviteSomeone}
              disabled={selectedInviteeIds.length === 0 || invitingSomeone}
              accessibilityLabel={t('ui.requestDetail.sendInviteA11y')}
              accessibilityRole="button"
            >
              {invitingSomeone ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={styles.groupPlanButtonText}>{t('ui.requestDetail.sendInvite')}</Text>}
            </TouchableOpacity>
          </View>
        )}

        {expiredLine && (
          <View style={{ alignItems: 'center', marginBottom: 12 }}>
            <Text style={styles.cancelLink}>{t('ui.requestDetail.thisRequestExpiredBeforeA')}</Text>
            {expiredAction === 'reopen' ? (
              <TouchableOpacity onPress={handleReopen} disabled={cancelling} accessibilityLabel={t('ui.requestDetail.reopenThisRequestA11y')} accessibilityRole="button">
                <Text style={[styles.cancelLink, { color: colors.primaryText, fontWeight: '700' }]}>{cancelling ? t('ui.requestDetail.reopening') : t('ui.requestDetail.reopenRequest')}</Text>
              </TouchableOpacity>
            ) : expiredAction === 'ask_again_tomorrow' ? (
              <TouchableOpacity onPress={handleAskAgainTomorrow} accessibilityLabel={t('ui.requestDetail.askAgainTomorrow')} accessibilityRole="button">
                <Text style={[styles.cancelLink, { color: colors.primaryText, fontWeight: '700' }]}>{t('ui.requestDetail.askAgainTomorrow')}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}

        {request.status === 'open' && (
          <TouchableOpacity onPress={handleCancel} disabled={cancelling} accessibilityLabel={t('ui.requestDetail.cancelThisRequestA11y')} accessibilityRole="button">
            <Text style={styles.cancelLink}>{cancelling ? t('ui.requestDetail.cancelling') : t('ui.requestDetail.cancelRequest')}</Text>
          </TouchableOpacity>
        )}
        {/* Item 32: the booking's chip on its way into Your Plan (content coordinates: it scrolls with the cards). */}
        {mergeChip ? (
          <MergeTravelChip
            key={mergeChip.key}
            label={mergeChip.label}
            fromY={mergeChip.fromY}
            toY={mergeChip.toY}
            onLanded={() => { setMergeChip(null); setMergeHolding(false); setPlanMergeKey((k) => k + 1); }}
          />
        ) : null}
      </ScrollView>
      <OfferOutcomeModal
        visible={!!outcomeModalOfferId}
        offerId={outcomeModalOfferId}
        onClose={() => setOutcomeModalOfferId(null)}
      />
      <CancellationReasonSheet ask={reasonAsk} onClose={() => setReasonAsk(null)} />
      <ReportBlockModal
        visible={!!reportingOfferId}
        onClose={() => setReportingOfferId(null)}
        reportedUserId={null}
        reportOnly
        reportedContent={reportingOfferId ? { type: 'business_offer', id: reportingOfferId } : null}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  banner: { backgroundColor: colors.surfaceElevated, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.lg },
  bannerText: { ...typography.body, color: colors.textSecondary },
  notificationReasonBanner: {
    flexDirection: 'row', alignItems: 'flex-start', backgroundColor: colors.primaryMuted,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.primaryBorder, padding: spacing.md, marginBottom: spacing.lg,
  },
  notificationReasonText: { flex: 1, color: colors.textPrimary, fontSize: 13, fontWeight: '600', lineHeight: 18 },
  notificationReasonDismiss: { paddingLeft: spacing.sm },
  notificationReasonDismissText: { color: colors.textTertiary, fontSize: 15, fontWeight: '600' },
  widerRadiusButton: { marginTop: spacing.sm, alignSelf: 'flex-start' },
  widerRadiusButtonText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  // Item 90 ("the Plan itself becomes the source of truth" -- CLAUDE.md):
  // the one real, single canonical plan-state block -- every real
  // participant looking at this same request sees the same title/date/
  // time/location/party size/status, instead of piecing it together from
  // raw_text, per-offer cards, and the timeline separately.
  // The slot carries the spacing so the item-32 landing glow outlines the card itself, not its margin.
  planSummaryCardSlot: { marginBottom: spacing.lg },
  planSummaryCard: {
    backgroundColor: colors.surfaceElevated, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  // The confirmed-plan look: room on the left for the connecting line (PlanJoinRail sits at left 0).
  planJoined: { paddingLeft: spacing.md },
  planPlaceRow: { flexDirection: 'row', alignItems: 'center' },
  planPlaceText: { flexShrink: 1 },
  planSummaryEyebrow: { ...typography.caption, color: colors.textSecondary, fontWeight: '600', marginBottom: 2 },
  planSummaryHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: spacing.xs },
  planSummaryTitle: { ...typography.headline, color: colors.textPrimary, flex: 1, marginRight: spacing.sm },
  // Item 112 follow-up ("the finished plan could have a living header"):
  // wraps the title + its separately-animated CelebrationHeaderIcon.
  planSummaryTitleRow: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: spacing.sm },
  planSummaryTitleIcon: { marginRight: spacing.xs },
  planSummaryStatusPill: { backgroundColor: colors.surface, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  planSummaryStatusPillConfirmed: { backgroundColor: colors.surfaceElevated, borderColor: colors.success },
  planSummaryStatusPillCancelled: { backgroundColor: colors.surface, borderColor: colors.danger },
  // Item 91 ("Add a 'Plan Status'" -- CLAUDE.md): two more real tones for
  // the two new mid-progression states (Option Selected / Booking
  // Pending) -- the same warm-amber tint Item 84's occasion preview
  // banner already established for "in progress, not yet the app's one
  // primary coral action" -- and one for Completed (a past, settled
  // state, not a "look at this" one, so it reads as muted/quiet rather
  // than colored).
  planSummaryStatusPillInProgress: { backgroundColor: 'rgba(230, 168, 46, 0.14)', borderColor: 'rgba(230, 168, 46, 0.4)' },
  planSummaryStatusPillCompleted: { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
  planSummaryStatusText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },
  planSummaryStatusTextConfirmed: { color: colors.success },
  planSummaryStatusTextCancelled: { color: colors.danger },
  planSummaryStatusTextInProgress: { color: colors.inProgress },
  planSummaryStatusTextCompleted: { color: colors.textTertiary },
  planSummaryLine: { ...typography.body, color: colors.textSecondary, marginTop: 2 },
  planSummaryActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm },
  sharePlanCardLink: { alignSelf: 'flex-start' },
  sharePlanCardLinkText: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
  hiddenShareCardWrap: { position: 'absolute', top: -9999, left: -9999, opacity: 0 },
  rawText: { ...typography.headline, color: colors.textPrimary, marginBottom: spacing.xs },
  timeline: { marginBottom: spacing.lg },
  timelineStep: { marginBottom: spacing.xs },
  timelineLabel: { ...typography.body, color: colors.textPrimary, fontWeight: '600' },
  timelineDetail: { ...typography.caption, color: colors.textSecondary, marginLeft: spacing.lg },
  statusLine: { ...typography.caption, color: colors.textTertiary, fontWeight: '600', marginBottom: spacing.lg },
  emptyText: { ...typography.body, color: colors.textSecondary },
  comparisonHeaderRow: { marginBottom: spacing.md },
  comparisonHeaderText: { ...typography.headline, color: colors.textPrimary, marginBottom: 2 },
  comparisonHeaderSubtext: { ...typography.caption, color: colors.textSecondary },
  // The reply card's frame, header lines and button: one shared look with the owner's preview (components/offerCardStyles.js).
  ...offerCardStyleSpec(colors),
  // the offer this screen was opened on (destination contract): selected state, so coral per the colour rule
  offerCardFocused: { borderColor: colors.primaryBorder, borderWidth: 2 },
  offerMoreButton: { marginLeft: 'auto', paddingLeft: spacing.sm },
  offerMoreText: { ...typography.body, color: colors.textTertiary, fontWeight: '700' },
  offerTypeLabel: { ...typography.caption, color: colors.info, fontWeight: '700', marginBottom: spacing.xs },
  offerDescription: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.xs },
  offerIncludedItem: { ...typography.body, color: colors.textPrimary, marginBottom: 2 },
  acceptedFact: { ...typography.body, color: colors.textPrimary, marginBottom: 2 },
  redeemCallout: { backgroundColor: colors.background, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginVertical: spacing.sm },
  redeemCalloutLabel: { ...typography.bodyBold, color: colors.textPrimary, marginBottom: spacing.xs },
  redeemCalloutText: { ...typography.body, color: colors.textPrimary },
  offerPrice: { ...typography.body, color: colors.textPrimary, fontWeight: '700', marginBottom: spacing.sm },
  offerViewedIndicator: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.sm },
  completeButton: { borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: radius.full, paddingVertical: spacing.sm, alignItems: 'center', marginTop: spacing.xs },
  completeButtonText: { color: colors.primaryText, fontWeight: '700' },
  cancelReservationButton: { borderWidth: 1, borderColor: colors.danger, borderRadius: radius.full, paddingVertical: spacing.sm, alignItems: 'center', marginTop: spacing.xs },
  cancelReservationButtonText: { color: colors.danger, fontWeight: '700' },
  cancelLink: { color: colors.textTertiary, fontSize: 14, textAlign: 'center', marginTop: spacing.lg },
  groupPlanBanner: {
    backgroundColor: colors.primaryMuted, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primaryMutedBorder,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  // Item 97 ("Invite without revealing the surprise"): a persistent, real
  // "you're helping plan X's Y" line for anyone genuinely invited/added
  // as an organizer -- not just a one-time push they might dismiss. Safe
  // to show unconditionally to a real plan participant: the celebrated
  // person can never become one in the first place when surprise_mode is
  // on (Item 96), and this screen is never reachable by the business side.
  occasionContextBanner: {
    backgroundColor: colors.primaryMuted, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primaryMutedBorder,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  occasionContextText: { ...typography.body, color: colors.textPrimary, fontWeight: '600' },
  groupPlanBannerText: { ...typography.body, color: colors.textPrimary, marginBottom: spacing.xs },
  groupPlanBannerButton: { alignSelf: 'flex-start' },
  groupPlanBannerButtonText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  inviteSomeoneLink: { marginTop: spacing.lg, alignSelf: 'flex-start' },
  inviteSomeoneLinkText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  groupPlanSection: { marginTop: spacing.lg, marginBottom: spacing.md },
  groupPlanSectionTitle: { ...typography.body, color: colors.textPrimary, fontWeight: '700', marginBottom: 2 },
  groupChatLink: { marginTop: spacing.lg, alignSelf: 'flex-start', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  groupChatLinkText: { ...typography.body, color: colors.textPrimary, fontWeight: '700' },
  // "ok do it": same framing GatheringConfirmationScreen's own
  // suggestedInviteeIds header already uses.
  suggestedInviteeHeader: { ...typography.caption, color: colors.primaryText, fontWeight: '700', marginBottom: 2 },
  helperText: { ...typography.caption, color: colors.textSecondary, marginBottom: spacing.sm },
  uberLinkText: { ...typography.body, color: colors.primaryText, fontWeight: '700', marginBottom: spacing.sm },
  candidateRow: {
    backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.sm, marginBottom: spacing.xs,
  },
  candidateRowSelected: { borderColor: colors.primaryBorder, backgroundColor: colors.primaryMuted },
  candidateName: { ...typography.body, color: colors.textPrimary, fontWeight: '600' },
  candidateText: { ...typography.caption, color: colors.textSecondary, marginTop: 1 },
  groupPlanButton: { backgroundColor: colors.primary, borderRadius: radius.full, paddingVertical: spacing.sm, alignItems: 'center', marginTop: spacing.sm },
  groupPlanButtonDisabled: { opacity: 0.5 },
  groupPlanButtonText: { color: colors.onPrimary, fontWeight: '700' },
  addonRowHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  // Item 88 ("Let multiple people organize the same occasion," CLAUDE.md):
  // one line per co-organizer, name + a host-only Remove link -- same
  // spacing/weight as an addon timeline row, no new visual language.
  organizerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 },
  addonRowActions: { flexDirection: 'row', marginTop: spacing.xs, flexWrap: 'wrap' },
  addonActionText: { ...typography.caption, color: colors.primaryText, fontWeight: '700', marginRight: spacing.md },
  addonRemoveText: { ...typography.caption, color: colors.textTertiary, fontWeight: '700' },
  // Item 81 ("One Plan can contain multiple businesses," CLAUDE.md): the
  // real chronological timeline row -- a fixed-width time column
  // (honestly reading "Anytime" rather than a fabricated time) beside
  // the entry's own icon/label/state/actions.
  timelineRow: {
    flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1,
    borderColor: colors.border, padding: spacing.sm, marginBottom: spacing.xs,
  },
  timelineTimeCol: { width: 76, paddingRight: spacing.sm, justifyContent: 'flex-start' },
  timelineTimeText: { ...typography.caption, color: colors.textPrimary, fontWeight: '700' },
  timelineTimeTextMuted: { color: colors.textTertiary, fontWeight: '600' },
  timelineBody: { flex: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.xs },
  chip: {
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.full,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, marginRight: spacing.xs, marginBottom: spacing.xs,
  },
  chipText: { ...typography.caption, color: colors.textPrimary, fontWeight: '600' },
  timelineFormCard: {
    backgroundColor: colors.primaryMuted, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.primaryMutedBorder,
    padding: spacing.md, marginTop: spacing.sm,
  },
  timelineFormInput: {
    ...typography.body, color: colors.textPrimary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, marginTop: spacing.sm, backgroundColor: colors.surface,
  },
  timelineFormTimeButton: { marginTop: spacing.sm, alignSelf: 'flex-start' },
  timelineFormTimeButtonText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  timelineFormActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.md },
  timelineFormSubmitButton: {
    backgroundColor: colors.primary, borderRadius: radius.full, paddingVertical: spacing.xs, paddingHorizontal: spacing.lg,
  },
  timelineFormSubmitButtonText: { color: colors.onPrimary, fontWeight: '700' },
});
