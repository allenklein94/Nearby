import React, { useState, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { presentRecoverableError } from '../utils/recoverableError';
import { formatDistance } from '../utils/formatDistance';
import { View, Text, TouchableOpacity, StyleSheet, SafeAreaView, ScrollView, ActivityIndicator, Alert, TextInput, Platform } from 'react-native';
import KeyboardSafeView from '../components/KeyboardSafeView';
import { NLoader } from '../motion';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../services/supabase';
import {
  getLatestDateProposal,
  getMatchBusinessRequest,
  proposeDate,
  respondToDateProposal,
  withdrawDateProposal,
  searchNearbyForPlan,
  createBusinessRequestForMatch,
} from '../services/dateProposals';
import { getAcceptedOfferForRequest, getOpenOfferCounts } from '../services/businessFulfillment';
import LoadErrorState from '../components/LoadErrorState';
import DietaryPicker from '../components/DietaryPicker';
import AcceptedBusinessOfferCard from '../components/AcceptedBusinessOfferCard';
import PlanCompletionRow from '../components/PlanCompletionRow';
import { getMatchPlanCompletion, formatPlaceStatusLabel } from '../utils/planCompletion';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import { moneyLabel } from '../utils/outcomeDisplay';
import { DATE_VIBES } from '../constants/businessVibes';
import { attributeLabel } from '../i18n/optionLabels';
import { BUSINESS_ATTRIBUTE_OPTIONS } from '../constants/businessAttributes';
import { cleanDateVibes, requestAttributesFromProposal, dateVibesLine } from '../utils/dateProposalVibes';

import { countLabel } from '../utils/plural';
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';
// Worded by ui.dateProposal.terminal.<status>.
const TERMINAL_STATUSES = ['declined', 'withdrawn'];

// Discover/People-Friends parity plan, item 4: a quick "what do you want
// to do" entry point instead of a blank text box, using the same 26-tag
// vocabulary AskBusinessScreen's own category chips already use (via
// `prefillCategory`) so a pick here lands on an already-selected chip
// there. "Something fun"/"Surprise me" intentionally map to no single tag
// (category: null) -- AskBusinessScreen already treats a null category as
// a real, well-supported "send to any nearby business" request, not a
// missing value.
const PLAN_QUICK_CATEGORIES = [
  { key: 'dinner', emoji: '🍽️', category: 'Foodie' },
  { key: 'coffee', emoji: '☕', category: 'Coffee' },
  { key: 'fitness', emoji: '🏃', category: 'Fitness' },
  { key: 'fun', emoji: '🎨', category: null },
  { key: 'music', emoji: '🎵', category: 'Music' },
  { key: 'outdoors', emoji: '🌴', category: 'Outdoors' },
  { key: 'surprise', emoji: '✨', category: null },
];

// "The Offer System" Phase 5 (see CLAUDE.md's own plan, Decision 4). The
// one real screen for the locked Match -> Proposal -> Other person
// accepts -> Dating Experience -> Business Request shape -- renders
// whatever's currently true for this match right now, same "one screen,
// not a filtered view" philosophy GroupPlanScreen.js already established
// for its own multi-person plan. Match != Date is enforced server-side
// (propose_date/respond_to_date_proposal), not just by which button this
// screen happens to show -- a stale client can never bypass it.
export default function DateProposalScreen({ navigation, route }) {
  const { t, language } = useLanguage();
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const matchId = route.params?.matchId;
  const matchName = route.params?.matchName ?? 'your match';

  const [myId, setMyId] = useState(null);
  const [isRomanticMatch, setIsRomanticMatch] = useState(true);
  const [proposal, setProposal] = useState(null);
  const [businessRequest, setBusinessRequest] = useState(null);
  const [acceptedOffer, setAcceptedOffer] = useState(null);
  const [placeOfferCounts, setPlaceOfferCounts] = useState({ pendingCount: 0, offeredCount: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [planText, setPlanText] = useState('');
  // Discover/People-Friends parity plan, item 4: which quick-category chip
  // (if any) the proposer tapped -- also now persisted server-side on the
  // proposal itself (date_proposals.category, external UX critique reply
  // item 4, 2026-09-10) precisely so the OTHER person's device (which
  // never had this local state) can still prefill "Find Somewhere to Go"
  // correctly. This local copy remains the live, editable source of truth
  // while composing a new proposal.
  const [selectedCategory, setSelectedCategory] = useState(null);
  // External UX critique reply, item 4 (CLAUDE.md, 2026-09-10): which
  // quick-category chip is currently "active" (drives whether "Find
  // something nearby" shows at all) -- distinct from selectedCategory
  // since two chips ("Something fun"/"Surprise me") both use category:
  // null but are still real, distinct active selections.
  const [activeChipKey, setActiveChipKey] = useState(null);
  const [searchingNearby, setSearchingNearby] = useState(false);
  const [nearbyResults, setNearbyResults] = useState(null);
  // The real business_availability posting the proposer chose from real
  // search results, if any -- carried into proposeDate() so the plan is
  // tied to an actual place, not just a category. Never fabricated: only
  // ever set from a genuine searchNearbyForPlan() result the user tapped.
  const [selectedAvailabilityId, setSelectedAvailabilityId] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Dietary needs for the request auto-created when this plan (already tied to a specific place) is accepted.
  const [dietaryInput, setDietaryInput] = useState([]);
  // "What kind of date?" (optional): only the vibes the proposer taps; carried to the business request when the match accepts.
  const [selectedVibes, setSelectedVibes] = useState([]);

  const load = useCallback(async () => {
    try {
      setLoadError(false);
      const { data: sessionData } = await supabase.auth.getSession();
      const uid = sessionData?.session?.user?.id;
      setMyId(uid ?? null);

      // Same derivation ChatScreen.js/MatchesScreen.js already use --
      // needed here only for the one romantic-flavored string below
      // (AcceptedBusinessOfferCard's kicker); everything else on this
      // screen is already match-type-agnostic.
      const { data: matchRow } = await supabase
        .from('matches')
        .select('source_gathering_id, source_friendship_id')
        .eq('id', matchId)
        .single();
      setIsRomanticMatch(!matchRow?.source_gathering_id && !matchRow?.source_friendship_id);

      const latest = await getLatestDateProposal(matchId);
      setProposal(latest);

      if (latest?.status === 'accepted') {
        const request = await getMatchBusinessRequest(matchId);
        setBusinessRequest(request);
        // Gap #2 (CLAUDE.md, "vision doc describes a fully merged
        // gathering/date <-> business UX"): render an accepted offer's
        // own details inline -- business, time, what they offered --
        // instead of just a "View Request" button off to the side.
        if (request) {
          const offer = await getAcceptedOfferForRequest(request.id);
          setAcceptedOffer(offer);
          // Real "N businesses found" / "N offers, choose one" sub-state
          // (CLAUDE.md, Aug 30 2026) -- both match participants can
          // legitimately see pending/offered rows on a match-sourced
          // request (unlike a gathering attendee's narrower policy).
          setPlaceOfferCounts(offer ? { pendingCount: 0, offeredCount: 0 } : await getOpenOfferCounts(request.id));
        } else {
          setAcceptedOffer(null);
          setPlaceOfferCounts({ pendingCount: 0, offeredCount: 0 });
        }
      } else {
        setBusinessRequest(null);
        setAcceptedOffer(null);
        setPlaceOfferCounts({ pendingCount: 0, offeredCount: 0 });
      }
    } catch (e) {
      console.error('DateProposalScreen load failed', e);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [matchId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function handlePropose() {
    if (!planText.trim()) {
      Alert.alert(t('ui.dateProposal.tellThemWhatYouHave'), t('ui.dateProposal.aFewWordsAboutThe'));
      return;
    }
    setSubmitting(true);
    try {
      await proposeDate(matchId, planText.trim(), selectedAvailabilityId, selectedCategory, cleanDateVibes(selectedVibes));
      setPlanText('');
      setSelectedCategory(null);
      setActiveChipKey(null);
      setNearbyResults(null);
      setSelectedAvailabilityId(null);
      setSelectedVibes([]);
      await load();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'send your proposal', error: e, draftKept: true, onRetry: () => handlePropose() });
    }
    setSubmitting(false);
  }

  // External UX critique reply, item 4 (CLAUDE.md, 2026-09-10): finds real
  // nearby businesses/offers matching the active category -- read-only,
  // contacts no business, matching Home's own "browsing is free" intent-
  // box precedent. category is intentionally null for "Something fun"/
  // "Surprise me" -- a real broad browse, not a missing filter.
  async function handleFindNearby() {
    setSearchingNearby(true);
    setNearbyResults(null);
    try {
      const results = await searchNearbyForPlan(selectedCategory);
      setNearbyResults(results);
    } catch (e) {
      presentRecoverableError(Alert, { what: 'find places nearby', error: e, draftKept: true, onRetry: () => handleFindNearby() });
    }
    setSearchingNearby(false);
  }

  function handleChooseNearby(result) {
    const chip = PLAN_QUICK_CATEGORIES.find((qc) => qc.key === activeChipKey);
    const label = chip ? t(`ui.dateProposal.quick.${chip.key}`) : t('ui.dateProposal.plan');
    setPlanText(result.title
      ? t('ui.dateProposal.atPlaceTitle', { label, place: result.partner_name, title: result.title })
      : t('ui.dateProposal.atPlace', { label, place: result.partner_name }));
    setSelectedAvailabilityId(result.id);
    setNearbyResults(null);
  }

  // External UX critique reply, item 4: when the proposer already found
  // and chose a specific real place, accepting the plan should mean the
  // plan is created around that place immediately -- "invite person ->
  // plan created," not a second manual "Find Somewhere to Go" search. Any
  // failure here (location permission denied, the place no longer fits by
  // now) degrades honestly: the plan is still accepted either way, and
  // the existing "Find Somewhere to Go ->" manual button still renders
  // below once load() reflects that no businessRequest exists yet.
  async function handleRespond(accept) {
    setSubmitting(true);
    try {
      await respondToDateProposal(proposal.id, accept);
      if (accept && proposal?.availability_id) {
        try {
          await createBusinessRequestForMatch({
            matchId,
            text: proposal.plan_text,
            category: proposal.category,
            dietary: proposal.category === 'Foodie' && dietaryInput.length > 0 ? dietaryInput : null,
            // exactly the vibes the proposer picked (none = none); the business sees them, never who the pair is
            attributes: requestAttributesFromProposal(proposal),
          });
        } catch (e) {
          console.error('auto-create business request for accepted plan failed', e);
        }
      }
      setDietaryInput([]);
      await load();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'send your reply', error: e, draftKept: true, onRetry: () => handleRespond(accept) });
    }
    setSubmitting(false);
  }

  function handleWithdraw() {
    Alert.alert(t('ui.dateProposal.withdrawThisPlan'), t('ui.dateProposal.willNoLongerSeeIt', { matchName: matchName }), [
      { text: t('ui.dateProposal.cancel'), style: 'cancel' },
      {
        text: t('ui.dateProposal.withdraw'),
        style: 'destructive',
        onPress: async () => {
          setSubmitting(true);
          try {
            await withdrawDateProposal(proposal.id);
            await load();
          } catch (e) {
            presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleWithdraw() });
          }
          setSubmitting(false);
        },
      },
    ]);
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <NLoader fullScreen={false} />
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.container}>
        <LoadErrorState message={t('ui.dateProposal.couldntLoadThisPlan')} onRetry={load} />
      </SafeAreaView>
    );
  }

  const isProposer = proposal && myId && proposal.proposed_by === myId;
  const showProposeForm = !proposal || proposal.status === 'declined' || proposal.status === 'withdrawn';
  const planCompletion = getMatchPlanCompletion({
    proposalStatus: proposal?.status ?? null,
    businessRequest,
    acceptedOffer,
  });
  const planPlaceLabels = {
    done: formatPlaceStatusLabel({ place: 'done', venueName: acceptedOffer?.brand_partners?.name ?? null }),
    pending: formatPlaceStatusLabel({ place: 'pending', ...placeOfferCounts }),
    todo: t('ui.dateProposal.findAPlace'),
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardSafeView>
        <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
          <Text style={styles.heading}>{t('ui.dateProposal.planSomethingTogether')}</Text>
          <Text style={styles.subtitle}>{t('ui.dateProposal.proposeAPlanWithOnce', { matchName: matchName })}</Text>

          {/* Persistent, computed People/Time/Place status (CLAUDE.md, Aug
              29 2026) -- this is the same real completion state Matches'
              own list row shows, so a plan tracked here never reads
              differently depending on which screen it's viewed from. */}
          <PlanCompletionRow
            people={planCompletion.people}
            time={planCompletion.time}
            place={planCompletion.place}
            placeLabels={planPlaceLabels}
            onPlacePress={
              acceptedOffer || businessRequest
                ? () => navigation.navigate('BusinessRequestDetail', { requestId: businessRequest.id })
                : proposal?.status === 'accepted'
                ? () => navigation.navigate('AskBusiness', { matchId, matchName, prefillCategory: proposal?.category ?? selectedCategory, prefillAttributes: requestAttributesFromProposal(proposal) })
                : undefined
            }
            style={{ marginBottom: spacing.lg }}
          />

          {proposal && TERMINAL_STATUSES.includes(proposal.status) && (
            <View style={styles.priorPlanCard}>
              <Text style={styles.priorPlanLabel}>{t('ui.dateProposal.lastPlan', { status: t(`ui.dateProposal.terminal.${proposal.status}`) })}</Text>
              <Text style={styles.priorPlanText}>"{proposal.plan_text}"</Text>
            </View>
          )}

          {proposal && proposal.status === 'proposed' && (
            <View style={styles.planCard}>
              <Text style={styles.planCardLabel}>{isProposer ? t('ui.dateProposal.youProposed') : t('ui.dateProposal.nameProposed', { name: matchName })}</Text>
              <Text style={styles.planCardText}>"{proposal.plan_text}"</Text>
              {!!dateVibesLine(proposal.attributes, language) && <Text style={styles.nearbyResultMeta}>{dateVibesLine(proposal.attributes, language)}</Text>}
              {isProposer ? (
                <>
                  <Text style={styles.waitingText}>{t('ui.dateProposal.waitingForToRespond', { matchName: matchName })}</Text>
                  <TouchableOpacity style={styles.withdrawButton} onPress={handleWithdraw} disabled={submitting} accessibilityLabel={t('ui.dateProposal.withdrawThisPlanA11y')} accessibilityRole="button">
                    <Text style={styles.withdrawButtonText}>{t('ui.dateProposal.withdraw')}</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                {proposal.availability_id && proposal.category === 'Foodie' && (
                  <DietaryPicker selected={dietaryInput} onChange={setDietaryInput} />
                )}
                <View style={styles.respondRow}>
                  <TouchableOpacity
                    style={[styles.respondButton, styles.acceptButton, (submitting) && disabledButtonStyle(colors)]}
                    onPress={() => handleRespond(true)}
                    disabled={submitting}
                    accessibilityLabel={t('ui.dateProposal.acceptThisPlanA11y')}
                    accessibilityRole="button"
                  >
                    {submitting ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.acceptButtonText}>{t('ui.dateProposal.imIn')}</Text>}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.respondButton, styles.declineButton]}
                    onPress={() => handleRespond(false)}
                    disabled={submitting}
                    accessibilityLabel={t('ui.dateProposal.declineThisPlanA11y')}
                    accessibilityRole="button"
                  >
                    <Text style={styles.declineButtonText}>{t('ui.dateProposal.notThisTime')}</Text>
                  </TouchableOpacity>
                </View>
                </>
              )}
            </View>
          )}

          {proposal && proposal.status === 'accepted' && (
            <View style={styles.acceptedCard}>
              <Text style={styles.acceptedTitle}>{t('ui.dateProposal.itsAPlan')}</Text>
              <Text style={styles.planCardText}>"{proposal.plan_text}"</Text>
              {!!dateVibesLine(proposal.attributes, language) && <Text style={styles.nearbyResultMeta}>{dateVibesLine(proposal.attributes, language)}</Text>}
              {businessRequest && acceptedOffer ? (
                // Gap #2: the merged "your date is set" view -- the real
                // accepted offer's own venue/time/what-they-offered,
                // inline, not just a link off to BusinessRequestDetail.
                // Shared with GatheringDetailScreen's own Gap #1 rendering
                // of the exact same fact via AcceptedBusinessOfferCard
                // (convergence pass P1 follow-up) -- one component, not
                // two hand-copied blocks.
                <AcceptedBusinessOfferCard
                  offer={acceptedOffer}
                  kicker={isRomanticMatch ? t('ui.dateProposal.yourDateIsSet') : t('ui.dateProposal.planConfirmed')}
                  bordered={false}
                  onViewRequest={() => navigation.navigate('BusinessRequestDetail', { requestId: businessRequest.id })}
                />
              ) : businessRequest ? (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => navigation.navigate('BusinessRequestDetail', { requestId: businessRequest.id })}
                  accessibilityLabel={t('ui.dateProposal.viewYourBusinessRequestA11y')}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryButtonText}>{t('ui.dateProposal.viewRequest')}</Text>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => navigation.navigate('AskBusiness', { matchId, matchName, prefillCategory: proposal?.category ?? selectedCategory, prefillAttributes: requestAttributesFromProposal(proposal) })}
                  accessibilityLabel={t('ui.dateProposal.findSomewhereToGoA11y')}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryButtonText}>{t('ui.dateProposal.findSomewhereToGo')}</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {showProposeForm && (
            <>
              <Text style={styles.label}>{t('ui.dateProposal.whatDoYouWantTo')}</Text>
              <View style={styles.quickCategoryRow}>
                {PLAN_QUICK_CATEGORIES.map((qc) => {
                  const selected = activeChipKey === qc.key;
                  return (
                    <TouchableOpacity
                      key={qc.key}
                      style={[styles.quickCategoryChip, selected && styles.quickCategoryChipSelected]}
                      onPress={() => {
                        setSelectedCategory(qc.category);
                        setPlanText(t(`ui.dateProposal.quickText.${qc.key}`));
                        setActiveChipKey(qc.key);
                        setNearbyResults(null);
                        setSelectedAvailabilityId(null);
                      }}
                      accessibilityLabel={t(`ui.dateProposal.quick.${qc.key}`)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={styles.quickCategoryEmoji}>{qc.emoji}</Text>
                      <Text style={[styles.quickCategoryLabel, selected && styles.quickCategoryLabelSelected]}>{t(`ui.dateProposal.quick.${qc.key}`)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* External UX critique reply, item 4: the real "find a real
                  place before inviting" step -- shows once a chip is
                  active, searches real live supply, and never fabricates a
                  result. Choosing one composes planText from the real
                  posting and carries its id through to propose_date(). */}
              {activeChipKey && (
                <View style={{ marginBottom: spacing.md }}>
                  <TouchableOpacity
                    style={styles.findNearbyButton}
                    onPress={handleFindNearby}
                    disabled={searchingNearby}
                    accessibilityLabel={t('ui.dateProposal.findSomethingNearbyA11y')}
                    accessibilityRole="button"
                  >
                    {searchingNearby ? (
                      <ActivityIndicator color={colors.primaryText} />
                    ) : (
                      <Text style={styles.findNearbyButtonText}>{t('ui.dateProposal.findSomethingNearby')}</Text>
                    )}
                  </TouchableOpacity>

                  {searchingNearby && (
                    <Text style={styles.nearbyEmptyText}>{t('ui.dateProposal.findingAvailability')}</Text>
                  )}

                  {nearbyResults && nearbyResults.length === 0 && (
                    <Text style={styles.nearbyEmptyText}>
                      {t('ui.dateProposal.noRealNearbyOptionsRight')}
                    </Text>
                  )}

                  {nearbyResults && nearbyResults.length > 0 && (
                    <View style={styles.nearbyResultsList}>
                      {nearbyResults.map((result) => (
                        <TouchableOpacity
                          key={result.id}
                          style={[styles.nearbyResultCard, selectedAvailabilityId === result.id && styles.nearbyResultCardSelected]}
                          onPress={() => handleChooseNearby(result)}
                          accessibilityLabel={t('ui.dateProposal.chooseA11y', { partnerName: result.partner_name })}
                          accessibilityRole="button"
                        >
                          <Text style={styles.nearbyResultTitle}>{result.partner_name}</Text>
                          {!!result.title && <Text style={styles.nearbyResultSubtitle}>{result.title}</Text>}
                          <Text style={styles.nearbyResultMeta}>
                            {[
                              result.offer_type,
                              result.price != null ? `${moneyLabel(result.price)}` : null,
                              formatDistance(result.distance_miles),
                              result.remaining_capacity != null ? `${countLabel(result.remaining_capacity, 'spot')} left` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                </View>
              )}

              <Text style={styles.label}>{isRomanticMatch ? t('ui.dateProposal.whatKindOfDateOptional') : t('ui.dateProposal.whatKindOfPlaceOptional')}</Text>
              <View style={styles.quickCategoryRow}>
                {DATE_VIBES.map((v) => {
                  const selected = selectedVibes.includes(v.key);
                  const opt = BUSINESS_ATTRIBUTE_OPTIONS.find((a) => a.key === v.key);
                  return (
                    <TouchableOpacity
                      key={v.key}
                      style={[styles.quickCategoryChip, selected && styles.quickCategoryChipSelected]}
                      onPress={() => setSelectedVibes((prev) => (selected ? prev.filter((k) => k !== v.key) : [...prev, v.key]))}
                      accessibilityLabel={attributeLabel(v.key, v.label, language)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.quickCategoryLabel, selected && styles.quickCategoryLabelSelected]}>{opt?.icon} {attributeLabel(v.key, v.label, language)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>{t('ui.dateProposal.orSayItYourWay')}</Text>
              <TextInput
                style={styles.textArea}
                placeholder={t('ui.dateProposal.dinnerFridayAround7')}
                placeholderTextColor={colors.textTertiary}
                value={planText}
                onChangeText={(text) => {
                  setPlanText(text);
                  setSelectedCategory(null);
                  setActiveChipKey(null);
                  setNearbyResults(null);
                  setSelectedAvailabilityId(null);
                }}
                multiline
                accessibilityLabel={t('ui.dateProposal.whatDoYouHaveInA11y')}
              />
              <TouchableOpacity
                style={[styles.primaryButton, (submitting || !planText.trim()) && disabledButtonStyle(colors)]}
                onPress={handlePropose}
                disabled={submitting || !planText.trim()}
                accessibilityLabel={t('ui.dateProposal.proposeThisPlanA11y')}
                accessibilityRole="button"
              >
                {submitting ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryButtonText}>{t('ui.dateProposal.proposePlan')}</Text>}
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      </KeyboardSafeView>
    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  heading: { ...typography.title, color: colors.textPrimary, marginBottom: spacing.xs },
  subtitle: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.lg },
  label: { ...typography.caption, color: colors.textTertiary, fontWeight: '700', marginBottom: spacing.xs, marginTop: spacing.md },
  quickCategoryRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.xs },
  quickCategoryChip: {
    flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: radius.full,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  quickCategoryChipSelected: { backgroundColor: colors.primaryMuted, borderColor: colors.primaryBorder },
  quickCategoryEmoji: { fontSize: 14 },
  quickCategoryLabel: { ...typography.small, color: colors.textSecondary },
  quickCategoryLabelSelected: { color: colors.primaryText, fontWeight: '600' },
  textArea: {
    ...typography.body, color: colors.textPrimary, backgroundColor: colors.surface,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, minHeight: 90, textAlignVertical: 'top',
  },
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
  priorPlanCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  priorPlanLabel: { ...typography.caption, color: colors.textTertiary, fontWeight: '700', marginBottom: spacing.xs },
  priorPlanText: { ...typography.body, color: colors.textSecondary, fontStyle: 'italic' },
  planCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.primaryBorder,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  planCardLabel: { ...typography.caption, color: colors.textTertiary, fontWeight: '700', marginBottom: spacing.xs },
  planCardText: { ...typography.body, color: colors.textPrimary, fontStyle: 'italic', marginBottom: spacing.sm },
  waitingText: { ...typography.caption, color: colors.textSecondary, marginBottom: spacing.sm },
  respondRow: { flexDirection: 'row', marginTop: spacing.sm },
  respondButton: { flex: 1, borderRadius: radius.full, paddingVertical: spacing.md, alignItems: 'center' },
  acceptButton: { backgroundColor: colors.primary, marginRight: spacing.sm },
  acceptButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  declineButton: { backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.border },
  declineButtonText: { color: colors.textSecondary, fontWeight: '700', fontSize: 15 },
  withdrawButton: { alignSelf: 'flex-start' },
  withdrawButtonText: { ...typography.caption, color: colors.danger, fontWeight: '700' },
  acceptedCard: {
    backgroundColor: colors.primaryMuted, borderRadius: radius.lg, borderWidth: 1.5, borderColor: colors.primaryMutedBorder,
    padding: spacing.md, marginBottom: spacing.lg,
  },
  acceptedTitle: { ...typography.body, fontWeight: '700', color: colors.textPrimary, marginBottom: spacing.xs },
  primaryButton: {
    ...PRIMARY_BUTTON,
    backgroundColor: colors.primary,
    alignItems: 'center', marginTop: spacing.md,
  },
  primaryButtonDisabled: { opacity: 0.5 },
  primaryButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 16 },
});
