import { businessReplyTitle, acceptedReplyTitle } from '../utils/offerCopy';
import { presentRecoverableError } from '../utils/recoverableError';
import EmptyCopy from '../components/EmptyCopy';
import React, { useState, useCallback, useEffect } from 'react';
import { View, Text, FlatList, StyleSheet, SafeAreaView, TouchableOpacity, Image, Alert } from 'react-native';
import FadeInState from '../components/FadeInState';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { readRelationshipIntentions, withIntention } from '../services/peopleRead';
import { getSignedPhotoUrl } from '../services/photos';
import { isPremium } from '../services/purchases';
import { calculateCompatibility } from '../services/compatibility';
import { sendNoticeTo } from '../services/noticeActions';
import { getNearbyMatches } from '../services/proximity';
import { getPendingFriendRequests, respondToFriendRequest } from '../services/friends';
import { MatchAnimation, PullToRefresh, SkeletonFeed } from '../motion';
import { getFollowedBusinessUpdates } from '../services/brandOffers';
import { getMyBusinessEcosystemActivity, formatOfferSummary } from '../services/businessFulfillment';
import { getMyReportUpdates } from '../services/reportUpdates';
import { getAllPendingRequests, approveInterest, getUpcomingReminders } from '../services/gatherings';
import { getMyReceivedInvites, respondToInvite } from '../services/invites';
import { expiredInviteLabel } from '../utils/inviteExpiry';
import { getMyPendingGroupPlanInvites } from '../services/groupPlans';
import LoadErrorState from '../components/LoadErrorState';
import TabHeaderActions from '../components/TabHeaderActions';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { typography, spacing, radius } from '../theme';
import { inviteAction } from '../utils/primaryAction';
import { recommendationContext, contextItem, PEOPLE_FRIENDS } from '../utils/recommendationContext';
import { openDestination } from '../services/openDestination';
import { activityLoadNotice } from '../utils/homeLoadNotice';
import { loadParts } from '../utils/loadParts';
import LoadNotice from '../components/LoadNotice';
import { displayAgo } from '../i18n/display';
import useCategoryNames from '../hooks/useCategoryNames';
import { disabledButtonStyle } from '../constants/buttonStates';
import { openExploreDiscover } from '../utils/discoverEntry';

// A genuinely unified feed — notices/waves, recent crossed paths,
// and other activity all interleaved by recency into one
// chronological list, rather than scattered across separate places
// to check.
// IA restructure round 3, Phase 2: three real top-level clusters —
// "Needs Your Attention" (Connection Requests + Invitations, each keeping
// its own sub-label), "Today" (the same-day gathering nudge, unchanged
// content/behavior), and "Earlier" (the existing chronological notices/
// sightings/business-update feed, now with a real header instead of none).
// Business-update notices deliberately stay in "Earlier", not folded into
// "Needs Your Attention" — business_updates has no urgency/actionable flag
// anywhere in its schema (just title/body/created_at), so there's no real
// signal to sort on; scoping "Needs Your Attention" to requests/invitations
// only is what the data actually supports, not an invented distinction.
// Phase 6 ("Build everything" plan, CLAUDE.md): "Earlier" also carries real
// business-request/offer ecosystem events (a business's own reply, an
// accepted offer, a confirmed reservation) — see getMyBusinessEcosystemActivity()
// — interleaved by the same real timestamp as everything else here, not a
// separate section.
// `initialSubSection` (e.g. Home's pending-invites banner deep-linking into
// the real Activity tab) still brings the requested content to the front —
// either promoting the whole Today cluster ahead of Needs Your Attention,
// or reordering which sub-group leads inside it — without
// hiding anything else.

