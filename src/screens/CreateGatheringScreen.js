import React, { useState, useEffect, useRef } from 'react';
import useFormDraft from '../hooks/useFormDraft';
import DraftBanner from '../components/DraftBanner';
import FromWhatYouSaidCard from '../components/FromWhatYouSaidCard';
import { fromWhatYouSaidRows, fromWhatYouSaidOnStep, fromWhatYouSaidGuidance, fromWhatYouSaidSettles } from '../utils/fromWhatYouSaid';
import { presentRecoverableError } from '../utils/recoverableError';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, Alert, Platform, ScrollView, Keyboard, TouchableWithoutFeedback, ActivityIndicator, Image } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as Haptics from 'expo-haptics';
import { createGathering, isFirstGatheringHosted } from '../services/gatherings';
import { gatheringActivityAtPublish } from '../utils/gatheringActivity';
import { recordBehaviorEvent } from '../services/behaviorSignals';
import { linkOccasionToPlan } from '../services/occasions';
import { linkOccasionGroupPlanToPlan } from '../services/occasionGroupPlans';
import { getMyCommunities } from '../services/communities';
import AgeRangePicker from '../components/AgeRangePicker';
import { cleanAgeRange } from '../utils/suitedAges';
import { FORMAT_OPTIONS, formatIcon } from '../constants/activityFormat';
import { skillContext, skillOptionsFor, cleanSkillLevel } from '../constants/skillLevel';
import { EFFORT_OPTIONS } from '../constants/intensityEffort';
import { EQUIPMENT_OPTIONS, DURATION_OPTIONS, GENRE_OPTIONS, GATHERING_FEATURE_OPTIONS, cleanFeatures, toggleFeature, isMusicTag } from '../utils/gatheringPractical';
import { searchNearbyPlacesResult, placesDiscoveryEnabled } from '../services/places';
import usePlacesDiscovery from '../hooks/usePlacesDiscovery';
import GoogleMapsAttribution from '../components/GoogleMapsAttribution';
import { screenUserContent, blockedByScreening, handledScreeningRefusal } from '../services/userContentScreening';
import { createSubmitLock } from '../utils/creationRequest';
import { randomUUID } from 'expo-crypto';
import { UGC_KINDS } from '../utils/ugcText';
import { getOfferById, getBusinessProfile } from '../services/brandOffers';
import { businessPlanPrefill } from '../utils/businessPlanPrefill';
import { categoryStyleFor, CATEGORY_BUTTON_TEXT_COLOR } from '../constants/gatheringCategoryStyles';
import { curatedCoverPhotoFor } from '../constants/gatheringCoverPhotos';
import { CATEGORY_GROUPS, groupForTag } from '../constants/gatheringCategories';
import FriendInviteSelector, { selectedFriendIdList, selectionFromSuggested } from '../components/FriendInviteSelector';
import { sendGatheringInvites } from '../services/invites';
import { stepProblems, publishProblems, problemFor } from '../utils/createGatheringValidation';
import { canSkipWhatStep, startAfterWhatStep, capacityForPartySize } from '../utils/gatheringStructure';
import useMyInterests from '../hooks/useMyInterests';
import { orderGroupsByInterests } from '../constants/interestGraph';
import { VISIBILITY_OPTIONS } from '../constants/gatheringVisibility';
import { WHEN_PRESETS, dateForPreset, presetLeavesTime, dayForPreset } from '../utils/whenPresets';
import { compactActivityPicker } from '../utils/createActivityPicker';
import { NO_PREFERENCE } from '../constants/activityRefinements';
import { GATHERING_CUISINES, cuisineApplies, cleanGatheringCuisine, cuisineName } from '../utils/gatheringCuisine';
import useGatheringCuisineSupported from '../hooks/useGatheringCuisineSupported';
import { quickOptionLabel } from '../i18n/optionLabels';
import { localDateFromKey, atMinutes } from '../utils/createStartTime';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { displayDateTime, displayWeekdayDate, displayClock } from '../i18n/display';
import { typography, spacing, radius } from '../theme';

import { NLoader, showSuccessToast } from '../motion';
import { getUserLocation } from '../services/userLocation';
import useCategoryNames from '../hooks/useCategoryNames';
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';
// Real Free/$/$$/$$$ chip labels for the new Price field -- mirrors the
// visual convention services/places.js's own priceLevelLabel() already
// established for Google Places results, without reusing that function
// directly (it expects a Google 0-4 integer; this is a genuinely
// different, host-declared enum shape).
const PRICE_OPTIONS = [
  { key: null, labelKey: 'ui.gatheringOptions.notSpecified' },
  { key: 'free', labelKey: 'ui.gatheringOptions.free' },
  { key: '$', symbol: '$' },
  { key: '$$', symbol: '$$' },
  { key: '$$$', symbol: '$$$' },
];

// "Who's this for?" -- a real, host-declared field, deliberately not
// derived/guessed from group_size_feel or capacity (both measure
// something different -- a felt vibe, and a hard cap -- and fabricating
// this label from either would misrepresent real data). See CLAUDE.md's
// "Category/filter taxonomy pass" section.
// "What kind of plan is this?" (owner item 54): the same `party_type` column and vocabulary as everywhere else, worded as the KIND of
// plan. Networking is the existing `coworkers` value and a casual hangout is `friends` (one value each, no second list); a plan is one
// kind, so this stays single-select. Not specified stays the default.

const PARTY_TYPE_OPTIONS = [null, 'friends', 'date', 'family', 'coworkers', 'new_people', 'groups', 'solo'].map((key) => ({
  key, labelKey: key ? `ui.gatheringOptions.kind.${key}` : 'ui.gatheringOptions.notSpecified',
}));

// Capacity buckets match the original mockup language. "10+" doesn't map to
// a single hard number on its own, but a real waitlist needs one to
// enforce — so picking it reveals a plain stepper (default 15, editable)
// rather than leaving the cap ambiguous. See CLAUDE.md's "Outstanding:
// Capacity / Waitlist" section for the full design discussion.
// Capacity = TOTAL people including the host (migration 20270209): "2-4 people" stores 4 and holds 4 people, not 4 guests + host.
const CAPACITY_OPTIONS = [
  { key: 'no_limit' },
  { key: '2-4', capacity: 4 },
  { key: '5-10', capacity: 10 },
  { key: '10+' },
];


// Real venue category mapping — every interest tag belongs to exactly one
// of the 15 CATEGORY_GROUPS (gatheringCategories.js), and placeCategories.js
// maps that same group key straight to a real Google Places type, so this
// just resolves the tag's own group rather than re-deriving one from a
// separate hand-maintained keyword list.
function googlePlaceCategoryFor(interestTag) {
  return groupForTag(interestTag)?.key ?? 'food_drink';
}

