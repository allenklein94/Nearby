// The inline explanation under a blocked field (owner UX audit, 2026-11-21). The ONE inline error look, app + website
// (2026-12-05): an alert icon + the words in the error colour (colors.danger), never colour alone and never the action coral.
// The icon is decorative (hidden from screen readers); the words are announced politely. `ref` reaches the row (Create
// Gathering scrolls to the topmost error with it). `center` = a one-line notice under a chat composer.
import React, { forwardRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { spacing } from '../theme';

const FieldError = forwardRef(function FieldError({ message, style, center = false }, ref) {
  const { colors } = useTheme();
  if (!message) return null;
  return (
    <View ref={ref} style={[styles.row, center && styles.center, style]} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Ionicons name="alert-circle" size={15} color={colors.danger} style={styles.icon} accessibilityElementsHidden importantForAccessibility="no" />
      <Text style={[styles.text, center && styles.textCenter, { color: colors.danger }]}>{message}</Text>
    </View>
  );
});
export default FieldError;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', marginTop: spacing.xs, marginBottom: spacing.xs },
  icon: { marginTop: 1, marginRight: 4 },
  text: { flex: 1, fontSize: 13 },
  center: { justifyContent: 'center' },
  textCenter: { flex: 0, flexShrink: 1, textAlign: 'center' },
});