export default function ActivityScreen({ navigation, route, initialSubSection: initialSubSectionProp }) {
  const { colors, shadow } = useTheme();
  const { t, language } = useLanguage();
  const names = useCategoryNames(); // category names in the person's language (display only)
  const styles = getStyles(colors, shadow);
  // Reached two ways: as the real bottom-tab route (name 'Activity',
  // Phase 5's bottom-nav restructuring) and as the standalone pushed
  // 'Notices' route (e.g. a cold-start push tap) -- initialSubSection
  // falls back to route.params for the direct-navigation case, and the
  // header's Messages/Profile icons only render for the real tab, not
  // a pushed 'Notices' screen that already has its own back chevron.
  const initialSubSection = initialSubSectionProp ?? route?.params?.initialSubSection;
  const showHeaderActions = route?.name === 'Activity';
  const [items, setItems] = useState([]);
  const [premium, setPremium] = useState(false);
  const [photoUrls, setPhotoUrls] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadFailures, setLoadFailures] = useState([]);
  // Needs Your Attention's own parts (utils/loadParts.js): a failed one keeps what it showed and is named in the notice,
  // never shown as "no requests".
  const [attentionFailures, setAttentionFailures] = useState({ requests: [], invitations: [] });
  const [refreshing, setRefreshing] = useState(false);
  const [compatScores, setCompatScores] = useState({});
  const [noticedBackIds, setNoticedBackIds] = useState({});
  const [respondedFriendIds, setRespondedFriendIds] = useState({});
  const [celebratingFriend, setCelebratingFriend] = useState(null);

  // Connection Requests — pending gathering_interest rows for
  // gatherings the caller hosts (formerly Inbox's "Requests" tab).
  const [connectionRequests, setConnectionRequests] = useState([]);
  const [requestPhotoUrls, setRequestPhotoUrls] = useState({});

  // Invitations — pending friend requests + pending gathering/community
  // invites, combined (formerly Inbox's "Invites" tab). Group plan
  // invites joined the same combined list per Finding G.1 (Aug 15 2026
  // connectivity audit) — previously only reachable via a push tap.
  const [friendRequests, setFriendRequests] = useState([]);
  const [friendRequestPhotoUrls, setFriendRequestPhotoUrls] = useState({});
  const [socialInvites, setSocialInvites] = useState([]);
  const [groupPlanInvites, setGroupPlanInvites] = useState([]);

  // Upcoming — a same-day nudge, not a second calendar. Home's own
  // "Your Plans" section is the canonical place for every upcoming
  // commitment regardless of when it is; this group only ever shows
  // gatherings starting within the next ~12h (see getUpcomingReminders'
  // own comment) and renders nothing at all when there's nothing that
  // near-term — an attention surface, not a duplicate of Home's list.
  const [reminders, setReminders] = useState([]);

  // Within the "Needs Your Attention" cluster: which sub-group leads.
  const attentionSubOrder = initialSubSection === 'invitations' ? ['invitations', 'requests'] : ['requests', 'invitations'];
  // Top-level cluster order: deep-linking to "reminders" promotes the whole
  // "Today" cluster ahead of "Needs Your Attention".
  const clusterOrder = initialSubSection === 'reminders' ? ['today', 'needsAttention'] : ['needsAttention', 'today'];

  const load = useCallback(async () => {
    try {
    const { data: sessionData } = await supabase.auth.getSession();
    const myId = sessionData?.session?.user?.id;
    if (myId) {
      supabase.from('profiles').update({ last_activity_check: new Date().toISOString() }).eq('id', myId);
    }

    // Every one of these only needs myId, not each other's result -- they
    // were only ever chained one after another, which meant this screen's
    // own loading spinner stayed up for the sum of ~8 round trips instead
    // of the slowest one (the same bug already found and fixed on Home).
    // Fired together instead; the filtering/scoring/sorting that combines
    // their results stays as synchronous logic below, once they've all
    // resolved.
    // A failed source is recorded, not turned into "nothing happened" (global rule 7).
    const failed = [];
    const settle = (promise, key) => promise.catch((e) => { failed.push(key); console.error(`activity: ${key} failed`, e); return []; });
    const [
      premiumStatus,
      { data: myProfile },
      { data: existingMatches },
      { data: blockedByMe, error: blockErrA },
      { data: blockedMe, error: blockErrB },
      { data: noticesRows },
      sightings,
      businessUpdates,
      businessEcosystemItems,
      reportUpdateItems,
    ] = await Promise.all([
      isPremium().catch(() => false),
      readMyProfile('interests, basics, relationship_intention'),
      supabase.from('matches').select('user_a, user_b').or(`user_a.eq.${myId},user_b.eq.${myId}`),
      supabase.from('blocks').select('blocked_id').eq('blocker_id', myId),
      supabase.from('blocks').select('blocker_id').eq('blocked_id', myId),
      // Scalability audit step 10: was unbounded. Same plain-cap treatment
      // as getCommunityMembers()/getPublicCommunities() (locked decision
      // 6) — no "load more" UI exists or is demanded today for this feed.
      supabase
        .from('notices')
        .select('id, from_user, created_at, is_super, profiles!notices_from_user_fkey(id, display_name, photo_url, interests, basics)')
        .eq('to_user', myId)
        .order('created_at', { ascending: false })
        .limit(200),
      settle(getNearbyMatches(), 'people'),
      settle(getFollowedBusinessUpdates(), 'businessUpdates'),
      // Phase 6 of the "build everything" plan (CLAUDE.md): "Activity as
      // ecosystem memory" — real business-request/offer status-change
      // events (a business's own reply, an accepted offer, a confirmed
      // reservation), interleaved into the same chronological feed as
      // every other real signal here, not a separate section.
      settle(getMyBusinessEcosystemActivity(myId), 'businessActivity'),
      // Reporter feedback (20270397): the person's own reports, "Report received" -> "Review completed", ids + times only.
      settle(getMyReportUpdates(), 'reportUpdates'),
    ]);
    setPremium(premiumStatus);

    const matchedUserIds = new Set(
      (existingMatches ?? []).map((m) => (m.user_a === myId ? m.user_b : m.user_a))
    );
    const excludedUserIds = new Set([
      ...(blockedByMe ?? []).map((b) => b.blocked_id),
      ...(blockedMe ?? []).map((b) => b.blocker_id),
    ]);

    // Owner 2026-12-06: blocks that couldn't be read = no notices shown (never one from a blocked person) + the notice line.
    const blocksUnknown = !!(blockErrA || blockErrB);
    if (blocksUnknown) failed.push('notices');
    // relationship_intention is never embedded (20270463: an embed naming it fails as a whole); read where visible.
    const noticeIntentions = await readRelationshipIntentions((noticesRows ?? []).map((n) => n.from_user));
    const noticesData = (noticesRows ?? []).map((n) => ({ ...n, profiles: withIntention(n.profiles, noticeIntentions) }));
    const filteredNotices = blocksUnknown ? [] : (noticesData ?? []).filter((n) => !matchedUserIds.has(n.from_user) && !excludedUserIds.has(n.from_user));

    const noticeItems = filteredNotices.map((n) => ({
      type: 'notice',
      key: `notice-${n.id}`,
      timestamp: n.created_at,
      raw: n,
    }));

    const sightingItems = sightings.slice(0, 10).map((s) => ({
      type: 'sighting',
      key: `sighting-${s.id}`,
      timestamp: s.last_seen_at,
      raw: s,
    }));

    const businessUpdateItems = businessUpdates.map((u) => ({
      type: 'business_update',
      key: `business-${u.id}`,
      timestamp: u.created_at,
      raw: u,
    }));

    // Friend requests are no longer interleaved into this chronological
    // feed — they now render in the "Invitations" group below instead,
    // alongside gathering/community invites, so they aren't shown twice.
    const allItems = [...noticeItems, ...sightingItems, ...businessUpdateItems, ...businessEcosystemItems, ...reportUpdateItems].sort(
      (a, b) => new Date(b.timestamp) - new Date(a.timestamp)
    );

    setItems(allItems);

    const urlEntries = await Promise.all(
      allItems.map(async (item) => {
        const path = item.raw.profiles?.photo_url;
        if (!path) return [item.key, null];
        const url = await getSignedPhotoUrl(path);
        return [item.key, url];
      })
    );
    setPhotoUrls(Object.fromEntries(urlEntries));

    const scoreEntries = noticeItems.map((item) => [item.key, calculateCompatibility(myProfile, item.raw.profiles)]);
    setCompatScores(Object.fromEntries(scoreEntries));

    setLoadFailures(failed);
    setLoadError(false);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadConnectionRequests = useCallback(async () => {
    try {
      const { values, failed } = await loadParts({ joinRequests: () => getAllPendingRequests({ strict: true }) });
      setAttentionFailures((cur) => ({ ...cur, requests: failed }));
      if (failed.length) return;
      const results = values.joinRequests;
      setConnectionRequests(results);
      const urlEntries = await Promise.all(
        results.map(async (r) => {
          const path = r.profiles?.photo_url;
          if (!path) return [r.id, null];
          const url = await getSignedPhotoUrl(path);
          return [r.id, url];
        })
      );
      setRequestPhotoUrls(Object.fromEntries(urlEntries));
    } catch (e) {
      console.error('loadConnectionRequests failed', e);
    }
  }, []);

  const loadInvitations = useCallback(async () => {
    try {
      const { values, failed } = await loadParts({
        friendRequests: () => getPendingFriendRequests({ strict: true }),
        invitations: () => getMyReceivedInvites({ strict: true }),
        groupPlanInvites: () => getMyPendingGroupPlanInvites({ strict: true }),
      });
      setAttentionFailures((cur) => ({ ...cur, invitations: failed }));
      if ('invitations' in values) setSocialInvites(values.invitations);
      if ('groupPlanInvites' in values) setGroupPlanInvites(values.groupPlanInvites);
      if (!('friendRequests' in values)) return;
      const friends = values.friendRequests;
      setFriendRequests(friends);
      const urlEntries = await Promise.all(
        friends.map(async (f) => {
          if (!f.photo_url) return [f.friendshipId, null];
          const url = await getSignedPhotoUrl(f.photo_url);
          return [f.friendshipId, url];
        })
      );
      setFriendRequestPhotoUrls(Object.fromEntries(urlEntries));
    } catch (e) {
      console.error('loadInvitations failed', e);
    }
  }, []);

  const loadReminders = useCallback(async () => {
    try {
      const results = await getUpcomingReminders();
      setReminders(results);
    } catch (e) {
      console.error('loadReminders failed', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      loadConnectionRequests();
      loadInvitations();
      loadReminders();
    }, [load, loadConnectionRequests, loadInvitations, loadReminders])
  );

  // A push tap for Activity while Activity is already showing refreshes it in place (openOnTop sets a fresh openedAt
  // instead of stacking a second Activity); focus effects do not fire on a screen that is already focused.
  const openedAt = route?.params?.openedAt;
  useEffect(() => {
    if (!openedAt) return;
    load();
    loadConnectionRequests();
    loadInvitations();
    loadReminders();
  }, [openedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every part that failed, from the feed and from Needs Your Attention: one notice, one Try again for all of them.
  const allLoadFailures = [...loadFailures, ...attentionFailures.requests, ...attentionFailures.invitations];
  function reloadAll() {
    load();
    loadConnectionRequests();
    loadInvitations();
  }

  async function onRefresh() {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRefreshing(true);
    await Promise.all([load(), loadConnectionRequests(), loadInvitations(), loadReminders()]);
    setRefreshing(false);
  }

  function formatTimeUntil(iso) {
    const diffMs = new Date(iso).getTime() - Date.now();
    const diffHours = Math.round(diffMs / (60 * 60 * 1000));
    if (diffHours < 1) return t('ui.activity.startingSoon');
    return t('ui.activity.inHours', { count: diffHours });
  }

  // The reminder's role line, from the structured fields (the service's English `role` is kept for other callers).
  function reminderRole(item) {
    if (item.isHost) return t('ui.activity.youreHosting');
    return item.hostName ? t('ui.activity.hostedBy', { name: item.hostName }) : t('ui.activity.hostedByUnknown');
  }

  async function handleApproveConnectionRequest(request) {
    try {
      const result = await approveInterest(request.id);
      if (result?.status === 'waitlisted') {
        Alert.alert(t('ui.activity.gatheringFullTitle'), t('ui.activity.gatheringFullBody'));
      }
      loadConnectionRequests();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleApproveConnectionRequest(request) });
    }
  }

  async function handleRespondSocialInvite(invite, accept) {
    try {
      await respondToInvite(invite.id, accept);
      loadInvitations();
      if (accept) {
        // the accepted invitation opens its object through the shared destination rule
        const kind = invite.inviteType === 'gathering' ? 'gathering' : 'community';
        openDestination(navigation, recommendationContext(contextItem(kind, { id: invite.targetId, title: invite.targetTitle, name: invite.targetTitle })).destination);
      }
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleRespondSocialInvite(invite, accept) });
    }
  }

  // Unlike MatchesScreen's identical-looking badge (a real TouchableOpacity
  // opening the compatibility report), this text is a passive stat inside an
  // already-tappable row, not its own tap target — so it never uses brand
  // coral, only the "great match" success color when it applies.
  function compatibilityColor(score) {
    if (score >= 70) return colors.success;
    return colors.textSecondary;
  }

  function handleCardPress(item) {
    const userId = item.type === 'notice' ? item.raw.from_user : item.raw.otherUserId;
    if (premium || item.type === 'sighting') {
      navigation.navigate('ViewProfile', { userId });
    } else {
      navigation.navigate('Paywall');
    }
  }

  async function handleNoticeBack(item) {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await sendNoticeTo(item.raw.from_user, false);
      setNoticedBackIds((prev) => ({ ...prev, [item.key]: true }));
      Alert.alert(t('ui.activity.matchTitle'), t('ui.activity.matchBody', { name: item.raw.profiles?.display_name }), [
        { text: t('ui.activity.keepBrowsing'), style: 'cancel' },
        { text: t('ui.activity.sendMessage'), onPress: () => navigation.navigate('Messages') },
      ]);
      load();
    } catch (e) {
      if (e.message === 'ALREADY_SENT') {
        load();
      } else {
        presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleNoticeBack(item) });
      }
    }
  }

  async function handleFriendRespond(friendReq, accept) {
    try {
      await respondToFriendRequest(friendReq.friendshipId, accept);
      setRespondedFriendIds((prev) => ({ ...prev, [friendReq.friendshipId]: true }));
      // Connection (🤝, per the Nearby Motion Language): the same real "you're now
      // friends" moment the friend-discovery swipe flow already shows on a mutual
      // match -- this is the identical real outcome, just reached from Activity.
      if (accept) setCelebratingFriend(friendReq);
      loadInvitations();
    } catch (e) {
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => handleFriendRespond(friendReq, accept) });
    }
  }

  function formatTimeAgo(iso) {
    const ago = displayAgo(iso, language);
    return ago ? ago.charAt(0).toUpperCase() + ago.slice(1) : '';
  }

  // Combined so "Invitations" reflects real invites of every kind this
  // app actually has (friend requests + gathering/community invites +,
  // per Finding G.1, group-plan invites).
  const combinedInvites = [
    ...friendRequests.filter((f) => !respondedFriendIds[f.friendshipId]).map((f) => ({ kind: 'friend', ...f })),
    ...socialInvites.map((i) => ({ kind: 'social', ...i })),
    ...groupPlanInvites.map((g) => ({ kind: 'groupPlan', ...g })),
  ];

  function renderGroup(groupName) {
    if (groupName === 'requests' && connectionRequests.length > 0) {
      return (
        <View key="requests" style={styles.group}>
          <Text style={styles.groupHeader}>{t('ui.activity.connectionRequests', { count: connectionRequests.length })}</Text>
          {connectionRequests.map((item) => (
            <View key={item.id} style={styles.row}>
              {requestPhotoUrls[item.id] ? (
                <Image source={{ uri: requestPhotoUrls[item.id] }} style={styles.rowAvatar} />
              ) : (
                <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.profiles?.display_name}</Text>
                <Text style={styles.rowSubtitle}>{t('ui.activity.wantsToJoin', { title: item.gatherings?.title })}</Text>
              </View>
              <TouchableOpacity
                style={styles.textButton}
                onPress={() => handleApproveConnectionRequest(item)}
                accessibilityLabel={t('ui.activity.approveA11y', { name: item.profiles?.display_name })}
                accessibilityRole="button"
              >
                <Text style={styles.textButtonLabel}>{t('ui.activity.approve')}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      );
    }

    if (groupName === 'invitations' && combinedInvites.length > 0) {
      return (
        <View key="invitations" style={styles.group}>
          <Text style={styles.groupHeader}>{t('ui.activity.invitations', { count: combinedInvites.length })}</Text>
          {combinedInvites.map((item) => item.kind === 'groupPlan' ? (
            <TouchableOpacity
              key={`group-plan-${item.proposalId}`}
              style={styles.row}
              onPress={() => navigation.navigate('GroupPlan', { proposalId: item.proposalId })}
              accessibilityLabel={t('ui.activity.groupPlanA11y', { name: item.initiatorName })}
              accessibilityRole="button"
            >
              <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.initiatorName}</Text>
                <Text style={styles.rowSubtitle}>{t('ui.activity.groupPlanLine', { category: names.tag(item.category) })}</Text>
              </View>
              <View style={styles.textButton}>
                <Text style={styles.textButtonLabel}>{t('ui.activity.viewRespond')}</Text>
              </View>
            </TouchableOpacity>
          ) : item.kind === 'friend' ? (
            <View key={`friend-${item.friendshipId}`} style={styles.row}>
              {friendRequestPhotoUrls[item.friendshipId] ? (
                <Image source={{ uri: friendRequestPhotoUrls[item.friendshipId] }} style={styles.rowAvatar} />
              ) : (
                <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
              )}
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.display_name}</Text>
                <Text style={styles.rowSubtitle}>{t('ui.activity.wantsFriends')}</Text>
              </View>
              <TouchableOpacity
                style={styles.textButton}
                onPress={() => handleFriendRespond(item, true)}
                accessibilityLabel={t('ui.activity.acceptFriendA11y', { name: item.display_name })}
                accessibilityRole="button"
              >
                <Text style={styles.textButtonLabel}>{t('ui.common.accept')}</Text>
              </TouchableOpacity>
            </View>
          ) : inviteAction(item).kind === 'dismiss' ? (
            // Item 73: the invite's action comes from its state (utils/primaryAction.js inviteAction).
            <View key={`social-${item.id}`} style={styles.row}>
              <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{expiredInviteLabel(item, language).title}</Text>
                <Text style={styles.rowSubtitle}>{item.targetTitle} · {expiredInviteLabel(item, language).detail}</Text>
              </View>
              <TouchableOpacity
                style={[styles.textButton, styles.declineTextButton]}
                onPress={() => handleRespondSocialInvite(item, false)}
                accessibilityLabel={t('ui.activity.dismissExpiredA11y', { title: item.targetTitle })}
                accessibilityRole="button"
              >
                <Text style={styles.declineTextButtonLabel}>{inviteAction(item).label}</Text>
              </TouchableOpacity>
            </View>
          ) : inviteAction(item).kind !== 'accept' ? null : (
            <View key={`social-${item.id}`} style={styles.row}>
              <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.inviterName}</Text>
                <Text style={styles.rowSubtitle}>
                  {t(item.inviteType === 'gathering' ? 'ui.activity.invitedGathering' : 'ui.activity.invitedCommunity', { title: item.targetTitle })}
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.textButton, styles.declineTextButton]}
                onPress={() => handleRespondSocialInvite(item, false)}
                accessibilityLabel={t('ui.activity.declineInviteA11y', { title: item.targetTitle })}
                accessibilityRole="button"
              >
                <Text style={styles.declineTextButtonLabel}>{inviteAction(item).alternatives[0].label}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.textButton}
                onPress={() => handleRespondSocialInvite(item, true)}
                accessibilityLabel={t('ui.activity.acceptInviteA11y', { title: item.targetTitle })}
                accessibilityRole="button"
              >
                <Text style={styles.textButtonLabel}>{inviteAction(item).label}</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      );
    }

    if (groupName === 'reminders' && reminders.length > 0) {
      return (
        <View key="reminders" style={styles.group}>
          {reminders.map((item) => (
            <TouchableOpacity
              key={item.id}
              style={styles.row}
              onPress={() => openDestination(navigation, recommendationContext(contextItem('gathering', { id: item.id, title: item.title })).destination)}
              accessibilityLabel={`${item.title}, ${formatTimeUntil(item.scheduledAt)}`}
              accessibilityRole="button"
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{item.title}</Text>
                <Text style={styles.rowSubtitle}>{reminderRole(item)} · {formatTimeUntil(item.scheduledAt)}</Text>
                <Text style={styles.viewLink}>{t('ui.activity.viewPlan')}</Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>
      );
    }

    return null;
  }

  function renderNeedsAttentionCluster() {
    if (connectionRequests.length === 0 && combinedInvites.length === 0) return null;
    return (
      <View key="needsAttention" style={styles.cluster}>
        <Text style={styles.clusterHeader}>{t('ui.activity.needsAttention')}</Text>
        {attentionSubOrder.map((groupName) => renderGroup(groupName))}
      </View>
    );
  }

  function renderTodayCluster() {
    if (reminders.length === 0) return null;
    return (
      <View key="today" style={styles.cluster}>
        <Text style={styles.clusterHeader}>{t('ui.activity.today', { count: reminders.length })}</Text>
        {renderGroup('reminders')}
      </View>
    );
  }

  const hasAnyGroupContent = connectionRequests.length > 0 || combinedInvites.length > 0 || reminders.length > 0;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <Text style={[styles.headerTitle, { flex: 1 }]} accessibilityRole="header">{t('ui.activity.title')}</Text>
          {showHeaderActions && <TabHeaderActions navigation={navigation} />}
        </View>
      </View>

      {/* Device test 2026-11-27 (item 30): the upsell shows only beside something it actually unlocks (a locked notice or
          wave), never over an empty Activity; Premium stays reachable from Settings and every locked row. */}
      {!premium && items.some((i) => i.type === 'notice') && (
        <TouchableOpacity
          style={styles.upsell}
          onPress={() => navigation.navigate('Paywall')}
          activeOpacity={0.85}
          accessibilityLabel={`${t('notices.unlockPremium')}. ${t('notices.unlockPremiumText')}`}
          accessibilityRole="button"
        >
          <Text style={styles.upsellIcon}>✨</Text>
          <View style={{ flex: 1 }}>
            <Text style={styles.upsellTitle}>{t('notices.unlockPremium')}</Text>
            <Text style={styles.upsellText}>{t('notices.unlockPremiumText')}</Text>
          </View>
          <Text style={styles.upsellArrow}>›</Text>
        </TouchableOpacity>
      )}

      {!loading && !loadError && (
        <LoadNotice
          text={activityLoadNotice(allLoadFailures)}
          onRetry={reloadAll}
          style={{ marginHorizontal: spacing.lg }}
        />
      )}

      {loading ? (
        <SkeletonFeed variant="grid" count={4} />
      ) : loadError ? (
        <LoadErrorState message={t('ui.activity.loadError')} onRetry={load} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.key}
          contentContainerStyle={{ padding: spacing.lg }}
          refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
          ListHeaderComponent={(hasAnyGroupContent || items.length > 0) ? (
            <View style={{ marginBottom: spacing.md }}>
              {clusterOrder.map((cluster) => cluster === 'needsAttention' ? renderNeedsAttentionCluster() : renderTodayCluster())}
              {items.length > 0 && <Text style={styles.clusterHeader}>{t('ui.activity.earlier')}</Text>}
            </View>
          ) : null}
          ListEmptyComponent={(hasAnyGroupContent || allLoadFailures.length > 0) ? null : (
            <FadeInState opportunity style={styles.emptyState}>
              <EmptyCopy id="activity" />
              {/* Thursday plan item 25: a real next action instead of a
                  dead end while waiting for something to show up here. */}
              <View style={styles.emptyActionsRow}>
                <TouchableOpacity onPress={() => openExploreDiscover(navigation)} accessibilityLabel={t('ui.activity.exploreA11y')} accessibilityRole="button">
                  <Text style={styles.emptyActionText}>{t('ui.activity.exploreCta')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => navigation.navigate('Discover', { ...PEOPLE_FRIENDS })} accessibilityLabel={t('ui.activity.peopleA11y')} accessibilityRole="button">
                  <Text style={styles.emptyActionText}>{t('ui.activity.peopleCta')}</Text>
                </TouchableOpacity>
              </View>
            </FadeInState>
          )}
          renderItem={({ item }) => {
            if (item.type === 'report_update') {
              // Private status of the person's own report: no destination, no outcome, nothing about another account.
              const title = t(item.raw.titleKey);
              return (
                <View style={styles.row} accessible accessibilityLabel={`${title}, ${formatTimeAgo(item.timestamp)}`}>
                  <View style={[styles.rowAvatar, styles.avatarPlaceholder, { justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ fontSize: 20 }}>{item.raw.state === 'completed' ? '✓' : '🛡️'}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{title}</Text>
                    <Text style={styles.rowSubtitle}>{formatTimeAgo(item.timestamp)}</Text>
                  </View>
                </View>
              );
            }

            if (item.type === 'business_update') {
              const u = item.raw;
              return (
                <TouchableOpacity
                  style={styles.row}
                  onPress={() => openDestination(navigation, recommendationContext(contextItem('business', { id: u.partner_id })).destination)}
                  accessibilityLabel={`${u.brand_partners?.name}: ${u.title}`}
                  accessibilityRole="button"
                >
                  <View style={[styles.rowAvatar, styles.avatarPlaceholder, { justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ fontSize: 20 }}>📣</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{u.brand_partners?.name}: {u.title}</Text>
                    {u.body ? <Text style={styles.rowSubtitle}>{u.body}</Text> : null}
                  </View>
                </TouchableOpacity>
              );
            }

            if (item.type === 'business_reply' || item.type === 'business_offer_accepted' || item.type === 'business_reservation_confirmed') {
              const { offer, request, partnerName } = item.raw;
              const icon = item.type === 'business_reply' ? '💬' : item.type === 'business_offer_accepted' ? '✅' : '📅';
              const title = item.type === 'business_reply'
                ? businessReplyTitle(partnerName, offer)
                : item.type === 'business_offer_accepted'
                  ? acceptedReplyTitle(partnerName, offer)
                  : t('ui.activity.reservationConfirmed', { name: partnerName || t('ui.offerCopy.aLocalBusiness') });
              const subtitleParts = [formatOfferSummary(offer, language), request?.raw_text].filter(Boolean);
              // Shared context layer: the row's destination and action come from the one context object. Transactional, so no
              // recommendation reason; the action exists only while the offer can still be taken AND its request is readable.
              const ctx = recommendationContext(contextItem('business_offer', { ...offer, request_id: request?.id ?? null }));
              const action = item.type === 'business_reply' ? ctx.action : null;
              return (
                <TouchableOpacity
                  style={styles.row}
                  onPress={() => openDestination(navigation, ctx.destination)}
                  disabled={!ctx.destination}
                  accessibilityLabel={`${title}${subtitleParts.length > 0 ? `, ${subtitleParts.join(', ')}` : ''}`}
                  accessibilityRole="button"
                >
                  <View style={[styles.rowAvatar, styles.avatarPlaceholder, { justifyContent: 'center', alignItems: 'center' }]}>
                    <Text style={{ fontSize: 20 }}>{icon}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{title}</Text>
                    {subtitleParts.length > 0 && <Text style={styles.rowSubtitle}>{subtitleParts.join(' · ')}</Text>}
                  </View>
                  {action && (
                    <View style={styles.offerCta}><Text style={styles.offerCtaText}>{action.label}</Text></View>
                  )}
                </TouchableOpacity>
              );
            }

            if (item.type === 'notice') {
              const n = item.raw;
              const score = compatScores[item.key];
              const hasScore = score !== null && score !== undefined;
              const alreadyNoticedBack = noticedBackIds[item.key];
              return (
                <TouchableOpacity
                  style={[styles.row, n.is_super && styles.waveRow]}
                  onPress={() => handleCardPress(item)}
                  activeOpacity={0.85}
                  accessibilityLabel={premium ? t(n.is_super ? 'ui.activity.waveA11y' : 'ui.activity.noticeTitle', { name: n.profiles?.display_name }) : t(n.is_super ? 'ui.activity.lockedWaveA11y' : 'ui.activity.lockedNoticeA11y')}
                  accessibilityRole="button"
                >
                  {photoUrls[item.key] ? (
                    <Image source={{ uri: photoUrls[item.key] }} style={styles.rowAvatar} blurRadius={premium ? 0 : 20} />
                  ) : (
                    <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
                  )}
                  {!premium && <Text style={styles.lockIconSmall}>🔒</Text>}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>
                      {premium
                        ? t(n.is_super ? 'ui.activity.waveTitle' : 'ui.activity.noticeTitle', { name: n.profiles?.display_name })
                        : t(n.is_super ? 'ui.activity.lockedWaveTitle' : 'ui.activity.lockedNoticeTitle')}
                    </Text>
                    <Text style={styles.rowSubtitle}>
                      {formatTimeAgo(item.timestamp)}
                      {hasScore && (
                        <Text> · <Text style={{ color: compatibilityColor(score), fontWeight: '700' }}>{t('ui.activity.compatible', { score })}</Text></Text>
                      )}
                    </Text>
                  </View>
                  {premium && (
                    <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                      style={[styles.inlineButton, alreadyNoticedBack && styles.inlineButtonDone, (alreadyNoticedBack) && disabledButtonStyle(colors)]}
                      onPress={() => handleNoticeBack(item)}
                      disabled={alreadyNoticedBack}
                      accessibilityLabel={alreadyNoticedBack ? t('ui.activity.alreadyNoticedBackA11y') : t('ui.activity.noticeBackA11y', { name: n.profiles?.display_name })}
                      accessibilityRole="button"
                    >
                      <Text style={styles.inlineButtonText}>{alreadyNoticedBack ? '✓' : '👋'}</Text>
                    </TouchableOpacity>
                  )}
                </TouchableOpacity>
              );
            }

            const s = item.raw;
            return (
              <TouchableOpacity
                style={styles.row}
                onPress={() => handleCardPress(item)}
                activeOpacity={0.85}
                accessibilityLabel={t('ui.activity.crossedA11y', { name: s.profiles?.display_name })}
                accessibilityRole="button"
              >
                {photoUrls[item.key] ? (
                  <Image source={{ uri: photoUrls[item.key] }} style={styles.rowAvatar} />
                ) : (
                  <View style={[styles.rowAvatar, styles.avatarPlaceholder]} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{t('ui.activity.crossedTitle', { name: s.profiles?.display_name })}</Text>
                  <Text style={styles.rowSubtitle}>{formatTimeAgo(item.timestamp)}</Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      <MatchAnimation haptic
        kind="friend"
        visible={!!celebratingFriend}
        theirName={celebratingFriend?.display_name}
        theirPhotoUrl={friendRequestPhotoUrls[celebratingFriend?.friendshipId]}
        onSayHi={() => {
          const userId = celebratingFriend?.id;
          setCelebratingFriend(null);
          if (userId) navigation.navigate('ViewProfile', { userId });
        }}
        onDismiss={() => setCelebratingFriend(null)}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  offerCta: { backgroundColor: colors.primary, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: spacing.xs + 2, marginLeft: spacing.sm },
  offerCtaText: { color: colors.onPrimary, fontWeight: '700', fontSize: 12 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  headerTitle: { ...typography.title, color: colors.textPrimary },
  upsell: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primary,
    borderRadius: radius.lg, padding: spacing.md, marginHorizontal: spacing.lg, marginBottom: spacing.lg, ...shadow.button,
  },
  upsellIcon: { fontSize: 24, marginRight: spacing.md },
  upsellTitle: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  upsellText: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 1 },
  upsellArrow: { color: colors.onPrimary, fontSize: 20, fontWeight: '700' },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl, width: '100%', paddingHorizontal: spacing.xl },
  emptyEmoji: { fontSize: 36, marginBottom: spacing.md },
  emptyText: { ...typography.body, color: colors.textTertiary, textAlign: 'center', lineHeight: 20 },
  emptyActionsRow: { flexDirection: 'row', gap: spacing.lg, marginTop: spacing.md },
  emptyActionText: { ...typography.body, color: colors.primaryText, fontWeight: '700' },
  // Phase 8 section H (Activity): was a bordered/shadowed radius.lg box per
  // row -- read as a stack of separate cards. Flattened to a plain timeline
  // row (bottom divider only, no fill/border/shadow) per the locked H plan
  // ("lighter, timeline rows, less card-like than today") -- Discover's
  // card treatment is deliberately NOT ported here.
  row: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  waveRow: { borderLeftWidth: 3, borderLeftColor: colors.primaryBorder, paddingLeft: spacing.sm - 3 },
  rowAvatar: { width: 48, height: 48, borderRadius: 24, marginRight: spacing.sm, backgroundColor: colors.surfaceElevated },
  avatarPlaceholder: {},
  lockIconSmall: { position: 'absolute', left: 16, top: 16, fontSize: 18 },
  rowTitle: { ...typography.bodyBold, color: colors.textPrimary, fontSize: 14 },
  rowSubtitle: { ...typography.caption, color: colors.textTertiary, marginTop: 2 },
  viewLink: { color: colors.primaryText, fontWeight: '700', fontSize: 12, marginTop: 4 },
  inlineButton: { backgroundColor: colors.primary, borderRadius: radius.full, width: 36, height: 36, justifyContent: 'center', alignItems: 'center' },
  inlineButtonDone: { backgroundColor: colors.success },
  declineInlineButton: { backgroundColor: colors.surfaceElevated },
  inlineButtonText: { fontSize: 16 },
  cluster: { marginBottom: spacing.lg },
  clusterHeader: {
    fontSize: 16, fontWeight: '700', color: colors.textPrimary, marginBottom: spacing.sm,
  },
  group: { marginBottom: spacing.md },
  groupHeader: {
    ...typography.caption, color: colors.textTertiary, textTransform: 'uppercase',
    letterSpacing: 0.5, marginBottom: spacing.sm,
  },
  textButton: { backgroundColor: colors.primary, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
  textButtonLabel: { color: colors.onPrimary, fontWeight: '700', fontSize: 12 },
  declineTextButton: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, marginRight: spacing.xs },
  declineTextButtonLabel: { color: colors.textSecondary, fontWeight: '700', fontSize: 12 },
});