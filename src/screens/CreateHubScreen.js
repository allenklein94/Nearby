import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { presentRecoverableError } from '../utils/recoverableError';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import TabHeaderActions from '../components/TabHeaderActions';
import { resolveAsk } from '../utils/askResolver';
import { classifyCreateRequest, createFromAsk } from '../services/createAssistant';
import { getMyFriends } from '../services/friends';
import { buildGatheringQuickStartTitle, buildAskBusinessPrefillText, buildOccasionWhoForParams } from '../utils/createHubWhoFor';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, typography } from '../theme';

import { NLoader } from '../motion';
import { PEOPLE_FRIENDS } from '../utils/recommendationContext';
import { disabledButtonStyle } from '../constants/buttonStates';
import { openExploreDiscover } from '../utils/discoverEntry';
import StartSomethingModal, { CREATE_HUB_OPTIONS } from '../components/StartSomethingModal';
import useMyInterests from '../hooks/useMyInterests';
import { personalizeQuickOptions } from '../constants/interestGraph';
import { categoryStyleFor } from '../constants/gatheringCategoryStyles';
// "I'd call the whole feature 'Occasion' ... I wouldn't clutter Create
// with 10 separate buttons" (direct user request, CLAUDE.md, 2026-09-12):
// replaced the old "big-button icon grid + With people/With businesses/
// For an occasion grouped rows + a second 'bigger' section below" layout
// (which had grown to 3+3+1+1 buttons plus a ~13-tile category grid, all
// competing for the same visual weight) with exactly three primary
// entities you can create in this app -- Gathering, Community, Plan for
// Someone (renamed from "Occasion," Item 83) -- as the screen's one clear
// visual hierarchy, matching the user's own
// mock verbatim (label + one-line tagline each). Every other real action
// this screen used to offer (Invite Friends/Plan a Date/Meet New People/
// Ask Nearby Businesses/Start a Weekly Meetup/Something Else) is kept,
// not deleted -- nothing here was built without a reason, and this user
// didn't ask for any of it to go away, only for the primary view to stop
// looking like 10 buttons -- just demoted into one small "Quick Actions"
// secondary section below the 3 cards, the same demotion precedent this
// screen's own former "Want to build something bigger?" row already
// established. The old activity-category quick-pick grid (Coffee/Dinner/
// Hiking/etc., "fromQuickPick") is the one thing NOT preserved on this
// screen -- CreateGatheringScreen's own "What" step already has a full,
// complete category picker (t('gatherings.categoryLabel')), so that grid
// was always just a shortcut to skip a step that still works fine without
// it; the identical category set is also still available from Home's own
// Quick Picks row (StartSomethingModal.js, a separate, unmodified
// consumer of the same CREATE_HUB_OPTIONS/SUB_OPTIONS constants this
// screen used to import for its own copy of that same grid).
// Item 83 (CLAUDE.md, direct user request): "Occasion" renamed to "Plan
// for Someone" -- "'Occasion' sounds like internal product terminology;
// 'Plan for Someone' immediately communicates the action... it fits
// everything we've been building around birthdays, anniversaries,
// celebrations, etc." Still exactly 3 primary cards, no 4th card added
// (user's own explicit instruction) -- key/route are internal identifiers
// and deliberately untouched, only label/subtitle changed, same posture
// as every other internal-vs-user-facing rename in this codebase.
const PRIMARY_CREATE_OPTIONS = [
  { key: 'gathering', icon: 'people-outline', route: 'CreateGathering' },
  { key: 'community', icon: 'globe-outline', route: 'CreateCommunity' },
  { key: 'occasion', icon: 'sparkles-outline', route: 'CelebrateSomething' },
];

// Demoted from three separate grouped rows (With people / With businesses
// / the old "bigger" section) into one flat secondary list -- see the
// header comment above for why. Each of these already routed somewhere
// real before this change; only their visual weight changed.
// Item 64 (CLAUDE.md, direct user request): "'For Someone Else' is a huge
// distinction... Nearby isn't only a social app for my own activities.
// It's a tool for organizing experiences for the people I care about."
// Same vocabulary CelebrateSomethingScreen's own who_for step already
// uses -- 'me'/'friend'/'family'/'someone_else' -- so the two never drift
// and the Occasion card can hand this straight through as a real prefill
// (initialWhoFor/initialWhoForName/initialWhoForFriendId, already-live
// route params that screen supports).
const WHO_FOR_OPTIONS = [
  { key: 'me', icon: '🙋' },
  { key: 'friend', icon: '🤝' },
  { key: 'family', icon: '👨‍👩‍👧' },
  { key: 'someone_else', icon: '✨' },
];

