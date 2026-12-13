import React, { useState, useCallback } from 'react';
import { PERKS_TAB } from '../utils/recommendationContext';
import { navigateKeepingTrail } from '../services/openDestination';
import { getMatchDistanceMiles } from '../services/freeTonight';
import { matchDistanceLabel } from '../utils/freeTonight';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, SafeAreaView, Image, Alert } from 'react-native';
import FadeInState from '../components/FadeInState';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { readRelationshipIntentions, withIntention } from '../services/peopleRead';
import { getSignedPhotoUrl } from '../services/photos';
import { getSeenMatchIds, markMatchesSeen } from '../services/matchCelebration';
import { getPendingCheckIns, respondToCheckIn } from '../services/dateSafety';
import { generateCompatibilityReport } from '../services/compatibility';
import { getMyActivePlansByMatch } from '../services/dateProposals';
import { getMatchPlanCompletion, hasStartedMatchPlan, formatPlaceStatusLabel } from '../utils/planCompletion';
import PlanCompletionRow from '../components/PlanCompletionRow';
import { MatchAnimation, PullToRefresh, SkeletonFeed } from '../motion';
import CompatibilityReportModal from '../components/CompatibilityReportModal';
import LoadErrorState from '../components/LoadErrorState';
import { getActiveOffers, getMyRedemptions } from '../services/brandOffers';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { typography, spacing, radius } from '../theme';
import { Share } from 'react-native';
import { parseDate } from '../utils/timeLabels';
import { tr, DEFAULT_LANGUAGE } from '../i18n/translate';
import { displayDateTime } from '../i18n/display';
import { openExploreDiscover } from '../utils/discoverEntry';

function formatMatchedTime(iso, language) {
  const then = parseDate(iso);
  if (!then) return null;
  const diffMs = Date.now() - then.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  // English keeps its short stamp ("Aug 14, 7:15 PM"); other languages use the shared localized date + time.
  const dateTimeStamp = !language || language === DEFAULT_LANGUAGE
    ? then.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : displayDateTime(iso, language);

  let relative;
  if (diffMins < 1) relative = tr('ui.matches.matchedJustNow');
  else if (diffMins < 60) relative = tr('ui.matches.matchedMinutesAgo', { count: diffMins });
  else if (diffHours < 24) relative = tr('ui.matches.matchedHoursAgo', { count: diffHours });
  else if (diffDays === 1) relative = tr('ui.matches.matchedYesterday');
  else if (diffDays < 7) relative = tr('ui.matches.matchedDaysAgo', { count: diffDays });
  else relative = null;

  return relative ? tr('ui.matches.relativeWithStamp', { relative, stamp: dateTimeStamp }) : tr('ui.matches.matchedOn', { stamp: dateTimeStamp });
}

