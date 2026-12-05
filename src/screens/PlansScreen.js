import React, { useState, useCallback, useEffect } from 'react';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, SafeAreaView, ActivityIndicator } from 'react-native';
import { PullToRefresh, SkeletonFeed } from '../motion';
import FadeInState from '../components/FadeInState';
import { useFocusEffect } from '@react-navigation/native';
import { getMyAttendingGatherings, getMyGatherings, getMyInterestedGatherings } from '../services/gatherings';
import { getMyGroupPlans } from '../services/groupPlans';
import { getMyStandaloneBusinessRequestPlans, getMyDateProposalPlans, getMyExperiencePlans, getSharedExperiencePlans } from '../services/plans';
import { categoryStyleFor } from '../constants/gatheringCategoryStyles';
import { displayHeroWhen, displayGatheringWhen } from '../i18n/display';
import { useLanguage } from '../context/LanguageContext';
import { GATHERING_STATUS_META } from '../components/GatheringStatusBadge';
import PlanCard from '../components/PlanCard';
import { resolveGatheringPlanStatus, resolveGroupPlanStatus, resolvePlanTableStatus } from '../constants/planStatus';
import { isGatheringOver, memoryCountFor } from '../utils/gatheringCompletion';
import { getGatheringMemoryCounts } from '../services/stories';
import { getRequestReplyStatuses } from '../services/businessFulfillment';
import { placeStatusLine } from '../utils/planCompletion';
import LoadErrorState from '../components/LoadErrorState';
import LoadNotice from '../components/LoadNotice';
import { plansLoadNotice } from '../utils/homeLoadNotice';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, typography } from '../theme';

import { mergePlanRows } from '../utils/planRows';
import { businessPlanPlacement, experiencePlanTab, untimedPlanTab, orderPlanRows } from '../utils/planHistory';
import { attendingFigure } from '../utils/gatheringFullness';
import { openExploreDiscover } from '../utils/discoverEntry';
// Tab labels are ui.plans.tab<Key> (display only; the key is the state).
const TABS = [{ key: 'upcoming', labelKey: 'tabUpcoming' }, { key: 'hosting', labelKey: 'tabHosting' }, { key: 'past', labelKey: 'tabPast' }];

