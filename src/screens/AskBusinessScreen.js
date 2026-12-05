import BusinessPicker from '../components/BusinessPicker';
import { askMissingField, askMissingFields } from '../utils/askMissing';
import FromWhatYouSaidCard from '../components/FromWhatYouSaidCard';
import { fromWhatYouSaidRows } from '../utils/fromWhatYouSaid';
import { tr } from '../i18n/translate';
import { useLanguage } from '../context/LanguageContext';
import useCategoryNames from '../hooks/useCategoryNames';
import { budgetOptionLabel, experienceOptionLabel, dateOptionLabel as dateOptionText, attributeLabel, dietaryOptionLabel } from '../i18n/optionLabels';
import { DATE_VIBES } from '../constants/businessVibes';
import { cleanDateVibes } from '../utils/dateProposalVibes';
import React, { useState, useEffect, useRef } from 'react';
import { SEARCH_RADIUS_OPTIONS } from '../constants/searchRadius';
import useFormDraft from '../hooks/useFormDraft';
import DraftBanner from '../components/DraftBanner';
import { presentRecoverableError } from '../utils/recoverableError';
import { formatDistance } from '../utils/formatDistance';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, ScrollView, ActivityIndicator, Alert, Platform } from 'react-native';
import FieldError from '../components/FieldError';
import useFormErrors from '../hooks/useFormErrors';
import KeyboardSafeView from '../components/KeyboardSafeView';
import DateTimePicker from '@react-native-community/datetimepicker';
import { submitBusinessRequest, submitBusinessRequestForGathering, submitBusinessRequestForCommunity, searchActiveBusinessAvailability } from '../services/businessFulfillment';
import { askSubmitLabel } from '../utils/askSubmitLabel';
import { linkExperienceStop } from '../services/plans';
import { createBusinessRequestForMatch } from '../services/dateProposals';
import { requestBusinessPartnership } from '../services/businessPartnerships';
import { screenUserContent, blockedByScreening } from '../services/userContentScreening';
import { UGC_KINDS } from '../utils/ugcText';
import PlatformDateTimeInput from '../components/PlatformDateTimeInput';
import { toTimeParam, timeLabel, startTimeFromMinutes } from '../utils/requestTime';
import DietaryPicker from '../components/DietaryPicker';
import RequestedItemsPicker from '../components/RequestedItemsPicker';
import { INTEREST_OPTIONS } from '../constants/gatheringCategories';
import { BUSINESS_ATTRIBUTE_OPTIONS, CUISINE_OPTIONS, OCCASION_OPTIONS, businessAttributeLabel, cuisineLabel, occasionLabel, dietaryLabel, REQUESTED_ITEM_CATEGORIES, requestedItemLabel } from '../constants/businessAttributes';
import { BUDGET_LEVEL_OPTIONS, resolveBudgetMax, initialBudgetSelectionFromMax, EXPERIENCE_LEVEL_OPTIONS } from '../services/celebrateSomething';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import { requireUserLocation } from '../services/userLocation';
import { moneyLabel } from '../utils/outcomeDisplay';

import { getGatheringById } from '../services/gatherings';
import { gatheringBusinessPartySize } from '../utils/gatheringFullness';
import { gatheringRequestText, gatheringAskFacts, gatheringAskInputs } from '../utils/gatheringBusinessAsk';
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';
import { localDateKey } from '../utils/whenPresets'; // the LOCAL day (never the UTC day)
import useSubmitLock from '../hooks/useSubmitLock';
// Same canonical 26-tag list business_requests.category's own (now-widened)
// CHECK constraint validates against -- was a separate, independently-
// drifting 24-tag copy (missing 'Faith & Spirituality' and 'Dating') before
// the category/filter taxonomy pass (CLAUDE.md). Re-exported under its
// original name since CommunityDetailScreen.js still imports it by this
// name for its own prefill-validity guard.
export const CATEGORY_OPTIONS = INTEREST_OPTIONS;

// Reuses the exact same coarse dateWindow vocabulary as create-assistant's
// Phase 1b extension and intentResolver.js -- never a specific date/time
// the user didn't explicitly pick, matching this app's standing "AI never
// infers a specific date/time" rule (this screen has no AI in it at all,
// but the same discipline applies to keep the whole intent flow honest).
const DATE_OPTIONS = [
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'weekend', label: 'This weekend' },
  { key: 'flexible', label: "I'm flexible" },
];

// P0 #2 from the Aug 28 2026 Full Coherence Audit (CLAUDE.md's own Aug 29
// remediation plan): "Friday" -- or any other specific date -- had
// nowhere to go in this flow, since the four presets above are the only
// options and business_requests.date has no free-text fallback anywhere.
// A real 5th chip opens the same DateTimePicker CreateGatheringScreen.js
// already uses elsewhere in this codebase -- mode="date" only, since
// business_requests.date is a plain calendar date with no time-of-day
// component (see toDateParam()'s own comment).
export const PICK_DATE_KEY = 'pick_date';

// PRODUCT_AUDIT/INTENT_LAYER_UX_WALKTHROUGH_2026-08-14.md finding 4 -- the
// empty-fallback's own "try widening what you're looking for" copy
// previously had no real control behind it; this is that control, threaded
// straight through to submitBusinessRequest/submitBusinessRequestForGathering's
// already-existing radiusMiles param (no RPC change needed -- both already
// accept it).
const RADIUS_OPTIONS = SEARCH_RADIUS_OPTIONS;

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function toDateParam(dateWindow) {
  const now = new Date();
  const todayStart = startOfDay(now);
  // 'tonight'/'now' are both real values create-assistant can return
  // (VALID_DATE_WINDOWS includes both, since the Universal Signal
  // Remediation Pass's P2 item 8 gave "now" its own real, distinct
  // vocabulary value -- CLAUDE.md) but previously had no branch here at
  // all -- fell through to the final `return null`, silently dropping the
  // "same day" signal from a submitted business request. Bug found during
  // Aug 15 2026 stabilization-pass bug hunt. Both still collapse to
  // today's date here, unlike intentResolverScoring.js's own
  // matchesDateWindow() (which gives "now" a real, narrower window) --
  // business_requests.date is a plain calendar date with no time-of-day
  // component, so there's no honest way to narrow further than "today"
  // against it.
  if (dateWindow === 'today' || dateWindow === 'tonight' || dateWindow === 'now') return localDateKey(todayStart);
  if (dateWindow === 'tomorrow') {
    const d = new Date(todayStart);
    d.setDate(d.getDate() + 1);
    return localDateKey(d);
  }
  if (dateWindow === 'weekend') {
    const dayOfWeek = todayStart.getDay();
    // Sunday (0) is the tail end of the *current* weekend, not 6 days
    // before the next one -- the old wraparound math silently pushed a
    // Sunday submission's business request a full week out. Bug found
    // during Aug 15 2026 stabilization-pass bug hunt (same fix applied to
    // intentResolverScoring.js's matchesDateWindow/dateWindowToDateRange).
    const daysUntilSaturday = dayOfWeek === 0 ? -1 : 6 - dayOfWeek;
    const d = new Date(todayStart);
    d.setDate(d.getDate() + daysUntilSaturday);
    return localDateKey(d);
  }
  return null;
}

// P0 #2 fix: a real picked date always wins over the preset math above --
// dateWindow only ever equals PICK_DATE_KEY once a real date has actually
// been picked (the chip itself doesn't set dateWindow until onChange
// fires), so pickedDate is never null here in practice, but the fallback
// to toDateParam() keeps this safe regardless.
function resolveDateParam(dateWindow, pickedDate) {
  if (dateWindow === PICK_DATE_KEY && pickedDate) return localDateKey(pickedDate);
  return toDateParam(dateWindow);
}

