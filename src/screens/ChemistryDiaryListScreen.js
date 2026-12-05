import React, { useState, useCallback, useEffect, useRef } from 'react';
import { presentRecoverableError } from '../utils/recoverableError';
import EmptyCopy from '../components/EmptyCopy';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, SafeAreaView, ActivityIndicator, Alert } from 'react-native';
import FadeInState from '../components/FadeInState';
import { NLoader, PullToRefresh } from '../motion';
import ChemistryEntryComposer, { CHEMISTRY_SIGNALS } from '../components/ChemistryEntryComposer';
import { useFocusEffect } from '@react-navigation/native';
import { getMyChemistryEntries, deleteChemistryEntry } from '../services/chemistryDiary';
import { usePostHog } from 'posthog-react-native';
import LoadErrorState from '../components/LoadErrorState';
import { useTheme } from '../context/ThemeContext';
import { displayDay } from '../i18n/display';
import { useLanguage } from '../context/LanguageContext';
import { typography, spacing, radius } from '../theme';

import { PRIMARY_BUTTON } from '../constants/buttonStates';
const SIGNALS = CHEMISTRY_SIGNALS; // one list, shared with the composer

const MIN_ENTRIES_FOR_INSIGHTS = 3;

function formatDate(iso, language) {
  return displayDay(iso, language, { withYear: true });
}

// A gentle, honest reflection of actual patterns — not a score or a
// judgment, just "here's what showed up most often." Deliberately
// avoids ranking people or comparisons; it's about the person's own
// felt experience over time, which is the whole premise of this
// feature ("a picture of what actually feels good").
function computeInsights(entries) {
  const counts = {};
  for (const signal of SIGNALS) counts[signal.key] = 0;

  for (const entry of entries) {
    for (const signal of SIGNALS) {
      if (entry[signal.key]) counts[signal.key]++;
    }
  }

  const total = entries.length;
  return SIGNALS
    .map((signal) => ({ ...signal, count: counts[signal.key], percent: total > 0 ? Math.round((counts[signal.key] / total) * 100) : 0 }))
    .sort((a, b) => b.count - a.count);
}

