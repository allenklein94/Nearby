import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { typography, spacing } from '../theme';
import { FUNCTIONAL_ICON_SIZE } from '../constants/functionalIcons';

// D7 (owner 2026-12-06: "reuse the same underlying component"): the ONE header for Discover > People's two modes, Dating
// (DiscoveryScreen) and Friends (FriendDiscoveryScreen). Title (hidden when the mode is embedded in Discover, which shows
// its own), one right-hand group of controls, one subtitle line. Each mode passes its own controls; the layout, spacing
// and type are shared so the two can't drift apart.
export default function PeopleModeHeader({ title, subtitle, children }) {
  const { colors } = useTheme();
  return (
    <View style={styles.header}>
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          {!!title && (
            <Text style={[styles.title, { color: colors.textPrimary }]} accessibilityRole="header">{title}</Text>
          )}
        </View>
        <View style={styles.controls}>{children}</View>
      </View>
      {!!subtitle && <Text style={[styles.subtitle, { color: colors.textTertiary }]}>{subtitle}</Text>}
    </View>
  );
}

// One icon control in the header's right-hand group (info, list/cards, map, Dating profile, ...).
export function PeopleHeaderIcon({ icon, onPress, accessibilityLabel }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity onPress={onPress} style={styles.iconButton} accessibilityLabel={accessibilityLabel} accessibilityRole="button">
      <Ionicons name={icon} size={FUNCTIONAL_ICON_SIZE} color={colors.textSecondary} />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center' },
  title: { ...typography.title },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  iconButton: { padding: spacing.xs },
  subtitle: { ...typography.caption, marginTop: 2 },
});
