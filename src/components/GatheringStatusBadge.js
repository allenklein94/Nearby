import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { radius, spacing } from '../theme';
import { tr } from '../i18n/translate';

// Single source of truth for how a caller's own relationship to a
// gathering ("Going" / "Hosting" / "Waitlisted" / ...) is labeled and
// colored, reused across GatheringDetailScreen, GatheringsScreen, Home's
// Your Plans, and PlansScreen — previously each of those wrote its own
// bespoke copy/styling independently (e.g. "You're hosting this
// gathering." vs. a pill reading "✓ You're going" vs. plain "Hosting"
// text), so the same real status could look and read differently
// depending on which screen you were looking at it from.
//
// `tone` is resolved against the live theme inside the component (not
// baked in here) so this stays correct in both light and dark mode.
// `label` is read in the person's language (ui.shared.gatheringStatus.<status>); English: Hosting, Going, Requested,
// Interested, Waitlisted, Attended, Hosted, Didn't attend.
const statusMeta = (key, icon, tone) => ({ icon, tone, get label() { return tr(`ui.shared.gatheringStatus.${key}`); } });
export const GATHERING_STATUS_META = {
  hosting: statusMeta('hosting', '🎤', 'active'),
  going: statusMeta('going', '✓', 'active'),
  interested: statusMeta('interested', '🕒', 'pending'),
  maybe: statusMeta('maybe', '☆', 'pending'),
  waitlisted: statusMeta('waitlisted', '⏳', 'pending'),
  attended: statusMeta('attended', '✓', 'past'),
  hosted: statusMeta('hosted', '🎤', 'past'),
  didNotAttend: statusMeta('didNotAttend', '—', 'past'),
};

// Item 39: the badge for a viewer's ONE relation x time (objectState.gatheringViewerState). Badge keys are older display
// names: 'interested' reads "Requested" (a pending join request) and 'maybe' reads "Interested" (the private maybe).
export function relationBadgeStatus({ relation, time } = {}) {
  const past = time === 'past';
  switch (relation) {
    case 'hosting': return past ? 'hosted' : 'hosting';
    case 'attending': return past ? 'attended' : 'going';
    case 'waitlisted': return past ? null : 'waitlisted';
    case 'requested': return past ? null : 'interested';
    case 'interested': return past ? null : 'maybe';
    default: return null;
  }
}

// `label`, when passed, fully replaces the default "{icon} {label}" text
// (icon included) — used by callers that need a translated string
// (e.g. GatheringsScreen's t('gatherings.youreGoing')) instead of the
// English default.
export default function GatheringStatusBadge({ status, label, variant = 'pill', style, textStyle }) {
  const { colors } = useTheme();
  const meta = GATHERING_STATUS_META[status];
  if (!meta) return null;

  const { bg, fg } =
    meta.tone === 'active'
      ? { bg: colors.primaryMuted, fg: colors.primaryText }
      : meta.tone === 'pending'
      ? { bg: colors.surfaceElevated, fg: colors.textSecondary }
      : { bg: colors.surfaceElevated, fg: colors.textTertiary };

  const text = label ?? `${meta.icon} ${meta.label}`;

  if (variant === 'inline') {
    return <Text style={[styles.inlineText, { color: fg }, textStyle]}>{text}</Text>;
  }

  return (
    <View style={[styles.pill, { backgroundColor: bg }, style]}>
      <Text style={[styles.pillText, { color: fg }, textStyle]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    marginTop: spacing.sm,
  },
  pillText: { fontSize: 13, fontWeight: '700' },
  inlineText: { fontSize: 13, fontWeight: '600' },
});