export default function ChemistryDiaryListScreen({ navigation, route }) {
  const { colors } = useTheme();
  const { t, language } = useLanguage();
  const posthog = usePostHog();
  const styles = getStyles(colors);
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showInsights, setShowInsights] = useState(false);
  // Audit B9: adding an entry happens IN PLACE (the composer at the top of this list), never on a second screen. A match's chat
  // or profile opens this list with composeFor = that person's name; saving there returns to where they started.
  const [composer, setComposer] = useState(() => (route?.params?.composeFor != null ? { name: route.params.composeFor } : null));
  const scrollRef = useRef(null);
  const appliedParams = useRef(route?.params);
  useEffect(() => {
    const p = route?.params;
    if (!p || p === appliedParams.current) return;
    appliedParams.current = p;
    if (p.composeFor != null) setComposer({ name: p.composeFor });
  }, [route?.params]);

  const load = useCallback(async () => {
    try {
      const data = await getMyChemistryEntries({ strict: true });
      setEntries(data);
      setLoadError(false);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  function confirmDelete(entryId) {
    Alert.alert(
      t('ui.chemistryDiary.deleteThisEntry'),
      t('ui.chemistryDiary.thisIsPermanentAndCannot'),
      [
        { text: t('ui.chemistryDiary.cancel'), style: 'cancel' },
        {
          text: t('ui.chemistryDiary.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteChemistryEntry(entryId);
              posthog.capture('chemistry_diary_entry_deleted');
              load();
            } catch (e) {
              presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => confirmDelete(entryId) });
            }
          },
        },
      ]
    );
  }

  function toggleInsights() {
    const opening = !showInsights;
    setShowInsights(opening);
    if (opening) posthog.capture('chemistry_diary_insights_viewed');
  }

  function startNewEntry() {
    posthog.capture('chemistry_diary_entry_started');
    setComposer({ name: '' });
    scrollRef.current?.scrollTo?.({ y: 0, animated: true });
  }

  function onComposerSaved() {
    setComposer(null);
    if (route?.params?.returnAfterSave && navigation.canGoBack()) { navigation.goBack(); return; }
    load();
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <NLoader fullScreen={false} />
        <Text style={{ marginTop: spacing.sm, color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>{t('ui.chemistryDiary.loadingYourCheckIns')}</Text>
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView style={styles.container}>
        <LoadErrorState message={t('ui.chemistryDiary.couldntLoadYourChemistryDiary')} onRetry={load} />
      </SafeAreaView>
    );
  }

  const insights = computeInsights(entries);
  const canShowInsights = entries.length >= MIN_ENTRIES_FOR_INSIGHTS;
  const topSignal = insights[0];

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: spacing.lg }}
        refreshControl={<PullToRefresh refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Text style={styles.headerTitle} accessibilityRole="header">{t('chemistryDiary.title')}</Text>
        <Text style={styles.headerSubtitle}>
          {t('chemistryDiary.subtitle')}
        </Text>

        {composer ? (
          <ChemistryEntryComposer
            key={composer.name}
            initialName={composer.name}
            onSaved={onComposerSaved}
            onCancel={() => setComposer(null)}
          />
        ) : (
        <TouchableOpacity
          style={styles.addButton}
          onPress={startNewEntry}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.chemistryDiary.addAChemistryCheckInA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.addButtonText}>{t('ui.chemistryDiary.addEntry')}</Text>
        </TouchableOpacity>
        )}

        {canShowInsights && (
          <TouchableOpacity
            style={styles.insightsCard}
            onPress={toggleInsights}
            activeOpacity={0.85}
            accessibilityLabel={showInsights ? t('ui.chemistryDiary.patternsCollapseA11y', { count: entries.length }) : t('ui.chemistryDiary.patternsExpandA11y', { count: entries.length })}
            accessibilityRole="button"
            accessibilityState={{ expanded: showInsights }}
          >
            <View style={styles.insightsHeaderRow}>
              <Text style={styles.insightsTitle}>{t('ui.chemistryDiary.yourPatterns')}</Text>
              <Text style={styles.insightsChevron}>{showInsights ? '⌃' : '⌄'}</Text>
            </View>
            {!showInsights && topSignal.count > 0 && (
              <Text style={styles.insightsTeaser}>
                {topSignal.icon} {t('ui.chemistryDiary.topSignalTeaser', { signal: t(`chemistryDiary.${topSignal.labelKey}`), percent: topSignal.percent, count: entries.length })}
              </Text>
            )}
            {showInsights && (
              <View style={styles.insightsBody}>
                <Text style={styles.insightsBodyText}>{t('ui.chemistryDiary.acrossEntries', { count: entries.length })}</Text>
                {insights.map((signal) => (
                  <View key={signal.key} style={styles.insightRow}>
                    <Text style={styles.insightLabel}>{signal.icon} {t(`chemistryDiary.${signal.labelKey}`)}</Text>
                    <View style={styles.insightBarTrack}>
                      <View style={[styles.insightBarFill, { width: `${signal.percent}%` }]} />
                    </View>
                    <Text style={styles.insightPercent}>{signal.percent}%</Text>
                  </View>
                ))}
              </View>
            )}
          </TouchableOpacity>
        )}

        {!canShowInsights && entries.length > 0 && (
          <Text style={styles.insightsHint}>
            {t('ui.chemistryDiary.moreEntriesUntilPatterns', { count: MIN_ENTRIES_FOR_INSIGHTS - entries.length })}
          </Text>
        )}

        {entries.length === 0 && (
          <FadeInState style={styles.emptyState}>
            <Text style={styles.emptyEmoji}>📔</Text>
            <EmptyCopy id="chemistry_diary" />
          </FadeInState>
        )}

        {entries.map((entry) => {
          const filledSignals = SIGNALS.filter((s) => entry[s.key]);
          return (
            <View key={entry.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <View>
                  <Text style={styles.cardTitle}>{entry.about_display_name || t('ui.chemistryDiary.someone')}</Text>
                  <Text style={styles.cardDate}>{formatDate(entry.created_at, language)}</Text>
                </View>
                <TouchableOpacity
                  onPress={() => confirmDelete(entry.id)}
                  accessibilityLabel={t('ui.chemistryDiary.deleteEntryAboutA11y', { aboutDisplayName: entry.about_display_name || t('ui.chemistryDiary.thisPersonA11y') })}
                  accessibilityRole="button"
                >
                  <Text style={styles.deleteText}>{t('ui.chemistryDiary.delete')}</Text>
                </TouchableOpacity>
              </View>
              {filledSignals.length > 0 && (
                <View style={styles.signalsWrap}>
                  {filledSignals.map((s) => (
                    <View key={s.key} style={styles.signalChip}>
                      <Text style={styles.signalChipText}>{s.icon} {t(`chemistryDiary.${s.labelKey}`)}</Text>
                    </View>
                  ))}
                </View>
              )}
              {entry.note_text && <Text style={styles.noteText}>{entry.note_text}</Text>}
            </View>
          );
        })}
      </ScrollView>

    </SafeAreaView>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  headerTitle: { ...typography.title, color: colors.textPrimary },
  headerSubtitle: { ...typography.caption, color: colors.textTertiary, marginTop: spacing.xs, marginBottom: spacing.lg, lineHeight: 18 },
  addButton: {
    ...PRIMARY_BUTTON,
    backgroundColor: colors.primary,
    alignItems: 'center', marginBottom: spacing.lg,
  },
  addButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  insightsCard: {
    backgroundColor: colors.primaryMuted, borderRadius: radius.lg, padding: spacing.md,
    marginBottom: spacing.lg, borderWidth: 1, borderColor: colors.primaryBorder,
  },
  insightsHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  insightsTitle: { ...typography.bodyBold, color: colors.primaryText, fontSize: 15 },
  insightsChevron: { color: colors.primaryText, fontSize: 16 },
  insightsTeaser: { color: colors.textSecondary, fontSize: 13, marginTop: spacing.xs, lineHeight: 18 },
  insightsHint: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.lg, fontStyle: 'italic' },
  insightsBody: { marginTop: spacing.md },
  insightsBodyText: { color: colors.textSecondary, fontSize: 13, marginBottom: spacing.md },
  insightRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm, gap: spacing.sm },
  insightLabel: { color: colors.textPrimary, fontSize: 13, fontWeight: '600', width: 110 },
  insightBarTrack: { flex: 1, height: 8, backgroundColor: colors.surface, borderRadius: 4, overflow: 'hidden' },
  insightBarFill: { height: '100%', backgroundColor: colors.primary, borderRadius: 8 },
  insightPercent: { color: colors.textTertiary, fontSize: 12, fontWeight: '700', width: 36, textAlign: 'right' },
  emptyState: { alignItems: 'center', paddingTop: spacing.xxl },
  emptyEmoji: { fontSize: 36, marginBottom: spacing.md },
  emptyText: { color: colors.textTertiary, textAlign: 'center', lineHeight: 20 },
  card: {
    backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.md,
    marginBottom: spacing.md, borderWidth: 1, borderColor: colors.border,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: spacing.sm },
  cardTitle: { ...typography.bodyBold, color: colors.textPrimary, fontSize: 15 },
  cardDate: { color: colors.textTertiary, fontSize: 12, marginTop: 2 },
  deleteText: { color: colors.danger, fontSize: 12, opacity: 0.7 },
  signalsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.sm },
  signalChip: { backgroundColor: colors.primaryMuted, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  signalChipText: { color: colors.primaryText, fontSize: 12, fontWeight: '600' },
  noteText: { ...typography.body, color: colors.textSecondary, lineHeight: 20 },
});