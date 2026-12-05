// W4 (owner, 2026-11-28): the business website's page header. The native-stack header spans the whole browser window, so
// its title sat at the far left and Sign Out at the far right, nowhere near the centred content. This one keeps the bar
// full width (its border runs edge to edge) and puts title, Back and the right-side control inside the same column as
// the page (utils/webLayout.js). Used only by BusinessWebNavigator (the website); the app keeps its native headers.
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { spacing } from '../theme';
import { webFrameStyle, webFormFrameStyle, WEB_HEADER_HEIGHT } from '../utils/webLayout';

export default function WebPageHeader({ title, canGoBack, onBack, right, form = false }) {
  const { colors } = useTheme();
  const { t } = useLanguage();
  return (
    <View style={[styles.bar, { backgroundColor: colors.background, borderBottomColor: colors.border }]}>
      {/* The header's column = its page's column (2026-12-05: on form screens Back + title sat on the 1040 px column while the
          form was the centred 680 px one). */}
      <View style={[styles.inner, form ? webFormFrameStyle(true) : webFrameStyle(true)]}>
        {canGoBack ? (
          <TouchableOpacity onPress={onBack} style={styles.back} accessibilityRole="button" accessibilityLabel={t('ui.onboarding.backA11y')}>
            <Text style={[styles.backText, { color: colors.textPrimary }]}>{t('ui.onboarding.back')}</Text>
          </TouchableOpacity>
        ) : null}
        <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1} accessibilityRole="header">{title}</Text>
        <View style={styles.right}>{right ?? null}</View>
      </View>
    </View>
  );
}

// Navigator options for one website screen: this header, the given title (a screen's setOptions title wins) and an
// optional right-side control. `form`: the screen is a form (webFormFrameStyle), so the header uses the same column.
export function webPageOptions(title, right, { form = false } = {}) {
  return {
    headerShown: true,
    header: ({ navigation, options, back }) => (
      <WebPageHeader
        title={typeof options.headerTitle === 'string' ? options.headerTitle : (options.title ?? title)}
        canGoBack={!!back}
        onBack={() => navigation.goBack()}
        form={form}
        // A screen's own setOptions({ headerRight }) (Conversation, CommunityChat, ViewProfile) still shows.
        right={right ? right() : (options.headerRight ? options.headerRight({ canGoBack: !!back }) : null)}
      />
    ),
  };
}

const styles = StyleSheet.create({
  bar: { width: '100%', borderBottomWidth: StyleSheet.hairlineWidth },
  inner: { height: WEB_HEADER_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg },
  back: { paddingVertical: spacing.xs, paddingRight: spacing.md },
  backText: { fontSize: 15, fontWeight: '600' },
  title: { flex: 1, fontSize: 16, fontWeight: '700' },
  right: { flexDirection: 'row', alignItems: 'center' },
});
