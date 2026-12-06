// D7 Option B (owner approved 2026-12-06): the ONE quick-pick tile (category-tinted card, large coloured icon, label).
// Colours, sizes and icon come from utils/quickPickTile.js. Behaviour (what a tap does) stays with the caller.
import React from 'react';
import { TouchableOpacity, Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { spacing } from '../theme';
import { categoryStyleFor } from '../constants/gatheringCategoryStyles';
import { QUICK_PICK_TILE, quickPickIcon, quickPickTileColors } from '../utils/quickPickTile';

export default function QuickPickTile({ item, label, onPress, style }) {
  const { colors, isDark } = useTheme();
  const tone = quickPickTileColors(categoryStyleFor(item.category).color, { isDark, screen: colors.background, text: colors.textPrimary });
  return (
    <TouchableOpacity
      style={[styles.tile, { backgroundColor: tone.background }, style]}
      onPress={onPress}
      activeOpacity={0.85}
      accessibilityLabel={label}
      accessibilityRole="button"
    >
      <View style={styles.iconRow}>
        <Ionicons name={quickPickIcon(item)} size={QUICK_PICK_TILE.iconSize} color={tone.icon} />
      </View>
      <Text style={[styles.label, { color: tone.label }]} numberOfLines={2} maxFontSizeMultiplier={1.6}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: QUICK_PICK_TILE.width,
    minHeight: QUICK_PICK_TILE.minHeight,
    borderRadius: QUICK_PICK_TILE.radius,
    padding: spacing.md,
    marginRight: spacing.sm,
    justifyContent: 'space-between',
  },
  iconRow: { alignItems: 'flex-start', marginBottom: spacing.sm },
  label: { fontSize: QUICK_PICK_TILE.labelSize, fontWeight: '700', lineHeight: 18 },
});
