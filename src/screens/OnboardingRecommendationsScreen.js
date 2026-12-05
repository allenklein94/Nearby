import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, TouchableOpacity, StyleSheet, SafeAreaView, ActivityIndicator } from 'react-native';
import FadeInState from '../components/FadeInState';
import { getOnboardingRecommendations } from '../services/homeDashboard';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import { wantsCelebrationsStep } from '../constants/onboardingGoals';
import { readyCardWhy } from '../utils/recommendationFacts';
import { gatheringPrimaryAction } from '../utils/primaryAction';
import { gatheringRowAction } from '../utils/recommendationContext';
import { localizeReason } from '../utils/reasonLocalization';
import { displayApproxDistance, displayWhen, displayGatheringWhen } from '../i18n/display';
import LoadErrorState from '../components/LoadErrorState';

import { NLoader } from '../motion';
import { PRIMARY_BUTTON } from '../constants/buttonStates';
export default function OnboardingRecommendationsScreen({ navigation }) {
  const { t, language } = useLanguage();
  const { colors, shadow } = useTheme();
  const styles = getStyles(colors, shadow);
  const [recommendations, setRecommendations] = useState([]);
  const [myName, setMyName] = useState('');
  const [myUserId, setMyUserId] = useState(null);
  const [wantsCelebrations, setWantsCelebrations] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    try {
      setLoadError(false);
      const { data: sessionData } = await supabase.auth.getSession();
      const myId = sessionData?.session?.user?.id;
      setMyUserId(myId ?? null);
      if (myId) {
        const { data: profile } = await readMyProfile('display_name, onboarding_motivations');
        setMyName(profile?.display_name?.split(' ')[0] ?? '');
        setWantsCelebrations(wantsCelebrationsStep(profile?.onboarding_motivations));
      }
      const results = await getOnboardingRecommendations();
      setRecommendations(results);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={{ flex: 1, padding: spacing.lg }}>
        <Text style={styles.greeting}>{t('ui.onboarding.youreReady')}{myName ? `, ${myName}` : ''}.</Text>
        <Text style={styles.subtitle}>{t('ui.onboarding.basedOnWhatYouTold')}</Text>

        {loading ? (
          <>
            <NLoader fullScreen={false} size="compact" caption={t('ui.onboarding.findingThingsNearbyForYou')} />
          </>
        ) : loadError ? (
          <LoadErrorState message={t('ui.onboarding.couldntLoadRecommendations')} onRetry={load} />
        ) : recommendations.length > 0 ? (
          <>
            <Text style={styles.foundText}>{t('ui.onboarding.foundCount', { count: recommendations.length })}</Text>
            {recommendations.map((r) => {
              const why = readyCardWhy(r);
              const meta = [displayApproxDistance(r.distanceMiles, language), displayGatheringWhen(r, language)].filter(Boolean).join(' · ') || null;
              const facts = { why: why ? localizeReason(why, language) : null, meta };
              // item 196: the one state-aware action (Join / Request to Join / Join Waitlist / View Plan / Requested...), or none
              const action = gatheringRowAction(gatheringPrimaryAction(r, myUserId));
              return (
              <TouchableOpacity
                key={r.id}
                style={styles.card}
                onPress={() => navigation.navigate('GatheringDetail', { gatheringId: r.id })}
                activeOpacity={0.85}
                accessibilityLabel={`${r.title}, ${[facts.why, facts.meta, action?.label].filter(Boolean).join(', ')}`}
                accessibilityRole="button"
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>{r.title}</Text>
                  {facts.why ? <Text style={styles.cardMatch}>⭐ {facts.why}</Text> : null}
                  <Text style={styles.cardDate}>{facts.meta}</Text>
                </View>
                {action ? <Text style={[styles.cardAction, action.kind === 'status' && { color: colors.textSecondary }]}>{action.label}</Text> : null}
                <Text style={styles.cardChevron}>›</Text>
              </TouchableOpacity>
              );
            })}
          </>
        ) : (
          <FadeInState style={styles.emptyState}>
            <Text style={styles.emptyEmoji}>🔍</Text>
            <EmptyCopy id="onboarding_recs" />
          </FadeInState>
        )}
      </View>

      <View style={styles.footer}>
        <View style={styles.missionCard}>
          <Text style={styles.missionLabel}>{t('ui.onboarding.yourFirstMission')}</Text>
          <Text style={styles.missionText}>{t('ui.onboarding.sayYesToOneThing')}</Text>
        </View>
        <TouchableOpacity
          style={styles.button}
          onPress={() => navigation.navigate(wantsCelebrations ? 'OnboardingOccasions' : 'MainTabs')}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.onboarding.letsSeeWhatsHappeningNearbyA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{t('ui.onboarding.letsSeeWhatsHappeningNearby')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  greeting: { ...typography.title, color: colors.textPrimary },
  subtitle: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.lg },
  foundText: { ...typography.bodyBold, color: colors.textPrimary, marginBottom: spacing.md },
  card: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm, ...shadow.card,
  },
  cardTitle: { color: colors.textPrimary, fontWeight: '700', fontSize: 15 },
  cardDate: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  cardMatch: { color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginTop: 4 },
  cardAction: { color: colors.primaryText, fontWeight: '700', fontSize: 14, marginRight: 6 },
  cardChevron: { color: colors.textTertiary, fontSize: 18, fontWeight: '700' },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl },
  emptyEmoji: { fontSize: 36, marginBottom: spacing.md },
  emptyText: { color: colors.textTertiary, textAlign: 'center' },
  footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  missionCard: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.md, alignItems: 'center', marginBottom: spacing.md,
  },
  missionLabel: { color: colors.textTertiary, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 4 },
  missionText: { color: colors.textPrimary, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  button: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center', ...shadow.button },
  buttonText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
});