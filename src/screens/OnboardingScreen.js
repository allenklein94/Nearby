import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing, radius } from '../theme';
import NearbyMark from '../components/brand/NearbyMark';

import { PRIMARY_BUTTON } from '../constants/buttonStates';
// Deliberately sells the outcome, not the features — "your next
// favorite memory" rather than a feature-by-feature carousel
// explaining notifications, privacy, discovery, etc. Whatever
// someone needs to know about those, they'll learn by using the
// app; the first thing they should feel is anticipation, not
// paperwork.
export default function OnboardingScreen({ navigation }) {
  const { t } = useLanguage();
  const { colors, shadow } = useTheme();
  const styles = getStyles(colors, shadow);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <NearbyMark size={88} style={styles.mark} />
        <Text style={styles.headline}>{t('ui.onboarding.welcomeToNearby')}</Text>
        <Text style={styles.subtext}>{t('ui.onboarding.tellUsWhatYouWant')}</Text>
      </View>

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.primaryButton}
          onPress={() => navigation.navigate('OnboardingQuestions')}
          activeOpacity={0.85}
          accessibilityLabel={t('ui.onboarding.getStartedA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>{t('ui.onboarding.getStarted')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryButton}
          onPress={() => navigation.navigate('Login')}
          accessibilityLabel={t('ui.onboarding.iAlreadyHaveAnAccountA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.secondaryButtonText}>{t('ui.onboarding.iAlreadyHaveAnAccount')}</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: spacing.xl },
  mark: { marginBottom: spacing.xl },
  headline: { ...typography.display, color: colors.textPrimary, textAlign: 'center', marginBottom: spacing.md },
  subtext: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.sm },
  primaryButton: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center', ...shadow.button },
  primaryButtonText: { color: colors.onPrimary, fontSize: 16, fontWeight: '700' },
  secondaryButton: { paddingVertical: spacing.md, alignItems: 'center' },
  secondaryButtonText: { color: colors.textSecondary, fontSize: 15, fontWeight: '600' },
});