// This is the caller's own complete commitment calendar — every upcoming/
// hosted/past gathering, regardless of timing — distinct from Home's "Your
// Plans" (the next 1-3 things) and from Gatherings' "nearby" tab (browse,
// not commitments).
//
// Explicit decision (Aug 23 2026 Product Coherence Audit P1, CLAUDE.md):
// this screen's own Upcoming/Hosting tabs *do* overlap with Gatherings'
// attending/hosting tabs — same underlying rows, real overlap, not a
// coincidence. Kept as two real, separate screens on purpose: this one is
// a pure, tap-through-only glance ("what's on my calendar," no actions at
// all). SUPERSEDED 2026-09-20: host management (approve/decline/remove,
// edit, cancel, invite, chat, hub) now lives on GatheringDetail, so the
// old "Manage your hosted gatherings" bridge to the Gatherings screen is
// gone -- Plans is preview -> collection -> object detail, nothing else.
export default function PlansScreen({ navigation, route }) {
  const { t, language } = useLanguage();
  const p = (key, vars) => t(`ui.plans.${key}`, vars);
  const { colors, shadow } = useTheme();
  const styles = getStyles(colors, shadow);
  const [tab, setTab] = useState(route?.params?.initialTab ?? 'upcoming');
  const [attending, setAttending] = useState({ upcoming: [], past: [] });
  const [hosting, setHosting] = useState({ upcoming: [], past: [] });
  const [interestedList, setInterestedList] = useState([]);
  // Finding G.1 (Aug 15 2026 connectivity audit): group plans (real
  // jointly-owned business_requests rows) were entirely absent from this
  // screen even though it's meant to be "the caller's own complete
  // commitment calendar" — the only prior way to discover one was a push
  // notification tap.
  const [groupPlans, setGroupPlans] = useState([]);
  // Item 52 ("Build a universal Plan object", CLAUDE.md) -- the two
  // plan_types the `plans` table already models but this screen never
  // showed at all: a solo business request (not yet merged into a Group
  // Plan) and a dating date proposal. See services/plans.js's own header
  // comment for the full scope decision.
  const [businessRequestPlans, setBusinessRequestPlans] = useState([]);
  const [datePlans, setDatePlans] = useState([]);
  const [experiencePlans, setExperiencePlans] = useState([]);
  const [sharedNights, setSharedNights] = useState([]);
  // Item 123: memories each past gathering holds that this viewer may see (server-checked read; {} = no lines).
  const [memoryCounts, setMemoryCounts] = useState({});
  // Item 160: each standalone request's replies, the same tally and line as Home's Your Plans ({} = no line). Read when
  // the rows load (so again each time Plans regains focus), never live.
  const [requestReplyStatus, setRequestReplyStatus] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // utils/loadParts.js: the Interested row is its own part; a failed read keeps the row as it was and is named in a notice
  // (never a silently missing row).
  const [loadFailures, setLoadFailures] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  // The Interested read never fails the whole screen: it answers { ok, list } and only a loaded list replaces the row.
  const settleInterested = () => getMyInterestedGatherings({ strict: true }).then((list) => ({ ok: true, list }), () => ({ ok: false }));
  const applyInterested = (r) => {
    setLoadFailures(r.ok ? [] : ['interested']);
    if (r.ok) setInterestedList(r.list);
  };

  const load = useCallback(async () => {
    try {
      const [attendingData, hostingData, groupPlanData, businessRequestPlanData, datePlanData, experiencePlanData, interestedData] = await Promise.all([
        getMyAttendingGatherings(),
        getMyGatherings(),
        getMyGroupPlans(),
        getMyStandaloneBusinessRequestPlans(),
        getMyDateProposalPlans(),
        getMyExperiencePlans(),
        settleInterested(),
      ]);
      getSharedExperiencePlans().then(setSharedNights).catch(() => {});
      applyInterested(interestedData);
      setAttending(attendingData);
      setHosting(hostingData);
      setGroupPlans(groupPlanData);
      setBusinessRequestPlans(businessRequestPlanData);
      setDatePlans(datePlanData);
      setExperiencePlans(experiencePlanData);
      setLoadError(false);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        try {
          const [attendingData, hostingData, groupPlanData, businessRequestPlanData, datePlanData, interestedData] = await Promise.all([
            getMyAttendingGatherings(),
            getMyGatherings(),
            getMyGroupPlans(),
            getMyStandaloneBusinessRequestPlans(),
            getMyDateProposalPlans(),
            settleInterested(),
          ]);
          if (cancelled) return;
          applyInterested(interestedData);
          setAttending(attendingData);
          setHosting(hostingData);
          setGroupPlans(groupPlanData);
          setBusinessRequestPlans(businessRequestPlanData);
          setDatePlans(datePlanData);
          getSharedExperiencePlans().then((r) => { if (!cancelled) setSharedNights(r); }).catch(() => {});
          setLoadError(false);
        } catch (e) {
          if (!cancelled) setLoadError(true);
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [])
  );

  const openGathering = (gatheringId) => navigation.navigate('GatheringDetail', { gatheringId });

  useEffect(() => {
    const ids = [...attending.past, ...hosting.past].map((g) => g.id);
    let cancelled = false;
    getGatheringMemoryCounts(ids).then((c) => { if (!cancelled) setMemoryCounts(c); }).catch(() => {});
    return () => { cancelled = true; };
  }, [attending.past, hosting.past]);
  useEffect(() => {
    const ids = businessRequestPlans.map((plan) => plan.resulting_business_request_id);
    let cancelled = false;
    getRequestReplyStatuses(ids).then((r) => { if (!cancelled) setRequestReplyStatus(r); }).catch(() => {});
    return () => { cancelled = true; };
  }, [businessRequestPlans]);
  const openGroupPlan = (proposalId) => navigation.navigate('GroupPlan', { proposalId });
  const openBusinessRequest = (requestId) => navigation.navigate('BusinessRequestDetail', { requestId });
  const openDatePlan = (matchId) => navigation.navigate('DateProposal', { matchId });

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const rowsFor = (activeTab) => {
    if (activeTab === 'upcoming') {
      return mergePlanRows([
        ...attending.upcoming.map((g) => ({ gathering: g, status: 'going' })),
        ...hosting.upcoming.map((g) => ({ gathering: g, status: 'hosting' })),
        ...interestedList.map((g) => ({ gathering: g, status: 'maybe' })),
      ]).sort((a, b) => new Date(a.gathering.scheduled_at) - new Date(b.gathering.scheduled_at));
    }
    if (activeTab === 'hosting') {
      return mergePlanRows([
        ...hosting.upcoming.map((g) => ({ gathering: g, status: 'hosting', section: 'Upcoming' })),
        ...hosting.past.map((g) => ({ gathering: g, status: 'hosted', section: 'Past' })),
      ]);
    }
    // past
    return mergePlanRows([
      ...attending.past.map((g) => ({ gathering: g, status: 'attended' })),
      ...hosting.past.map((g) => ({ gathering: g, status: 'hosted' })),
    ]).sort((a, b) => new Date(b.gathering.scheduled_at) - new Date(a.gathering.scheduled_at));
  };

  const rows = rowsFor(tab);

  // Phase 2 of the "Build everything" plan (CLAUDE.md): PlanCard's badge
  // needs the two real signals resolveGatheringPlanStatus() takes --
  // this screen's own legacy per-row status ("going"/"hosting"/
  // "attended"/"hosted") already encodes both, just needs unpacking.
  const ROLE_STATUS_FROM_LEGACY = {
    going: { role: 'attending', isPast: false },
    hosting: { role: 'hosting', isPast: false },
    attended: { role: 'attending', isPast: true },
    hosted: { role: 'hosting', isPast: true },
  };
  // The "hosting" tab is already grouped under real Upcoming/Past section
  // headers, and every row on it is hosting -- a roleLabel there would be
  // redundant. "upcoming" and "past" both merge attending+hosting rows
  // into one sorted list with no separating header, so PlanCard's
  // subtitle needs to carry that real distinction instead.
  const needsRoleLabel = tab !== 'hosting';

  // Real people count where it's actually available -- attending.upcoming
  // rows already carry a real approvedAttendees list (attachApprovedAttendees,
  // gatherings.js), hosting rows of either timing already carry every real
  // gathering_interest row via `interested`. A past attending row has
  // neither fetched (this pass didn't add a new query for it) -- PlanCard
  // already renders correctly with peopleCount omitted.
  const peopleCountFor = (item) => {
    if (item.status === 'going') return Array.isArray(item.gathering.approvedAttendees) || typeof item.gathering.approvedCount === 'number' ? attendingFigure(item.gathering) : null;
    if (item.status === 'hosting' || item.status === 'hosted') {
      return Array.isArray(item.gathering.interested)
        ? attendingFigure(item.gathering, item.gathering.interested.filter((i) => i.status === 'approved').length)
        : null;
    }
    return null;
  };

  const emptyId = { upcoming: 'plans_upcoming', hosting: 'plans_hosting', past: 'plans_past' }[tab];

  const listData = [];
  if (tab === 'hosting') {
    let currentSection = null;
    for (const row of rows) {
      if (row.section !== currentSection) {
        currentSection = row.section;
        listData.push({ type: 'header', key: `header-${currentSection}`, label: currentSection });
      }
      listData.push({ type: 'row', key: row.gathering.id, ...row });
    }
  } else {
    for (const row of rows) {
      listData.push({ type: 'row', key: row.gathering.id, ...row });
    }
  }
  // Group plans have no scheduled_at (real, not fabricated — the shared
  // request has a date + time window, not a gathering-shaped timestamp),
  // so they render as a real, separate set of rows on the Upcoming tab
  // only, never merged into the sortable gathering list above.
  if (tab === 'upcoming') {
    for (const plan of groupPlans) {
      listData.push({ type: 'groupPlanRow', key: `group-plan-${plan.id}`, plan });
    }
  }
  // Real `plans`-table rows (Item 52), each its own block after the gatherings. Idea "397": ONE rule
  // (utils/planHistory.js) puts each on Upcoming or Past from its real time / request state; Past = most recent first.
  if (tab === 'upcoming' || tab === 'past') {
    const now = new Date();
    const onTab = (rows, timeOf) => (tab === 'past' ? orderPlanRows(rows, tab, timeOf) : rows);
    const placedRequests = businessRequestPlans
      .map((plan) => ({ plan, place: businessPlanPlacement(plan, now) }))
      .filter((x) => x.place?.tab === tab);
    for (const { plan, place } of onTab(placedRequests, (x) => x.plan.scheduled_at)) {
      listData.push({ type: 'businessRequestPlanRow', key: `biz-request-plan-${plan.id}`, plan, place });
    }
    for (const plan of datePlans.filter((x) => untimedPlanTab(x) === tab)) {
      listData.push({ type: 'datePlanRow', key: `date-plan-${plan.id}`, plan });
    }
    for (const plan of onTab(experiencePlans.filter((x) => experiencePlanTab(x, now) === tab), (x) => x.scheduled_at)) {
      listData.push({ type: 'experiencePlanRow', key: `experience-plan-${plan.id}`, plan });
    }
    for (const plan of sharedNights.filter((x) => untimedPlanTab(x) === tab)) {
      listData.push({ type: 'sharedNightRow', key: `shared-night-${plan.id}`, plan });
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <Text style={styles.subtitle}>{p('subtitle')}</Text>

      <View style={styles.tabRow}>
        {TABS.map(({ key, labelKey }) => { const label = p(labelKey); return (
          <TouchableOpacity
            key={key}
            style={[styles.tab, tab === key && styles.tabActive]}
            onPress={() => setTab(key)}
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === key }}
          >
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
          </TouchableOpacity>
        ); })}
      </View>

      {loading ? (
        <View>
          <SkeletonFeed count={3} />
        </View>
      ) : loadError ? (
        <LoadErrorState message={p('loadError')} onRetry={load} />
      ) : (
        <FlatList
          data={listData}
          keyExtractor={(row) => `${row.type}-${row.key}`}
          contentContainerStyle={{ padding: spacing.lg }}
          refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
          ListHeaderComponent={loadFailures.length > 0 ? <LoadNotice text={plansLoadNotice(loadFailures)} onRetry={load} /> : null}
          ListEmptyComponent={(tab === 'upcoming' && loadFailures.includes('interested')) ? null : (
            <FadeInState opportunity style={styles.emptyState}>
              <EmptyCopy id={emptyId} />
              {/* Item 56 ("no dead ends"): a real next action per tab
                  instead of leaving the user with nothing to do. */}
              <View style={styles.emptyActionsRow}>
                {tab === 'hosting' ? (
                  <TouchableOpacity onPress={() => navigation.navigate('CreateGathering')} accessibilityLabel={p('hostA11y')} accessibilityRole="button">
                    <Text style={styles.emptyActionText}>{p('hostCta')}</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity onPress={() => openExploreDiscover(navigation)} accessibilityLabel={p('exploreA11y')} accessibilityRole="button">
                    <Text style={styles.emptyActionText}>{p('exploreCta')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </FadeInState>
          )}
          renderItem={({ item }) => {
            if (item.type === 'header') {
              return <Text style={styles.sectionHeader}>{item.label}</Text>;
            }
            if (item.type === 'groupPlanRow') {
              const plan = item.plan;
              return (
                <PlanCard
                  icon={categoryStyleFor(plan.category).icon}
                  iconColor={categoryStyleFor(plan.category).color}
                  title={plan.raw_text}
                  roleLabel={p('groupPlan')}
                  dateTimeText={plan.date ? displayHeroWhen(plan.date, language) : null}
                  peopleCount={plan.party_size}
                  status={resolveGroupPlanStatus(plan.status)}
                  onPress={() => openGroupPlan(plan.group_plan_id)}
                  style={styles.planCardSpacing}
                />
              );
            }
            if (item.type === 'businessRequestPlanRow') {
              const plan = item.plan;
              const category = plan.business_requests?.category ?? null;
              return (
                <PlanCard
                  icon={categoryStyleFor(category).icon}
                  iconColor={categoryStyleFor(category).color}
                  title={plan.title || p('businessRequestFallback')}
                  roleLabel={p('businessRequest')}
                  dateTimeText={plan.scheduled_at ? displayHeroWhen(plan.scheduled_at, language) : null}
                  peopleCount={plan.party_size}
                  venueName={item.place.closed ? t('ui.actions.requestExpired') : placeStatusLine(requestReplyStatus[plan.resulting_business_request_id])}
                  status={item.place.status}
                  onPress={() => openBusinessRequest(plan.resulting_business_request_id)}
                  style={styles.planCardSpacing}
                />
              );
            }
            if (item.type === 'sharedNightRow') {
              return (
                <PlanCard
                  icon="✨"
                  title={item.plan.title || p('nightOutFallback')}
                  roleLabel={item.plan.hostName ? p('nightOutSharedBy', { name: item.plan.hostName }) : p('nightOutShared')}
                  status={resolvePlanTableStatus(item.plan.status)}
                  onPress={() => navigation.navigate('SharedNight', { planId: item.plan.id })}
                  style={styles.planCardSpacing}
                />
              );
            }
            if (item.type === 'experiencePlanRow') {
              return (
                <PlanCard
                  icon="✨"
                  title={item.plan.title || p('yourNight')}
                  roleLabel={p('nightOut')}
                  status={resolvePlanTableStatus(item.plan.status)}
                  onPress={() => navigation.navigate('PlanDetail', { planId: item.plan.id })}
                  style={styles.planCardSpacing}
                />
              );
            }
            if (item.type === 'datePlanRow') {
              const plan = item.plan;
              const matchId = plan.date_proposals?.match_id;
              // Item 59 fix (Thursday acceptance test, Journey B): a
              // proposal-sourced plan isn't always romantic -- a "Plan
              // Something Together" made from a Friends-tab connection is
              // plan_type 'friend_hangout', not 'dating_date'
              // (20261015_friend_sourced_plan_type_fix.sql). Rendering it
              // with a heart icon and "Date" label was the actual
              // "no dating language in Friends" bug the journey trace found.
              const isFriendHangout = plan.plan_type === 'friend_hangout';
              return (
                <PlanCard
                  icon={isFriendHangout ? '🤝' : '💗'}
                  title={plan.title || (isFriendHangout ? p('hangoutFallback') : p('dateFallback'))}
                  roleLabel={isFriendHangout ? p('hangout') : p('date')}
                  status={resolvePlanTableStatus(plan.status)}
                  onPress={() => matchId && openDatePlan(matchId)}
                  style={styles.planCardSpacing}
                />
              );
            }
            const g = item.gathering;
            const legacy = ROLE_STATUS_FROM_LEGACY[item.status] ?? { role: 'attending', isPast: false };
            // Item 122: a past row says Completed only once it is really over (item 34's one rule, isGatheringOver); one
            // that has started but is still going stays Confirmed.
            const status = item.status === 'maybe' ? null : resolveGatheringPlanStatus({ ...legacy, isPast: legacy.isPast && isGatheringOver(g) });
            // Item 123: Plans -> Past only; a completed gathering with memories says "📸 N memories" (static) and the
            // whole card opens them directly (GatheringDetail with its Memories viewer open). None = the normal card.
            const memoryCount = tab === 'past'
              ? memoryCountFor({ ...g, isHost: item.status === 'hosted', myStatus: item.status === 'attended' ? 'approved' : null }, memoryCounts[g.id])
              : null;
            return (
              <PlanCard
                icon={categoryStyleFor(g.interest_tag).icon}
                iconColor={categoryStyleFor(g.interest_tag).color}
                title={g.title}
                roleLabel={needsRoleLabel ? GATHERING_STATUS_META[item.status]?.label : null}
                dateTimeText={displayGatheringWhen(g, language)}
                peopleCount={peopleCountFor(item)}
                hostingPartnerId={g.hosting_partner_id}
                status={status}
                extraLine={memoryCount ? t('ui.gatheringMemories.count', { count: memoryCount }) : null}
                onPress={() => (memoryCount ? navigation.navigate('GatheringDetail', { gatheringId: g.id, openMemories: true }) : openGathering(g.id))}
                style={styles.planCardSpacing}
              />
            );
          }}
        />
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  subtitle: { color: colors.textTertiary, fontSize: 13, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  tabRow: { flexDirection: 'row', paddingHorizontal: spacing.lg, marginTop: spacing.md, gap: spacing.xs },
  tab: { paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.full, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  tabActive: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  tabText: { color: colors.textSecondary, fontWeight: '600', fontSize: 12 },
  tabTextActive: { color: colors.onPrimary },
  sectionHeader: { ...typography.caption, color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: spacing.md, marginBottom: spacing.sm },
  // PlanCard (Phase 2 of the "Build everything" plan) renders its own
  // icon/title/subtitle/badge internally -- this screen only supplies the
  // outer card chrome its old bespoke rows used to have, via PlanCard's
  // own `style` override.
  planCardSpacing: {
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm,
  },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl ?? 48 },
  emptyEmoji: { fontSize: 32, marginBottom: spacing.sm },
  emptyText: { color: colors.textTertiary, fontSize: 13, textAlign: 'center', paddingHorizontal: spacing.lg },
  emptyActionsRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  emptyActionText: { color: colors.primaryText, fontWeight: '700', fontSize: 13 },
});