// Reached four ways: from Home's intent box once Tiers 1/3 (existing
// gatherings/perks) genuinely found nothing -- Tier 4 of the resolver,
// "ask a business to make it happen," framed as a real, first-class path,
// never a fallback after "the real options" failed -- or, when
// `route.params.gatheringId` is present, from a gathering's own host
// banner (Phase 3, "a gathering becomes a demand generator") -- or, when
// `route.params.matchId` is present, from a match's own accepted date
// proposal (Offer System Phase 5, see CLAUDE.md's own plan, Decision 4:
// the "Dating Experience -> Business Request" bridge) -- or, when
// `route.params.communityId` is present, from a community's own "Find a
// Business for This Plan" chooser (real user ask, Aug 24 2026: "can't I
// just send the request out the category?" instead of naming one specific
// business). In gathering mode, party size/date/location are all real
// data sourced server-side from the gathering itself, never re-asked here
// -- the "When" step is skipped entirely since the gathering already has
// a real date, and party size renders as a fact, not an editable field.
// Match mode is similar for party size (always the real 2 -- both match
// participants, never user-typed) but keeps the "When" chips, since an
// accepted plan has no fixed date the way a gathering does, and uses real
// device location (like the solo path) since a match has no stored
// coordinates of its own the way a gathering does. Community mode reads
// closest to the solo path -- party size/budget/date all stay caller-
// supplied, since a community has no fixed attendee count the way one
// specific gathering does -- but, like gathering mode, location comes from
// real server-side data (the community's own Community Area), never the
// device's own GPS.
// Item 72: the targeted ask reached from a business's booking CTA says what the person tapped (the flow is the same request).
function bookingAskHeading(mode, targetPartner) {
  if (mode === 'reservation_required') return tr('ui.askBusiness.bookWith', { name: targetPartner.name });
  if (mode === 'reservation_recommended') return tr('ui.askBusiness.reserveAt', { name: targetPartner.name });
  if (mode === 'request_required') return tr('ui.askBusiness.requestFrom', { name: targetPartner.name });
  return tr('ui.askBusiness.ask', { name: targetPartner.name });
}

// Item 111: the facts a gathering's request carries, shown read-only (change them on the gathering itself).
function GatheringAskFacts({ styles, gathering, loadFailed }) {
  const { t, language } = useLanguage();
  if (loadFailed) return <Text style={styles.subtitle}>{t('ui.askBusiness.weCouldntLoadYourGatherings')}</Text>;
  if (!gathering) return <ActivityIndicator style={{ marginVertical: spacing.md }} />;
  const facts = gatheringAskFacts(gathering, new Date(), language);
  return (
    <View style={styles.recapCard} accessibilityLabel={t('ui.askBusiness.fromYourGatheringA11y', { join: facts.map((f) => f.label).join(', ') })}>
      <Text style={styles.factsKicker}>{t('ui.askBusiness.fromYourGathering')}</Text>
      {facts.map((f) => (
        <Text key={f.key} style={styles.factLine}>{f.icon} {f.label}</Text>
      ))}
    </View>
  );
}