export default function MatchesScreen({ navigation }) {
  const { colors } = useTheme();
  const { t, language } = useLanguage();
  const styles = getStyles(colors);
  const [matches, setMatches] = useState([]);
  const [myUserId, setMyUserId] = useState(null);
  const [myProfile, setMyProfile] = useState(null);
  const [photoUrls, setPhotoUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [celebrationMatch, setCelebrationMatch] = useState(null);
  const [myPhotoUrl, setMyPhotoUrl] = useState(null);
  const [compatModalReport, setCompatModalReport] = useState(null);
  const [compatModalName, setCompatModalName] = useState('');
  const [newOfferCount, setNewOfferCount] = useState(0);
  const [celebrationWasWave, setCelebrationWasWave] = useState(false);
  const [celebrationIsFirst, setCelebrationIsFirst] = useState(false);
  // Persistent, computed People/Time/Place plan state (CLAUDE.md, Aug 29
  // 2026) -- keyed by match id, one batched fetch for the whole list
  // instead of an N+1 query per row. Only ever populated for romantic
  // matches that have actually started a plan; a match nothing's been
  // proposed for yet has no entry, which is what keeps the plain "start a
  // plan" button showing instead of an always-empty status row.
  const [activePlansByMatch, setActivePlansByMatch] = useState({});
  // Approximate distance, only for people you are matched with (item 77): { [matchId]: whole miles }.
  const [distanceByMatch, setDistanceByMatch] = useState({});

  const load = useCallback(async () => {
    try {
    setLoadError(false);
    const { data: sessionData } = await supabase.auth.getSession();
    const myId = sessionData?.session?.user?.id;
    setMyUserId(myId);

    // Own row through get_my_profile (private columns); others' relationship_intention through people_visible_to_me,
    // never in the embed (20270463 makes an embed naming it fail as a whole).
    const { data: mine } = await readMyProfile('interests, basics, relationship_intention, favorite_tracks');
    setMyProfile(mine);

    const { data: rows, error } = await supabase
      .from('matches')
      .select('id, user_a, user_b, matched_at, source_gathering_id, source_friendship_id, gatherings(title), a:profiles!matches_user_a_fkey(id, display_name, photo_url, interests, basics), b:profiles!matches_user_b_fkey(id, display_name, photo_url, interests, basics)')
      .order('matched_at', { ascending: false });

    if (!error) {
      const intentions = await readRelationshipIntentions((rows || []).map((m) => (m.user_a === myId ? m.user_b : m.user_a)));
      const data = (rows || []).map((m) => ({ ...m, a: withIntention(m.a, intentions), b: withIntention(m.b, intentions) }));
      setMatches(data);

      const urlEntries = await Promise.all(
        data.map(async (m) => {
          const other = m.user_a === myId ? m.b : m.a;
          if (!other?.photo_url) return [m.id, null];
          const url = await getSignedPhotoUrl(other.photo_url);
          return [m.id, url];
        })
      );
      setPhotoUrls(Object.fromEntries(urlEntries));

      // Persistent plan-completion status (CLAUDE.md, Aug 29 2026;
      // widened to friend-sourced matches -- Discover/People-Friends
      // parity plan, item 4 -- since date_proposals/business_requests are
      // already match-participant-agnostic). Still excludes
      // gathering-sourced matches: that match's own "plan" is the linked
      // gathering itself (already visible on GatheringDetailScreen), not
      // a date_proposals row. Supplementary, non-fatal -- a failure here
      // shouldn't block the rest of the match list from rendering.
      const planEligibleMatchIds = data
        .filter((m) => !m.source_gathering_id)
        .map((m) => m.id);
      getMyActivePlansByMatch(planEligibleMatchIds)
        .then(setActivePlansByMatch)
        .catch((e) => console.error('getMyActivePlansByMatch failed', e));

      Promise.all(data.filter((m) => !m.source_gathering_id && !m.source_friendship_id).map(async (m) => {
        try { return [m.id, await getMatchDistanceMiles(m.id)]; } catch { return [m.id, null]; }
      })).then((pairs) => setDistanceByMatch(Object.fromEntries(pairs.filter(([, v]) => v !== null))));

      const seenIds = await getSeenMatchIds(myId);
      const isFirstRunEver = seenIds.length === 0 && data.length > 0;
      const newMatch = isFirstRunEver ? null : data.find((m) => !seenIds.includes(m.id));

      if (newMatch) {
        // Gathering-sourced connections are a quiet confirmation, not
        // a romantic "It's a Match!" celebration — joining a public
        // gathering isn't the same kind of moment as a mutual Notice.
        //
        // Real bug, found live (Aug 24 2026): this branch used to call
        // load() again and return *without* ever marking newMatch as
        // seen first — markMatchesSeen() only ran further down, past
        // this early return. The recursive load() re-fetched the exact
        // same data, found the exact same still-unseen newMatch, and hit
        // this same branch again -- an infinite loop that never reached
        // setLoading(false), leaving the screen stuck on its skeleton-
        // loading placeholders forever the moment a real gathering- or
        // friendship-sourced match existed. markMatchesSeen() overwrites
        // the whole stored seen-list (not additive), so the fix passes
        // the *entire* current dataset, matching the same call further
        // down -- not just [newMatch.id], which would have wiped out
        // every other already-seen match instead.
        if (newMatch.source_gathering_id || newMatch.source_friendship_id) {
          await markMatchesSeen(myId, data.map((m) => m.id));
          load();
          return;
        }

        const { data: myPhotoProfile } = await supabase.from('profiles').select('photo_url').eq('id', myId).single();
        if (myPhotoProfile?.photo_url) {
          const myUrl = await getSignedPhotoUrl(myPhotoProfile.photo_url);
          setMyPhotoUrl(myUrl);
        }

        const otherPersonId = newMatch.user_a === myId ? newMatch.user_b : newMatch.user_a;
        const { data: relatedNotices } = await supabase
          .from('notices')
          .select('is_super')
          .or(`and(from_user.eq.${myId},to_user.eq.${otherPersonId}),and(from_user.eq.${otherPersonId},to_user.eq.${myId})`);
        const anyWave = (relatedNotices ?? []).some((n) => n.is_super);
        setCelebrationWasWave(anyWave);
        // Real "is this genuinely your only match ever" check, reusing the
        // full match list already fetched above — no new query.
        setCelebrationIsFirst(data.length === 1);

        setCelebrationMatch(newMatch);
      }

      await markMatchesSeen(myId, data.map((m) => m.id));
    }

    const [offersData, redemptionsData] = await Promise.all([getActiveOffers(), getMyRedemptions()]);
    const unredeemed = offersData.filter((o) => !redemptionsData.includes(o.id));
    setNewOfferCount(unredeemed.length);

    setLoading(false);
    await checkPendingCheckIns();
    } catch (e) {
      setLoadError(true);
      setLoading(false);
    }
  }, []);

  async function checkPendingCheckIns() {
    const pending = await getPendingCheckIns();
    if (pending.length === 0) return;

    const checkin = pending[0];
    const match = checkin.matches;
    const otherName = match ? (match.a?.display_name ?? match.b?.display_name) : t('ui.matches.yourDate');

    Alert.alert(
      t('ui.matches.howDidYourDateGo'),
      t('ui.matches.checkingInOnYourPlans', { otherName: otherName }),
      [
        {
          text: t('ui.matches.imSafe'),
          onPress: () => respondToCheckIn(checkin.id, 'safe'),
        },
        {
          text: t('ui.matches.somethingFeltWrong'),
          style: 'destructive',
          onPress: () => handleSomethingWrong(checkin, otherName),
        },
      ]
    );
  }

  function handleSomethingWrong(checkin, otherName) {
    Alert.alert(
      t('ui.matches.wereHereToHelp'),
      t('ui.matches.ifYoureInImmediateDanger'),
      [
        {
          text: t('ui.matches.messageMyCheckInContact'),
          onPress: async () => {
            await Share.share({ message: t('ui.matches.updateMyDateWithDidnt', { otherName: otherName }) });
            respondToCheckIn(checkin.id, 'help_needed');
          },
        },
        {
          text: t('ui.matches.reportOrBlock'),
          onPress: () => {
            respondToCheckIn(checkin.id, 'help_needed');
            navigation.navigate('Chat', { matchId: checkin.match_id });
          },
        },
        { text: t('ui.matches.dismiss'), style: 'cancel', onPress: () => respondToCheckIn(checkin.id, 'help_needed') },
      ]
    );
  }

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function onRefresh() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function otherPersonFor(match) {
    return match.user_a === myUserId ? match.b : match.a;
  }

  function handleSendMessage() {
    const match = celebrationMatch;
    setCelebrationMatch(null);
    if (match) {
      navigation.navigate('Chat', { matchId: match.id });
    }
  }

  // "Thursday plan" item 21 ("Plan should exist everywhere it logically
  // can"): the match row already has its own "🤝 Plan" entry point straight
  // into the Together menu (line ~404 above) -- this is the same
  // destination, just reachable from the celebration moment itself instead
  // of requiring the user to first dismiss it and find the row again.
  function handlePlanTogether() {
    const match = celebrationMatch;
    setCelebrationMatch(null);
    if (match) {
      navigation.navigate('Chat', { matchId: match.id, openTogetherMenu: true });
    }
  }

  function showCompatibilityReport(match) {
    const other = otherPersonFor(match);
    const report = generateCompatibilityReport(myProfile, other);
    setCompatModalReport(report);
    setCompatModalName(other?.display_name || '');
  }

  function compatibilityColor(score) {
    if (score >= 70) return colors.success;
    if (score >= 40) return colors.primaryText;
    return colors.textTertiary;
  }

  return (
    <SafeAreaView style={styles.container}>
      {/* Device test (owner, 2026-11-27): no "Matches" heading here. This list only ever shows inside Messages, under its
          already-selected Matches tab, so a second heading repeated it. */}

      {newOfferCount > 0 && (
        <TouchableOpacity
          style={styles.offersBanner}
          onPress={() => navigateKeepingTrail(navigation, 'Discover', { ...PERKS_TAB })}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.matches.newOffersA11y', { count: newOfferCount })}
          accessibilityRole="button"
        >
          <Text style={styles.offersBannerText}>{t('ui.matches.newOffers', { count: newOfferCount })}</Text>
          <Text style={styles.offersBannerArrow}>›</Text>
        </TouchableOpacity>
      )}

      {loading ? (
        <SkeletonFeed count={4} />
      ) : loadError ? (
        <LoadErrorState message={t('ui.matches.couldntLoadYourMessages')} onRetry={load} />
      ) : (
      <FlatList
        data={matches}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xl }}
        refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
        ListEmptyComponent={
          <FadeInState opportunity style={styles.emptyState}>
            <Text style={styles.emptyText}>{t('matches.emptyText')}</Text>
            {/* Thursday plan item 25: a real next action instead of a dead
                end -- matches this screen's own suggested "Explore Things
                To Do" / "Invite Friends" pair for a dating-adjacent empty
                state (the item's own worked example). */}
            <View style={styles.emptyActionsRow}>
              <TouchableOpacity
                onPress={() => openExploreDiscover(navigation)}
                accessibilityLabel={t('ui.matches.exploreThingsToDoA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.emptyActionText}>{t('ui.matches.exploreThingsToDo')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => navigation.navigate('InviteFriends')}
                accessibilityLabel={t('ui.matches.inviteFriendsA11y')}
                accessibilityRole="button"
              >
                <Text style={styles.emptyActionText}>{t('ui.matches.inviteFriends')}</Text>
              </TouchableOpacity>
            </View>
          </FadeInState>
        }
        renderItem={({ item }) => {
          const other = otherPersonFor(item);
          // A dating-style compatibility score doesn't make sense
          // for a friend or gathering connection — only compute and
          // show it for genuinely romantic matches.
          const isRomanticMatch = !item.source_gathering_id && !item.source_friendship_id;
          const report = isRomanticMatch ? generateCompatibilityReport(myProfile, other) : { score: null };
          const gatheringLabel = item.gatherings?.title ? t('ui.matches.metThrough', { title: item.gatherings.title }) : null;
          const matchedLabel = formatMatchedTime(item.matched_at, language);
          const distanceLabel = isRomanticMatch ? matchDistanceLabel(distanceByMatch[item.id]) : null;
          const baseSubLabel = gatheringLabel ? `${gatheringLabel} · ${matchedLabel}` : matchedLabel || t('matches.tapToChat');
          const subLabel = distanceLabel ? `${baseSubLabel} · ${distanceLabel}` : baseSubLabel;
          // Persistent People/Time/Place status (CLAUDE.md, Aug 29 2026) --
          // only shown once a real plan has actually been started (a
          // proposal or a business request exists), so an untouched match
          // still shows the plain "start a plan" button rather than a row
          // of three ○'s nobody asked to see.
          // Discover/People-Friends parity plan, item 4: the real Plan
          // Something flow (propose -> accept -> find a business ->
          // offer) is agnostic to romantic vs. friend at the schema/RPC
          // level, so it's offered to both -- only a gathering-sourced
          // match keeps its separate "plan lives on the gathering" model.
          const canStartPlan = !item.source_gathering_id;
          const activePlan = canStartPlan ? activePlansByMatch[item.id] : null;
          const planStarted = canStartPlan && hasStartedMatchPlan({
            proposalStatus: activePlan?.proposal?.status ?? null,
            businessRequest: activePlan?.businessRequest ?? null,
          });
          const matchPlanCompletion = planStarted
            ? getMatchPlanCompletion({
                proposalStatus: activePlan?.proposal?.status ?? null,
                businessRequest: activePlan?.businessRequest ?? null,
                acceptedOffer: activePlan?.acceptedOffer ?? null,
              })
            : null;
          const matchPlaceLabels = planStarted
            ? {
                done: formatPlaceStatusLabel({ place: 'done', venueName: activePlan?.acceptedOffer?.brand_partners?.name ?? null }),
                pending: formatPlaceStatusLabel({
                  place: 'pending',
                  pendingCount: activePlan?.pendingCount ?? 0,
                  offeredCount: activePlan?.offeredCount ?? 0,
                  allOffers: activePlan?.allOffers ?? false,
                }),
                todo: t('ui.planCompletion.findPlace'),
              }
            : undefined;
          return (
            <View style={styles.cardWrap}>
            <View style={styles.card}>
              <TouchableOpacity
                onPress={() => navigation.navigate('ViewProfile', { userId: other?.id, ...(isRomanticMatch ? { viewContext: 'dating' } : null) })}
                activeOpacity={0.85}
                accessibilityLabel={t('ui.matches.viewSProfileA11y', { name: other?.display_name })}
                accessibilityRole="button"
              >
                {photoUrls[item.id] ? (
                  <Image source={{ uri: photoUrls[item.id] }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, styles.avatarPlaceholder]} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.cardInfo}
                onPress={() => navigation.navigate('Chat', { matchId: item.id })}
                activeOpacity={0.85}
                accessibilityLabel={report.score !== null ? t('ui.matches.cardWithScoreA11y', { name: other?.display_name, sub: subLabel, score: report.score }) : t('ui.matches.cardA11y', { name: other?.display_name, sub: subLabel })}
                accessibilityRole="button"
                accessibilityHint={t('ui.matches.opensChatA11y')}
              >
                <View style={styles.nameRow}>
                  <Text style={styles.name}>{other?.display_name}</Text>
                  {report.score !== null && (
                    <TouchableOpacity
                      style={[styles.compatBadge, { borderColor: compatibilityColor(report.score) }]}
                      onPress={() => showCompatibilityReport(item)}
                      accessibilityLabel={t('ui.matches.percentCompatibleViewWhyA11y', { score: report.score })}
                      accessibilityRole="button"
                    >
                      <Text style={[styles.compatText, { color: compatibilityColor(report.score) }]}>
                        {t('ui.matches.scoreWhy', { score: report.score })}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <Text style={styles.sub}>{subLabel}</Text>
              </TouchableOpacity>
              {canStartPlan && !planStarted ? (
                <TouchableOpacity
                  style={styles.planDateButton}
                  onPress={() => navigation.navigate('DateProposal', { matchId: item.id, matchName: other?.display_name })}
                  activeOpacity={0.85}
                  accessibilityLabel={t('ui.matches.planSomethingWithGetOffersA11y', { name: other?.display_name })}
                  accessibilityRole="button"
                >
                  <Text style={styles.planDateButtonText}>{isRomanticMatch ? t('ui.matches.planRomantic') : t('ui.matches.planFriend')}</Text>
                </TouchableOpacity>
              ) : canStartPlan ? null : (
                // A gathering-sourced match's own "plan" is the linked
                // gathering itself -- the general "Do Something Together"
                // menu (12 real destinations) is still its only entry
                // point from the match list. Action-verb audit (item 33,
                // 2026-09-11): this used to say "Plan" too, identical to
                // the direct-to-DateProposal button above, even though it
                // opens a 12-option menu instead -- relabeled to match its
                // real destination (the menu's own title, ChatScreen.js's
                // "Do Something Together") so the label always predicts
                // the behavior.
                <TouchableOpacity
                  style={styles.planDateButton}
                  onPress={() => navigation.navigate('Chat', { matchId: item.id, openTogetherMenu: true })}
                  activeOpacity={0.85}
                  accessibilityLabel={t('ui.matches.doSomethingWithA11y', { name: other?.display_name })}
                  accessibilityRole="button"
                >
                  <Text style={styles.planDateButtonText}>{t('ui.matches.doSomething')}</Text>
                </TouchableOpacity>
              )}
              <Text style={styles.chevron}>›</Text>
            </View>
            {planStarted && (
              <TouchableOpacity
                style={styles.planStatusRow}
                onPress={() => navigation.navigate('DateProposal', { matchId: item.id, matchName: other?.display_name })}
                activeOpacity={0.85}
                accessibilityLabel={t('ui.matches.continuePlanningWithA11y', { name: other?.display_name })}
                accessibilityRole="button"
              >
                <PlanCompletionRow
                  people={matchPlanCompletion.people}
                  time={matchPlanCompletion.time}
                  place={matchPlanCompletion.place}
                  placeLabels={matchPlaceLabels}
                />
              </TouchableOpacity>
            )}
            </View>
          );
        }}
      />
      )}

      {/* Item 130: no `haptic` -- this match is discovered on load/refocus, so it may have arrived
          from the OTHER person's action; a haptic is reserved for the user's own taps. */}
      <MatchAnimation
        kind="dating"
        visible={!!celebrationMatch}
        myPhotoUrl={myPhotoUrl}
        theirPhotoUrl={celebrationMatch ? photoUrls[celebrationMatch.id] : null}
        theirName={celebrationMatch ? otherPersonFor(celebrationMatch)?.display_name : ''}
        gatheringTitle={celebrationMatch?.gatherings?.title || null}
        wasWave={celebrationWasWave}
        isFirstMatch={celebrationIsFirst}
        onSendMessage={handleSendMessage}
        onPlanTogether={handlePlanTogether}
        onDismiss={() => setCelebrationMatch(null)}
      />

      <CompatibilityReportModal
        visible={!!compatModalReport}
        onClose={() => setCompatModalReport(null)}
        report={compatModalReport}
        theirName={compatModalName}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  headerTitle: { ...typography.title, color: colors.textPrimary },
  offersBanner: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    backgroundColor: colors.primaryMuted, borderRadius: radius.lg, padding: spacing.md,
    marginHorizontal: spacing.lg, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.primaryBorder,
  },
  offersBannerText: { color: colors.primaryText, fontWeight: '700', fontSize: 13 },
  offersBannerArrow: { color: colors.primaryText, fontSize: 18, fontWeight: '700' },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl },
  emptyEmoji: { fontSize: 36, marginBottom: spacing.md },
  emptyText: { ...typography.body, color: colors.textTertiary, textAlign: 'center' },
  emptyActionsRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  emptyActionText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  cardWrap: { marginBottom: spacing.sm },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
  },
  planStatusRow: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderTopWidth: 0,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginTop: -1,
  },
  avatar: { width: 52, height: 52, borderRadius: radius.md, marginRight: spacing.md },
  avatarPlaceholder: { backgroundColor: colors.surfaceElevated },
  cardInfo: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  name: { ...typography.bodyBold, color: colors.textPrimary },
  compatBadge: { borderWidth: 1, borderRadius: radius.full, paddingHorizontal: 6, paddingVertical: 1 },
  compatText: { fontSize: 12, fontWeight: '700' },
  sub: { ...typography.caption, color: colors.textTertiary, marginTop: 2 },
  planDateButton: {
    borderRadius: radius.full, backgroundColor: colors.primaryMuted,
    alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs,
    paddingHorizontal: spacing.sm, paddingVertical: 6,
  },
  planDateButtonText: { fontSize: 12, fontWeight: '700', color: colors.primaryText },
  chevron: { color: colors.textTertiary, fontSize: 20, fontWeight: '700' },
});