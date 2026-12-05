import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { View, Text, TouchableOpacity, Switch, StyleSheet } from 'react-native';
import { NLoader } from '../motion';
import { supabase } from '../services/supabase';
import { readMyProfile } from '../services/myProfile';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, typography } from '../theme';
import LoadErrorState from './LoadErrorState';
import {
  DATING_QUICK_FILTER_CATALOG, DATING_DEFAULT_ORDER, DATING_DEFAULT_VISIBLE, DATING_DEFAULT_CONFIG,
  FRIEND_QUICK_FILTER_CATALOG, FRIEND_DEFAULT_ORDER, FRIEND_DEFAULT_VISIBLE, FRIEND_DEFAULT_CONFIG,
} from '../constants/quickFilterCatalog';

// Sep 6 2026 (CLAUDE.md, external UX critique item 9): one real "select
// filters, set values, reorder" editor, driven by its mode prop --
// Dating and Friends get their own real catalog (quickFilterCatalog.js)
// and their own profile columns, not two copies of this screen. Dating's
// Match % is the one 'threshold' entry with an actual settable value;
// everything else here is select + reorder, which is honest for Friends
// since its filters are already set live in its own accordion.
const MODE_SETUP = {
  dating: {
    catalog: DATING_QUICK_FILTER_CATALOG,
    defaultOrder: DATING_DEFAULT_ORDER,
    defaultVisible: DATING_DEFAULT_VISIBLE,
    defaultConfig: DATING_DEFAULT_CONFIG,
    columns: { order: 'quick_filter_order', visible: 'quick_filter_visible', config: 'quick_filter_config' },
  },
  friends: {
    catalog: FRIEND_QUICK_FILTER_CATALOG,
    defaultOrder: FRIEND_DEFAULT_ORDER,
    defaultVisible: FRIEND_DEFAULT_VISIBLE,
    defaultConfig: FRIEND_DEFAULT_CONFIG,
    columns: { order: 'friend_quick_filter_order', visible: 'friend_quick_filter_visible', config: 'friend_quick_filter_config' },
  },
};