// Plain equirectangular approximation, not a Distance Matrix API call —
// same convention already established for the Unified Map's business
// layer (services/brandOffers.js's getNearbyBusinesses) and plenty
// accurate at walking-distance scale.
function approxMiles(lat1, lng1, lat2, lng2) {
  const milesPerDegreeLat = 69;
  const dLat = (lat2 - lat1) * milesPerDegreeLat;
  const dLng = (lng2 - lng1) * milesPerDegreeLat * Math.cos((lat1 * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

function walkTimeLabel(miles, t) {
  const minutes = Math.max(1, Math.round(miles * 20));
  return t('ui.gatheringForm.walk', { min: minutes });
}
// Chip label for an option: a translation key, a price symbol, or (practical/format/skill/effort lists) its stored key.
const optionText = (t, ns, o) => (o.key === null || o.key === undefined ? t('ui.gatheringOptions.notSpecified') : t(`ui.gatheringOptions.${ns}.${o.key}`));
const equipmentText = (t, o) => (o.key === null ? t('ui.gatheringOptions.notSpecified') : t(o.key ? 'ui.gatheringOptions.equipment.provided' : 'ui.gatheringOptions.equipment.byo'));
const priceText = (t, o) => o.symbol ?? t(o.labelKey);
const formatText = (t, o) => (o.key === null ? t('ui.gatheringOptions.notSpecified') : `${formatIcon(o.key)} ${t(`ui.gatheringOptions.format.${o.key}`)}`);

// The conversational, one-decision-per-screen rebuild ("Create 2.0") —
// What (skippable via fromQuickPick) → When → Where → Anything people should know?
// (+ More options) → Settings (visibility, who can join, capacity, business requests, guest invites,
// notifications: the same controls Edit shows under "Gathering settings") → Publish.
// Same route, same createGathering() call, every existing caller
// (StartSomethingModal, CreateHubScreen's grid, the Create Assistant)
// keeps working unmodified. See CLAUDE.md's "Create 2.0" section for
// the full design discussion and what was deliberately deferred (a true
// skip-location state, AI-picked date/time). Capacity/waitlist, also
// originally deferred there, was built later — see CLAUDE.md's
// "Outstanding: Capacity / Waitlist" section — and lives in "More
// options" below (optional, defaults to No Limit, matching every
// pre-existing gathering's real behavior).
// How much of the field above its error stays visible after the scroll (label + input).
const ERROR_SCROLL_CONTEXT = 120;

export default function CreateGatheringScreen({ navigation, route }) {
  const names = useCategoryNames(); // category / occasion names shown in the person's language (display only)
  const { colors, shadow, isDark } = useTheme();
  const { t, language } = useLanguage();
  const myInterests = useMyInterests();
  const styles = getStyles(colors, shadow);

  const skipWhat = canSkipWhatStep(route.params);
  // Item 109: "Who do you want to invite?" comes right after When, only when the ask said who it is with (quickStartInvite,
  // set by createParamsFromAsk). Ordinary gatherings keep the same steps as before.
  // Celebrate Something's own suggested friends (explicit, organizer-picked) also open the step and start checked.
  const suggestedInviteeIds = Array.isArray(route.params?.suggestedInviteeIds) ? route.params.suggestedInviteeIds : [];
  // "Make a plan" at a business (a perk, a business profile, an occasion recall, a business's welcome-back push) opens this
  // flow with fromBusiness (audit B4, replacing the separate MakeAPlan screen): the business is loaded below and fills the
  // form, and the invite step is on, as it was there.
  const fromBusiness = route.params?.fromBusiness && (route.params.fromBusiness.offerId || route.params.fromBusiness.partnerId)
    ? route.params.fromBusiness : null;
  const askInvite = route.params?.quickStartInvite === true || suggestedInviteeIds.length > 0 || !!fromBusiness;
  // Five steps, each answering one question (owner, 2026-10-04): What (title + activity), When & where, Who's invited
  // (who can find/join it, capacity, and the friend picker when the ask said who), Details (description + optional extras
  // under More options, incl. the business-request consent), then Review & Publish. An already-answered What is skipped:
  // a quick-pick removes it from the flow, an understood ask starts on When & where with What one Back away.
  const STEP_DEFS = [
    { key: 'what', label: t('ui.gatheringForm.step.what') },
    { key: 'whenWhere', label: t('ui.gatheringForm.step.whenWhere') },
    { key: 'who', label: t('ui.gatheringForm.step.who') },
    { key: 'details', label: t('ui.gatheringForm.step.details') },
    { key: 'publish', label: t('ui.gatheringForm.step.review') },
  ].filter((s) => !(s.key === 'what' && skipWhat));
  const [step, setStep] = useState(() => (startAfterWhatStep(route.params) ? 1 : 0));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [interestTag, setInterestTag] = useState(null);
  // Owner 2026-10-27: the Quick Pick Create was opened from ("Dinner"); stored as the gathering's activity at publish.
  // Item 7 (2026-11-27): state, so a cuisine pick can pin the activity ("Dinner") the words gave before the title becomes "Sushi".
  const [carriedActivity, setCarriedActivity] = useState(route.params?.quickStartActivity ?? null);
  useEffect(() => {
    if (route.params?.quickStartActivity) setCarriedActivity(route.params.quickStartActivity);
  }, [route.params?.quickStartActivity]);
  // Device test 2026-11-27 (item 7): when the activity arrived with the person (a quick pick, an ask, Start Something),
  // the What step shows it compactly instead of the full category list; "Adjust" opens the full list. Picking from the
  // full list keeps it open (the person is choosing).
  const activityFromContext = !!(carriedActivity || route.params?.quickStartCategory);
  // Owner 2026-11-27: the gathering's optional cuisine (canonical key), its own fact beside activity, category and title.
  const [cuisine, setCuisine] = useState(route.params?.quickStartCuisine ?? null);
  // 2026-11-28: offered, shown and sent only when the server stores it (20270435); before that, no cuisine anywhere here.
  const cuisineSupported = useGatheringCuisineSupported();
  const storedCuisine = cuisineSupported ? cleanGatheringCuisine(cuisine, interestTag) : null;
  useEffect(() => {
    if (route.params?.quickStartCuisine) setCuisine(route.params.quickStartCuisine);
  }, [route.params?.quickStartCuisine]);
  const [activityListOpen, setActivityListOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // B1 (20270437): Business Mode's "Host a Gathering" opens Create FOR its business ({ id, name }); every other entry is
  // personal. fromBusiness (a plan at a business) is a different thing and never makes the gathering the business's.
  const hostAsBusiness = route.params?.hostAsBusiness?.id ? route.params.hostAsBusiness : null;
  // B3 (owner, 2026-11-28): the Publish lock is taken synchronously on the first line of submit(), before screening; the
  // creation-request id is generated once per draft and kept with it, so a retry (even after a restart) can't create a
  // second gathering (20270436 returns the one already created).
  const submitLock = useRef(createSubmitLock()).current;
  const [creationRequestId, setCreationRequestId] = useState(() => randomUUID());

  const [visibility, setVisibility] = useState('everyone');
  const [discoverable, setDiscoverable] = useState(true);
  const [communityId, setCommunityId] = useState(null);
  const [myCommunities, setMyCommunities] = useState([]);
  const [loadingCommunities, setLoadingCommunities] = useState(false);

  const [scheduledAt, setScheduledAt] = useState(new Date(Date.now() + 60 * 60 * 1000));
  const [whenPreset, setWhenPreset] = useState(null);
  const [showPicker, setShowPicker] = useState(false);
  // Owner 2026-10-23: a named weekday carried from an ask with no exact time ("pickleball Saturday", "Saturday at 9"): the day
  // is set, the time is not. `timeChoices` = both readings of an hour said without AM/PM; nothing is picked for the person.
  const [timeNeeded, setTimeNeeded] = useState(false);
  const [timeChoices, setTimeChoices] = useState(null);

  const [locationMode, setLocationMode] = useState('near_me');
  const [customLocation, setCustomLocation] = useState(null);
  const [placeName, setPlaceName] = useState(null);
  // Owner 2026-10-22 (Google storage fix): how customLocation was reached + Google's place ID (utils/locationProvenance.js).
  // A Google venue never becomes the point directly: tapping it opens the pin screen on a Google map, and only the pin the
  // host confirms there is stored.
  const [locationSource, setLocationSource] = useState(null);
  const [googlePlaceId, setGooglePlaceId] = useState(null);
  const [myLocation, setMyLocation] = useState(null);
  const [popularPlaces, setPopularPlaces] = useState(null);
  // Google compliance hold (owner 2026-10-22, utils/googleDiscovery.js): no "Popular nearby" list or Google call while off;
  // the host places the spot on the map (Option B) exactly as before.
  const googleDiscovery = usePlacesDiscovery();
  const [loadingPlaces, setLoadingPlaces] = useState(false);
  const [placesUnavailable, setPlacesUnavailable] = useState(false); // Google budget used up / refused: not "no places"

  // "Start a Weekly Meetup" (CreateHubScreen's own "build something bigger"
  // section) deep-links here with quickStartRecurring instead of the usual
  // quickStartTitle/quickStartCategory -- title/category are still unknown,
  // so the "What" step isn't skipped, but "Repeats: Weekly" is pre-selected
  // AND the "More options" section that holds it is pre-expanded so the
  // user actually sees the real, editable state they're about to publish
  // rather than a choice silently sitting collapsed out of view.
  const [showMoreOptions, setShowMoreOptions] = useState(() => !!route.params?.quickStartRecurring);
  const [showOnMap, setShowOnMap] = useState(true);
  const [womenOnly, setWomenOnly] = useState(false);
  const [recurrenceRule, setRecurrenceRule] = useState(() => (route.params?.quickStartRecurring ? 'weekly' : null));
  const [capacityOption, setCapacityOption] = useState('no_limit');
  const [capacityCustom, setCapacityCustom] = useState(15);
  // CLAUDE.md, Aug 23-24 2026 locked decision: an explicit, unticked-by-
  // default opt-in -- checking it means "make this gathering eligible for
  // business matching," not "contact businesses immediately." The actual
  // fan-out still runs through the exact same create_business_request_for_gathering()
  // RPC the existing post-creation "Ask Local Businesses" link already
  // uses -- this is an earlier consent point onto the same real mechanism,
  // not a second one.
  const [askLocalBusinesses, setAskLocalBusinesses] = useState(false);
  const [priceLevel, setPriceLevel] = useState(null);
  const [equipmentProvided, setEquipmentProvided] = useState(null);
  const [ticketRequired, setTicketRequired] = useState(false); // item 188: a declared fact only
  const [features, setFeatures] = useState([]);
  const [ageMin, setAgeMin] = useState(null);
  const [ageMax, setAgeMax] = useState(null);
  const [durationMinutes, setDurationMinutes] = useState(null);
  const [genre, setGenre] = useState(null);
  const [format, setFormat] = useState(null);
  const [effortLevel, setEffortLevel] = useState(null);
  const [skillLevel, setSkillLevel] = useState(null);
  const [partyType, setPartyType] = useState(null);
  const [showGroupInsights, setShowGroupInsights] = useState(true);
  const [allowAttendeeInvites, setAllowAttendeeInvites] = useState(true);
  const [hostNotifications, setHostNotifications] = useState(true);
  const [requiresApproval, setRequiresApproval] = useState(false);
  // Friends picked on the invite step ({ [friendId]: true }); sent only after the gathering is published.
  const [inviteIds, setInviteIds] = useState(() => selectionFromSuggested(suggestedInviteeIds));

  // Item 82: an unfinished gathering survives a failed publish, leaving the screen and an app restart.
  const gatheringSnapshot = {
    step, stepKey: STEP_DEFS[step]?.key ?? null, title, description, interestTag, visibility, discoverable, communityId,
    scheduledAt: scheduledAt instanceof Date ? scheduledAt.toISOString() : null, whenPreset, timeNeeded,
    // A Google venue name is never kept in the device draft (Google's terms); the host's own pin and the place ID are.
    locationMode, customLocation, placeName: googlePlaceId ? null : placeName,
    locationSource, googlePlaceId, showOnMap, womenOnly, recurrenceRule, capacityOption, capacityCustom,
    askLocalBusinesses, priceLevel, partyType, showGroupInsights, allowAttendeeInvites, hostNotifications, requiresApproval, inviteIds, equipmentProvided, ticketRequired, durationMinutes, genre, format, skillLevel, effortLevel, features, ageMin, ageMax,
    creationRequestId,
  };
  const gatheringDraft = useFormDraft('gathering', gatheringSnapshot, {
    isEmpty: (d) => !String(d.title ?? '').trim() && !String(d.description ?? '').trim(),
    enabled: !route.params?.quickStartTitle && !route.params?.quickStartCategory && !fromBusiness,
  });
  function applyGatheringDraft(d) {
    // Restore by step NAME; a draft saved with the older seven-step layout reopens on the first step, values kept.
    const restored = STEP_DEFS.findIndex((s) => s.key === d.stepKey);
    setStep(restored >= 0 ? restored : 0);
    setTitle(d.title ?? ''); setDescription(d.description ?? ''); setInterestTag(d.interestTag ?? null);
    setVisibility(d.visibility ?? 'everyone'); setDiscoverable(d.discoverable !== false); setCommunityId(d.communityId ?? null);
    const when = d.scheduledAt ? new Date(d.scheduledAt) : null;
    if (when && when.getTime() > Date.now() && !d.timeNeeded) { setScheduledAt(when); setWhenPreset(d.whenPreset ?? null); }
    setLocationMode(d.locationMode ?? 'near_me'); setCustomLocation(d.customLocation ?? null); setPlaceName(d.placeName ?? null);
    setLocationSource(d.locationSource ?? null); setGooglePlaceId(d.googlePlaceId ?? null);
    setShowOnMap(d.showOnMap !== false); setWomenOnly(!!d.womenOnly); setRecurrenceRule(d.recurrenceRule ?? null);
    setCapacityOption(d.capacityOption ?? 'no_limit'); setCapacityCustom(d.capacityCustom ?? 15);
    setAskLocalBusinesses(!!d.askLocalBusinesses); setPriceLevel(d.priceLevel ?? null); setEquipmentProvided(d.equipmentProvided ?? null); setTicketRequired(d.ticketRequired === true); setDurationMinutes(d.durationMinutes ?? null); setGenre(d.genre ?? null); setFormat(d.format ?? null); setSkillLevel(d.skillLevel ?? null); setEffortLevel(d.effortLevel ?? null); setFeatures(cleanFeatures(d.features)); setAgeMin(cleanAgeRange(d.ageMin, d.ageMax).min); setAgeMax(cleanAgeRange(d.ageMin, d.ageMax).max); setPartyType(d.partyType ?? null);
    setShowGroupInsights(d.showGroupInsights !== false); setAllowAttendeeInvites(d.allowAttendeeInvites !== false);
    setHostNotifications(d.hostNotifications !== false); setRequiresApproval(!!d.requiresApproval);
    setInviteIds(d.inviteIds && typeof d.inviteIds === 'object' ? d.inviteIds : {});
    if (typeof d.creationRequestId === 'string' && d.creationRequestId) setCreationRequestId(d.creationRequestId);
  }

  // fromBusiness: load the perk / business once and fill only what is still empty (a value the person already typed or
  // picked is never overwritten). A failed load leaves the form as it is and says so on the place step.
  const [businessPlace, setBusinessPlace] = useState(null);
  const [businessLoadFailed, setBusinessLoadFailed] = useState(false);
  const fromOfferId = fromBusiness?.offerId ?? null;
  const fromPartnerId = fromBusiness?.partnerId ?? null;
  const fromTitle = fromBusiness?.title ?? null;
  useEffect(() => {
    if (!fromOfferId && !fromPartnerId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const offer = fromOfferId ? await getOfferById(fromOfferId) : null;
        const partner = !offer && fromPartnerId ? await getBusinessProfile(fromPartnerId) : null;
        if (cancelled) return;
        if (!offer && !partner) { setBusinessLoadFailed(true); return; }
        const prefill = businessPlanPrefill({ offer, partner, title: fromTitle });
        setBusinessLoadFailed(false);
        if (prefill.title) setTitle((cur) => (cur.trim() ? cur : prefill.title));
        if (prefill.category) setInterestTag((cur) => cur ?? prefill.category);
        if (prefill.description) setDescription((cur) => (cur.trim() ? cur : prefill.description));
        if (prefill.place) {
          setBusinessPlace(prefill.place);
          setCustomLocation((cur) => cur ?? { latitude: prefill.place.latitude, longitude: prefill.place.longitude });
          setPlaceName((cur) => cur ?? prefill.place.name);
          setLocationSource((cur) => cur ?? 'business_profile');
          setLocationMode((cur) => (cur === 'near_me' ? 'choose_place' : cur));
        }
      } catch (e) {
        console.error('CreateGathering business prefill failed', e);
        if (!cancelled) setBusinessLoadFailed(true);
      }
    })();
    return () => { cancelled = true; };
  }, [fromOfferId, fromPartnerId, fromTitle]);

  useEffect(() => {
    if (route.params?.selectedLat && route.params?.selectedLng) {
      setCustomLocation({ latitude: route.params.selectedLat, longitude: route.params.selectedLng });
      // The pin the host placed and its provenance (the pin screen decides it); the Google venue they searched for is kept as a
      // reference (place ID) and its name for this screen only.
      const source = route.params.selectedLocationSource ?? 'host_pin';
      const placeId = source === 'host_pin' ? route.params.selectedPlaceId ?? null : null;
      setLocationSource(source);
      setGooglePlaceId(placeId);
      setPlaceName(placeId ? route.params.selectedPlaceName ?? null : null);
      setLocationMode('choose_place');
    }
  }, [route.params?.selectedLat, route.params?.selectedLng, route.params?.selectedLocationSource, route.params?.selectedPlaceId]);

  useEffect(() => {
    if (route.params?.quickStartTitle) {
      setTitle(route.params.quickStartTitle);
    }
    if (route.params?.quickStartCategory) {
      setInterestTag(route.params.quickStartCategory);
    }
  }, [route.params?.quickStartTitle, route.params?.quickStartCategory]);

  // Item 61: "Coffee tonight with some friends" -> Who: Friends, prefilled on the Details step and fully editable.
  useEffect(() => {
    const pt = route.params?.quickStartPartyType;
    if (pt && PARTY_TYPE_OPTIONS.some((o) => o.key === pt)) setPartyType(pt);
  }, [route.params?.quickStartPartyType]);
  const inferredRows = fromWhatYouSaidRows(route.params);
  // Item 187: the summary describes the plan in the person's language; stored values (the canonical tag, party type, preset)
  // are only looked up for display, never renamed. A row from an older build with another layer is not shown.
  const summaryValue = (r) => {
    if (r.layer === 'activity') return names.tag(r.key ?? r.value);
    if (r.layer === 'purpose' && r.key) return t(`ui.gatheringOptions.kind.${r.key}`);
    if (r.layer === 'time' && r.key) return t(`ui.gatheringOptions.when.${r.key}`);
    return r.value;
  };
  const [inferredDismissed, setInferredDismissed] = useState(false);
  // Owner item 82: the card shows as soon as Create opens from an ask (step 1 and step 2, one Hide for both); it settles in
  // once only on the step Create opened on. Which rows and where: utils/fromWhatYouSaid.js.
  const [openedOnStepKey] = useState(() => STEP_DEFS[step]?.key ?? null);
  const [fromWhatYouSaidSettled, setFromWhatYouSaidSettled] = useState(false);
  function renderFromWhatYouSaid() {
    if (!fromWhatYouSaidOnStep(stepKey, inferredRows, inferredDismissed)) return null;
    return (
      <FromWhatYouSaidCard
        key={`fromWhatYouSaid-${stepKey}`}
        rows={inferredRows}
        labelFor={(r) => t(`ui.gatheringForm.summary.${r.layer}`)}
        valueFor={summaryValue}
        guidance={fromWhatYouSaidGuidance(stepKey) ? `${whenPreset && !timeNeeded ? t('ui.gatheringForm.checkTimeThenPlace') : t('ui.gatheringForm.pickTimeThenPlace')} ${t('ui.gatheringForm.changeOnStepActivity')}` : null}
        onHide={() => setInferredDismissed(true)}
        settle={!fromWhatYouSaidSettled && fromWhatYouSaidSettles(stepKey, openedOnStepKey)}
        onSettled={() => setFromWhatYouSaidSettled(true)}
        labelStyle={styles.label}
      />
    );
  }

  // "Planning for 4?": a headcount from the person's own words, suggested (visible + editable) rather than committed.
  const [suggestedPartySize, setSuggestedPartySize] = useState(null);
  useEffect(() => {
    const cap = capacityForPartySize(route.params?.quickStartPartySize);
    if (!cap) return;
    setCapacityOption(cap.option);
    setCapacityCustom(cap.custom);
    setSuggestedPartySize(cap.size);
  }, [route.params?.quickStartPartySize]);

  // Item 61 ("Celebrate Something", CLAUDE.md): the first caller of
  // quickStartTitle that also already knows a real When answer (the
  // wizard's own deterministic WHEN_PRESETS step) -- mirrors
  // quickStartTitle's own prefill-then-fully-editable pattern exactly,
  // never auto-submits. 'custom' carries a real picked ISO date/time
  // (quickStartWhenISO); every other preset is recomputed via
  // dateForPreset() same as a normal in-screen tap would.
  useEffect(() => {
    if (route.params?.quickStartWhenPreset) {
      const preset = route.params.quickStartWhenPreset;
      setWhenPreset(preset);
      // Owner 2026-10-23: an ask's exact start time comes as quickStartWhenISO beside its preset; a named weekday with no exact
      // time comes as quickStartDateISO alone (utils/createStartTime.js): the day is set and only the time is asked.
      const day = localDateFromKey(route.params?.quickStartDateISO);
      if (route.params?.quickStartWhenISO) {
        setScheduledAt(new Date(route.params.quickStartWhenISO));
      } else if (day) {
        leaveTimeOnDay(day, Array.isArray(route.params?.quickStartTimeChoices) ? route.params.quickStartTimeChoices : null);
      } else if (presetLeavesTime(preset)) {
        leaveTimeOnDay(dayForPreset(preset));
      } else {
        setScheduledAt(dateForPreset(preset));
      }
    }
  }, [route.params?.quickStartWhenPreset, route.params?.quickStartWhenISO, route.params?.quickStartDateISO]);

  // A day with no time yet: the picker's starting position only; timeNeeded keeps it unpicked until the person picks.
  function leaveTimeOnDay(day, choices = null) {
    setScheduledAt(atMinutes(day, 12 * 60));
    setTimeNeeded(true);
    setTimeChoices(choices);
  }

  function pickTimeOnDay(minutes) {
    Haptics.selectionAsync();
    setScheduledAt(atMinutes(scheduledAt, minutes));
    setTimeNeeded(false);
    setTimeChoices(null);
    setWhenPreset('custom');
  }

  // Reached from a specific CommunityDetailScreen's "Host a Gathering" entry
  // point — carries that community's context into the same one Create flow
  // instead of making the user re-pick it on the Who step.
  useEffect(() => {
    if (route.params?.initialVisibility) {
      setVisibility(route.params.initialVisibility);
      if (route.params.initialVisibility === 'community') {
        loadCommunities();
      }
    }
    if (route.params?.initialCommunityId) {
      setCommunityId(route.params.initialCommunityId);
    }
  }, [route.params?.initialVisibility, route.params?.initialCommunityId]);

  async function loadCommunities() {
    if (myCommunities.length > 0 || loadingCommunities) return;
    setLoadingCommunities(true);
    const list = await getMyCommunities();
    // Scheduling a new gathering under a paused/cancelled community makes
    // no sense -- getMyCommunities() is member-scoped so RLS won't filter
    // this for us the way it does for public discovery.
    setMyCommunities(list.filter((c) => c.status === 'active'));
    setLoadingCommunities(false);
  }

  async function loadPopularPlaces() {
    if (popularPlaces !== null || loadingPlaces) return;
    setLoadingPlaces(true);
    try {
      if (!(await placesDiscoveryEnabled())) {
        setPopularPlaces([]);
        setLoadingPlaces(false);
        return;
      }
      let loc = myLocation;
      if (!loc) {
        const position = await getUserLocation();
        if (!position) {
          setPopularPlaces([]);
          setLoadingPlaces(false);
          return;
        }
        loc = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setMyLocation(loc);
      }
      const { places, unavailable } = await searchNearbyPlacesResult(loc.latitude, loc.longitude, googlePlaceCategoryFor(interestTag));
      setPopularPlaces(places.slice(0, 8));
      setPlacesUnavailable(unavailable);
    } catch (e) {
      setPopularPlaces([]);
      setPlacesUnavailable(true);
    }
    setLoadingPlaces(false);
  }

  function pickPreset(preset) {
    Haptics.selectionAsync();
    setWhenPreset(preset);
    if (preset !== 'custom') { setTimeNeeded(false); setTimeChoices(null); }
    if (preset === 'custom') {
      setShowPicker(true);
      return;
    }
    if (presetLeavesTime(preset)) { leaveTimeOnDay(dayForPreset(preset)); return; }
    setScheduledAt(dateForPreset(preset));
  }

  function pickVisibility(key) {
    Haptics.selectionAsync();
    setVisibility(key);
    if (key !== 'everyone') setDiscoverable(true); // Link only exists only for Everyone
    if (key === 'community') loadCommunities();
  }

  function pickLocationMode(mode) {
    Haptics.selectionAsync();
    setLocationMode(mode);
    if (mode === 'choose_place') loadPopularPlaces();
    else {
      setCustomLocation(null);
      setPlaceName(null);
      setLocationSource(null);
      setGooglePlaceId(null);
    }
  }

  // The business's own saved location: its own data, picked directly.
  function pickBusinessPlace(place) {
    Haptics.selectionAsync();
    setCustomLocation({ latitude: place.latitude, longitude: place.longitude });
    setPlaceName(place.name);
    setLocationSource('business_profile');
    setGooglePlaceId(null);
  }

  // A Google venue only centres the map (Option B, owner 2026-10-22): the host taps the spot, and only that pin is stored.
  function confirmGooglePlace(place) {
    Haptics.selectionAsync();
    navigation.navigate('SelectGatheringLocation', {
      initialLat: place.latitude,
      initialLng: place.longitude,
      googlePlaceId: place.placeId ?? null,
      googlePlaceName: place.name ?? null,
    });
  }

  const stepKey = STEP_DEFS[step].key;

  const capacityValue = capacityOption === 'no_limit'
    ? null
    : capacityOption === '10+'
      ? Math.max(10, capacityCustom)
      : CAPACITY_OPTIONS.find((c) => c.key === capacityOption)?.capacity ?? null;

  // One form object for both checks: step validation (only what is needed to leave this step) and the full Publish check.
  const validationForm = {
    title, interestTag, scheduledAt, whenPreset, timeNeeded, locationMode, customLocation, recurrenceRule, priceLevel, durationMinutes,
    format, effortLevel, genre, partyType, features, ageMin, ageMax, visibility, communityId, capacity: capacityValue,
    hasCommunities: loadingCommunities ? null : myCommunities.length > 0,
  };
  // Errors appear only after Next was pressed on this step, and each one clears as soon as its value is fixed.
  const [attemptedStep, setAttemptedStep] = useState(null);
  const shownProblems = attemptedStep === stepKey ? stepProblems(stepKey, validationForm) : [];
  const finalProblems = stepKey === 'publish' ? publishProblems(validationForm, STEP_DEFS.map((s) => s.key)) : [];
  const ERROR_TEXT = {
    titleRequired: 'ui.gatheringForm.alert.titleRequiredBody', pickActivity: 'ui.gatheringForm.alert.pickCategoryBody',
    pickTime: 'ui.gatheringForm.alert.pickTimeBody', pickPlace: 'ui.gatheringForm.alert.pickPlaceBody',
    pickCommunity: 'ui.gatheringForm.alert.pickCommunityBody', noCommunities: 'ui.gatheringForm.alert.noCommunitiesBody',
    invalidChoice: 'ui.gatheringForm.error.invalidChoice', invalidCapacity: 'ui.gatheringForm.error.invalidCapacity',
  };
  // Next / Go to step with a problem: the screen scrolls to the TOPMOST shown error (owner UX plan, 2026-11-21) so the
  // explanation is never off-screen, and a missing title focuses the Title field. Every entered value is kept.
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const titleInputRef = useRef(null);
  const errorRefs = useRef({});
  const [revealToken, setRevealToken] = useState(0);
  function fieldError(field) {
    const p = problemFor(shownProblems, field);
    return p ? (
      <Text
        ref={(r) => { if (r) errorRefs.current[field] = r; else delete errorRefs.current[field]; }}
        style={styles.fieldError}
        accessibilityLiveRegion="polite"
      >
        {t(ERROR_TEXT[p.code])}
      </Text>
    ) : null;
  }
  useEffect(() => {
    if (!revealToken) return undefined;
    const frame = requestAnimationFrame(() => {
      const content = contentRef.current;
      const shown = shownProblems.map((p) => errorRefs.current[p.field]).filter(Boolean);
      if (!content || !scrollRef.current || shown.length === 0) return;
      let best = null;
      let pending = shown.length;
      const done = () => {
        pending -= 1;
        if (pending > 0) return;
        if (best != null) scrollRef.current?.scrollTo({ y: Math.max(0, best - ERROR_SCROLL_CONTEXT), animated: true });
        if (shownProblems.some((p) => p.field === 'title')) titleInputRef.current?.focus();
      };
      shown.forEach((node) => {
        try {
          node.measureLayout(content, (_x, y) => { best = best == null ? y : Math.min(best, y); done(); }, done);
        } catch (_e) {
          done();
        }
      });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealToken]);

  // Blocks only on a required value that is missing or invalid; keeps every value and stays on this step.
  function goNext() {
    if (stepProblems(stepKey, validationForm).length > 0) {
      setAttemptedStep(stepKey);
      if (stepKey === 'details') setShowMoreOptions(true); // its fields live under More options
      setRevealToken((n) => n + 1);
      return;
    }
    setAttemptedStep(null);
    Haptics.selectionAsync();
    setStep((s) => Math.min(s + 1, STEP_DEFS.length - 1));
  }
  function goBack() {
    if (step === 0) {
      navigation.goBack();
      return;
    }
    Haptics.selectionAsync();
    setAttemptedStep(null);
    setStep((s) => Math.max(s - 1, 0));
  }
  // Only from a tap on "Go to <step>" in the Publish check: the person chooses where to go.
  function goToStep(key) {
    const i = STEP_DEFS.findIndex((s) => s.key === key);
    if (i < 0) return;
    setAttemptedStep(key);
    if (key === 'details') setShowMoreOptions(true);
    setStep(i);
    setRevealToken((n) => n + 1);
  }

  // Device test 2026-11-27 (item 10): each review row opens the step that owns it, with the person's values kept (no new
  // screen, no error marking: this is an edit, not a correction). A skipped step (What after a quick pick) has no link.
  function editStep(key) {
    const i = STEP_DEFS.findIndex((s) => s.key === key);
    if (i < 0) return;
    setAttemptedStep(null);
    if (key === 'details') setShowMoreOptions(true);
    setStep(i);
  }
  function reviewEditLink(key) {
    if (!STEP_DEFS.some((s) => s.key === key)) return null;
    const label = STEP_DEFS.find((s) => s.key === key).label;
    return (
      <TouchableOpacity onPress={() => editStep(key)} accessibilityRole="button" accessibilityLabel={`${t('ui.gatheringForm.adjust')}: ${label}`} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
        <Text style={styles.whenAdjustLink}>{t('ui.gatheringForm.adjust')}</Text>
      </TouchableOpacity>
    );
  }

  async function submit() {
    // B3: synchronous, before any await. A second tap while this runs does nothing.
    if (!submitLock.tryAcquire()) return;
    setSubmitting(true);
    try {
      await runSubmit();
    } finally {
      submitLock.release();
      setSubmitting(false);
    }
  }

  async function runSubmit() {
    // Re-run every required check now; earlier step checks are never trusted.
    if (publishProblems(validationForm, STEP_DEFS.map((s) => s.key)).length > 0) return;
    // 20270373: screened before it's written (the database refuses unscreened text); 'hold' = written, seen only by the
    // host until a person approves it.
    const titleCheck = await screenUserContent([{ text: title, kind: UGC_KINDS.gatheringTitle }]);
    if (blockedByScreening(Alert, t, titleCheck, { notAllowedTitle: t('ui.gatheringForm.alert.titleNotAllowed'), notAllowedBody: t('ui.gatheringForm.alert.reviseBody') })) return;
    let held = titleCheck.outcome === 'hold';
    if (description.trim()) {
      const descCheck = await screenUserContent([{ text: description, kind: UGC_KINDS.gatheringDescription }]);
      if (blockedByScreening(Alert, t, descCheck, { notAllowedTitle: t('ui.gatheringForm.alert.descNotAllowed'), notAllowedBody: t('ui.gatheringForm.alert.reviseDescBody') })) return;
      held = held || descCheck.outcome === 'hold';
    }

    setSubmitting(true);
    try {
      const isPublic = visibility !== 'invite_only';
      const created = await createGathering({
        title: title.trim(),
        description: description.trim() || null,
        interestTag,
        activity: gatheringActivityAtPublish({ carried: carriedActivity, interestTag, title: title.trim(), description: description.trim() }),
        cuisine: storedCuisine,
        scheduledAt: scheduledAt.toISOString(),
        isPublic,
        customLocation,
        locationSource,
        googlePlaceId,
        showOnMap: isPublic ? true : showOnMap,
        womenOnly,
        recurrenceRule: recurrenceRule || null,
        visibility,
        discoverable: visibility === 'everyone' ? discoverable : true,
        communityId: visibility === 'community' ? communityId : null,
        capacity: capacityValue,
        askLocalBusinesses,
        priceLevel,
        equipmentProvided,
        ticketRequired,
        features,
        suitedAgeMin: ageMin,
        suitedAgeMax: ageMax,
        durationMinutes,
        genre: isMusicTag(interestTag) ? genre : null,
        format,
        skillLevel: cleanSkillLevel(skillLevel, skillContext({ tag: interestTag, format })),
        // Effort is asked only where skill is (activities, sports, classes); elsewhere it is not saved.
        effortLevel: skillOptionsFor(skillContext({ tag: interestTag, format })) ? effortLevel : null,
        partyType,
        showGroupInsights,
        requiresApproval: visibility !== 'invite_only' && requiresApproval,
        allowAttendeeInvites,
        hostNotifications,
        // The typed ask this was explicitly created from ("Create it yourself"), else nothing. Recording only.
        submissionId: route.params?.quickStartSubmissionId ?? null,
        creationRequestId,
        hostingPartnerId: hostAsBusiness?.id ?? null,
      });
      gatheringDraft.clear();
      // The next gathering started from this screen is a new intent: it gets a new creation-request id (B3).
      setCreationRequestId(randomUUID());
      // A retry that found the gathering already created (B3) records nothing twice.
      if (!created.alreadyCreated) recordBehaviorEvent('create', 'gathering', created.id, interestTag);
      // A held gathering (20270373) is seen only by its host until approved: no invitations, no "Your gathering is live!".
      if (held) {
        setSubmitting(false);
        navigation.replace('GatheringDetail', { gatheringId: created.id });
        showSuccessToast(t('ui.shared.contentHeldTitle'), t('ui.shared.gatheringHeld'));
        return;
      }
      // Item 109: only now that the gathering exists; a failed send never undoes it (the count shows on the next screen).
      const preInviteResult = await sendGatheringInvites(created.id, selectedFriendIdList(inviteIds));

      // Checking the box only stores real consent/intent on the
      // gathering itself (ask_local_businesses) -- it deliberately does
      // NOT fire a business request here. There are zero real attendees
      // at this exact moment, so any request created now would carry a
      // fabricated party_size of 1 and permanently lock the gathering to
      // it (the RPC's own duplicate guard). The real request is created
      // later, once real gathering state exists, from
      // GatheringDetailScreen's own "Ready to see what's available?"
      // banner. See createGathering()'s own comment in gatherings.js.

      // "Occasion architecture should not be a silo" (CLAUDE.md): only
      // present when CelebrateSomethingScreen sent us here -- best-effort,
      // never blocks the real navigation below on failure.
      if (route.params?.linkOccasionGroupPlanId) {
        linkOccasionGroupPlanToPlan({ groupPlanId: route.params.linkOccasionGroupPlanId, resultingGatheringId: created.id }).catch(() => {});
      }
      if (route.params?.linkOccasionId) {
        linkOccasionToPlan({ occasionId: route.params.linkOccasionId, resultingGatheringId: created.id }).catch(() => {});
      }

      // Item 43: whether this is the host's first gathering is settled HERE, after the publish returned, so the panel's
      // headline is final before its formation plays (it used to be looked up after the panel appeared and could switch).
      const firstHosted = await isFirstGatheringHosted().catch(() => false);

      const panelPlaceName = googlePlaceId ? null : placeName;
      // Lands on the gathering itself, with a one-time "Your gathering is live" panel (screen-reduction audit B5).
      navigation.replace('GatheringDetail', {
        gatheringId: created.id,
        justPublished: {
          // A Google venue's name stays on this screen (with "Google Maps" beside it): never carried into the panel or its
          // share message, which then say "custom location" (owner 2026-10-22, Google's terms).
          placeName: panelPlaceName,
          businessesAsked: askLocalBusinesses, preInviteResult,
          // item 43's Where piece follows the review step's own rule; Who names the community the host picked
          customLocation: !panelPlaceName && !!customLocation,
          communityName: visibility === 'community' ? selectedCommunity?.name ?? null : null,
          firstHosted,
        },
      });
    } catch (e) {
      if (handledScreeningRefusal(Alert, t, e, { notAllowedTitle: t('ui.gatheringForm.alert.titleNotAllowed'), notAllowedBody: t('ui.gatheringForm.alert.reviseBody') })) { setSubmitting(false); return; }
      presentRecoverableError(Alert, { what: 'create your gathering', error: e, draftKept: true, onRetry: () => submit() });
    }
    setSubmitting(false);
  }

  const selectedStyle = interestTag ? categoryStyleFor(interestTag) : null;
  const selectedVisibility = VISIBILITY_OPTIONS.find((v) => v.key === visibility);
  const selectedCommunity = myCommunities.find((c) => c.id === communityId);

  return (
    <SafeAreaView style={styles.container}>
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
      <ScrollView ref={scrollRef} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <View ref={contentRef} collapsable={false}>
        <Text style={styles.header} accessibilityRole="header">{t('gatherings.createHeader')}</Text>
        <Text style={styles.subheader}>{t('gatherings.createSubheader')}</Text>

        {gatheringDraft.draft && (
          <DraftBanner
            what="gathering"
            savedAt={gatheringDraft.draft.savedAt}
            onContinue={() => gatheringDraft.restore(applyGatheringDraft)}
            onDiscard={gatheringDraft.discard}
          />
        )}

        <View style={styles.progressRow} accessibilityLabel={t('ui.gatheringForm.stepA11y', { n: step + 1, total: STEP_DEFS.length, label: STEP_DEFS[step].label })}>
          {STEP_DEFS.map((s, i) => (
            <View key={s.key} style={styles.progressStep}>
              <View style={[styles.progressDot, i <= step && styles.progressDotActive]} />
              <Text style={[styles.progressLabel, i === step && styles.progressLabelActive]}>{s.label}</Text>
            </View>
          ))}
        </View>

        {stepKey === 'what' && renderFromWhatYouSaid()}

        {stepKey === 'what' && (
          <>
            <Text style={styles.label}>{t('gatherings.titleLabel')}</Text>
            <TextInput
              ref={titleInputRef}
              style={styles.input}
              placeholder={t('gatherings.titlePlaceholder')}
              placeholderTextColor={colors.textTertiary}
              value={title}
              onChangeText={setTitle}
              accessibilityLabel={t('ui.gatheringForm.titleA11y')}
            />
            {fieldError('title')}

            <Text style={styles.label}>{t('ui.gatheringForm.activityLabel')}</Text>
            {fieldError('activity')}
            {compactActivityPicker(activityFromContext, interestTag, activityListOpen) ? (
              <View style={styles.whenResultRow}>
                <Text style={styles.whenResultText}>
                  {`${categoryStyleFor(interestTag).icon} ${carriedActivity ? quickOptionLabel({ label: carriedActivity }, language) : names.tag(interestTag)}`}
                </Text>
                <TouchableOpacity onPress={() => setActivityListOpen(true)} accessibilityRole="button" accessibilityLabel={t('ui.gatheringForm.adjust')}>
                  <Text style={styles.whenAdjustLink}>{t('ui.gatheringForm.adjust')}</Text>
                </TouchableOpacity>
              </View>
            ) : orderGroupsByInterests(CATEGORY_GROUPS, myInterests).map((group) => (
              <View key={group.key} style={{ marginBottom: spacing.sm }}>
                <Text style={styles.subLabel}>{group.icon} {names.group(group.key, group.label)}</Text>
                <View style={styles.chipsWrap}>
                  {group.tags.map((option) => {
                    const style = categoryStyleFor(option);
                    const isSelected = interestTag === option;
                    const photoUrl = curatedCoverPhotoFor(option);
                    return (
                      <TouchableOpacity
                        key={option}
                        style={[
                          styles.chip,
                          // Every category chip, not just the selected one,
                          // carries its own real category tint -- a "coffee"
                          // chip should never sit blank white just because
                          // it isn't picked yet.
                          !isSelected && { backgroundColor: `${style.color}20`, borderColor: `${style.color}40` },
                          isSelected && { backgroundColor: style.color, borderColor: style.color },
                        ]}
                        onPress={() => setInterestTag(interestTag === option ? null : option)}
                        activeOpacity={0.85}
                        accessibilityLabel={t('ui.gatheringForm.activityA11y', { name: names.tag(option) })}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                      >
                        {/* Real curated category photo (same map used for
                            gathering cover-photo fallbacks) as a small
                            swatch in place of the emoji, when one's been
                            sourced for this category -- a pill chip has no
                            room for a full photo background, but it should
                            still show a real picture, not just a tint. */}
                        {photoUrl ? <Image source={{ uri: photoUrl }} style={styles.chipPhoto} /> : null}
                        {/* Aug 30 2026 -- a scoped override, not a change
                            to the shared chipTextSelected style: that
                            style is also used by 4 other chip pickers on
                            this screen whose selected background is the
                            real brand colors.primary (fully saturated,
                            not affected), not this category palette
                            (deliberately low-saturation, measured
                            2.03-3.19:1 white-on-color contrast -- below
                            the WCAG floor). See gatheringCategoryStyles.js's
                            own CATEGORY_BUTTON_TEXT_COLOR comment. */}
                        <Text style={[styles.chipText, isSelected && styles.chipTextSelected, isSelected && { color: CATEGORY_BUTTON_TEXT_COLOR }]}>{photoUrl ? '' : `${style.icon} `}{names.tag(option)}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
            {cuisineSupported && cuisineApplies(interestTag) && (
              // Item 7 + owner 2026-11-27: an optional cuisine for a food gathering, stored as its own fact (gatherings.cuisine,
              // 20270435), never folded into the title; carried from the words ("italian dinner") or picked here.
              <View style={{ marginBottom: spacing.sm }}>
                <Text style={styles.subLabel}>{t('ui.askBusiness.cuisineOptional')}</Text>
                <View style={styles.chipsWrap}>
                  {[...GATHERING_CUISINES, null].map((key) => {
                    const selected = (cuisine ?? null) === key;
                    const label = key ? cuisineName(key, language) : quickOptionLabel({ label: NO_PREFERENCE }, language);
                    return (
                      <TouchableOpacity
                        key={key ?? 'none'}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => setCuisine(key)}
                        activeOpacity={0.85}
                        accessibilityLabel={label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}
          </>
        )}

        {stepKey === 'whenWhere' && renderFromWhatYouSaid()}

        {stepKey === 'whenWhere' && (
          <>
            <Text style={styles.label}>{t('ui.gatheringForm.whenQ')}</Text>
            {fieldError('time')}
            <View style={styles.chipsWrap}>
              {WHEN_PRESETS.map((p) => {
                const selected = whenPreset === p.key;
                return (
                  <TouchableOpacity
                    key={p.key}
                    style={[styles.presetButton, selected && styles.presetButtonActive]}
                    onPress={() => pickPreset(p.key)}
                    activeOpacity={0.85}
                    accessibilityLabel={t(`ui.gatheringOptions.when.${p.key}`)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                  >
                    <Text style={styles.presetIcon}>{p.icon}</Text>
                    <Text style={[styles.presetLabel, selected && styles.presetLabelActive]}>{t(`ui.gatheringOptions.when.${p.key}`)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {whenPreset && timeNeeded && (
              <TouchableOpacity onPress={() => setShowPicker(true)} style={styles.whenResultRow} accessibilityLabel={`${displayWeekdayDate(scheduledAt, language)}, ${t('ui.gatheringForm.alert.pickTime')}`} accessibilityRole="button">
                <Text style={styles.whenResultText}>{displayWeekdayDate(scheduledAt, language)}</Text>
                <Text style={styles.whenAdjustLink}>{t('ui.gatheringForm.alert.pickTime')}</Text>
              </TouchableOpacity>
            )}
            {whenPreset && timeNeeded && timeChoices && (
              <View style={styles.chipsWrap}>
                {timeChoices.map((m) => {
                  const label = displayClock(atMinutes(scheduledAt, m), language);
                  return (
                    <TouchableOpacity key={m} style={styles.presetButton} onPress={() => pickTimeOnDay(m)} activeOpacity={0.85} accessibilityLabel={label} accessibilityRole="button">
                      <Text style={styles.presetLabel}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
            {whenPreset && !timeNeeded && (
              <TouchableOpacity onPress={() => setShowPicker(true)} style={styles.whenResultRow} accessibilityLabel={t('ui.gatheringForm.adjustA11y')} accessibilityRole="button">
                <Text style={styles.whenResultText}>
                  {displayDateTime(scheduledAt, language)}
                </Text>
                <Text style={styles.whenAdjustLink}>{t('ui.gatheringForm.adjust')}</Text>
              </TouchableOpacity>
            )}
            {showPicker && (
              <DateTimePicker
                value={scheduledAt}
                mode={timeNeeded ? 'time' : 'datetime'}
                display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                themeVariant={isDark ? 'dark' : 'light'}
                minimumDate={timeNeeded ? undefined : new Date()}
                onChange={(event, selectedDate) => {
                  setShowPicker(Platform.OS === 'ios');
                  if (selectedDate) {
                    // A time picked for a carried day keeps that day (the picker in time mode returns hours and minutes).
                    if (timeNeeded) { pickTimeOnDay(selectedDate.getHours() * 60 + selectedDate.getMinutes()); return; }
                    setScheduledAt(selectedDate);
                    setWhenPreset('custom');
                  }
                }}
              />
            )}
          </>
        )}

        {stepKey === 'who' && askInvite && (
          <>
            <Text style={styles.label}>{t('ui.gatheringForm.inviteQ')}</Text>
            <Text style={styles.helperText}>{t('ui.gatheringForm.inviteHelp')}</Text>
            {suggestedInviteeIds.length > 0 && (
              <Text style={styles.helperText}>
                {route.params?.suggestedInviteeLabel ? t('ui.gatheringForm.suggestedCheckedWith', { label: route.params.suggestedInviteeLabel }) : t('ui.gatheringForm.suggestedChecked')}
              </Text>
            )}
            <FriendInviteSelector selectedIds={inviteIds} onChange={setInviteIds} navigation={navigation} suggestedIds={suggestedInviteeIds} />
          </>
        )}

        {stepKey === 'whenWhere' && (
          <>
            <Text style={styles.label}>{t('ui.gatheringForm.whereQ')}</Text>
            {fieldError('place')}
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md }}>
              <TouchableOpacity
                style={[styles.publicToggle, locationMode === 'near_me' && styles.publicToggleActive]}
                onPress={() => pickLocationMode('near_me')}
                activeOpacity={0.85}
                accessibilityLabel={t('ui.gatheringForm.nearMeA11y')}
                accessibilityRole="button"
                accessibilityState={{ selected: locationMode === 'near_me' }}
              >
                <Text style={[styles.publicToggleText, locationMode === 'near_me' && styles.publicToggleTextActive]}>{t('ui.gatheringForm.nearMe')}</Text>
                <Text style={[styles.publicToggleHint, locationMode === 'near_me' && styles.publicToggleHintActive]}>{t('ui.gatheringForm.currentLocation')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.publicToggle, locationMode === 'choose_place' && styles.publicToggleActive]}
                onPress={() => pickLocationMode('choose_place')}
                activeOpacity={0.85}
                accessibilityLabel={t('ui.gatheringForm.choosePlaceA11y')}
                accessibilityRole="button"
                accessibilityState={{ selected: locationMode === 'choose_place' }}
              >
                <Text style={[styles.publicToggleText, locationMode === 'choose_place' && styles.publicToggleTextActive]}>{t('ui.gatheringForm.choosePlace')}</Text>
                <Text style={[styles.publicToggleHint, locationMode === 'choose_place' && styles.publicToggleHintActive]}>{t('ui.gatheringForm.choosePlaceHint')}</Text>
              </TouchableOpacity>
            </View>

            {businessLoadFailed && (
              <Text style={styles.helperText}>{t(fromOfferId ? 'ui.makeAPlan.couldntLoadThisPerk' : 'ui.makeAPlan.couldntLoadThisBusiness')}</Text>
            )}
            {locationMode === 'choose_place' && (
              <View>
                {businessPlace && (() => {
                  const selected = customLocation?.latitude === businessPlace.latitude && customLocation?.longitude === businessPlace.longitude;
                  const label = businessPlace.name ? t('ui.makeAPlan.withBusiness', { name: businessPlace.name }) : t('ui.gatheringForm.preview.customLocation');
                  return (
                    <TouchableOpacity
                      style={[styles.placeRow, selected && styles.optionCardActive]}
                      onPress={() => pickBusinessPlace(businessPlace)}
                      activeOpacity={0.85}
                      accessibilityLabel={label}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.placeRowTitle, selected && styles.optionCardTitleActive]}>{label}</Text>
                      </View>
                      {selected && <Text style={styles.checkmark}>✓</Text>}
                    </TouchableOpacity>
                  );
                })()}
                {googleDiscovery && (<>
                <Text style={styles.subLabel}>{t('ui.gatheringForm.popularNearby')}</Text>
                {loadingPlaces ? (
                  <View style={{ marginTop: spacing.sm }}>
                    <NLoader fullScreen={false} size="inline" kind="places" />
                  </View>
                ) : (popularPlaces ?? []).length === 0 ? (
                  <Text style={styles.helperText}>{t(placesUnavailable ? 'ui.placesToGo.googleUnavailable' : 'ui.gatheringForm.noPlaces')}</Text>
                ) : (
                  popularPlaces.map((place) => {
                    const selected = !!place.placeId && googlePlaceId === place.placeId && !!customLocation;
                    const miles = myLocation ? approxMiles(myLocation.latitude, myLocation.longitude, place.latitude, place.longitude) : null;
                    return (
                      <TouchableOpacity
                        key={place.placeId}
                        style={[styles.placeRow, selected && styles.optionCardActive]}
                        onPress={() => confirmGooglePlace(place)}
                        activeOpacity={0.85}
                        accessibilityLabel={place.name}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.placeRowTitle, selected && styles.optionCardTitleActive]}>{place.name}</Text>
                          <Text style={styles.placeRowSub}>
                            {/* Owner 2026-10-22: Google's name + address/walk time only (no ratings, price or open-now). */}
                            {miles !== null ? walkTimeLabel(miles, t) : place.address}
                          </Text>
                        </View>
                        {selected && <Text style={styles.checkmark}>✓</Text>}
                      </TouchableOpacity>
                    );
                  })
                )}
                {(popularPlaces ?? []).length > 0 && !loadingPlaces && <GoogleMapsAttribution />}
                </>)}
                <TouchableOpacity
                  onPress={() => navigation.navigate('SelectGatheringLocation', {
                    initialLat: customLocation?.latitude,
                    initialLng: customLocation?.longitude,
                  })}
                  style={{ marginTop: spacing.sm }}
                  accessibilityLabel={t('ui.gatheringForm.dropPinA11y')}
                  accessibilityRole="button"
                >
                  <Text style={styles.mapPinLink}>{t('ui.gatheringForm.dropPin')}</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {stepKey === 'details' && (
          <>
            <Text style={styles.label}>{t('ui.gatheringForm.detailsQ')}</Text>
            <TextInput
              style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
              placeholder={t('gatherings.descriptionPlaceholder')}
              placeholderTextColor={colors.textTertiary}
              value={description}
              onChangeText={setDescription}
              multiline
              accessibilityLabel={t('ui.gatheringForm.descriptionA11y')}
            />

            <TouchableOpacity
              onPress={() => setShowMoreOptions((v) => !v)}
              style={styles.moreOptionsToggle}
              accessibilityLabel={showMoreOptions ? t('ui.gatheringForm.hideMoreA11y') : t('ui.gatheringForm.showMoreA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.moreOptionsToggleText}>{showMoreOptions ? '▾' : '▸'} {t('ui.gatheringForm.moreOptions')}</Text>
            </TouchableOpacity>

            {showMoreOptions && (
              <>
                <Text style={styles.label}>{t('ui.gatheringForm.repeats')}</Text>
                {fieldError('repeats')}
                <View style={styles.chipsWrap}>
                  {[null, 'weekly', 'biweekly', 'monthly'].map((key) => ({ key, label: t(`ui.gatheringOptions.repeat.${key ?? 'none'}`) })).map((option) => {
                    const selected = recurrenceRule === option.key;
                    return (
                      <TouchableOpacity
                        key={option.label}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => setRecurrenceRule(option.key)}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>{t('ui.gatheringForm.price')}</Text>
                {fieldError('price')}
                <View style={styles.chipsWrap}>
                  {PRICE_OPTIONS.map((o) => ({ ...o, label: priceText(t, o) })).map((option) => {
                    const selected = priceLevel === option.key;
                    return (
                      <TouchableOpacity
                        key={option.label}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setPriceLevel(option.key); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>{t('ui.gatheringForm.features')}</Text>
                {fieldError('features')}
                <View style={styles.chipsWrap}>
                  {GATHERING_FEATURE_OPTIONS.map((o) => ({ ...o, label: optionText(t, 'feature', o) })).map((option) => {
                    const selected = features.includes(option.key);
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setFeatures((cur) => toggleFeature(cur, option.key)); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.icon} {option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <AgeRangePicker min={ageMin} max={ageMax} onChange={(a, b) => { setAgeMin(a); setAgeMax(b); }} />
                {fieldError('ages')}

                {/* Item 188: informational only. Nearby sells no tickets and this changes no join, capacity or ranking rule. */}
                <TouchableOpacity
                  style={styles.womenOnlyToggle}
                  onPress={() => { Haptics.selectionAsync(); setTicketRequired((v) => !v); }}
                  activeOpacity={0.85}
                  accessibilityLabel={t('ui.gatheringForm.ticket')}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: ticketRequired }}
                >
                  <Text style={styles.womenOnlyToggleText}>{ticketRequired ? '✓ ' : ''}{t('ui.gatheringForm.ticket')}</Text>
                </TouchableOpacity>
                <Text style={styles.subLabel}>{t('ui.gatheringForm.ticketHelp')}</Text>

                <Text style={styles.label}>{t('ui.gatheringForm.equipment')}</Text>
                <View style={styles.chipsWrap}>
                  {EQUIPMENT_OPTIONS.map((o) => ({ ...o, label: equipmentText(t, o) })).map((option) => {
                    const selected = equipmentProvided === option.key;
                    return (
                      <TouchableOpacity
                        key={option.label}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setEquipmentProvided(option.key); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.label}>{t('ui.gatheringForm.howLong')}</Text>
                {fieldError('duration')}
                <View style={styles.chipsWrap}>
                  {DURATION_OPTIONS.map((o) => ({ ...o, label: optionText(t, 'duration', o) })).map((option) => {
                    const selected = durationMinutes === option.key;
                    return (
                      <TouchableOpacity
                        key={option.label}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setDurationMinutes(option.key); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {isMusicTag(interestTag) && (
                  <>
                    <Text style={styles.label}>{t('ui.gatheringForm.genre')}</Text>
                    {fieldError('genre')}
                    <View style={styles.chipsWrap}>
                      {GENRE_OPTIONS.map((o) => ({ ...o, label: optionText(t, 'genre', o) })).map((option) => {
                        const selected = genre === option.key;
                        return (
                          <TouchableOpacity key={option.label} style={[styles.chip, selected && styles.chipSelected]} onPress={() => { Haptics.selectionAsync(); setGenre(option.key); }} activeOpacity={0.85} accessibilityLabel={option.label} accessibilityRole="button" accessibilityState={{ selected }}>
                            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                  </>
                )}
                <Text style={styles.label}>{t('ui.gatheringForm.formatQ')}</Text>
                {fieldError('format')}
                <View style={styles.chipsWrap}>
                  {FORMAT_OPTIONS.map((o) => ({ ...o, label: formatText(t, o) })).map((option) => {
                    const selected = format === option.key;
                    return (
                      <TouchableOpacity key={option.label} style={[styles.chip, selected && styles.chipSelected]} onPress={() => { Haptics.selectionAsync(); setFormat(option.key); }} activeOpacity={0.85} accessibilityLabel={option.label} accessibilityRole="button" accessibilityState={{ selected }}>
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {skillOptionsFor(skillContext({ tag: interestTag, format })) && (
                  <>
                    <Text style={styles.label}>{t('ui.gatheringForm.skill')}</Text>
                    <View style={styles.chipsWrap}>
                      {skillOptionsFor(skillContext({ tag: interestTag, format })).map((o) => ({ ...o, label: optionText(t, 'skill', o) })).map((option) => {
                        const selected = skillLevel === option.key;
                        return (
                          <TouchableOpacity key={option.label} style={[styles.chip, selected && styles.chipSelected]} onPress={() => { Haptics.selectionAsync(); setSkillLevel(option.key); }} activeOpacity={0.85} accessibilityLabel={t('ui.gatheringForm.skillA11y', { level: option.label })} accessibilityRole="button" accessibilityState={{ selected }}>
                            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}
                {skillOptionsFor(skillContext({ tag: interestTag, format })) && (
                  <>
                    <Text style={styles.label}>{t('ui.gatheringForm.effort')}</Text>
                    {fieldError('effort')}
                    <View style={styles.chipsWrap}>
                      {EFFORT_OPTIONS.map((o) => ({ ...o, label: optionText(t, 'effort', o) })).map((option) => {
                        const selected = effortLevel === option.key;
                        return (
                          <TouchableOpacity key={option.label} style={[styles.chip, selected && styles.chipSelected]} onPress={() => { Haptics.selectionAsync(); setEffortLevel(option.key); }} activeOpacity={0.85} accessibilityLabel={t('ui.gatheringForm.effortA11y', { level: option.label })} accessibilityRole="button" accessibilityState={{ selected }}>
                            <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </>
                )}
                <Text style={styles.label}>{t('ui.gatheringForm.kindQ')}</Text>
                {fieldError('partyType')}
                <View style={styles.chipsWrap}>
                  {PARTY_TYPE_OPTIONS.map((o) => ({ ...o, label: t(o.labelKey) })).map((option) => {
                    const selected = partyType === option.key;
                    return (
                      <TouchableOpacity
                        key={option.label}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setPartyType(option.key); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TouchableOpacity
                  style={styles.womenOnlyToggle}
                  onPress={() => { Haptics.selectionAsync(); setShowGroupInsights((v) => !v); }}
                  activeOpacity={0.85}
                  accessibilityLabel={showGroupInsights ? t('ui.gatheringForm.insightsOnA11y') : t('ui.gatheringForm.insightsOffA11y')}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: showGroupInsights }}
                >
                  <Text style={styles.womenOnlyToggleText}>{showGroupInsights ? '✓ ' : ''}{t('ui.gatheringForm.insights')}</Text>
                </TouchableOpacity>
                <Text style={styles.helperText}>
                  {t('ui.gatheringForm.insightsHelp')}
                </Text>

                {/* Consent only: the request itself is made later from the gathering page ("Yes, look now"). */}
            <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.gatheringForm.businessRequests')}</Text>
                <TouchableOpacity
                  style={styles.womenOnlyToggle}
                  onPress={() => { Haptics.selectionAsync(); setAskLocalBusinesses((v) => !v); }}
                  activeOpacity={0.85}
                  accessibilityLabel={askLocalBusinesses ? t('ui.gatheringForm.askBizOnA11y') : t('ui.gatheringForm.askBizOffA11y')}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: askLocalBusinesses }}
                >
                  <Text style={styles.womenOnlyToggleText}>{askLocalBusinesses ? '✓ ' : ''}{t('ui.gatheringForm.askBiz')}</Text>
                </TouchableOpacity>
                <Text style={styles.helperText}>
                  {t('ui.gatheringForm.askBizHelp')}
                </Text>
              </>
            )}
          </>
        )}

        {stepKey === 'who' && (
          <>
            <Text style={styles.label}>{t('ui.gatheringForm.visibility')}</Text>
            {fieldError('visibility')}
            {VISIBILITY_OPTIONS.map((o) => ({ ...o, label: t(`ui.gatheringVocab.visibility.${o.key}.label`), hint: t(`ui.gatheringVocab.visibility.${o.key}.hint`) })).map((opt) => {
              const selected = visibility === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.optionCard, selected && styles.optionCardActive]}
                  onPress={() => pickVisibility(opt.key)}
                  activeOpacity={0.85}
                  accessibilityLabel={`${opt.label} — ${opt.hint}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                >
                  <Text style={styles.optionCardIcon}>{opt.icon}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.optionCardTitle, selected && styles.optionCardTitleActive]}>{opt.label}</Text>
                    <Text style={styles.optionCardHint}>{opt.hint}</Text>
                  </View>
                </TouchableOpacity>
              );
            })}

            {fieldError('community')}
            {visibility === 'community' && (
              loadingCommunities ? (
                <NLoader fullScreen={false} size="inline" caption={t('ui.gatheringForm.loadingCommunities')} />
              ) : myCommunities.length === 0 ? (
                <Text style={styles.helperText}>{t('ui.gatheringForm.noCommunityYet')}</Text>
              ) : (
                <View style={{ marginTop: spacing.sm }}>
                  {myCommunities.map((c) => {
                    const selected = communityId === c.id;
                    return (
                      <TouchableOpacity
                        key={c.id}
                        style={[styles.communityRow, selected && styles.optionCardActive]}
                        onPress={() => { Haptics.selectionAsync(); setCommunityId(c.id); }}
                        activeOpacity={0.85}
                        accessibilityLabel={c.name}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.communityRowText, selected && styles.optionCardTitleActive]}>{c.name}</Text>
                        {selected && <Text style={styles.checkmark}>✓</Text>}
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )
            )}

            {visibility === 'everyone' && (
              <>
                <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.gatheringForm.findQ')}</Text>
                {[
                  { key: true, title: t('ui.gatheringForm.discoverable'), hint: t('ui.gatheringForm.discoverableHint') },
                  { key: false, title: t('ui.gatheringForm.linkOnly'), hint: t('ui.gatheringForm.linkOnlyHint') },
                ].map((opt) => {
                  const selected = discoverable === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.title}
                      style={[styles.optionCard, selected && styles.optionCardActive]}
                      onPress={() => { Haptics.selectionAsync(); setDiscoverable(opt.key); }}
                      activeOpacity={0.85}
                      accessibilityLabel={`${opt.title} — ${opt.hint}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionCardTitle, selected && styles.optionCardTitleActive]}>{opt.title}</Text>
                        <Text style={styles.optionCardHint}>{opt.hint}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </>
            )}

            {visibility !== 'invite_only' && (
              <>
                <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.gatheringForm.joinQ')}</Text>
                {[
                  { key: false, title: t('ui.gatheringForm.anyone'), hint: t('ui.gatheringForm.anyoneHint') },
                  { key: true, title: t('ui.gatheringForm.approval'), hint: t('ui.gatheringForm.approvalHint') },
                ].map((opt) => {
                  const selected = requiresApproval === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.title}
                      style={[styles.optionCard, selected && styles.optionCardActive]}
                      onPress={() => { Haptics.selectionAsync(); setRequiresApproval(opt.key); }}
                      activeOpacity={0.85}
                      accessibilityLabel={`${opt.title} — ${opt.hint}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.optionCardTitle, selected && styles.optionCardTitleActive]}>{opt.title}</Text>
                        <Text style={styles.optionCardHint}>{opt.hint}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </>
            )}

            <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.gatheringForm.capacity')}</Text>
                {fieldError('capacity')}
                {suggestedPartySize ? <Text style={styles.helperText}>{t('ui.gatheringForm.planningFor', { count: suggestedPartySize })}</Text> : null}
                <View style={styles.chipsWrap}>
                  {CAPACITY_OPTIONS.map((o) => ({ ...o, label: t(`ui.gatheringOptions.capacity.${o.key}`) })).map((option) => {
                    const selected = capacityOption === option.key;
                    return (
                      <TouchableOpacity
                        key={option.key}
                        style={[styles.chip, selected && styles.chipSelected]}
                        onPress={() => { Haptics.selectionAsync(); setCapacityOption(option.key); }}
                        activeOpacity={0.85}
                        accessibilityLabel={option.label}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{option.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                {capacityOption === '10+' && (
                  <View style={styles.stepperRow}>
                    <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      onPress={() => { Haptics.selectionAsync(); setCapacityCustom((n) => Math.max(10, n - 1)); }}
                      style={styles.stepperButton}
                      accessibilityLabel={t('ui.gatheringForm.decreaseA11y')}
                      accessibilityRole="button"
                    >
                      <Text style={styles.stepperButtonText}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.stepperValue}>{t('ui.common.count.people', { count: capacityCustom })}</Text>
                    <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      onPress={() => { Haptics.selectionAsync(); setCapacityCustom((n) => n + 1); }}
                      style={styles.stepperButton}
                      accessibilityLabel={t('ui.gatheringForm.increaseA11y')}
                      accessibilityRole="button"
                    >
                      <Text style={styles.stepperButtonText}>+</Text>
                    </TouchableOpacity>
                  </View>
                )}
                {capacityOption !== 'no_limit' && (
                  <Text style={styles.helperText}>{t('ui.gatheringForm.capacityHelp')}</Text>
                )}


                <TouchableOpacity
                  style={styles.womenOnlyToggle}
                  onPress={() => { Haptics.selectionAsync(); setWomenOnly(!womenOnly); }}
                  activeOpacity={0.85}
                  accessibilityLabel={womenOnly ? t('ui.gatheringForm.womenOnlyOnA11y') : t('ui.gatheringForm.womenOnlyOffA11y')}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: womenOnly }}
                >
                  <Text style={styles.womenOnlyToggleText}>{womenOnly ? '✓ ' : ''}{t('ui.gatheringForm.womenOnly')}</Text>
                </TouchableOpacity>

                {visibility === 'invite_only' && (
                  <>
                    <Text style={styles.label}>{t('ui.gatheringForm.mapVisibility')}</Text>
                    <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg }}>
                      <TouchableOpacity
                        style={[styles.publicToggle, showOnMap && styles.publicToggleActive]}
                        onPress={() => { Haptics.selectionAsync(); setShowOnMap(true); }}
                        activeOpacity={0.85}
                        accessibilityLabel={t('ui.gatheringForm.onMapA11y')}
                        accessibilityRole="button"
                        accessibilityState={{ selected: showOnMap }}
                      >
                        <Text style={[styles.publicToggleText, showOnMap && styles.publicToggleTextActive]}>{t('ui.gatheringForm.onMap')}</Text>
                        <Text style={[styles.publicToggleHint, showOnMap && styles.publicToggleHintActive]}>{t('ui.gatheringForm.onMapHint')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.publicToggle, !showOnMap && styles.publicToggleActive]}
                        onPress={() => { Haptics.selectionAsync(); setShowOnMap(false); }}
                        activeOpacity={0.85}
                        accessibilityLabel={t('ui.gatheringForm.offMapA11y')}
                        accessibilityRole="button"
                        accessibilityState={{ selected: !showOnMap }}
                      >
                        <Text style={[styles.publicToggleText, !showOnMap && styles.publicToggleTextActive]}>{t('ui.gatheringForm.offMap')}</Text>
                        <Text style={[styles.publicToggleHint, !showOnMap && styles.publicToggleHintActive]}>{t('ui.gatheringForm.offMapHint')}</Text>
                      </TouchableOpacity>
                    </View>
                  </>
                )}


            <Text style={[styles.label, { marginTop: spacing.lg }]}>{t('ui.gatheringForm.invitesNotif')}</Text>
            <TouchableOpacity
              style={styles.womenOnlyToggle}
              onPress={() => { Haptics.selectionAsync(); setAllowAttendeeInvites((v) => !v); }}
              activeOpacity={0.85}
              accessibilityLabel={allowAttendeeInvites ? t('ui.gatheringForm.guestsInviteOnA11y') : t('ui.gatheringForm.guestsInviteOffA11y')}
              accessibilityRole="switch"
              accessibilityState={{ checked: allowAttendeeInvites }}
            >
              <Text style={styles.womenOnlyToggleText}>{allowAttendeeInvites ? '✓ ' : ''}{t('ui.gatheringForm.guestsInvite')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.womenOnlyToggle}
              onPress={() => { Haptics.selectionAsync(); setHostNotifications((v) => !v); }}
              activeOpacity={0.85}
              accessibilityLabel={hostNotifications ? t('ui.gatheringForm.notifyOnA11y') : t('ui.gatheringForm.notifyOffA11y')}
              accessibilityRole="switch"
              accessibilityState={{ checked: hostNotifications }}
            >
              <Text style={styles.womenOnlyToggleText}>{hostNotifications ? '✓ ' : ''}{t('ui.gatheringForm.notify')}</Text>
            </TouchableOpacity>
          </>
        )}

        {stepKey === 'publish' && hostAsBusiness && (
          <Text style={styles.helperText} accessibilityRole="text">{t('ui.activity.hostedBy', { name: hostAsBusiness.name })}</Text>
        )}

        {stepKey === 'publish' && finalProblems.length > 0 && (
          <View style={styles.publishCheck} accessibilityLiveRegion="polite">
            <Text style={styles.publishCheckTitle}>{t('ui.gatheringForm.error.fixBeforePublishing')}</Text>
            {finalProblems.map((p) => (
              <View key={`${p.step}-${p.field}`} style={styles.publishCheckRow}>
                <Text style={styles.fieldError}>{t(ERROR_TEXT[p.code])}</Text>
                {STEP_DEFS.some((s) => s.key === p.step) && (
                  <TouchableOpacity onPress={() => goToStep(p.step)} accessibilityRole="button">
                    <Text style={styles.whenAdjustLink}>{t('ui.gatheringForm.error.goToStep', { step: STEP_DEFS.find((s) => s.key === p.step).label })}</Text>
                  </TouchableOpacity>
                )}
              </View>
            ))}
          </View>
        )}

        {stepKey === 'publish' && (
          <View style={styles.previewCard}>
            <View style={styles.previewHeaderRow}>
              <Text style={styles.previewIcon}>{selectedStyle ? selectedStyle.icon : '🎉'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.previewTitle}>{title || t('ui.gatheringForm.preview.untitled')}</Text>
                {interestTag ? <Text style={styles.previewMeta}>{carriedActivity && gatheringActivityAtPublish({ carried: carriedActivity, interestTag, title: title.trim(), description: description.trim() }) === carriedActivity ? quickOptionLabel({ label: carriedActivity }, language) : names.tag(interestTag)}{storedCuisine ? ` · ${cuisineName(storedCuisine, language)}` : ''}</Text> : null}
              </View>
              {reviewEditLink('what')}
            </View>
            {description ? (
              <View style={[styles.previewRow, { alignItems: 'flex-start' }]}>
                <Text style={[styles.previewDescription, { flex: 1 }]}>{description}</Text>
                {reviewEditLink('details')}
              </View>
            ) : null}
            <View style={styles.previewRow}>
              <Text style={styles.previewRowIcon}>🗓️</Text>
              <Text style={styles.previewRowText}>
                {/* Device test 2026-11-27 (item 10): no clock time is shown that the person never picked */}
                {timeNeeded ? `${displayWeekdayDate(scheduledAt, language)} · ${t('ui.gatheringForm.alert.pickTime')}` : displayDateTime(scheduledAt, language)}
                {recurrenceRule ? t(`ui.gatheringForm.preview.repeats.${recurrenceRule}`) : ''}
              </Text>
              {reviewEditLink('whenWhere')}
            </View>
            <View style={styles.previewRow}>
              <Text style={styles.previewRowIcon}>📍</Text>
              <Text style={styles.previewRowText}>{placeName ? placeName : customLocation ? t('ui.gatheringForm.preview.customLocation') : t('ui.gatheringForm.currentLocation')}</Text>
            </View>
            {placeName && googlePlaceId ? <GoogleMapsAttribution /> : null}
            <View style={styles.previewRow}>
              <Text style={styles.previewRowIcon}>{selectedVisibility?.icon}</Text>
              <Text style={styles.previewRowText}>
                {selectedVisibility ? t(`ui.gatheringVocab.visibility.${selectedVisibility.key}.label`) : null}{visibility === 'community' && selectedCommunity ? ` — ${selectedCommunity.name}` : ''}
                {visibility === 'invite_only' && !showOnMap ? t('ui.gatheringForm.preview.hiddenFromMap') : ''}
              </Text>
              {reviewEditLink('who')}
            </View>
            {womenOnly && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>♀️</Text>
                <Text style={styles.previewRowText}>{t('ui.gatheringForm.preview.womenOnly')}</Text>
              </View>
            )}
            {capacityValue != null && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>👥</Text>
                <Text style={styles.previewRowText}>{t('ui.gatheringForm.preview.upTo', { people: t('ui.common.count.people', { count: capacityValue }) })}</Text>
              </View>
            )}
            {selectedFriendIdList(inviteIds).length > 0 && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>🤝</Text>
                <Text style={styles.previewRowText}>{t('ui.gatheringForm.preview.invites', { friends: t('ui.common.count.friends', { count: selectedFriendIdList(inviteIds).length }) })}</Text>
              </View>
            )}
            {askLocalBusinesses && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>🍽️</Text>
                <Text style={styles.previewRowText}>{t('ui.gatheringForm.preview.business')}</Text>
              </View>
            )}
            {!showGroupInsights && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>🙈</Text>
                <Text style={styles.previewRowText}>{t('ui.gatheringForm.preview.insightsHidden')}</Text>
              </View>
            )}
            {priceLevel && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>💵</Text>
                <Text style={styles.previewRowText}>{priceText(t, PRICE_OPTIONS.find((o) => o.key === priceLevel))}</Text>
              </View>
            )}
            {partyType && (
              <View style={styles.previewRow}>
                <Text style={styles.previewRowIcon}>🙋</Text>
                <Text style={styles.previewRowText}>{t(PARTY_TYPE_OPTIONS.find((o) => o.key === partyType).labelKey)}</Text>
              </View>
            )}
          </View>
        )}

        <View style={styles.navRow}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={goBack}
            activeOpacity={0.85}
            accessibilityLabel={step === 0 ? t('ui.common.cancel') : t('ui.gatheringForm.back')}
            accessibilityRole="button"
          >
            <Text style={styles.backButtonText}>{step === 0 ? t('ui.common.cancel') : t('ui.gatheringForm.back')}</Text>
          </TouchableOpacity>
          {step < STEP_DEFS.length - 1 ? (
            <TouchableOpacity
              style={styles.nextButton}
              onPress={goNext}
              activeOpacity={0.85}
              accessibilityLabel={t('ui.common.next')}
              accessibilityRole="button"
            >
              <Text style={styles.nextButtonText}>{t('ui.common.next')}</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.nextButton, finalProblems.length > 0 && disabledButtonStyle(colors)]}
              onPress={submit}
              disabled={submitting || finalProblems.length > 0}
              activeOpacity={0.85}
              accessibilityLabel={submitting ? t('gatherings.posting') : t('gatherings.postButton')}
              accessibilityRole="button"
            >
              <Text style={styles.nextButtonText}>{submitting ? t('gatherings.posting') : t('gatherings.postButton')}</Text>
            </TouchableOpacity>
          )}
        </View>
        </View>
      </ScrollView>
      </TouchableWithoutFeedback>
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.xs },
  subheader: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.lg, lineHeight: 18 },
  progressRow: { flexDirection: 'row', marginBottom: spacing.xl },
  progressStep: { flex: 1, alignItems: 'center' },
  progressDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.border, marginBottom: 6 },
  progressDotActive: { backgroundColor: colors.primary },
  progressLabel: { fontSize: 12, color: colors.textTertiary, fontWeight: '600' },
  progressLabelActive: { color: colors.primaryText },
  label: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs, marginTop: spacing.md },
  subLabel: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs, marginTop: spacing.sm, fontSize: 12 },
  input: { backgroundColor: colors.surface, color: colors.textPrimary, borderRadius: radius.md, padding: spacing.md, fontSize: 15, borderWidth: 1, borderColor: colors.border },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipPhoto: { width: 18, height: 18, borderRadius: 9 },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  chipTextSelected: { color: '#fff' },
  helperText: { color: colors.textTertiary, fontSize: 12, marginTop: spacing.xs },
  fieldError: { color: colors.danger, fontSize: 13, marginTop: spacing.xs, marginBottom: spacing.xs },
  publishCheck: { borderWidth: 1, borderColor: colors.danger, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md },
  publishCheckTitle: { ...typography.caption, color: colors.textPrimary, fontWeight: '700' },
  publishCheckRow: { marginTop: spacing.xs },
  navRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  backButton: { ...PRIMARY_BUTTON, paddingHorizontal: spacing.lg,
    borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center',
  },
  backButtonText: { color: colors.textSecondary, fontWeight: '700', fontSize: 15 },
  nextButton: { ...PRIMARY_BUTTON, flex: 1, backgroundColor: colors.primary, alignItems: 'center', ...shadow.button },
  nextButtonText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  publicToggle: {
    flex: 1, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  publicToggleActive: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  publicToggleText: { color: colors.textPrimary, fontWeight: '700', fontSize: 14, marginBottom: 2 },
  publicToggleTextActive: { color: colors.primaryText },
  publicToggleHint: { color: colors.textTertiary, fontSize: 12 },
  publicToggleHintActive: { color: colors.primaryText, opacity: 0.8 },
  womenOnlyToggle: {
    flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginBottom: spacing.lg,
  },
  womenOnlyToggleText: { color: colors.textPrimary, fontWeight: '600', fontSize: 14 },
  optionCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm,
  },
  optionCardActive: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  optionCardIcon: { fontSize: 24, marginRight: spacing.md },
  optionCardTitle: { color: colors.textPrimary, fontWeight: '700', fontSize: 15 },
  optionCardTitleActive: { color: colors.primaryText },
  optionCardHint: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  communityRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.xs,
  },
  communityRowText: { color: colors.textPrimary, fontWeight: '600', fontSize: 14 },
  checkmark: { color: colors.primaryText, fontWeight: '800', fontSize: 16 },
  presetButton: {
    width: '48%', flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md,
  },
  presetButtonActive: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  presetIcon: { fontSize: 18, marginRight: spacing.xs },
  presetLabel: { color: colors.textPrimary, fontWeight: '700', fontSize: 14 },
  presetLabelActive: { color: colors.primaryText },
  whenResultRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md,
    backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md,
  },
  whenResultText: { color: colors.textPrimary, fontSize: 14, fontWeight: '600' },
  whenAdjustLink: { color: colors.primaryText, fontSize: 13, fontWeight: '600' },
  placeRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.xs,
  },
  placeRowTitle: { color: colors.textPrimary, fontWeight: '600', fontSize: 14 },
  placeRowSub: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  mapPinLink: { color: colors.primaryText, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  moreOptionsToggle: { marginTop: spacing.md, marginBottom: spacing.xs },
  moreOptionsToggleText: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  stepperButton: {
    width: 36, height: 36, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  stepperButtonText: { color: colors.textPrimary, fontSize: 20, fontWeight: '700' },
  stepperValue: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
  previewCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1,
    borderColor: colors.border, padding: spacing.md, ...shadow.card,
  },
  previewHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md },
  previewIcon: { fontSize: 32, marginRight: spacing.md },
  previewTitle: { ...typography.headline, color: colors.textPrimary },
  previewMeta: { ...typography.caption, color: colors.textTertiary, marginTop: 2 },
  previewDescription: { color: colors.textSecondary, fontSize: 14, marginBottom: spacing.md, lineHeight: 20 },
  previewRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  previewRowIcon: { fontSize: 16, marginRight: spacing.sm, width: 22 },
  previewRowText: { color: colors.textPrimary, fontSize: 13, flex: 1 },
});