const QUICK_ACTIONS = [
  { icon: 'person-add-outline', key: 'inviteFriends', route: 'InviteFriends' },
  // Item 29: a date is proposed from a match, so Plan a Date opens Messages on Matches (never the last-used Friends tab)
  { icon: 'heart-outline', key: 'planADate', route: 'Messages', params: { initialMode: 'matches' } },
  // The canonical People -> Friends surface, opened in place from this tab (owner, 2026-10-04).
  { icon: 'people-outline', key: 'meetNewPeople', route: 'Discover', params: PEOPLE_FRIENDS },
  { icon: 'storefront-outline', key: 'askNearbyBusinesses', route: 'AskBusiness' },
  { icon: 'repeat-outline', key: 'weeklyMeetup', route: 'CreateGathering', params: { quickStartRecurring: true } },
  // Item 111 ("We'll plan it for you" -- CLAUDE.md): the real front door
  // this feature was disclosed as missing when it shipped -- a "🤖 Let
  // Nearby Plan It" chip already exists inside the Occasion wizard's own
  // 'activity' step, but only once someone has already navigated Create ->
  // Plan for Someone -> picked an occasion -> answered who it's for --
  // three steps before a user who genuinely doesn't know what to do would
  // ever see it. This is the same real destination (CelebrateSomething),
  // just entered with `initialActivityType: 'auto_plan'` already set, so
  // the wizard still asks the two things it structurally can't skip
  // (Occasion, Who) but arrives at its own 'activity' step with "Let
  // Nearby Plan It" already selected -- no new screen, no duplicated
  // occasion picker, same discipline as every other Quick Action here.
  { icon: 'bulb-outline', key: 'letNearbyPlanIt', route: 'CelebrateSomething', params: { initialActivityType: 'auto_plan' } },
];