export default function AskBusinessScreen({ navigation, route }) {
  const { t, language } = useLanguage();
  const names = useCategoryNames();
  const { colors, shadow, isDark } = useTheme();
  const styles = getStyles(colors, shadow);

  // "Ask this specific business": the SAME form and request model as asking nearby businesses; only the recipient differs
  // (one chosen business instead of the ranked nearby set). { id, name }, plus partnershipTarget when it started from a gathering.
  // Screen-reduction audit B7 (2026-10-09): a gathering's "Request a specific business" opens here with pickBusiness, and
  // the business is picked IN PLACE (BusinessPicker) instead of on a separate screen first; Change picks again.
  const pickBusiness = route.params?.pickBusiness === true;
  const [pickedPartner, setPickedPartner] = useState(null);
  const targetPartner = route.params?.targetPartner ?? (pickedPartner ? { id: pickedPartner.id, name: pickedPartner.name } : null);
  const choosingBusiness = pickBusiness && !targetPartner;
  // Item 72: opened from a business's Reserve / Book / Request CTA. Same request, worded for what the person tapped.
  const [noteToBusiness, setNoteToBusiness] = useState('');
  const noteHeldRef = useRef(false);  // M8: the note waits for a person's check (the request itself goes now)
  // Optional preferred start time (deterministic picker, or a time the person's words stated: idea "305"). null = any time.
  const [startTime, setStartTime] = useState(() => startTimeFromMinutes(route.params?.prefillStartMinutes ?? null));
  const [showTimePicker, setShowTimePicker] = useState(false);
  const gatheringId = route.params?.gatheringId ?? null;
  const gatheringTitle = route.params?.gatheringTitle ?? null;
  const gatheringPartySize = route.params?.gatheringPartySize ?? null;
  const matchId = route.params?.matchId ?? null;
  const matchName = route.params?.matchName ?? null;
  const communityId = route.params?.communityId ?? null;
  const communityName = route.params?.communityName ?? null;
  // Set only when reached by tapping a live business_availability candidate
  // on Home's intent results (see intentResolver.js). Its own availabilityId
  // is threaded through handleSubmit() below into submitBusinessRequest(),
  // so this exact posting is really bound on submit (Finding 5 fix,
  // CLAUDE.md) -- not just informational. Still not a guarantee: the RPC
  // re-checks the posting is genuinely still live (active/unexpired/has
  // capacity) at submit time, so a posting that filled up in the interim
  // correctly falls through to nothing rather than a fabricated match.
  const matchedAvailability = route.params?.matchedAvailability ?? null;
  const experienceStopId = route.params?.experienceStopId ?? null;
  // "ok do it" (CLAUDE.md): the Occasion wizard's "Skip -- post manually"
  // escape hatch already collected a real "Involve" selection before
  // landing here -- forwarded as-is to the resulting request's own
  // "Invite Someone" panel, same shape submitSelectedBusinessRequests()
  // already uses for the main submit path.
  const suggestedInviteeIds = route.params?.suggestedInviteeIds ?? null;
  const suggestedInviteeLabel = route.params?.suggestedInviteeLabel ?? null;

  const [text, setText] = useState(route.params?.prefillText ?? '');
  const [category, setCategory] = useState(route.params?.prefillCategory ?? null);
  const [partySize, setPartySize] = useState(route.params?.prefillPartySize ? String(route.params.prefillPartySize) : '');
  // Item 94 ("Add budget without making it feel transactional", CLAUDE.md):
  // replaces the old required free-number "Budget max" field with a
  // lightweight $/$$/$$$/No preference pick (defaults to "No preference"
  // -- never blocks submission, unlike the field it replaces) plus an
  // optional exact "Set a maximum per person" override. Shares the exact
  // same tiers/helpers CelebrateSomethingScreen's own group-plan budget
  // step uses (celebrateSomething.js) -- one budget vocabulary, not two.
  const initialBudgetSelection = initialBudgetSelectionFromMax(route.params?.prefillBudgetMax ?? null);
  const [budgetRangeKey, setBudgetRangeKey] = useState(initialBudgetSelection.key);
  const [budgetMaxOverride, setBudgetMaxOverride] = useState(initialBudgetSelection.override);
  const [showBudgetMaxOverride, setShowBudgetMaxOverride] = useState(!!initialBudgetSelection.override);
  // 'tonight' is a real value create-assistant can return, but this
  // screen's own chip set only has today/tomorrow/weekend/flexible --
  // previously an incoming 'tonight' was kept as-is, so no chip ever
  // rendered as selected and toDateParam() (before its own fix above)
  // silently submitted no date at all. Normalized to 'today' here, same
  // as toDateParam() itself now treats them as equivalent.
  const rawPrefillDateWindow = route.params?.prefillDateWindow;
  const normalizedPrefillDateWindow = rawPrefillDateWindow === 'tonight' || rawPrefillDateWindow === 'now' ? 'today' : rawPrefillDateWindow;
  // Item 110: "tonight" is today's date (what is sent), but the chip says what the person said.
  const saidTonight = rawPrefillDateWindow === 'tonight';
  const dateOptionLabel = (d) => (d.key === 'today' && saidTonight ? dateOptionText('tonight', 'Tonight', language) : dateOptionText(d.key, d.label, language));
  // Item 106: unanswered (null) unless the person's words gave a day; sending asks "What day?" once (utils/askMissing.js).
  const [dateWindow, setDateWindow] = useState(normalizedPrefillDateWindow || null);
  // P0 #2 fix: a genuinely picked date, independent of the preset chips --
  // pickedDate only matters while dateWindow === PICK_DATE_KEY; switching
  // back to any preset chip abandons it rather than leaving it silently
  // attached to a submit that no longer reflects it. Re-hydrated from
  // Finding 4's own "Try a Wider Radius" retry (BusinessRequestDetailScreen
  // pushes a fresh AskBusiness with prefillDateWindow carried forward) --
  // without this, a retry after a real picked date would silently lose it
  // and fall back to "flexible".
  const [pickedDate, setPickedDate] = useState(
    normalizedPrefillDateWindow === PICK_DATE_KEY && route.params?.prefillPickedDateISO
      ? new Date(route.params.prefillPickedDateISO)
      : null
  );
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [radiusMiles, setRadiusMiles] = useState(RADIUS_OPTIONS.includes(route.params?.prefillRadiusMiles) ? route.params.prefillRadiusMiles : 15);
  // Phase 3 item 1 (CLAUDE.md): the real intent_submissions row behind
  // this ask, when Home's own intent flow is what led here -- carried
  // through to create_business_request so the funnel can trace a
  // group-plan-originated request back to its real originating
  // individual ask. Absent when this screen is reached any other way
  // (a gathering's own "Ask Local Businesses" link, a direct nav) --
  // stays honestly null there, never fabricated.
  const submissionId = route.params?.prefillSubmissionId ?? null;
  const [submitting, setSubmitting] = useState(false);
  // Taxonomy audit Phase 2 (CLAUDE.md, Aug 25 2026): optional, solo mode
  // only -- matching where party size/budget are already solo-only inputs
  // on this screen, same isSoloMode gate.
  // A match's plan arrives with the vibes its proposer picked (utils/dateProposalVibes.js): shown selected, still editable.
  const [attributesInput, setAttributesInput] = useState(() => (route.params?.matchId ? cleanDateVibes(route.params?.prefillAttributes) : []));
  // Opt-in interest sharing (design 2026-09-18): OFF by default, per request only, never remembered.
  // Idea "395": "Ask again for tomorrow" carries the expired request's own stated choices (utils/requestAskAgain.js).
  const [cuisineInput, setCuisineInput] = useState(route.params?.prefillCuisine ?? null);
  const [dietaryInput, setDietaryInput] = useState(Array.isArray(route.params?.prefillDietary) ? route.params.prefillDietary : []);
  const [itemsInput, setItemsInput] = useState(Array.isArray(route.params?.prefillRequestedItems) ? route.params.prefillRequestedItems : []);
  // "Intelligent demand inbox" Phase 1 (CLAUDE.md, Sep 3 2026): a real
  // WHY signal, genuinely optional in every mode -- unlike attributes/
  // cuisine (solo-only, since party size/budget are already solo-only
  // here), a gathering or a confirmed date can honestly have an occasion
  // too ("birthday dinner for the gathering"), so this isn't gated on
  // isSoloMode. Never inferred *here* -- create-assistant's own extraction
  // is the one place a best-effort guess happens. Intent engine vision,
  // first increment (2026-09-06): that guess now genuinely prefills this
  // field (route.params?.prefillOccasion, from HomeScreen's own intent-box
  // flow) -- same "AI suggests, never silently commits" pattern every
  // other prefilled field on this screen (category/partySize/budgetMax/
  // dateWindow) already follows: fully visible as a normal selected chip,
  // fully editable/deselectable, the user still reviews before submitting.
  const [occasionInput, setOccasionInput] = useState(route.params?.prefillOccasion ?? null);
  const isSoloMode = !gatheringId && !matchId && !communityId;
  // Item 111: a gathering's ask carries the gathering's own facts and asks only "Anything specific?" (utils/gatheringBusinessAsk.js).
  const [gathering, setGathering] = useState(null);
  const [gatheringLoadFailed, setGatheringLoadFailed] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  useEffect(() => {
    if (!gatheringId) return undefined;
    let cancelled = false;
    getGatheringById(gatheringId)
      .then((g) => {
        if (cancelled) return;
        if (!g) { setGatheringLoadFailed(true); return; }
        setGathering(g);
        if (g.interest_tag) setCategory((c) => c ?? g.interest_tag);
      })
      .catch(() => { if (!cancelled) setGatheringLoadFailed(true); });
    return () => { cancelled = true; };
  }, [gatheringId]);
  const gatheringInputs = gatheringId ? gatheringAskInputs(category, { targeted: !!targetPartner }) : [];
  // What the request says in words. A gathering's is fixed (never its title); every other mode is what the person typed.
  const askText = gatheringId ? gatheringRequestText(category) : text;
  const showItems = (isSoloMode && REQUESTED_ITEM_CATEGORIES.includes(category)) || gatheringInputs.includes('items');
  // Item 95 (CLAUDE.md, "Ask 'How important is the occasion?'"): solo mode
  // only, same gating as attributes/cuisine above -- a real, explicit,
  // never-inferred 'simple'/'special'/'go_all_out' answer that adjusts
  // both resolveIntent()'s own priceLevel scoring (on the "Find options
  // nearby" search below) and the context a business sees when deciding
  // how to respond. Defaults to 'special', the sensible middle ground,
  // same posture as CelebrateSomethingScreen's own wizard.
  const [experienceLevel, setExperienceLevel] = useState(route.params?.prefillExperienceLevel ?? 'special');
  // Item 96 (CLAUDE.md, "Add surprise mode"): purely inherited context --
  // this screen has no "who is this for" step of its own to decide a
  // surprise from scratch, so it's carried forward read-only from the
  // Occasion wizard's own "Skip -- post manually" escape hatch, never a
  // new toggle here.
  const surpriseMode = !!route.params?.prefillSurpriseMode;

  // Item 82: an unfinished ask survives a failed send, leaving the screen and an app restart. Only a plain solo or
  // targeted ask (gathering/match/community asks take their facts from that object, and an ask prefilled from Home's
  // intent box already has its own starting point, so neither is offered a stale draft).
  const askDraft = useFormDraft(
    `business-request:${targetPartner?.id ?? 'nearby'}`,
    {
      text, category, partySize, budgetRangeKey, budgetMaxOverride, dateWindow, pickedDate: pickedDate instanceof Date && !isNaN(pickedDate) ? pickedDate.toISOString() : null,
      startTime: startTime instanceof Date && !isNaN(startTime) ? startTime.toISOString() : null,
      radiusMiles, attributesInput, cuisineInput, dietaryInput, itemsInput, occasionInput, experienceLevel, noteToBusiness,
    },
    {
      enabled: isSoloMode && !route.params?.prefillText && !route.params?.prefillCategory && !route.params?.prefillOccasion,
      isEmpty: (d) => !String(d.text ?? '').trim() && !String(d.noteToBusiness ?? '').trim(),
    }
  );
  function applyAskDraft(d) {
    setText(d.text ?? ''); setCategory(d.category ?? null); setPartySize(d.partySize ?? '');
    setBudgetRangeKey(d.budgetRangeKey ?? initialBudgetSelection.key); setBudgetMaxOverride(d.budgetMaxOverride ?? null);
    setShowBudgetMaxOverride(!!d.budgetMaxOverride);
    const picked = d.pickedDate ? new Date(d.pickedDate) : null;
    if (d.dateWindow === PICK_DATE_KEY) {
      if (picked && picked.getTime() > Date.now()) { setPickedDate(picked); setDateWindow(PICK_DATE_KEY); }
    } else setDateWindow(d.dateWindow ?? null);
    setStartTime(d.startTime ? new Date(d.startTime) : null);
    setRadiusMiles(RADIUS_OPTIONS.includes(d.radiusMiles) ? d.radiusMiles : 15);
    setAttributesInput(Array.isArray(d.attributesInput) ? d.attributesInput : []); setCuisineInput(d.cuisineInput ?? null);
    setDietaryInput(Array.isArray(d.dietaryInput) ? d.dietaryInput : []); setItemsInput(Array.isArray(d.itemsInput) ? d.itemsInput : []);
    setOccasionInput(d.occasionInput ?? null); setExperienceLevel(d.experienceLevel ?? 'special'); setNoteToBusiness(d.noteToBusiness ?? '');
  }

  // Item 53 ("The business relationship should attach to the Plan",
  // CLAUDE.md): "Allen + Claude + Dinner + Friday 7PM" should let Nearby
  // find real restaurant options right away, not only after a business
  // notices the ask and responds on its own time. Reuses the exact
  // mechanism already proven for the dating-plan case (DateProposalScreen's
  // handleFindNearby/handleChooseNearby, external UX critique reply item 4)
  // and the exact preferredAvailabilityId binding submitBusinessRequest()
  // already supports (Intent Layer UX walkthrough finding 5) -- no new RPC,
  // no new schema. Solo mode only: a gathering/community already sources
  // location server-side (no device location to search from here), and a
  // match's own pre-accept search already lives on DateProposalScreen
  // itself. Suppressed once matchedAvailability is already set -- that's
  // already a specific bound posting from somewhere else, so a second,
  // competing search step here would be redundant.
  const [searchingNearby, setSearchingNearby] = useState(false);
  const [nearbyResults, setNearbyResults] = useState(null);
  const [pickedAvailability, setPickedAvailability] = useState(null);

  // Per the locked design (CLAUDE.md, Aug 24 2026): every field genuinely
  // rendered as an editable input in this mode is required -- fields
  // already server-sourced per mode (gathering's party size/date, match's
  // party size) stay correctly exempt. Checked in the same top-to-bottom
  // order the fields render in, one specific alert per missing field,
  // matching this screen's own established single-check convention rather
  // than a generic "fill in required fields" message.
  // Item 106 (supersedes the old 'flexible' default): the day IS checked --
  // a business cannot act on "12 people" without one. It starts unanswered
  // unless the words gave a day; "I'm flexible" is a real answer the person
  // picks. Gathering and posting-bound requests already carry their day.
  // Item 94 ("Add budget without making it feel transactional", CLAUDE.md):
  // budget is a deliberate, disclosed exception to the rule above now --
  // it always has a real, deterministic value selected too (defaults to
  // "No preference", the same reasoning the When? chip row already
  // established), so a forced "must type a number" check would contradict
  // the whole point of this item -- keeping the initial interaction easy.
  // Owner item 84: Send's check and the inline marks read the SAME form through the same rule (askMissingFields; Send = its first).
  const askForm = { text: askText, category, gatheringId, matchId, partySize, dateWindow, matchedAvailability };
  function findMissingField() {
    return askMissingField(askForm);
  }

  // Owner item 84 (2026-10-12): opened from a typed ask ("Ask Nearby Businesses"), the screen shows what the ask gave (item 82's
  // "From what you said" card, rows from services/askToBusiness.js) and marks each still-missing required field where it sits,
  // live, before Send (Send's alert stays as the backstop). Optional fields are never marked.
  const fromAsk = route.params?.prefillFromAsk === true;
  const carriedRows = fromAsk ? fromWhatYouSaidRows({ inferredSummary: route.params?.carriedSummary }) : [];
  const [carriedDismissed, setCarriedDismissed] = useState(false);
  const [carriedSettled, setCarriedSettled] = useState(false);
  const missingKeys = fromAsk ? askMissingFields(askForm).map((m) => m.key) : [];
  const stillMissingKeys = askMissingFields(askForm).map((m) => m.key);
  // A blocked Send (owner UX audit, 2026-11-21) explains the first missing field under it, scrolled into view (+ focus for a
  // text field); item 84's alert stays as the backstop and its marks are unchanged. The explanation leaves once the field is filled.
  const form = useFormErrors();
  function missingMark(key) {
    return (
      <>
        <View ref={form.anchor(key)} />
        {missingKeys.includes(key) ? <Text style={styles.missingMark} accessibilityLiveRegion="polite">{t(`ui.askBusiness.missing.${key}.title`)}</Text> : null}
        <FieldError message={stillMissingKeys.includes(key) ? form.errorFor(key) : null} />
      </>
    );
  }
  const carriedValue = (r) => {
    if (r.layer === 'activity') return names.tag(r.key);
    if (r.layer === 'time') {
      const key = r.key === 'tonight' || r.key === 'now' ? 'today' : r.key;
      const d = DATE_OPTIONS.find((o) => o.key === key);
      // what the words said: "tonight" / "now" stay themselves (the chip below shows the day that is sent)
      if (r.key === 'now') return t('ui.gatheringOptions.when.now');
      return r.key === 'tonight' ? dateOptionText('tonight', 'Tonight', language) : dateOptionText(key, d?.label ?? key, language);
    }
    return String(r.key);
  };

  // Read-only, contacts no business -- same "browsing is free, asking is
  // the real action" precedent DateProposalScreen's own handleFindNearby
  // already established. category may genuinely be null (a plain "show me
  // what's around" browse); partySize is passed through so capacity is
  // honestly filtered, matching how submit itself uses it.
  async function handleFindNearby() {
    setSearchingNearby(true);
    setNearbyResults(null);
    try {
      const location = await requireUserLocation(t('ui.askBusiness.locationAccessIsNeededTo'));
      const partySizeNum = partySize.trim() ? parseInt(partySize.trim(), 10) : null;
      const results = await searchActiveBusinessAvailability({
        category,
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
        radiusMiles,
        partySize: Number.isInteger(partySizeNum) && partySizeNum > 0 ? partySizeNum : null,
      });
      setNearbyResults(results);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'find businesses for you', error: e, draftKept: true, onRetry: () => handleFindNearby() });
    }
    setSearchingNearby(false);
  }

  // Composes a real description from the chosen posting the same way
  // DateProposalScreen's handleChooseNearby does -- but only when the
  // caller hasn't already typed their own "what do you want?" text, so a
  // browse-then-pick never silently clobbers something the user wrote
  // first.
  function handleChooseNearby(result) {
    setPickedAvailability(result);
    if (!text.trim()) {
      setText(`${category ?? 'Something'} at ${result.partner_name}${result.title ? ` — ${result.title}` : ''}`);
    }
    setNearbyResults(null);
  }

  // B3: synchronous lock before any await; a second tap while this runs does nothing.
  const handleSubmitLock = useSubmitLock();
  async function handleSubmit() {
    if (!handleSubmitLock.tryAcquire()) return undefined;
    try { return await handleSubmitUnlocked(); } finally { handleSubmitLock.release(); }
  }
  async function handleSubmitUnlocked() {
    const missing = findMissingField();
    if (missing) {
      form.show(missing.key, t(`ui.askBusiness.missing.${missing.key}.body`));
      Alert.alert(t(`ui.askBusiness.missing.${missing.key}.title`), t(`ui.askBusiness.missing.${missing.key}.body`));
      return;
    }
    if (targetPartner && noteToBusiness.trim()) {
      // M8 (20270445): the shared server check (screen-user-content); the database refuses an unscreened note, and a held
      // one never reaches the business until a person approves it (the request itself is sent at once).
      const check = await screenUserContent([{ text: noteToBusiness, kind: UGC_KINDS.businessNote }]);
      if (blockedByScreening(Alert, t, check, { notAllowedTitle: t('ui.askBusiness.noteNotAllowed'), notAllowedBody: t('ui.askBusiness.pleaseReviseYourNoteAnd') })) return;
      noteHeldRef.current = check.outcome === 'hold';
    }
    setSubmitting(true);
    try {
      const safeBudgetMax = resolveBudgetMax(budgetRangeKey, budgetMaxOverride);

      const partySizeNum = partySize.trim() ? parseInt(partySize.trim(), 10) : null;
      const safePartySize = Number.isInteger(partySizeNum) && partySizeNum > 0 ? partySizeNum : null;

      // Only one real raw_text column exists server-side -- the optional
      const finalText = askText.trim();
      // P0 #2 fix: resolveDateParam() honors a real picked date over the
      // preset math when PICK_DATE_KEY is selected -- computed once here
      // so every branch below and the navigation params after submit all
      // reflect the exact same resolved date.
      const resolvedDate = resolveDateParam(dateWindow, pickedDate);

      let result;
      if (gatheringId) {
        result = await submitBusinessRequestForGathering({
          gatheringId,
          text: finalText,
          category,
          budgetMax: safeBudgetMax,
          radiusMiles,
          occasion: occasionInput,
          dietary: category === 'Foodie' && dietaryInput.length > 0 ? dietaryInput : null,
          targetPartnerId: targetPartner?.id ?? null,
          note: noteToBusiness.trim() || null,
          items: showItems && itemsInput.length > 0 ? itemsInput : null,
        });
        // From a gathering's "request a specific business": also send the co-host partnership request. It reuses the request just
        // made (no second offer). Best-effort -- the business already has the request either way.
        if (targetPartner && route.params?.partnershipTarget) {
          try {
            await requestBusinessPartnership({ ...route.params.partnershipTarget, partnerId: targetPartner.id, message: noteToBusiness.trim() || null });
          } catch (_e) { /* e.g. already pending */ }
        }
      } else if (matchId) {
        result = await createBusinessRequestForMatch({
          matchId,
          text: finalText,
          category,
          budgetMax: safeBudgetMax,
          date: resolvedDate,
          radiusMiles,
          occasion: occasionInput,
          dietary: category === 'Foodie' && dietaryInput.length > 0 ? dietaryInput : null,
          attributes: attributesInput,
        });
      } else if (communityId) {
        result = await submitBusinessRequestForCommunity({
          communityId,
          text: finalText,
          category,
          partySize: safePartySize,
          budgetMax: safeBudgetMax,
          date: resolvedDate,
          radiusMiles,
          dietary: category === 'Foodie' && dietaryInput.length > 0 ? dietaryInput : null,
        });
      } else {
        result = await submitBusinessRequest({
          text: finalText,
          category,
          partySize: safePartySize,
          budgetMax: safeBudgetMax,
          date: resolvedDate,
          timeWindowStart: toTimeParam(startTime),
          radiusMiles,
          submissionId,
          preferredAvailabilityId: matchedAvailability?.availabilityId ?? pickedAvailability?.id ?? null,
          attributes: attributesInput.length > 0 ? attributesInput : null,
          cuisine: category === 'Foodie' ? cuisineInput : null,
          dietary: category === 'Foodie' && dietaryInput.length > 0 ? dietaryInput : null,
          items: showItems && itemsInput.length > 0 ? itemsInput : null,
          occasion: occasionInput,
          experienceLevel,
          surpriseMode,
          targetPartnerId: targetPartner?.id ?? null,
          note: noteToBusiness.trim() || null,
        });
      }
      // Experience stop: bind this request to the stop it was started from so the stop (and the experience Plan's
      // status) follow it. Best-effort -- the request itself already exists and must never be blocked by this.
      if (experienceStopId && result?.requestId) {
        try { await linkExperienceStop(experienceStopId, result.requestId); } catch (_e) { /* the stop just stays unlinked */ }
      }
      // Finding 4: carry the original ask's real prefill fields forward so
      // the "Try a Wider Radius" button on BusinessRequestDetail can push a
      // fresh AskBusiness pre-filled from them, rather than a dead end.
      askDraft.clear();
      if (noteHeldRef.current) Alert.alert(t('ui.shared.contentHeldTitle'), t('ui.shared.contentHeld'));
      navigation.replace('BusinessRequestDetail', {
        requestId: result.requestId,
        justSubmitted: true,
        notifiedCount: result.notifiedCount,
        targetPartnerName: targetPartner?.name ?? null,
        duplicate: result.duplicate,
        prefillText: finalText,
        prefillCategory: category,
        prefillPartySize: safePartySize,
        prefillBudgetMax: safeBudgetMax,
        prefillDateWindow: dateWindow,
        prefillPickedDateISO: dateWindow === PICK_DATE_KEY && pickedDate ? pickedDate.toISOString() : null,
        prefillRadiusMiles: radiusMiles,
        prefillOccasion: occasionInput,
        prefillExperienceLevel: isSoloMode ? experienceLevel : null,
        prefillSurpriseMode: surpriseMode || undefined,
        prefillSubmissionId: submissionId,
        gatheringId,
        gatheringTitle,
        gatheringPartySize,
        matchId,
        matchName,
        communityId,
        communityName,
        suggestedInviteeIds,
        suggestedInviteeLabel,
      });
    } catch (e) {
      presentRecoverableError(Alert, { what: 'send your request', error: e, draftKept: true, onRetry: () => handleSubmit() });
    }
    setSubmitting(false);
  }

  // A real, honest recap built from the exact state about to be submitted --
  // same "preview the state you're about to submit" pattern Create 2.0's own
  // Publish step already established, not a new UI concept. Only rendered
  // once every field genuinely required for this mode is actually filled in.
  const recapReady = findMissingField() === null;
  const recapParts = [];
  if (recapReady) {
    if (!gatheringId) recapParts.push(t('ui.askBusiness.recapLookingFor', { text: text.trim() }));
    if (category && !gatheringId) recapParts.push(names.tag(category));
    if (!gatheringId) {
      // P0 #2 fix: a genuinely picked date recaps as its own real,
      // formatted date -- never falls through to "undefined" now that
      // dateWindow can hold PICK_DATE_KEY, which isn't in DATE_OPTIONS.
      const dateLabel = dateWindow === PICK_DATE_KEY && pickedDate
        ? pickedDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
        : (() => { const d = DATE_OPTIONS.find((o) => o.key === dateWindow); return d ? dateOptionLabel(d) : null; })();
      if (dateLabel) recapParts.push(dateLabel);
    }
    if (!gatheringId && !matchId && partySize.trim()) recapParts.push(Number.isFinite(Number(partySize.trim())) ? t('ui.common.count.people', { count: Number(partySize.trim()) }) : partySize.trim());
    const recapBudgetMax = resolveBudgetMax(budgetRangeKey, budgetMaxOverride);
    if (recapBudgetMax) recapParts.push(t('ui.askBusiness.recapUpTo', { amount: moneyLabel(recapBudgetMax) }));
    if (occasionInput) recapParts.push(names.occasion(occasionInput, occasionLabel(occasionInput)));
    if (isSoloMode && experienceLevel && experienceLevel !== 'special') {
      recapParts.push(experienceOptionLabel(EXPERIENCE_LEVEL_OPTIONS.find((o) => o.key === experienceLevel), language));
    }
    if (surpriseMode) recapParts.push(t('ui.askBusiness.recapSurprise'));
    if (isSoloMode && category === 'Foodie' && cuisineInput) recapParts.push(names.cuisine(cuisineInput, cuisineLabel(cuisineInput)));
    if (showItems && itemsInput.length > 0) recapParts.push(itemsInput.map(requestedItemLabel).join(' + '));
    if (category === 'Foodie' && dietaryInput.length > 0) recapParts.push(dietaryInput.map((k) => dietaryOptionLabel(k, dietaryLabel(k), language)).join(', '));
    if ((isSoloMode || matchId) && attributesInput.length > 0) recapParts.push(attributesInput.map((k) => attributeLabel(k, businessAttributeLabel(k), language)).join(', '));
    if (isSoloMode && pickedAvailability) recapParts.push(t('ui.askBusiness.recapAt', { name: pickedAvailability.partner_name }));
    if (!gatheringId || radiusMiles !== 15) recapParts.push(t('ui.askBusiness.recapWithin', { n: radiusMiles }));
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardSafeView>
        <ScrollView ref={form.scrollRef} contentContainerStyle={{ padding: spacing.lg }}>
          <View ref={form.contentRef}>
          {askDraft.draft && (
            <DraftBanner
              what="request"
              savedAt={askDraft.draft.savedAt}
              onContinue={() => askDraft.restore(applyAskDraft)}
              onDiscard={askDraft.discard}
            />
          )}
          {choosingBusiness ? (
            <>
              <Text style={styles.heading}>{t('ui.requestPartner.partnerWithABusiness')}</Text>
              {gatheringTitle ? <Text style={styles.subtitle}>{t('ui.askBusiness.findSomewhereToGo', { gatheringTitle })}</Text> : null}
              <BusinessPicker initialQuery={route.params?.initialBusinessQuery ?? ''} onPick={setPickedPartner} />
            </>
          ) : (<>
          {pickBusiness && pickedPartner && (
            <TouchableOpacity onPress={() => setPickedPartner(null)} accessibilityRole="button" accessibilityLabel={t('ui.requestPartner.change')}>
              <Text style={{ color: colors.primaryText, fontWeight: '700', marginBottom: spacing.xs }}>← {t('ui.requestPartner.change')}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.heading}>
            {targetPartner
              ? bookingAskHeading(route.params?.bookingMode, targetPartner)
              : matchedAvailability && route.params?.bookingMode
              ? bookingAskHeading(route.params.bookingMode, { name: matchedAvailability.partnerName })
              : gatheringId
              ? t('ui.askBusiness.findSomewhereToGo', { gatheringTitle: gatheringTitle ?? t('ui.askBusiness.yourGathering') })
              : matchId
                ? t('ui.askBusiness.findSomethingForYouAnd', { matchName: matchName ?? t('ui.askBusiness.yourMatch') })
                : communityId
                  ? t('ui.askBusiness.askNearbyBusinessesFor', { communityName: communityName ?? t('ui.askBusiness.yourCommunity') })
                  : t('ui.askBusiness.canNearbyMakeThisHappen')}
          </Text>
          <Text style={styles.subtitle}>
            {targetPartner
              ? t('ui.askBusiness.onlyWillSeeThisThey', { name: targetPartner.name })
              : gatheringId
              ? t('ui.askBusiness.weLlSendYourGathering')
              : matchId
                ? t('ui.askBusiness.youBothAgreedOnA')
                : communityId
                  ? t('ui.askBusiness.describeWhatYouNeedEvery')
                  : matchedAvailability
                    ? t('ui.askBusiness.alreadyHasThisAvailableReview', { partnerName: matchedAvailability.partnerName })
                    : t('ui.askBusiness.tellUsWhatYouWant')}
          </Text>

          {matchedAvailability && (
            <View style={styles.matchedAvailabilityBanner}>
              <Text style={styles.matchedAvailabilityTitle}>{matchedAvailability.partnerName}</Text>
              <Text style={styles.matchedAvailabilityText}>
                {matchedAvailability.title}
                {matchedAvailability.price != null ? ` · ${moneyLabel(matchedAvailability.price)}` : ''}
              </Text>
              {matchedAvailability.description ? (
                <Text style={styles.matchedAvailabilityDescription}>{matchedAvailability.description}</Text>
              ) : null}
              {((matchedAvailability.attributes ?? []).length > 0 || matchedAvailability.cuisine) && (
                <Text style={styles.matchedAvailabilityDescription}>
                  {[
                    matchedAvailability.cuisine ? cuisineLabel(matchedAvailability.cuisine) : null,
                    ...((matchedAvailability.attributes ?? []).map(businessAttributeLabel)),
                  ].filter(Boolean).join(' · ')}
                </Text>
              )}
            </View>
          )}

          {carriedRows.length > 0 && !carriedDismissed && (
            <FromWhatYouSaidCard
              rows={carriedRows}
              labelFor={(r) => t(`ui.gatheringForm.summary.${r.layer}`)}
              valueFor={carriedValue}
              onHide={() => setCarriedDismissed(true)}
              settle={!carriedSettled}
              onSettled={() => setCarriedSettled(true)}
              labelStyle={styles.label}
            />
          )}

          {!gatheringId && (<>
          <Text style={styles.label}>{t('ui.askBusiness.whatDoYouWant')}</Text>
          {missingMark('text')}
          <TextInput
            ref={form.input('text')}
            style={styles.textArea}
            placeholder={t('ui.askBusiness.dinnerFor4Tonight')}
            placeholderTextColor={colors.textTertiary}
            value={text}
            onChangeText={setText}
            multiline
            accessibilityLabel={t('ui.askBusiness.whatDoYouWantA11y')}
          />
          </>)}

          {gatheringId && (
            <GatheringAskFacts styles={styles} gathering={gathering} loadFailed={gatheringLoadFailed} />
          )}

          {(!gatheringId || (gathering && !gathering.interest_tag)) && (<>
          <Text style={styles.label}>{t('ui.askBusiness.category')}</Text>
          {missingMark('category')}
          <View style={styles.chipRow}>
            {CATEGORY_OPTIONS.map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.chip, category === c && styles.chipSelected]}
                onPress={() => {
                  setCategory(category === c ? null : c);
                  setNearbyResults(null);
                  setPickedAvailability(null);
                }}
                accessibilityLabel={names.tag(c)}
                accessibilityRole="button"
              >
                <Text style={[styles.chipText, category === c && styles.chipTextSelected]}>{names.tag(c)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          </>)}

          {!gatheringId && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.when')}</Text>
              {missingMark('day')}
              <View style={styles.chipRow}>
                {DATE_OPTIONS.map((d) => (
                  <TouchableOpacity
                    key={d.key}
                    style={[styles.chip, dateWindow === d.key && styles.chipSelected]}
                    onPress={() => {
                      // P0 #2 fix: switching to any preset chip abandons a
                      // previously picked date -- never leaves it silently
                      // attached to a submit that no longer reflects it.
                      setPickedDate(null);
                      setDateWindow(d.key);
                    }}
                    accessibilityLabel={dateOptionLabel(d)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.chipText, dateWindow === d.key && styles.chipTextSelected]}>{dateOptionLabel(d)}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={[styles.chip, dateWindow === PICK_DATE_KEY && styles.chipSelected]}
                  onPress={() => setShowDatePicker(true)}
                  accessibilityLabel={t('ui.askBusiness.pickASpecificDateA11y')}
                  accessibilityRole="button"
                >
                  <Text style={[styles.chipText, dateWindow === PICK_DATE_KEY && styles.chipTextSelected]}>
                    📅 {dateWindow === PICK_DATE_KEY && pickedDate
                      ? pickedDate.toLocaleDateString([], { month: 'short', day: 'numeric' })
                      : t('ui.askBusiness.pickADate')}
                  </Text>
                </TouchableOpacity>
              </View>
              {showDatePicker && (
                <DateTimePicker
                  value={pickedDate ?? new Date()}
                  mode="date"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  themeVariant={isDark ? 'dark' : 'light'}
                  minimumDate={new Date()}
                  onChange={(event, selectedDate) => {
                    setShowDatePicker(Platform.OS === 'ios');
                    if (selectedDate) {
                      setPickedDate(selectedDate);
                      setDateWindow(PICK_DATE_KEY);
                    }
                  }}
                />
              )}
            </>
          )}

          {isSoloMode && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.timeOptional')}</Text>
              <View style={styles.chipRow}>
                <TouchableOpacity
                  style={[styles.chip, !startTime && styles.chipSelected]}
                  onPress={() => { setStartTime(null); setShowTimePicker(false); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('ui.askBusiness.anyTimeA11y')}
                >
                  <Text style={[styles.chipText, !startTime && styles.chipTextSelected]}>{t('ui.askBusiness.anyTime')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.chip, !!startTime && styles.chipSelected]}
                  onPress={() => { if (!startTime) { const d = new Date(); d.setHours(18, 0, 0, 0); setStartTime(d); } setShowTimePicker(true); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('ui.askBusiness.pickATimeA11y')}
                >
                  <Text style={[styles.chipText, !!startTime && styles.chipTextSelected]}>🕐 {startTime ? timeLabel(startTime) : t('ui.askBusiness.pickATime')}</Text>
                </TouchableOpacity>
              </View>
              {showTimePicker && (
                <PlatformDateTimeInput
                  value={startTime ?? new Date()}
                  mode="time"
                  display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                  themeVariant={isDark ? 'dark' : 'light'}
                  onChange={(event, selected) => {
                    setShowTimePicker(Platform.OS === 'ios');
                    if (selected && event?.type !== 'dismissed') setStartTime(selected);
                  }}
                />
              )}
            </>
          )}

          {!gatheringId && !matchId && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.partySize')}</Text>
              {missingMark('party')}
              <TextInput
                ref={form.input('party')}
                style={styles.input}
                placeholder={t('ui.askBusiness.partySizePlaceholder')}
                placeholderTextColor={colors.textTertiary}
                value={partySize}
                onChangeText={setPartySize}
                keyboardType="number-pad"
                accessibilityLabel={t('ui.askBusiness.partySizeA11y')}
              />
            </>
          )}

          {/* Item 94 ("Add budget without making it feel transactional",
              CLAUDE.md): a lightweight quick-pick instead of the old
              required "Budget max" number field -- defaults to "No
              preference," which keeps this screen submittable with zero
              budget friction unless the user actually wants precision. */}
          {gatheringId && (
            <>
              <Text style={styles.questionHeading}>{t('ui.askBusiness.anythingSpecificYoudLikeThe')}</Text>
              {gatheringInputs.includes('items') && <RequestedItemsPicker selected={itemsInput} onChange={setItemsInput} />}
              {gatheringInputs.includes('dietary') && <DietaryPicker selected={dietaryInput} onChange={setDietaryInput} />}
              {gatheringInputs.includes('note') && (
                <>
                  <TextInput
                    style={[styles.textArea, { marginTop: spacing.sm }]}
                    placeholder={t('ui.askBusiness.aNoteForOptional', { name: targetPartner.name })}
                    placeholderTextColor={colors.textTertiary}
                    value={noteToBusiness}
                    onChangeText={(t) => setNoteToBusiness(t.slice(0, 300))}
                    multiline
                    accessibilityLabel={t('ui.askBusiness.optionalNoteForOnlyTheyA11y', { name: targetPartner.name })}
                  />
                  <Text style={styles.subtitle}>{t('ui.askBusiness.onlySeesThisNote', { name: targetPartner.name })}</Text>
                </>
              )}
              {gatheringInputs.length === 0 && (
                <Text style={styles.subtitle}>{t('ui.askBusiness.nothingElseIsNeededYour')}</Text>
              )}
              <TouchableOpacity
                onPress={() => setShowMoreOptions((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showMoreOptions }}
                accessibilityLabel={t('ui.askBusiness.moreOptionsBudgetOccasionSearchA11y')}
              >
                <Text style={styles.inlineLinkText}>{showMoreOptions ? t('ui.askBusiness.fewerOptions') : t('ui.askBusiness.moreOptionsBudgetOccasionRadius')}</Text>
              </TouchableOpacity>
            </>
          )}

          {(!gatheringId || showMoreOptions) && (<>
          <Text style={styles.label}>{t('ui.askBusiness.whatsYourBudget')}</Text>
          <View style={styles.chipRow}>
            {BUDGET_LEVEL_OPTIONS.map((o) => {
              const selected = budgetRangeKey === o.key;
              return (
                <TouchableOpacity
                  key={o.key}
                  style={[styles.chip, selected && styles.chipSelected]}
                  onPress={() => setBudgetRangeKey(o.key)}
                  accessibilityRole="button"
                  accessibilityLabel={budgetOptionLabel(o, language)}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{budgetOptionLabel(o, language)}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {showBudgetMaxOverride ? (
            <TextInput
              style={styles.input}
              placeholder={t('ui.askBusiness.maximumPerPersonOptional')}
              placeholderTextColor={colors.textTertiary}
              value={budgetMaxOverride}
              onChangeText={setBudgetMaxOverride}
              keyboardType="number-pad"
              accessibilityLabel={t('ui.askBusiness.maximumBudgetPerPersonOptionalA11y')}
            />
          ) : (
            <TouchableOpacity
              onPress={() => setShowBudgetMaxOverride(true)}
              accessibilityRole="button"
              accessibilityLabel={t('ui.askBusiness.setAMaximumPerPersonA11y')}
            >
              <Text style={styles.inlineLinkText}>{t('ui.askBusiness.setAMaximumPerPerson')}</Text>
            </TouchableOpacity>
          )}
          </>)}

          {targetPartner && !gatheringId && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.anythingElseOptional')}</Text>
              <TextInput
                style={styles.textArea}
                placeholder={t('ui.askBusiness.aNoteFor', { name: targetPartner.name })}
                placeholderTextColor={colors.textTertiary}
                value={noteToBusiness}
                onChangeText={(t) => setNoteToBusiness(t.slice(0, 300))}
                multiline
                accessibilityLabel={t('ui.askBusiness.optionalNoteForOnlyTheyA11y', { name: targetPartner.name })}
              />
              <Text style={styles.subtitle}>{t('ui.askBusiness.onlySeesThisNote', { name: targetPartner.name })}</Text>
            </>
          )}

          {isSoloMode && !matchedAvailability && !targetPartner && (
            <View style={{ marginTop: spacing.md }}>
              <Text style={styles.label}>{t('ui.askBusiness.seeWhatsActuallyAvailableFirst')}</Text>
              <TouchableOpacity
                style={styles.findNearbyButton}
                onPress={handleFindNearby}
                disabled={searchingNearby}
                accessibilityLabel={t('ui.askBusiness.findOptionsNearbyA11y')}
                accessibilityRole="button"
              >
                {searchingNearby ? (
                  <ActivityIndicator color={colors.primaryText} />
                ) : (
                  <Text style={styles.findNearbyButtonText}>{t('ui.askBusiness.findOptionsNearby')}</Text>
                )}
              </TouchableOpacity>

              {searchingNearby && <Text style={styles.nearbyEmptyText}>{t('ui.askBusiness.findingAvailability')}</Text>}

              {nearbyResults && nearbyResults.length === 0 && (
                <Text style={styles.nearbyEmptyText}>
                  {t('ui.askBusiness.nothingRealAvailableRightNow')}
                </Text>
              )}

              {nearbyResults && nearbyResults.length > 0 && (
                <View style={styles.nearbyResultsList}>
                  {nearbyResults.map((result, resultIndex) => (
                    <View key={result.id}>
                    <TouchableOpacity
                      style={[styles.nearbyResultCard, pickedAvailability?.id === result.id && styles.nearbyResultCardSelected]}
                      onPress={() => handleChooseNearby(result)}
                      accessibilityLabel={t('ui.askBusiness.chooseA11y', { partnerName: result.partner_name })}
                      accessibilityRole="button"
                    >
                      <Text style={styles.nearbyResultTitle}>{result.partner_name}</Text>
                      {!!result.title && <Text style={styles.nearbyResultSubtitle}>{result.title}</Text>}
                      <Text style={styles.nearbyResultMeta}>
                        {[
                          result.offer_type,
                          result.price != null ? `${moneyLabel(result.price)}` : null,
                          formatDistance(result.distance_miles),
                          result.remaining_capacity != null ? t('ui.askBusiness.spotsLeft', { count: result.remaining_capacity }) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {pickedAvailability && (
                <View style={styles.matchedAvailabilityBanner}>
                  <Text style={styles.matchedAvailabilityTitle}>✓ {pickedAvailability.partner_name}</Text>
                  <Text style={styles.matchedAvailabilityText}>
                    {pickedAvailability.title}
                    {pickedAvailability.price != null ? ` · ${moneyLabel(pickedAvailability.price)}` : ''}
                  </Text>
                </View>
              )}
            </View>
          )}

          {(!gatheringId || showMoreOptions) && (<>
          <Text style={styles.label}>{t('ui.askBusiness.whatsThisForOptional')}</Text>
          <View style={styles.chipRow}>
            {OCCASION_OPTIONS.map((o) => (
              <TouchableOpacity
                key={o.key}
                style={[styles.chip, occasionInput === o.key && styles.chipSelected]}
                onPress={() => setOccasionInput(occasionInput === o.key ? null : o.key)}
                accessibilityLabel={names.occasion(o.key, o.label)}
                accessibilityRole="button"
                accessibilityState={{ selected: occasionInput === o.key }}
              >
                <Text style={[styles.chipText, occasionInput === o.key && styles.chipTextSelected]}>{o.icon} {names.occasion(o.key, o.label)}</Text>
              </TouchableOpacity>
            ))}
          </View>
          </>)}

          {isSoloMode && (
            <>
              {/* Item 95 (CLAUDE.md, "Ask 'How important is the
                  occasion?'"): solo mode only -- a real signal that
                  adjusts what "Find options nearby" above surfaces and
                  what the business sees, never forced ("special" is
                  already a real, deterministic default). */}
              <Text style={styles.label}>{t('ui.askBusiness.whatKindOfExperienceAre')}</Text>
              <View style={styles.chipRow}>
                {EXPERIENCE_LEVEL_OPTIONS.map((o) => (
                  <TouchableOpacity
                    key={o.key}
                    style={[styles.chip, experienceLevel === o.key && styles.chipSelected]}
                    onPress={() => setExperienceLevel(o.key)}
                    accessibilityLabel={experienceOptionLabel(o, language)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: experienceLevel === o.key }}
                  >
                    <Text style={[styles.chipText, experienceLevel === o.key && styles.chipTextSelected]}>{o.icon} {experienceOptionLabel(o, language)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          {/* Item 85: a date between a matched pair says what KIND of place (romantic, quiet, cozy...), not only a category.
              The same attribute vocabulary; the business sees them as "Customer is looking for", never who the pair is. */}
          {!!matchId && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.whatKindOfDateOptional')}</Text>
              <View style={styles.chipRow}>
                {DATE_VIBES.map((v) => {
                  const selected = attributesInput.includes(v.key);
                  const opt = BUSINESS_ATTRIBUTE_OPTIONS.find((a) => a.key === v.key);
                  return (
                    <TouchableOpacity
                      key={v.key}
                      style={[styles.chip, selected && styles.chipSelected]}
                      onPress={() => setAttributesInput((prev) => (selected ? prev.filter((k) => k !== v.key) : [...prev, v.key]))}
                      accessibilityLabel={attributeLabel(v.key, v.label, language)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{opt?.icon} {attributeLabel(v.key, v.label, language)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          {isSoloMode && (
            <>
              <Text style={styles.label}>{t('ui.askBusiness.preferencesOptional')}</Text>
              <View style={styles.chipRow}>
                {BUSINESS_ATTRIBUTE_OPTIONS.map((a) => {
                  const selected = attributesInput.includes(a.key);
                  return (
                    <TouchableOpacity
                      key={a.key}
                      style={[styles.chip, selected && styles.chipSelected]}
                      onPress={() => setAttributesInput((prev) => (selected ? prev.filter((k) => k !== a.key) : [...prev, a.key]))}
                      accessibilityLabel={attributeLabel(a.key, a.label, language)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{a.icon} {attributeLabel(a.key, a.label, language)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              {category === 'Foodie' && (
                <>
                  <Text style={styles.label}>{t('ui.askBusiness.cuisineOptional')}</Text>
                  <View style={styles.chipRow}>
                    {CUISINE_OPTIONS.map((c) => (
                      <TouchableOpacity
                        key={c.key}
                        style={[styles.chip, cuisineInput === c.key && styles.chipSelected]}
                        onPress={() => setCuisineInput(cuisineInput === c.key ? null : c.key)}
                        accessibilityLabel={names.cuisine(c.key, c.label)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: cuisineInput === c.key }}
                      >
                        <Text style={[styles.chipText, cuisineInput === c.key && styles.chipTextSelected]}>{names.cuisine(c.key, c.label)}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}
            </>
          )}

          {showItems && !gatheringId && <RequestedItemsPicker selected={itemsInput} onChange={setItemsInput} />}
          {category === 'Foodie' && !gatheringId && <DietaryPicker selected={dietaryInput} onChange={setDietaryInput} />}

          {(!gatheringId || showMoreOptions) && (<>
          <Text style={styles.label}>{t('ui.askBusiness.searchRadius')}</Text>
          <View style={styles.chipRow}>
            {RADIUS_OPTIONS.map((r) => (
              <TouchableOpacity
                key={r}
                style={[styles.chip, radiusMiles === r && styles.chipSelected]}
                onPress={() => setRadiusMiles(r)}
                accessibilityLabel={t('ui.askBusiness.radiusMilesA11y', { n: r })}
                accessibilityRole="button"
              >
                <Text style={[styles.chipText, radiusMiles === r && styles.chipTextSelected]}>{t('ui.askBusiness.radiusMi', { n: r })}</Text>
              </TouchableOpacity>
            ))}
          </View>
          </>)}

          {recapReady && (
            <View style={styles.recapCard}>
              <Text style={styles.recapText}>{recapParts.join(' · ')}</Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.submitButton, (submitting || !askText.trim() || (gatheringId && !gathering)) && disabledButtonStyle(colors)]}
            onPress={handleSubmit}
            disabled={submitting || !askText.trim() || (!!gatheringId && !gathering)}
            accessibilityLabel={askSubmitLabel({ targetPartner, matchId, communityId })}
            accessibilityRole="button"
          >
            {submitting ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.submitButtonText}>{askSubmitLabel({ targetPartner, matchId, communityId })}</Text>}
          </TouchableOpacity>
          </>)}
          </View>
        </ScrollView>
      </KeyboardSafeView>
    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  heading: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.xs },
  subtitle: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.lg },
  matchedAvailabilityBanner: {
    backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.primaryBorder,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  matchedAvailabilityTitle: { ...typography.body, fontWeight: '700', color: colors.textPrimary, marginBottom: 2 },
  matchedAvailabilityText: { ...typography.body, color: colors.primaryText, fontWeight: '600', marginBottom: 2 },
  matchedAvailabilityDescription: { ...typography.caption, color: colors.textSecondary },
  recapCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginTop: spacing.lg,
  },
  recapText: { ...typography.caption, color: colors.textSecondary, lineHeight: 19 },
  factsKicker: { ...typography.small, color: colors.textTertiary, fontWeight: '700', marginBottom: spacing.xs },
  factLine: { ...typography.body, color: colors.textPrimary, marginBottom: 2 },
  questionHeading: { ...typography.body, color: colors.textPrimary, fontWeight: '700', marginTop: spacing.lg },
  label: { ...typography.caption, color: colors.textTertiary, fontWeight: '700', marginBottom: spacing.xs, marginTop: spacing.md },
  // Owner item 84: a required field still missing, marked where it sits (status token, never coral or red).
  missingMark: { ...typography.caption, color: colors.warning, fontWeight: '600', marginBottom: spacing.xs },
  textArea: {
    ...typography.body, color: colors.textPrimary, backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, minHeight: 90, textAlignVertical: 'top',
  },
  input: {
    ...typography.body, color: colors.textPrimary, backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md,
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: {
    backgroundColor: colors.surface, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, marginRight: spacing.sm, marginBottom: spacing.sm,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  chipTextSelected: { color: colors.onPrimary },
  inlineLinkText: { color: colors.primaryText, fontWeight: '600', fontSize: 13, marginTop: spacing.xs },
  findNearbyButton: {
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.primaryBorder,
    paddingVertical: spacing.sm, alignItems: 'center', backgroundColor: colors.primaryMuted,
    marginBottom: spacing.sm,
  },
  findNearbyButtonText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  nearbyEmptyText: { ...typography.caption, color: colors.textTertiary, fontStyle: 'italic' },
  nearbyResultsList: { gap: spacing.xs },
  nearbyResultCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.sm,
  },
  nearbyResultCardSelected: { borderColor: colors.primaryBorder, borderWidth: 1.5, backgroundColor: colors.primaryMuted },
  nearbyResultTitle: { ...typography.body, color: colors.textPrimary, fontWeight: '700' },
  nearbyResultSubtitle: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  nearbyResultMeta: { ...typography.small, color: colors.textTertiary, marginTop: 2 },
  submitButton: {
    ...PRIMARY_BUTTON,
    backgroundColor: colors.primary,
    alignItems: 'center', marginTop: spacing.xl,
  },
  submitButtonDisabled: { opacity: 0.5 },
  submitButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 16 },
});