// Screen-reduction audit B10 (2026-10-09): opens IN PLACE where the quick filters are (the dating Filters sheet, the
// Friends filter panel) instead of on its own screen. Every change saves at once and is reported through onChange so the
// chips above update without a reload.
export default function QuickFilterCustomizer({ mode: modeProp, onChange }) {
  const { t } = useLanguage();
  const mode = modeProp === 'friends' ? 'friends' : 'dating';
  const setup = MODE_SETUP[mode];
  const { colors } = useTheme();
  const styles = getStyles(colors);

  const [order, setOrder] = useState(setup.defaultOrder);
  const [visible, setVisible] = useState(setup.defaultVisible);
  const [config, setConfig] = useState(setup.defaultConfig);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  async function load() {
    setLoading(true);
    try {
      const { order: orderCol, visible: visibleCol, config: configCol } = setup.columns;
      const { data, error } = await readMyProfile(`${orderCol}, ${visibleCol}, ${configCol}`);
      if (error) throw error;
      const savedOrder = data?.[orderCol];
      // A catalog key added after a user's saved order predates it -- append
      // rather than silently drop it, so newly-added filters are still reachable.
      const mergedOrder = savedOrder
        ? [...savedOrder, ...setup.catalog.map((f) => f.key).filter((k) => !savedOrder.includes(k))]
        : setup.defaultOrder;
      setOrder(mergedOrder);
      if (data?.[visibleCol]) setVisible(data[visibleCol]);
      setConfig({ ...setup.defaultConfig, ...(data?.[configCol] ?? {}) });
      setLoadError(false);
    } catch (e) {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }

  async function save(newOrder, newVisible, newConfig) {
    const { order: orderCol, visible: visibleCol, config: configCol } = setup.columns;
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    onChange?.({ order: newOrder, visible: newVisible, config: newConfig });
    await supabase.from('profiles').update({ [orderCol]: newOrder, [visibleCol]: newVisible, [configCol]: newConfig }).eq('id', userId);
  }

  function toggleVisible(key) {
    const newVisible = visible.includes(key) ? visible.filter((v) => v !== key) : [...visible, key];
    setVisible(newVisible);
    save(order, newVisible, config);
  }

  function setThresholdValue(key, value) {
    const newConfig = { ...config, [key]: { value } };
    setConfig(newConfig);
    save(order, visible, newConfig);
  }

  function moveUp(index) {
    if (index === 0) return;
    const newOrder = [...order];
    [newOrder[index - 1], newOrder[index]] = [newOrder[index], newOrder[index - 1]];
    setOrder(newOrder);
    save(newOrder, visible, config);
  }

  function moveDown(index) {
    if (index === order.length - 1) return;
    const newOrder = [...order];
    [newOrder[index], newOrder[index + 1]] = [newOrder[index + 1], newOrder[index]];
    setOrder(newOrder);
    save(newOrder, visible, config);
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <NLoader fullScreen={false} />
        <Text style={{ marginTop: spacing.sm, color: colors.textSecondary, fontSize: 13, textAlign: 'center' }}>{t('ui.quickPicks.loadingYourFilters')}</Text>
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.container}>
        <LoadErrorState message={t('ui.quickPicks.couldntLoadYourQuickFilters')} onRetry={load} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
        <Text style={styles.description}>{t(mode === 'friends' ? 'ui.quickPicks.descriptionFriends' : 'ui.quickPicks.descriptionDating')}</Text>
        {order.map((key, index) => {
          const info = setup.catalog.find((f) => f.key === key);
          if (!info) return null;
          const isVisible = visible.includes(key);
          return (
            <View key={key} style={styles.row}>
              <View style={styles.rowTop}>
                <Text style={styles.rowLabel}>{info.icon} {info.label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <View style={{ flexDirection: 'row', gap: spacing.xs }}>
                    <TouchableOpacity hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      onPress={() => moveUp(index)}
                      disabled={index === 0}
                      style={[styles.arrowButton, index === 0 && styles.arrowButtonDisabled]}
                      accessibilityLabel={t('ui.quickPicks.moveUpA11y', { label: info.label })}
                      accessibilityRole="button"
                    >
                      <Text style={styles.arrowText}>↑</Text>
                    </TouchableOpacity>
                    <TouchableOpacity hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      onPress={() => moveDown(index)}
                      disabled={index === order.length - 1}
                      style={[styles.arrowButton, index === order.length - 1 && styles.arrowButtonDisabled]}
                      accessibilityLabel={t('ui.quickPicks.moveDownA11y', { label: info.label })}
                      accessibilityRole="button"
                    >
                      <Text style={styles.arrowText}>↓</Text>
                    </TouchableOpacity>
                  </View>
                  <Switch
                    value={isVisible}
                    onValueChange={() => toggleVisible(key)}
                    accessibilityLabel={t('ui.quickPicks.showInQuickFiltersA11y', { label: info.label })}
                  />
                </View>
              </View>
              {isVisible && info.kind === 'threshold' && (
                <View style={styles.valueRow}>
                  <Text style={styles.valueLabel}>{t('ui.quickPicks.atLeast')}</Text>
                  <View style={styles.valueChips}>
                    {info.valueOptions.map((opt) => {
                      const active = (config[key]?.value ?? info.defaultValue) === opt;
                      return (
                        <TouchableOpacity
                          key={opt}
                          style={[styles.valueChip, active && styles.valueChipActive]}
                          onPress={() => setThresholdValue(key, opt)}
                          accessibilityLabel={`${opt}${info.unit ?? ''}`}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.valueChipText, active && styles.valueChipTextActive]}>{opt}{info.unit}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
            </View>
          );
        })}
    </View>
  );
}

const getStyles = (colors) => StyleSheet.create({
  container: { marginTop: spacing.sm },
  description: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.sm, lineHeight: 18 },
  row: { paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
  arrowButton: {
    width: 32, height: 32, borderRadius: radius.sm, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center',
  },
  arrowButtonDisabled: { opacity: 0.3 },
  arrowText: { color: colors.textPrimary, fontSize: 14, fontWeight: '700' },
  valueRow: { flexDirection: 'row', alignItems: 'center', marginTop: spacing.sm, gap: spacing.sm },
  valueLabel: { color: colors.textSecondary, fontSize: 13 },
  valueChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, flex: 1 },
  valueChip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.full,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  valueChipActive: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  valueChipText: { color: colors.textSecondary, fontSize: 12, fontWeight: '600' },
  valueChipTextActive: { color: colors.onPrimary },
});