export default function CreateHubScreen({ navigation, route }) {
  const { t } = useLanguage();
  const { colors, shadow } = useTheme();
  const styles = getStyles(colors, shadow);
  const [showSomethingElse, setShowSomethingElse] = useState(false);
  const [startSheetVisible, setStartSheetVisible] = useState(false);
  // the sheet keeps Home's old personalization (declared interests first, up to 2 extra), moved here with it (item 23)
  const myInterests = useMyInterests();
  const [assistantText, setAssistantText] = useState('');
  const [thinking, setThinking] = useState(false);

  // Item 64: "Who is this for?" -- defaults to 'me' so a user who never
  // touches this behaves exactly as before. Real connected friends are
  // lazy-loaded the first time a non-'me' option is picked, same pattern
  // CelebrateSomethingScreen's own who_for step already uses.
  const [whoFor, setWhoFor] = useState('me');
  const [whoForName, setWhoForName] = useState('');
  const [whoForFriendId, setWhoForFriendId] = useState(null);
  const [friends, setFriends] = useState([]);
  const [friendsLoaded, setFriendsLoaded] = useState(false);
  const [loadingFriends, setLoadingFriends] = useState(false);

  async function ensureFriendsLoaded() {
    if (friendsLoaded || loadingFriends) return;
    setLoadingFriends(true);
    const data = await getMyFriends();
    setFriends(data);
    setLoadingFriends(false);
    setFriendsLoaded(true);
  }

  function pickWhoFor(key) {
    setWhoFor(key);
    if (key === 'me') {
      setWhoForName('');
      setWhoForFriendId(null);
    } else {
      ensureFriendsLoaded();
    }
  }

  // Item 61 ("Celebrate Something", CLAUDE.md): the wizard's own "Custom"
  // activity type has no structured destination to route to -- it hands
  // off to this screen's existing AI-classification box instead of
  // building a second one, same "AI suggests, never silently commits"
  // pattern every other prefill here follows (the text is only ever
  // pre-typed, never auto-submitted).
  useEffect(() => {
    if (route.params?.prefillSomethingElseText) {
      setShowSomethingElse(true);
      setAssistantText(route.params.prefillSomethingElseText);
    }
  }, [route.params?.prefillSomethingElseText]);

  function closeSomethingElse() {
    setShowSomethingElse(false);
    setAssistantText('');
  }

  function handleQuickAction(action) {
    const trimmedName = whoForName.trim() || null;
    let extraParams = null;
    if (action.route === 'AskBusiness') {
      const prefillText = buildAskBusinessPrefillText(whoFor, trimmedName);
      if (prefillText) extraParams = { prefillText };
    } else if (action.route === 'CreateGathering') {
      const quickStartTitle = buildGatheringQuickStartTitle(whoFor, trimmedName);
      if (quickStartTitle) extraParams = { quickStartTitle };
    } else if (action.route === 'CelebrateSomething') {
      // Item 111: same real who-for prefill the "Plan for Someone" primary
      // card already threads through (buildOccasionWhoForParams) -- this
      // Quick Action reaches the identical screen, just with
      // initialActivityType already set via action.params below.
      extraParams = buildOccasionWhoForParams({ whoFor, whoForName: trimmedName, whoForFriendId });
    }
    // a fresh params object every tap: Discover applies each new params object once
    navigation.navigate(action.route, extraParams ? { ...action.params, ...extraParams } : (action.params ? { ...action.params } : undefined));
  }

  function handlePrimaryCardPress(opt) {
    if (opt.key === 'occasion') {
      navigation.navigate(opt.route, buildOccasionWhoForParams({ whoFor, whoForName: whoForName.trim() || null, whoForFriendId }));
    } else if (opt.key === 'gathering' && whoFor === 'me') {
      // Device test 2026-11-27 (item 23): the activity sheet that used to sit behind Home's floating "+ Start Something"
      // (Coffee / Dinner -> cuisine / Walk / ... / Something Else) is now here, the one place to start something.
      setStartSheetVisible(true);
    } else if (opt.key === 'gathering') {
      const quickStartTitle = buildGatheringQuickStartTitle(whoFor, whoForName.trim() || null);
      navigation.navigate(opt.route, quickStartTitle ? { quickStartTitle } : undefined);
    } else {
      // Community is a shared, ongoing entity, not something "for" one
      // person -- deliberately not threaded through (this file's own
      // createHubWhoFor.js header comment has the full reasoning).
      navigation.navigate(opt.route);
    }
  }

  async function handleAskAssistant() {
    if (!assistantText.trim()) return;
    setThinking(true);
    try {
      const result = await classifyCreateRequest(assistantText.trim());
      const typedText = assistantText.trim();
      if (result.intent === 'gathering') {
        // Item 61: infer, then ask only what is missing. With a title and a real category the What step is skipped, and
        // the first step shows "From what you said" with every inferred value; Back still reaches What to change it.
        navigation.navigate('CreateGathering', createFromAsk(result.structured ?? resolveAsk(typedText, result), typedText));
      } else if (result.intent === 'community') {
        navigation.navigate('CreateCommunity', { quickStartTitle: result.title, quickStartCategory: result.category });
      } else if (result.intent === 'business_partner') {
        navigation.navigate('RequestBusinessPartner', { initialBusinessQuery: result.businessName ?? '' });
      } else {
        // Item 38 ("don't force the user to know the app's terminology"):
        // "unclear" used to fall through to CreateGathering with the raw
        // typed text as a literal title -- so "Can someone find me a good
        // place for dinner?" (a real, valid ask that correctly classifies
        // as "unclear" since it doesn't describe hosting or starting
        // anything) got force-fit into "you're creating a gathering called
        // 'Can someone find me a good place for dinner?'", a nonsensical
        // object for what the user actually asked for. create-assistant's
        // own prompt now extracts category/partySize/dateWindow/budgetMax/
        // occasion regardless of intent specifically so this branch can
        // route to the real matching product object instead: Ask Nearby
        // Businesses (AskBusinessScreen), the same "post what you need,
        // businesses respond" flow this screen's own Quick Actions row
        // already offers -- prefilled exactly the same way HomeScreen's own
        // goAskBusiness()/business_availability branches already prefill it
        // from an identical classifyResult shape. Still just a prefill: the
        // user reviews/edits every field before anything is ever submitted.
        navigation.navigate('AskBusiness', {
          prefillText: typedText,
          prefillCategory: result.category ?? null,
          prefillPartySize: result.partySize ?? null,
          prefillBudgetMax: result.budgetMax ?? null,
          prefillDateWindow: result.dateWindow ?? null,
          prefillOccasion: result.occasion ?? null,
        });
      }
      closeSomethingElse();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleAskAssistant() });
    }
    setThinking(false);
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>{t('ui.createHub.create')}</Text>
              <Text style={styles.subtitle}>{t('ui.createHub.makeSomethingHappen')}</Text>
            </View>
            <TabHeaderActions navigation={navigation} />
          </View>

          {/* Aug 24 2026: Discover is a real bottom tab again (see
              CLAUDE.md) -- this stays as a real, harmless secondary
              shortcut straight into its Things-to-Do mode, not the only
              way to reach it anymore. */}
          {!showSomethingElse && (
            <TouchableOpacity
              style={styles.browseLink}
              onPress={() => openExploreDiscover(navigation)}
              accessibilityLabel={t('ui.createHub.browseGatheringsCommunitiesPlacesAndA11y')}
              accessibilityRole="button"
            >
              <Text style={styles.browseLinkText}>{t('ui.createHub.browseWhatsAlreadyOutThere')}</Text>
              <Text style={styles.browseLinkChevron}>›</Text>
            </TouchableOpacity>
          )}

          {showSomethingElse && (
            <TouchableOpacity onPress={closeSomethingElse} accessibilityLabel={t('ui.createHub.backA11y')} accessibilityRole="button">
              <Text style={styles.backLink}>{t('ui.createHub.back')}</Text>
            </TouchableOpacity>
          )}

          {showSomethingElse ? (
            <View style={styles.somethingElseBox}>
              <Text style={styles.somethingElseLabel}>{t('ui.createHub.whatDoYouHaveIn')}</Text>
              <Text style={styles.somethingElseSubtext}>{t('ui.createHub.wellHelpYouTurnIt')}</Text>
              <View style={styles.assistantRow}>
                <TextInput
                  style={styles.assistantInput}
                  placeholder={t('ui.createHub.eGGetSomePeople')}
                  placeholderTextColor={colors.textTertiary}
                  value={assistantText}
                  onChangeText={setAssistantText}
                  onSubmitEditing={handleAskAssistant}
                  returnKeyType="go"
                  autoFocus
                  accessibilityLabel={t('ui.createHub.whatDoYouHaveInA11y')}
                />
                <TouchableOpacity
                  style={[styles.assistantButton, (thinking || !assistantText.trim()) && disabledButtonStyle(colors)]}
                  onPress={handleAskAssistant}
                  disabled={thinking || !assistantText.trim()}
                  accessibilityLabel={t('ui.createHub.submitA11y')}
                  accessibilityRole="button"
                >
                  {thinking ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Text style={styles.assistantButtonText}>→</Text>}
                </TouchableOpacity>
              </View>
              {thinking && <Text style={styles.somethingElseSubtext}>{t('ui.createHub.buildingYourOptions')}</Text>}
            </View>
          ) : (
            <>
              {/* Item 64 (CLAUDE.md, direct user request): "The Create flow
                  should explicitly ask: Who is this for?" -- always
                  visible, defaults to Me so a user who ignores it sees no
                  change at all. Threaded into Occasion as real structured
                  context (initialWhoFor/initialWhoForName/
                  initialWhoForFriendId) and into Gathering/Ask Nearby
                  Businesses as an editable prefill -- see
                  createHubWhoFor.js for why Community isn't included. */}
              <Text style={styles.fieldLabel}>{t('ui.createHub.whoIsThisFor')}</Text>
              <View style={styles.chipRow}>
                {WHO_FOR_OPTIONS.map((o) => (
                  <TouchableOpacity
                    key={o.key}
                    style={[styles.chip, whoFor === o.key && styles.chipSelected]}
                    onPress={() => pickWhoFor(o.key)}
                    accessibilityRole="button"
                    accessibilityLabel={t(`ui.createHub.whoFor.${o.key}`)}
                    accessibilityState={{ selected: whoFor === o.key }}
                  >
                    <Text style={[styles.chipText, whoFor === o.key && styles.chipTextSelected]}>{o.icon} {t(`ui.createHub.whoFor.${o.key}`)}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              {whoFor !== 'me' && (
                <View style={styles.whoForDetailBox}>
                  {loadingFriends && <NLoader fullScreen={false} size="inline" caption={t('ui.createHub.loadingFriends')} />}
                  {!loadingFriends && friends.length > 0 && (
                    <>
                      <Text style={styles.sublabel}>{t('ui.createHub.pickARealFriendOptional')}</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs, marginBottom: spacing.sm }}>
                        {friends.map((f) => {
                          const selected = whoForFriendId === f.id;
                          return (
                            <TouchableOpacity
                              key={f.id}
                              style={[styles.chip, selected && styles.chipSelected]}
                              onPress={() => {
                                setWhoForName(selected ? '' : f.display_name);
                                setWhoForFriendId(selected ? null : f.id);
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={f.display_name}
                              accessibilityState={{ selected }}
                            >
                              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{f.display_name}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    </>
                  )}
                  <TextInput
                    style={styles.input}
                    placeholder={t('ui.createHub.orTypeANameOptional')}
                    placeholderTextColor={colors.textTertiary}
                    value={whoForName}
                    onChangeText={(t) => { setWhoForName(t); setWhoForFriendId(null); }}
                    accessibilityLabel={t('ui.createHub.nameOptionalA11y')}
                  />
                </View>
              )}

              {/* "I'd call the whole feature 'Occasion' ... I wouldn't
                  clutter Create with 10 separate buttons" (CLAUDE.md,
                  direct user request) -- the one visual hierarchy this
                  screen now has: the three real things you can create. */}
              <View style={styles.primaryCards}>
                {PRIMARY_CREATE_OPTIONS.map((opt) => (
                  <TouchableOpacity
                    key={opt.key}
                    style={styles.primaryCard}
                    onPress={() => handlePrimaryCardPress(opt)}
                    activeOpacity={0.85}
                    accessibilityLabel={t(`ui.createHub.primary.${opt.key}.label`)}
                    accessibilityRole="button"
                  >
                    <View style={styles.primaryCardIconWrap}>
                      <Ionicons name={opt.icon} size={24} color={colors.primaryText} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.primaryCardLabel}>{t(`ui.createHub.primary.${opt.key}.label`)}</Text>
                      <Text style={styles.primaryCardSubtitle}>{t(`ui.createHub.primary.${opt.key}.subtitle`)}</Text>
                    </View>
                    <Text style={styles.primaryCardChevron}>›</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.secondaryRowHeader}>{t('ui.createHub.quickActions')}</Text>
              <View style={styles.quickActionsList}>
                {QUICK_ACTIONS.map((action) => (
                  <TouchableOpacity
                    key={action.key}
                    style={styles.quickActionRow}
                    onPress={() => handleQuickAction(action)}
                    accessibilityLabel={t(`ui.createHub.quick.${action.key}`)}
                    accessibilityRole="button"
                  >
                    <Ionicons name={action.icon} size={18} color={colors.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.quickActionLabel}>{t(`ui.createHub.quick.${action.key}`)}</Text>
                      {/* Device test 2026-11-27 (item 29): the two look-alike actions say how they differ */}
                      {action.key === 'letNearbyPlanIt' && <Text style={styles.quickActionHint}>{t('ui.createHub.quickHint.letNearbyPlanIt')}</Text>}
                    </View>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={styles.quickActionRow}
                  onPress={() => setShowSomethingElse(true)}
                  accessibilityLabel={t('ui.createHub.somethingElseA11y')}
                  accessibilityRole="button"
                >
                  <Ionicons name="create-outline" size={18} color={colors.textSecondary} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.quickActionLabel}>{t('ui.createHub.somethingElse')}</Text>
                    <Text style={styles.quickActionHint}>{t('ui.createHub.quickHint.somethingElse')}</Text>
                  </View>
                </TouchableOpacity>
              </View>
            </>
          )}
        </ScrollView>
        <StartSomethingModal
          visible={startSheetVisible}
          onClose={() => setStartSheetVisible(false)}
          navigation={navigation}
          topLevelOptions={personalizeQuickOptions(CREATE_HUB_OPTIONS, myInterests, (tag) => categoryStyleFor(tag).icon)}
        />
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  title: { ...typography.display, color: colors.textPrimary, marginBottom: 2 },
  subtitle: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.lg },
  backLink: { color: colors.primaryText, fontWeight: '600', marginBottom: spacing.md },
  browseLink: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, paddingVertical: spacing.md, paddingHorizontal: spacing.lg,
    marginBottom: spacing.lg,
  },
  browseLinkText: { ...typography.body, color: colors.textPrimary, fontWeight: '600', flex: 1 },
  browseLinkChevron: { color: colors.textTertiary, fontSize: 20 },
  // The one visual hierarchy this screen now has -- three roomy, co-equal
  // primary cards (Gathering/Community/Plan for Someone), each with its
  // own icon, label, and one-line tagline, per the user's own mock
  // verbatim (Item 83 renamed the third card's label/subtitle). Same
  // bordered-surface + shadow.card treatment this file's old peopleAction
  // cards used, just bigger and full-width since there are only three.
  primaryCards: { gap: spacing.sm, marginBottom: spacing.xl },
  primaryCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.surface,
    borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md, ...shadow.card,
  },
  primaryCardIconWrap: {
    width: 44, height: 44, borderRadius: radius.md, backgroundColor: `${colors.primary}1a`,
    alignItems: 'center', justifyContent: 'center',
  },
  primaryCardLabel: { ...typography.headline, color: colors.textPrimary },
  primaryCardSubtitle: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  primaryCardChevron: { color: colors.textTertiary, fontSize: 20 },
  // Every other real action this screen offers, demoted to one small flat
  // list below the 3 primary cards -- see this file's own header comment
  // for why these were kept rather than deleted.
  quickActionsList: { gap: 2 },
  quickActionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  quickActionLabel: { ...typography.body, color: colors.textSecondary, fontWeight: '600', fontSize: 14 },
  quickActionHint: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  somethingElseBox: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.lg,
  },
  somethingElseLabel: { ...typography.headline, color: colors.textPrimary },
  somethingElseSubtext: { ...typography.caption, color: colors.textTertiary, marginTop: 2, marginBottom: spacing.md },
  assistantRow: { flexDirection: 'row', alignItems: 'center' },
  assistantInput: {
    flex: 1, backgroundColor: colors.background, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, color: colors.textPrimary, ...typography.body, marginRight: spacing.sm,
  },
  assistantButton: {
    backgroundColor: colors.primary, borderRadius: radius.md, width: 48, height: 48,
    alignItems: 'center', justifyContent: 'center',
  },
  assistantButtonText: { color: colors.onPrimary, fontSize: 20, fontWeight: '700' },
  secondaryRowHeader: { ...typography.caption, color: colors.textTertiary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.xs },
  // Item 64's "Who is this for?" selector -- same chip treatment
  // CelebrateSomethingScreen's own who_for step already established, so
  // the two feel like the same question asked in two places.
  fieldLabel: { ...typography.caption, color: colors.textSecondary, marginBottom: spacing.xs, fontWeight: '700' },
  sublabel: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.xs },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
  chip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceElevated,
  },
  chipSelected: { backgroundColor: colors.primaryMuted, borderColor: colors.primaryBorder },
  chipText: { color: colors.textSecondary, fontSize: 13 },
  chipTextSelected: { color: colors.primaryText, fontWeight: '700' },
  whoForDetailBox: { marginBottom: spacing.md },
  input: {
    backgroundColor: colors.surfaceElevated, color: colors.textPrimary, borderRadius: radius.md,
    padding: spacing.sm, borderWidth: 1, borderColor: colors.border, minHeight: 44, justifyContent: 'center',
  },
});
