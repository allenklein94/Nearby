import React, { useEffect, useRef } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { Animated, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { radius, spacing, typography } from '../theme';
import { NearbyMark } from './brand';
import useReduceMotion from '../hooks/useReduceMotion';

import { MOTION_BUDGET, SEQUENCES, AMBIENT } from '../motion/motionBudget';
// Shared "couldn't load, try again" state for screens whose initial data
// fetch has no error handling at all — previously a thrown error (e.g. no
// connection) left the screen showing its loading spinner forever, with no
// message and no way to recover short of leaving and coming back. This is
// the load-side counterpart to useChatComposer's send-side recovery: same
// idea (don't fail silently, let the user retry), different half of the
// request lifecycle.
//
// Item 57 ("the N mark should become part of the product language, but
// don't overdo it"): this is the one shared component every "couldn't load"
// moment across the whole app already funnels through, so a single small,
// muted mark here reaches broad, consistent brand identity with exactly
// one change — not a per-screen retrofit. Muted (low opacity), not the
// full-vividness gradient NLoader/Login/Onboarding use, since this is
// a quiet, secondary moment, not a hero one.
export default function LoadErrorState({ message, onRetry }) {
  const { t, language } = useLanguage();
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const reduceMotion = useReduceMotion();
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  // Empty/error-state transition (per the Nearby Motion Language, locked
  // 2026-09-18): a small, one-shot fade-in instead of the state just snapping into
  // place -- this is the one shared component nearly every "couldn't load" moment
  // in the app already funnels through, so a single change reaches all of them
  // consistently. Reduce Motion: appear immediately, no fade.
  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, { toValue: 1, duration: MOTION_BUDGET.small.ms, useNativeDriver: true }).start();
  }, [reduceMotion]);

  return (
    <Animated.View style={[styles.container, { opacity }]}>
      <NearbyMark size={28} style={styles.mark} />
      <Text style={styles.title}>{t('ui.shared.loadError.title')}</Text>
      <Text style={styles.message}>{message ?? t('ui.shared.loadError.message')}</Text>
      <TouchableOpacity
        style={styles.button}
        onPress={onRetry}
        accessibilityLabel={t('ui.shared.loadError.retryA11y')}
        accessibilityRole="button"
      >
        <Text style={styles.buttonText}>{t('ui.shared.loadError.retry')}</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

const getStyles = (colors) =>
  StyleSheet.create({
    container: { padding: spacing.xl, alignItems: 'center' },
    mark: { opacity: 0.35, marginBottom: spacing.sm },
    title: { ...typography.bodyBold, color: colors.textPrimary, marginBottom: spacing.xs },
    message: { color: colors.textSecondary, fontSize: 13, textAlign: 'center', marginBottom: spacing.md },
    button: {
      backgroundColor: colors.primary,
      borderRadius: radius.full,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
    },
    buttonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 14 },
  });
