import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { searchBusinessTypes } from '../utils/businessTypeSearch';
import { presentRecoverableError } from '../utils/recoverableError';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, ScrollView, Alert, Keyboard, TouchableWithoutFeedback, ActivityIndicator } from 'react-native';
import KeyboardSafeView from '../components/KeyboardSafeView';
import FieldError from '../components/FieldError';
import useFormErrors from '../hooks/useFormErrors';
import * as Location from 'expo-location';
import { randomUUID } from 'expo-crypto';
import { supabase } from '../services/supabase';
import { getMyBusinessPartnerRequest, resubmitBusinessPartnerRequest } from '../services/businessPartnerApply';
import { APPLICATION_STATUS_COPY, applicationView, showsReviewerNote, resendFormFrom } from '../utils/businessApplicationState';
import { NLoader, showSuccessToast } from '../motion';
import LoadErrorState from '../components/LoadErrorState';
import { checkTextModeration, textCheckUnavailable } from '../services/textModeration';
import { searchPlacesByTextResult } from '../services/places';
import { SIGNUP_DETAILS_SOURCE } from '../utils/locationProvenance';
import GoogleMapsAttribution from '../components/GoogleMapsAttribution';
import { logBusinessAcquisitionEvent } from '../services/businessAcquisitionEvents';
import { classifyBusinessDescription } from '../services/businessOnboardingAssistant';
import { suggestBusinessCategory } from '../services/businessCategorySuggestion';
import { activityChoices, toggleActivity } from '../constants/activityLayer';
import { BUSINESS_ATTRIBUTE_OPTIONS, businessAttributeLabel, CUISINE_OPTIONS, cuisineLabel, OCCASION_OPTIONS, occasionLabel } from '../constants/businessAttributes';
import { CATEGORY_GROUPS, subcategoryOptionsFor, businessTagOptions, toggleSecondaryCategory, MAX_SECONDARY_CATEGORIES } from '../constants/gatheringCategories';
import { useTheme } from '../context/ThemeContext';
import CategorySearchField from '../components/CategorySearchField';
import { LOCATION_MODES, isServiceArea, signupLocationProblem, signupLocationFields } from '../utils/businessLocationMode';
import { filterCategoryOptions, noCategoryMatch } from '../utils/categorySearch';
import { spacing, radius, typography } from '../theme';
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';
import useSubmitLock from '../hooks/useSubmitLock';

// 2026-09-06: expanded from a hand-typed 6-value list to the same 15 (then,
// same day, 19) major categories as CATEGORY_GROUPS (gatheringCategories.js)
// and PLACE_CATEGORIES (placeCategories.js) -- derived directly from
// CATEGORY_GROUPS so all three can never drift out of sync again, plus the
// one value with no equivalent there ('other'). Keys must stay in sync
// with the CHECK constraint in supabase/migrations/20260922_business_
// category_taxonomy_expansion.sql and 20260923_business_category_
// taxonomy_v2_new_majors.sql.
export const BUSINESS_CATEGORIES = [
  ...CATEGORY_GROUPS.map((g) => ({ key: g.key, label: `${g.icon} ${g.label}` })),
  { key: 'other', label: '✨ Other' },
];

export const FEATURE_OPTIONS = [
  { key: 'offers', label: 'Create offers & perks for customers' },
  { key: 'host_gatherings', label: 'Host gatherings at my business' },
  { key: 'sponsor_community', label: 'Sponsor a community' },
  { key: 'get_listed', label: 'Just get listed & discovered' },
];

// Best-effort, never blocks or prompts — a business owner searching for their own
// business shouldn't have to grant location access first. Only used if permission
// was already granted some other time; otherwise the search just runs unbiased.
async function getOptionalLocationBias() {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const pos = await Location.getLastKnownPositionAsync();
    if (!pos) return null;
    return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
  } catch {
    return null;
  }
}

