import React from 'react';
import { Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { spacing } from '../theme';

// The ONE quiet "part of this didn't load · Try again" line (utils/loadParts.js). Sits above content that DID load, so
// the person keeps what they were looking at; never a full-screen reload. The whole-screen counterpart is LoadErrorState.
export default function LoadNotice({ text, onRetry, style }) {
  const { t } = useLanguage();
  const { colors } = useTheme();
  if (!text) return null;
  return (
    <TouchableOpacity
      onPress={onRetry}
      style={[styles.wrap, style]}
      accessibilityRole="button"
      accessibilityLabel={`${text} ${t('ui.shared.loadError.retryA11y')}`}
    >
      <Text style={[styles.text, { color: colors.textSecondary }]}>
        {text} <Text style={{ color: colors.primaryText, fontWeight: '700' }}>{t('ui.common.tryAgainArrow')}</Text>
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.sm },
  text: { fontSize: 13, lineHeight: 18 },
});
