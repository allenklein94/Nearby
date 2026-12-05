// F5 (owner, 2026-12-04): System / Light / Dark, one control for the app's Settings and the business website's
// Settings group. Reads and writes the one preference in ThemeContext (utils/appearancePreference.js). No motion.
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { APPEARANCE_PREFERENCES } from '../utils/appearancePreference';
import { spacing, radius } from '../theme';

const LABEL = { system: 'appearanceSystem', light: 'appearanceLight', dark: 'appearanceDark' };

export default function AppearancePicker({ style }) {
  const { colors, preference, setPreference } = useTheme();
  const { t } = useLanguage();
  return (
    <View style={style}>
      <View style={[styles.row, { borderColor: colors.border, backgroundColor: colors.background }]} accessibilityRole="radiogroup" accessibilityLabel={t('settings.appearance')}>
        {APPEARANCE_PREFERENCES.map((key) => {
          const selected = preference === key;
          return (
            <TouchableOpacity
              key={key}
              onPress={() => setPreference(key)}
              style={[styles.option, selected && { backgroundColor: colors.primary }]}
              accessibilityRole="radio"
              accessibilityState={{ selected, checked: selected }}
              accessibilityLabel={t(`ui.settings.${LABEL[key]}`)}
            >
              <Text style={[styles.label, { color: selected ? colors.onPrimary : colors.textPrimary }]}>{t(`ui.settings.${LABEL[key]}`)}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      {preference === 'system' ? (
        <Text style={[styles.hint, { color: colors.textSecondary }]}>{t('ui.settings.appearanceSystemHint')}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', borderWidth: 1, borderRadius: radius.full, padding: 3, maxWidth: 420 },
  option: { flex: 1, minHeight: 44, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  label: { fontSize: 14, fontWeight: '600' },
  hint: { fontSize: 13, marginTop: spacing.xs },
});