export default function BusinessPartnerApplyScreen({ navigation, route }) {
  const { colors, shadow } = useTheme();
  const { t } = useLanguage();
  const styles = getStyles(colors, shadow);
  const form = useFormErrors();

  // Business Partner acquisition experience, Milestone 2 (see CLAUDE.md's locked
  // Decision 2): a real "Find your business" step ahead of the form, using the
  // app's existing live Google Places integration to reduce typing — never framed
  // as "claiming a pre-existing Nearby listing," since no such listing exists.
  const [step, setStep] = useState('search'); // 'search' | 'confirm' | 'form'
  // Real crash fix (Aug 23 2026, TestFlight build 73, see CLAUDE.md): Hermes
  // has no global `crypto` object -- expo-crypto's randomUUID() is the same
  // synchronous, real-UUID-v4 call, just Hermes-safe.
  const [sessionId] = useState(() => randomUUID());
  const searchStartedLogged = useRef(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [selectedPlace, setSelectedPlace] = useState(null);
  // Owner decisions 2026-10-22 (final, "Google as reference only" + Option B): the Google result the business picked is shown
  // as a reference card above the form (with "Google Maps"); NOTHING from it is copied into a stored field. The business
  // types its own name and address (the category is a one-tap suggestion it may take), and places its own pin on the map
  // (SelectGatheringLocation, returnTo here: the map opens on the Google result, no pin until the business taps). Only
  // Google's place ID is kept, as a reference.
  const [googleReference, setGoogleReference] = useState(null); // { placeId, name, address, point, category } as Google gave them
  const [locationSource, setLocationSource] = useState(null);
  const [searchUnavailable, setSearchUnavailable] = useState(false);

  const [businessName, setBusinessName] = useState('');
  const [description, setDescription] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [category, setCategory] = useState(null);
  // "Can't find your category?" -- own words; never blocks signup (category may stay empty).
  const [unlistedText, setUnlistedText] = useState('');
  const [typeQuery, setTypeQuery] = useState('');
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const [categorySuggestion, setCategorySuggestion] = useState(null);
  // Intent engine vision, layer 2 (subcategory) first increment
  // (2026-09-06): the business's own real, finer self-classification --
  // reuses gatheringCategories.js's existing leaf-tag vocabulary per
  // major, no new taxonomy. Manual pick only this pass -- neither
  // classifyBusinessDescription() nor Google Places' own category guess
  // below suggests it yet, a disclosed, deliberate scope boundary.
  const [subcategory, setSubcategory] = useState(null);
  // Intent engine vision, multi-classification businesses (resumed
  // 2026-09-10): a secondary, cross-major self-classification array --
  // distinct from subcategory (one leaf tag under the primary major).
  // Manual pick only this pass, same disclosed scope boundary subcategory
  // itself started with -- no AI suggestion for this field yet.
  const [categories, setCategories] = useState([]);
  const [categoryQuery, setCategoryQuery] = useState(''); // search inside "Also Classify As" only (utils/categorySearch.js)
  const [categoryListOpen, setCategoryListOpen] = useState(false); // collapsed by default (owner, 2026-11-23)
  const [website, setWebsite] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  // Business Partner acquisition experience, Milestone 7 (see CLAUDE.md): the real
  // coordinates Google Places already returns for a confirmed search result -- previously
  // captured nowhere, so every business approved through this flow landed invisible to the
  // map layer and the whole Business Fulfillment marketplace until the owner manually
  // re-entered their own address a second time post-approval. Null for the manual-entry
  // path (no Places result to source a real coordinate from).
  const [latitude, setLatitude] = useState(null);
  const [longitude, setLongitude] = useState(null);
  // Owner, 2026-11-15: where the business is, asked here (no extra screen). Storefront = address + its own pin, both required;
  // "We go to customers" = only roughly where it's based (rounded, never an address: utils/businessLocationMode.js).
  const [locationMode, setLocationMode] = useState(null);
  const [requestedFeatures, setRequestedFeatures] = useState([]);
  const [submitting, setSubmitting] = useState(false);

  // "Intelligent demand inbox" Phase 3 (CLAUDE.md, Sep 3 2026) -- real
  // fields for the AI onboarding fast-path (and their own manual pickers,
  // which never existed on this screen before this pass) to fill in.
  // aiSummary holds the last real classification result, purely to drive
  // the "We understood your business" confirmation banner's own text --
  // the actual editable state is these three below, same fields the
  // pickers themselves read/write.
  const [attributes, setAttributes] = useState([]);
  const [cuisine, setCuisine] = useState(null);
  const [priorityOccasions, setPriorityOccasions] = useState([]);
  const [classifying, setClassifying] = useState(false);
  const [aiSummary, setAiSummary] = useState(null);

  // One application, one screen (screen-reduction audit 2026-10-24): the latest application decides what this screen shows
  // (utils/businessApplicationState.js). No application = the Apply flow below; a declined one offers a new application in place;
  // "needs info" = this same form, prefilled, resent onto the same row.
  const [request, setRequest] = useState(null);
  const [applicationLoading, setApplicationLoading] = useState(true);
  const [applicationLoadError, setApplicationLoadError] = useState(false);
  const [startingNew, setStartingNew] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);
  const view = applicationView(request, { startingNew });
  const resending = view === 'needs_info';

  const loadApplication = useCallback(async () => {
    setApplicationLoading(true);
    try {
      const data = await getMyBusinessPartnerRequest();
      setRequest(data);
      setApplicationLoadError(false);
      if (data?.status === 'needs_info') {
        const f = resendFormFrom(data);
        setBusinessName(f.businessName);
        setDescription(f.description);
        setContactInfo(f.contactInfo);
        setCategory(f.category);
        setWebsite(f.website);
        setPhone(f.phone);
        setAddress(f.address);
        setRequestedFeatures(f.requestedFeatures);
        setStep('form');
      }
    } catch (e) {
      setApplicationLoadError(true);
    } finally {
      setApplicationLoading(false);
    }
  }, []);

  // Loaded once (and after a resend), never on focus: coming back from the map pin must not reset the form.
  useEffect(() => { loadApplication(); }, [loadApplication]);

  const applyStartedLogged = useRef(false);
  useEffect(() => {
    if (applicationLoading || view !== 'apply' || applyStartedLogged.current) return;
    applyStartedLogged.current = true;
    logBusinessAcquisitionEvent(sessionId, 'apply_started');
  }, [applicationLoading, view, sessionId]);

  // The header names what the screen is showing: the application itself, or the way to make one.
  useEffect(() => {
    if (applicationLoading) return;
    navigation.setOptions?.({ title: view === 'apply' ? 'Get Your Business on Nearby' : 'My Application' });
  }, [applicationLoading, view, navigation]);

  function startNewApplication() {
    setStartingNew(true);
    setStep('search');
  }

  async function handleResubmit() {
    if (!businessName.trim()) {
      form.show('name', "Tell us your business's name.");
      return;
    }
    const nameCheck = await checkTextModeration(businessName);
    if (textCheckUnavailable(Alert, t, nameCheck)) return;
    if (!nameCheck.safe) {
      form.show('name', 'This name isn’t allowed. Please revise it and try again.');
      return;
    }
    setResubmitting(true);
    try {
      await resubmitBusinessPartnerRequest(request.id, {
        businessName: businessName.trim(),
        businessDescription: description.trim(),
        contactInfo: contactInfo.trim(),
        category,
        website: website.trim(),
        phone: phone.trim(),
        address: address.trim(),
        requestedFeatures,
      });
      showSuccessToast('Sent', "We'll take another look and let you know.");
      await loadApplication();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleResubmit() });
    } finally {
      setResubmitting(false);
    }
  }

  function toggleFeature(key) {
    setRequestedFeatures((prev) =>
      prev.includes(key) ? prev.filter((f) => f !== key) : [...prev, key]
    );
  }

  function toggleAttribute(key) {
    setAttributes((prev) => (prev.includes(key) ? prev.filter((a) => a !== key) : [...prev, key]));
  }

  function toggleOccasion(key) {
    setPriorityOccasions((prev) => (prev.includes(key) ? prev.filter((o) => o !== key) : [...prev, key]));
  }

  function toggleCategory(key) {
    setCategories((prev) => toggleSecondaryCategory(prev, key)); // item 186: at most 5
  }

  // "Intelligent demand inbox" Phase 3: the real, optional AI fast-path --
  // takes whatever the owner has already typed in "Tell us about your
  // business" and returns a best-effort category/attributes/cuisine/
  // priorityOccasions extraction. Matches this app's already-locked "AI
  // suggests, never silently commits" convention exactly: the result only
  // ever pre-fills the same editable state the manual pickers below
  // already read/write, and nothing is submitted until the owner
  // themselves taps Submit Application.
  async function runBusinessOnboardingAssistant() {
    if (!description.trim()) {
      form.show('description', 'Add a short description here, then try again.');
      return;
    }
    setClassifying(true);
    try {
      const result = await classifyBusinessDescription(description);
      if (result.category) {
        setCategory(result.category);
        // The server already only ever returns a subcategory that
        // genuinely belongs to this same result's own category, so it's
        // safe to set together here rather than clearing it.
        setSubcategory(result.subcategory ?? null);
      }
      setAttributes(result.attributes ?? []);
      if (result.cuisine) setCuisine(result.cuisine);
      setPriorityOccasions(result.priorityOccasions ?? []);
      // Intent engine vision, multi-classification businesses -- AI-
      // suggestion follow-up (2026-09-10): same "AI suggests, never
      // silently commits" shape as every other field here -- this only
      // pre-fills the same editable chip picker the manual "Also Classify
      // As" section below already reads/writes, nothing is submitted
      // until Submit Application.
      setCategories(result.categories ?? []);
      setAiSummary(result);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => runBusinessOnboardingAssistant() });
    }
    setClassifying(false);
  }

  async function runSearch() {
    if (!searchQuery.trim()) return;
    if (!searchStartedLogged.current) {
      searchStartedLogged.current = true;
      logBusinessAcquisitionEvent(sessionId, 'search_started');
    }
    setSearching(true);
    setSearchedOnce(true);
    try {
      const bias = await getOptionalLocationBias();
      const { places: results, unavailable } = await searchPlacesByTextResult(searchQuery, bias?.latitude, bias?.longitude);
      setSearchResults(results);
      setSearchUnavailable(unavailable);
    } catch (e) {
      console.log('runSearch failed', e.message);
      setSearchResults([]);
      setSearchUnavailable(true);
    }
    setSearching(false);
  }

  function confirmPlace(place) {
    setSelectedPlace(place);
    logBusinessAcquisitionEvent(sessionId, 'business_found');
    // A reference only: no field is filled from it (the business types its own), no point is stored from it.
    setLatitude(null);
    setLongitude(null);
    setLocationSource(null);
    const point = typeof place.latitude === 'number' && typeof place.longitude === 'number' ? { latitude: place.latitude, longitude: place.longitude } : null;
    setGoogleReference({ placeId: place.placeId ?? null, name: place.name ?? null, address: place.address ?? null, point, category: place.category ?? null });
    setStep('form');
  }

  // The pin the business confirmed on the map comes back here with its provenance (utils/locationProvenance.js).
  useEffect(() => {
    const p = route?.params;
    if (typeof p?.selectedLat === 'number' && typeof p?.selectedLng === 'number') {
      setLatitude(p.selectedLat);
      setLongitude(p.selectedLng);
      setLocationSource(p.selectedLocationSource ?? 'host_pin');
    }
  }, [route?.params?.selectedLat, route?.params?.selectedLng, route?.params?.selectedLocationSource]);

  // Its own pin if it placed one; else the map opens on the Google result (centre only, no pin), else looks up its typed address.
  function openLocationPin() {
    const own = latitude != null && longitude != null ? { latitude, longitude } : null;
    const ref = !own && googleReference?.point ? googleReference : null;
    navigation.navigate('SelectGatheringLocation', {
      returnTo: 'BusinessPartnerApply',
      initialLat: own?.latitude ?? ref?.point.latitude,
      initialLng: own?.longitude ?? ref?.point.longitude,
      ...(ref ? { googlePlaceId: ref.placeId, googlePlaceName: ref.name } : {}),
      ...(!own && !ref && address.trim() ? { searchText: address.trim() } : {}),
    });
  }

  function startManualEntry() {
    setSelectedPlace(null);
    setGoogleReference(null);
    setStep('form');
  }

  useEffect(() => {
    if (category || unlistedText.trim().length < 3) {
      setCategorySuggestion(null);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const guess = await suggestBusinessCategory(unlistedText);
      if (!cancelled) setCategorySuggestion(guess);
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [unlistedText, category]);

  // B3: synchronous lock before any await; a second tap while this runs does nothing.
  const submitLock = useSubmitLock();
  async function submit() {
    if (!submitLock.tryAcquire()) return undefined;
    try { return await submitUnlocked(); } finally { submitLock.release(); }
  }
  async function submitUnlocked() {
    if (!businessName.trim()) {
      form.show('name', "Tell us your business's name.");
      return;
    }

    const nameCheck = await checkTextModeration(businessName);
    if (textCheckUnavailable(Alert, t, nameCheck)) return;
    if (!nameCheck.safe) {
      form.show('name', 'This name isn’t allowed. Please revise it and try again.');
      return;
    }
    const locationProblem = signupLocationProblem({ mode: locationMode, address, latitude, longitude });
    if (locationProblem) {
      const LOCATION_PROBLEM_COPY = {
        choose_mode: ['Where is your business?', 'Tell us whether customers come to you or you go to them, so nearby requests can reach you.'],
        address_required: ['Address required', "Tell us your business's address."],
        pin_required: ['Place your business on the map', 'Tap your door on the map so nearby requests reach the right place.'],
        area_required: ['Mark your area', "Mark roughly where you're based so nearby requests can reach you."],
      };
      return Alert.alert(...LOCATION_PROBLEM_COPY[locationProblem]);
    }
    if (!category && unlistedText.trim()) {
      const textCheck = await checkTextModeration(unlistedText);
      if (textCheckUnavailable(Alert, t, textCheck)) return;
      if (!textCheck.safe) {
        return Alert.alert('Description not allowed', 'Please revise and try again.');
      }
    }

    setSubmitting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const myId = sessionData?.session?.user?.id;

      const { error } = await supabase.from('business_partner_requests').insert({
        requester_id: myId,
        business_name: businessName.trim(),
        business_description: description.trim() || null,
        contact_info: contactInfo.trim() || null,
        category,
        subcategory,
        unlisted_category_text: !category && unlistedText.trim() ? unlistedText.trim() : null,
        categories,
        website: website.trim() || null,
        phone: phone.trim() || null,
        // One rule for what is stored: a service-area application sends no address and a rounded point.
        ...signupLocationFields({ mode: locationMode, address, latitude, longitude, locationSource, googlePlaceId: googleReference?.placeId ?? null }),
        details_source: SIGNUP_DETAILS_SOURCE,
        requested_features: requestedFeatures.length ? requestedFeatures : null,
        attributes,
        cuisine,
        priority_occasions: priorityOccasions,
      });

      if (error) {
        if (error.code === '23505') {
          throw new Error("You already have a pending application — we'll follow up on that one soon.");
        }
        throw error;
      }

      logBusinessAcquisitionEvent(sessionId, 'apply_submitted');
      Alert.alert(
        'Application Submitted',
        "Once submitted, your business is reviewed before going live — we'll let you know as soon as it's approved.",
        [{ text: 'OK', onPress: () => navigation.goBack() }]
      );
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => submit() });
    }
    setSubmitting(false);
  }

  if (applicationLoading && !request && !applicationLoadError) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.centered}>
          <NLoader fullScreen={false} />
          <Text style={{ marginTop: spacing.sm, color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>Loading your application...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (applicationLoadError) {
    return (
      <SafeAreaView style={styles.container}>
        <LoadErrorState message="Couldn't load your application status." onRetry={loadApplication} />
      </SafeAreaView>
    );
  }

  const statusCopy = view === 'apply' ? null : APPLICATION_STATUS_COPY[view];
  const statusHeader = statusCopy ? (
    <>
      <View style={styles.statusCard} accessible accessibilityLabel={`${statusCopy.title}. ${statusCopy.body}`}>
        <Text style={styles.statusIcon}>{statusCopy.icon}</Text>
        <Text style={styles.statusTitle} accessibilityRole="header">{statusCopy.title}</Text>
        <Text style={styles.statusBody}>{statusCopy.body}</Text>
      </View>
      {showsReviewerNote(view, request) ? (
        <View style={styles.notesCard}>
          <Text style={styles.notesLabel}>Note from our team</Text>
          <Text style={styles.notesText}>{request.admin_notes}</Text>
        </View>
      ) : null}
    </>
  ) : null;

  if (view === 'pending' || view === 'approved' || view === 'denied') {
    const categoryLabel = BUSINESS_CATEGORIES.find((c) => c.key === request.category)?.label;
    const featureLabels = (request.requested_features || [])
      .map((key) => FEATURE_OPTIONS.find((f) => f.key === key)?.label)
      .filter(Boolean);
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
          {statusHeader}
          <View style={styles.detailsCard}>
            <Text style={styles.detailsHeader} accessibilityRole="header">Your Application</Text>
            <DetailRow label="Business Name" value={request.business_name} styles={styles} />
            {categoryLabel ? <DetailRow label="Category" value={categoryLabel} styles={styles} /> : null}
            {request.subcategory ? <DetailRow label="Subcategory" value={request.subcategory} styles={styles} /> : null}
            {request.business_description ? <DetailRow label="Description" value={request.business_description} styles={styles} /> : null}
            {request.website ? <DetailRow label="Website" value={request.website} styles={styles} /> : null}
            {request.phone ? <DetailRow label="Phone" value={request.phone} styles={styles} /> : null}
            {request.address ? <DetailRow label="Address" value={request.address} styles={styles} /> : null}
            {request.attributes?.length ? (
              <DetailRow label="Great For" value={request.attributes.map((a) => businessAttributeLabel(a)).join(', ')} styles={styles} />
            ) : null}
            {request.cuisine ? <DetailRow label="Cuisine" value={cuisineLabel(request.cuisine)} styles={styles} /> : null}
            {request.priority_occasions?.length ? (
              <DetailRow label="Occasions You Want More Of" value={request.priority_occasions.map((o) => occasionLabel(o)).join(', ')} styles={styles} />
            ) : null}
            {featureLabels.length ? <DetailRow label="Interested In" value={featureLabels.join(', ')} styles={styles} /> : null}
          </View>
          {view === 'denied' && (
            <TouchableOpacity style={styles.button} onPress={startNewApplication} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel="Submit a new application">
              <Text style={styles.buttonText}>Submit a New Application</Text>
            </TouchableOpacity>
          )}
          {view === 'approved' && (
            <TouchableOpacity style={styles.button} onPress={() => navigation.navigate('BusinessDashboard')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel="Go to your business dashboard">
              <Text style={styles.buttonText}>Go to Business Dashboard</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  // The Browse-all category list; a resend shows it directly (resubmit saves the category alone, never a subcategory).
  const categoryChips = (
    <View style={styles.chipRow}>
      {BUSINESS_CATEGORIES.map((c) => (
        <TouchableOpacity
          key={c.key}
          style={[styles.chip, category === c.key && styles.chipActive]}
          onPress={() => {
            setCategory(c.key);
            setSubcategory(null);
            setUnlistedText('');
          }}
          accessibilityRole="button"
          accessibilityLabel={c.label}
          accessibilityState={{ selected: category === c.key }}
        >
          <Text style={[styles.chipText, category === c.key && styles.chipTextActive]}>{c.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  if (step === 'search' && !resending) {
    return (
      <SafeAreaView style={styles.container}>
        <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
          <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
            <Text style={styles.header}>Get Your Business on Nearby</Text>
            <Text style={styles.subheader}>
              Businesses can host gatherings and communities, create offers for real customers who
              opt in, and build genuine relationships — not just run ads.{'\n\n'}Get started in
              about 30 seconds.
            </Text>

            <Text style={styles.label}>Find your business</Text>
            <View style={styles.searchRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Search by business name"
                placeholderTextColor={colors.textTertiary}
                value={searchQuery}
                onChangeText={setSearchQuery}
                onSubmitEditing={runSearch}
                returnKeyType="search"
                accessibilityLabel="Search for your business"
              />
              <TouchableOpacity
                style={[styles.searchButton, (searching || !searchQuery.trim()) && disabledButtonStyle(colors)]}
                onPress={runSearch}
                disabled={searching || !searchQuery.trim()}
                accessibilityRole="button"
                accessibilityLabel="Search"
              >
                {searching ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.searchButtonText}>Search</Text>}
              </TouchableOpacity>
            </View>

            {searchResults.map((place) => (
              <TouchableOpacity
                key={place.placeId}
                style={styles.resultRow}
                onPress={() => confirmPlace(place)}
                accessibilityRole="button"
                accessibilityLabel={`Is this your business: ${place.name}`}
              >
                <Text style={styles.resultName}>{place.name}</Text>
                {place.address ? <Text style={styles.resultAddress}>{place.address}</Text> : null}
              </TouchableOpacity>
            ))}
            {searchResults.length > 0 && <GoogleMapsAttribution />}

            {searchedOnce && !searching && searchResults.length === 0 ? (
              // Budget used up / Google refusing is not "no matches".
              searchUnavailable
                ? <Text style={styles.resultAddress}>Business search isn't available right now. You can enter your details yourself below.</Text>
                : <EmptyCopy id="business_apply_search" />
            ) : null}

            <TouchableOpacity onPress={startManualEntry} style={styles.manualLink} accessibilityRole="button">
              <Text style={styles.manualLinkText}>Can't find your business? Enter it manually →</Text>
            </TouchableOpacity>
          </ScrollView>
        </TouchableWithoutFeedback>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardSafeView>
      <TouchableWithoutFeedback onPress={Keyboard.dismiss} accessible={false}>
        <ScrollView ref={form.scrollRef} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
          <View ref={form.contentRef}>
          {resending ? statusHeader : (
            <TouchableOpacity onPress={() => setStep('search')} accessibilityRole="button">
              <Text style={styles.backLink}>← Back to search</Text>
            </TouchableOpacity>
          )}

          {resending ? null : googleReference ? (
            <View style={styles.confirmBanner} accessible accessibilityLabel={`From Google Maps, for reference: ${googleReference.name ?? ''}${googleReference.address ? `, ${googleReference.address}` : ''}`}>
              <Text style={styles.confirmTitle}>{googleReference.name}</Text>
              {googleReference.address ? <Text style={styles.confirmSubtitle}>{googleReference.address}</Text> : null}
              <GoogleMapsAttribution />
              <Text style={styles.confirmSubtitle}>For reference. Enter your business's details below as you want customers to see them.</Text>
            </View>
          ) : (
            <Text style={styles.header}>Complete your profile</Text>
          )}

          <View ref={form.anchor('name')} />
          <Text style={styles.label}>Business Name</Text>
          <TextInput
            ref={form.input('name')}
            style={styles.input}
            placeholder="Coastal Coffee"
            placeholderTextColor={colors.textTertiary}
            value={businessName}
            onChangeText={(v) => { setBusinessName(v); form.clear('name'); }}
            accessibilityLabel="Business name"
          />
          <FieldError message={form.errorFor('name')} />

          <View ref={form.anchor('description')} />
          <Text style={styles.label}>Tell us about your business</Text>
          <TextInput
            ref={form.input('description')}
            style={[styles.input, { height: 90, textAlignVertical: 'top' }]}
            placeholder="What do you do, and what kind of community would you want to build?"
            placeholderTextColor={colors.textTertiary}
            value={description}
            onChangeText={(v) => { setDescription(v); form.clear('description'); }}
            multiline
            accessibilityLabel="Business description, optional"
          />
          <FieldError message={form.errorFor('description')} />

          {!resending && (<>
          <TouchableOpacity
            style={[styles.aiButton, (classifying || !description.trim()) && { opacity: 0.5 }]}
            onPress={runBusinessOnboardingAssistant}
            disabled={classifying || !description.trim()}
            accessibilityRole="button"
            accessibilityLabel="Let AI help fill this in"
          >
            {classifying ? (
              <ActivityIndicator color={colors.primaryText} />
            ) : (
              <Text style={styles.aiButtonText}>✨ Let AI help fill this in</Text>
            )}
          </TouchableOpacity>

          {aiSummary ? (
            <View style={styles.confirmBanner}>
              <Text style={styles.confirmTitle}>We understood your business:</Text>
              <Text style={styles.confirmSubtitle}>
                {[
                  aiSummary.category ? BUSINESS_CATEGORIES.find((c) => c.key === aiSummary.category)?.label : null,
                  aiSummary.attributes?.length ? aiSummary.attributes.map((a) => businessAttributeLabel(a)).join(', ') : null,
                  aiSummary.cuisine ? cuisineLabel(aiSummary.cuisine) : null,
                  aiSummary.priorityOccasions?.length ? aiSummary.priorityOccasions.map((o) => occasionLabel(o)).join(', ') : null,
                  aiSummary.categories?.length ? `Also: ${aiSummary.categories.join(', ')}` : null,
                ].filter(Boolean).join(' · ') || "Nothing specific stood out — feel free to fill in the fields below yourself."}
              </Text>
              <Text style={styles.confirmSubtitle}>Edit anything below before submitting.</Text>
            </View>
          ) : null}
          </>)}

          <Text style={styles.label}>Contact Info</Text>
          <TextInput
            style={styles.input}
            placeholder="Email or phone number"
            placeholderTextColor={colors.textTertiary}
            value={contactInfo}
            onChangeText={setContactInfo}
            accessibilityLabel="Contact info, optional"
          />

          <Text style={styles.label}>What type of business are you?</Text>
          {resending ? categoryChips : category ? (
            <View style={styles.chipRow}>
              <TouchableOpacity
                style={[styles.chip, styles.chipActive]}
                onPress={() => { setCategory(null); setSubcategory(null); setTypeQuery(''); }}
                accessibilityRole="button"
                accessibilityLabel="Change business type"
              >
                <Text style={styles.chipTextActive}>
                  {BUSINESS_CATEGORIES.find((c) => c.key === category)?.label ?? category}{subcategory ? ` \u2192 ${subcategory}` : ''}  \u2715
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder="Search, e.g. coffee, gym, salon, plumber"
                placeholderTextColor={colors.textTertiary}
                value={typeQuery}
                onChangeText={(t) => { setTypeQuery(t); setUnlistedText(t); }}
                maxLength={200}
                accessibilityLabel="Search for your type of business"
              />
              {searchBusinessTypes(typeQuery).map((r) => (
                <TouchableOpacity
                  key={`${r.category}|${r.subcategory}`}
                  style={[styles.chip, { alignSelf: 'flex-start', marginBottom: 6 }]}
                  onPress={() => { setCategory(r.category); setSubcategory(r.subcategory); setUnlistedText(''); setTypeQuery(''); }}
                  accessibilityRole="button"
                  accessibilityLabel={r.pathLabel}
                >
                  <Text style={styles.chipText}>{r.pathLabel}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity onPress={() => setShowAllCategories(!showAllCategories)} accessibilityRole="button" accessibilityLabel="Browse all categories">
                <Text style={styles.chipText}>{showAllCategories ? 'Hide categories' : 'Browse all categories'}</Text>
              </TouchableOpacity>
              {showAllCategories ? categoryChips : null}
              {typeQuery.trim().length >= 3 && searchBusinessTypes(typeQuery).length === 0 ? (
                <Text style={styles.chipText}>No match in our list. That's fine: we'll keep what you typed and the team will place it.</Text>
              ) : null}
              {googleReference?.category && BUSINESS_CATEGORIES.some((c) => c.key === googleReference.category) ? (
                <TouchableOpacity
                  style={[styles.chip, { alignSelf: 'flex-start', marginBottom: 6 }]}
                  onPress={() => { setCategory(googleReference.category); setSubcategory(null); setUnlistedText(''); setTypeQuery(''); }}
                  accessibilityRole="button"
                  accessibilityLabel="Use the suggested category"
                >
                  <Text style={styles.chipText}>
                    Suggested: {BUSINESS_CATEGORIES.find((c) => c.key === googleReference.category)?.label} · tap to use
                  </Text>
                </TouchableOpacity>
              ) : null}
              {categorySuggestion ? (
                <TouchableOpacity
                  style={[styles.chip, styles.chipActive]}
                  onPress={() => {
                    setCategory(categorySuggestion.category);
                    setSubcategory(categorySuggestion.subcategory);
                    setUnlistedText('');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Use the suggested category"
                >
                  <Text style={styles.chipTextActive}>
                    Suggested: {BUSINESS_CATEGORIES.find((c) => c.key === categorySuggestion.category)?.label ?? categorySuggestion.category} · tap to use
                  </Text>
                </TouchableOpacity>
              ) : null}
            </>
          )}

          {!resending && (<>
          {subcategoryOptionsFor(category).length > 0 && !subcategory ? (
            <>
              <Text style={styles.label}>More specifically? (optional)</Text>
              <View style={styles.chipRow}>
                {subcategoryOptionsFor(category).map((s) => (
                  <TouchableOpacity
                    key={s}
                    style={[styles.chip, subcategory === s && styles.chipActive]}
                    onPress={() => setSubcategory(subcategory === s ? null : s)}
                    accessibilityRole="button"
                    accessibilityLabel={s}
                    accessibilityState={{ selected: subcategory === s }}
                  >
                    <Text style={[styles.chipText, subcategory === s && styles.chipTextActive]}>{s}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}

          {category && subcategoryOptionsFor(category).filter((t) => t !== subcategory).length > 0 ? (
            <>
              <Text style={styles.label}>Anything else you are? (optional, up to {MAX_SECONDARY_CATEGORIES})</Text>
              <View style={styles.chipRow}>
                {subcategoryOptionsFor(category).filter((t) => t !== subcategory).slice(0, 14).map((t) => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.chip, categories.includes(t) && styles.chipActive]}
                    onPress={() => toggleCategory(t)}
                    accessibilityRole="button"
                    accessibilityLabel={t}
                    accessibilityState={{ selected: categories.includes(t) }}
                  >
                    <Text style={[styles.chipText, categories.includes(t) && styles.chipTextActive]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}
          {/* Step 2 (item 53): what customers can do here. A checklist over the same attributes; nothing else is stored. */}
          {category ? (() => {
            const row = { category, subcategory, categories, attributes };
            const tagOptions = subcategoryOptionsFor(category);
            const choices = activityChoices(row, tagOptions);
            if (choices.length === 0) return null;
            return (
              <>
                <Text style={styles.label}>What can customers do here? (optional)</Text>
                <View style={styles.chipRow}>
                  {choices.map((c) => (
                    <TouchableOpacity
                      key={c.key}
                      style={[styles.chip, c.checked && styles.chipActive, c.locked && { opacity: 0.7 }]}
                      onPress={() => { if (c.locked) return; const next = toggleActivity(row, c.key, tagOptions); setAttributes(next.attributes); setCategories(next.categories); }}
                      disabled={c.locked}
                      accessibilityRole="button"
                      accessibilityLabel={`${c.display}${c.checked ? ', selected' : ''}${c.locked ? ', already covered by your business type' : ''}`}
                      accessibilityState={{ selected: c.checked, disabled: !!c.locked }}
                    >
                      <Text style={[styles.chipText, c.checked && styles.chipTextActive]}>{c.checked ? '☑' : '☐'} {c.icon} {c.display}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            );
          })() : null}
          <Text style={styles.label}>What describes your business? (optional)</Text>
          <View style={styles.chipRow}>
            {BUSINESS_ATTRIBUTE_OPTIONS.map((a) => {
              const selected = attributes.includes(a.key);
              return (
                <TouchableOpacity
                  key={a.key}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => toggleAttribute(a.key)}
                  accessibilityRole="button"
                  accessibilityLabel={a.label}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{a.icon} {a.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <TouchableOpacity onPress={() => setShowMore(!showMore)} accessibilityRole="button" accessibilityLabel="More details, optional">
            <Text style={styles.chipText}>{showMore ? 'Hide more details' : 'More details (optional): also classify as, cuisine, occasions'}</Text>
          </TouchableOpacity>
          {showMore ? (
            <>
          {/* Intent engine vision, multi-classification businesses
              (resumed 2026-09-10) -- a secondary, cross-major
              self-classification, distinct from the single subcategory
              above (e.g. a food_drink bar that's also an entertainment_
              nightlife live-music venue). */}
          <Text style={styles.label}>Also Classify As (optional, up to {MAX_SECONDARY_CATEGORIES} in all)</Text>
          <CategorySearchField
            value={categoryQuery}
            onChangeText={setCategoryQuery}
            noMatch={noCategoryMatch(businessTagOptions(), categoryQuery, { selected: categories })}
            style={{ marginBottom: spacing.xs }}
            expanded={categoryListOpen}
            onToggleExpanded={() => setCategoryListOpen((v) => !v)}
            total={businessTagOptions().length}
          />
          <View style={styles.chipRow}>
            {filterCategoryOptions(businessTagOptions(), categoryQuery, { selected: categories, collapsed: !categoryListOpen }).map((c) => (
              <TouchableOpacity
                key={c}
                style={[styles.chip, categories.includes(c) && styles.chipActive]}
                onPress={() => toggleCategory(c)}
                accessibilityRole="button"
                accessibilityLabel={c}
                accessibilityState={{ selected: categories.includes(c) }}
              >
                <Text style={[styles.chipText, categories.includes(c) && styles.chipTextActive]}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {category === 'food_drink' ? (
            <>
              <Text style={styles.label}>Cuisine (optional)</Text>
              <View style={styles.chipRow}>
                {CUISINE_OPTIONS.map((c) => (
                  <TouchableOpacity
                    key={c.key}
                    style={[styles.chip, cuisine === c.key && styles.chipActive]}
                    onPress={() => setCuisine(cuisine === c.key ? null : c.key)}
                    accessibilityRole="button"
                    accessibilityLabel={c.label}
                    accessibilityState={{ selected: cuisine === c.key }}
                  >
                    <Text style={[styles.chipText, cuisine === c.key && styles.chipTextActive]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          ) : null}

          <Text style={styles.label}>What occasions would you like more customers for? (optional)</Text>
          <View style={styles.chipRow}>
            {OCCASION_OPTIONS.map((o) => {
              const selected = priorityOccasions.includes(o.key);
              return (
                <TouchableOpacity
                  key={o.key}
                  style={[styles.chip, selected && styles.chipActive]}
                  onPress={() => toggleOccasion(o.key)}
                  accessibilityRole="button"
                  accessibilityLabel={o.label}
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextActive]}>{o.icon} {o.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

            </>
          ) : null}
          </>)}

          <Text style={styles.label}>Website</Text>
          <TextInput
            style={styles.input}
            placeholder="https://yourbusiness.com"
            placeholderTextColor={colors.textTertiary}
            value={website}
            onChangeText={setWebsite}
            autoCapitalize="none"
            keyboardType="url"
            accessibilityLabel="Website, optional"
          />

          <Text style={styles.label}>Phone</Text>
          <TextInput
            style={styles.input}
            placeholder="(555) 123-4567"
            placeholderTextColor={colors.textTertiary}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            accessibilityLabel="Phone, optional"
          />

          {!resending && (<>
          <Text style={styles.label}>Where is your business?</Text>
          <View style={styles.chipRow}>
            {[
              { key: LOCATION_MODES.storefront, label: 'Customers come to us' },
              { key: LOCATION_MODES.serviceArea, label: 'We go to customers' },
            ].map((m) => (
              <TouchableOpacity
                key={m.key}
                style={[styles.chip, locationMode === m.key && styles.chipActive]}
                onPress={() => {
                  if (locationMode === m.key) return;
                  // A pin means something different in each mode (a door vs. a rough area): never carry it across.
                  setLocationMode(m.key);
                  setLatitude(null);
                  setLongitude(null);
                  setLocationSource(null);
                }}
                accessibilityRole="button"
                accessibilityLabel={m.label}
                accessibilityState={{ selected: locationMode === m.key }}
              >
                <Text style={[styles.chipText, locationMode === m.key && styles.chipTextActive]}>{m.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          </>)}

          {(resending ? !isServiceArea(request) : locationMode !== LOCATION_MODES.serviceArea) && (<>
          <Text style={styles.label}>Address</Text>
          <TextInput
            style={styles.input}
            placeholder="Street, city, state"
            placeholderTextColor={colors.textTertiary}
            value={address}
            onChangeText={(text) => {
              // Editing the address away from what a real Places search returned means the
              // stored coordinates no longer honestly describe this text -- clear them rather
              // than silently submit a stale lat/lng attached to a different address.
              setAddress(text);
              if (latitude !== null || longitude !== null) {
                setLatitude(null);
                setLongitude(null);
                setLocationSource(null);
              }
            }}
            accessibilityLabel={resending ? 'Address' : 'Address, required'}
          />
          </>)}

          {!resending && locationMode === LOCATION_MODES.storefront && (<>
          <Text style={styles.label}>Location on the map</Text>
          <TouchableOpacity style={styles.locationRow} onPress={openLocationPin} accessibilityRole="button"
            accessibilityLabel={latitude != null ? 'Location placed. Change it on the map' : 'Place your business on the map, required'}>
            <Text style={styles.locationRowText}>
              {latitude != null ? '✓ Location placed · Change' : 'Place your business on the map →'}
            </Text>
          </TouchableOpacity>
          </>)}

          {!resending && locationMode === LOCATION_MODES.serviceArea && (<>
          <Text style={styles.label}>Your area</Text>
          <Text style={styles.chipText}>Mark roughly where you're based. Only an area about half a mile across is kept, never your address, and customers don't see a map pin for you.</Text>
          <TouchableOpacity style={styles.locationRow} onPress={openLocationPin} accessibilityRole="button"
            accessibilityLabel={latitude != null ? 'Area marked. Change it on the map' : 'Mark your area on the map, required'}>
            <Text style={styles.locationRowText}>
              {latitude != null ? '✓ Area marked · Change' : 'Mark your area on the map →'}
            </Text>
          </TouchableOpacity>
          </>)}

          <Text style={styles.label}>What would you like to offer?</Text>
          {FEATURE_OPTIONS.map((f) => {
            const checked = requestedFeatures.includes(f.key);
            return (
              <TouchableOpacity
                key={f.key}
                style={styles.checkboxRow}
                onPress={() => toggleFeature(f.key)}
                accessibilityRole="checkbox"
                accessibilityLabel={f.label}
                accessibilityState={{ checked }}
              >
                <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                  {checked && <Text style={styles.checkboxMark}>✓</Text>}
                </View>
                <Text style={styles.checkboxLabel}>{f.label}</Text>
              </TouchableOpacity>
            );
          })}

          {resending ? (
            <TouchableOpacity
              style={[styles.button, resubmitting && disabledButtonStyle(colors)]}
              onPress={handleResubmit}
              disabled={resubmitting}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Resend application"
            >
              {resubmitting ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.buttonText}>Resend Application</Text>}
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.button, (submitting) && disabledButtonStyle(colors)]}
                onPress={submit}
                disabled={submitting}
                activeOpacity={0.85}
                accessibilityLabel={submitting ? 'Submitting' : 'Submit application'}
                accessibilityRole="button"
              >
                <Text style={styles.buttonText}>{submitting ? 'Submitting...' : 'Submit Application'}</Text>
              </TouchableOpacity>
              <Text style={styles.reviewNote}>Once submitted, your business is reviewed before going live.</Text>
            </>
          )}
          </View>
        </ScrollView>
      </TouchableWithoutFeedback>
      </KeyboardSafeView>
    </SafeAreaView>
  );
}

function DetailRow({ label, value, styles }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  statusCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, alignItems: 'center', marginBottom: spacing.lg, ...shadow.card },
  statusIcon: { fontSize: 40, marginBottom: spacing.sm },
  statusTitle: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.xs, textAlign: 'center' },
  statusBody: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  notesCard: { backgroundColor: colors.surfaceElevated, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.lg, borderWidth: 1, borderColor: colors.border },
  notesLabel: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs, fontWeight: '700' },
  notesText: { ...typography.body, color: colors.textPrimary },
  detailsCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.lg, ...shadow.card },
  detailsHeader: { ...typography.headline, color: colors.textPrimary, marginBottom: spacing.md, fontWeight: '700' },
  detailRow: { marginBottom: spacing.sm },
  detailLabel: { ...typography.caption, color: colors.textTertiary },
  detailValue: { ...typography.body, color: colors.textPrimary },
  header: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.xs },
  subheader: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.lg, lineHeight: 18 },
  label: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs, marginTop: spacing.md },
  input: { backgroundColor: colors.surface, color: colors.textPrimary, borderRadius: radius.md, padding: spacing.md, fontSize: 15, borderWidth: 1, borderColor: colors.border },
  button: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center', marginTop: spacing.xl, ...shadow.button },
  buttonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 16 },
  reviewNote: { ...typography.caption, color: colors.textTertiary, textAlign: 'center', marginTop: spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.full, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, marginRight: spacing.xs, marginBottom: spacing.xs },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  chipText: { ...typography.caption, color: colors.textSecondary, fontWeight: '600' },
  chipTextActive: { color: colors.onPrimary },
  checkboxRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xs },
  checkbox: { width: 22, height: 22, borderRadius: radius.sm, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', marginRight: spacing.sm },
  checkboxChecked: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  checkboxMark: { color: colors.onPrimary, fontSize: 14, fontWeight: '700' },
  checkboxLabel: { ...typography.body, color: colors.textPrimary, flex: 1 },
  searchRow: { flexDirection: 'row', gap: spacing.xs, alignItems: 'stretch' },
  searchButton: { backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  searchButtonText: { color: colors.onPrimary, fontWeight: '700' },
  resultRow: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colors.border, marginTop: spacing.sm },
  resultName: { ...typography.body, color: colors.textPrimary, fontWeight: '700' },
  resultAddress: { ...typography.caption, color: colors.textTertiary, marginTop: 2 },
  locationRow: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm },
  locationRowText: { ...typography.body, color: colors.primaryText, fontWeight: '600' },
  emptyText: { ...typography.caption, color: colors.textTertiary, marginTop: spacing.md, textAlign: 'center' },
  manualLink: { marginTop: spacing.lg, alignItems: 'center' },
  manualLinkText: { ...typography.body, color: colors.primaryText, fontWeight: '600' },
  backLink: { ...typography.body, color: colors.primaryText, fontWeight: '600', marginBottom: spacing.md },
  confirmBanner: { backgroundColor: colors.primaryMuted, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md, borderWidth: 1.5, borderColor: colors.primaryMutedBorder },
  confirmTitle: { ...typography.headline, color: colors.textPrimary },
  confirmSubtitle: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  aiButton: { ...PRIMARY_BUTTON, backgroundColor: colors.surface, borderWidth: 1.5, borderColor: colors.primaryBorder, alignItems: 'center', marginTop: spacing.sm },
  aiButtonText: { color: colors.primaryText, fontWeight: '700', fontSize: 14 },
});
