import React, { useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { presentRecoverableError } from '../utils/recoverableError';
import { View, Text, TouchableOpacity, StyleSheet, Modal, TextInput, Alert } from 'react-native';
import KeyboardSafeSheet from './KeyboardSafeSheet';
import { supabase } from '../services/supabase';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, typography } from '../theme';

import { modalAnimation, showSuccessToast } from '../motion';
import { reportRow, insertReport, isDuplicateReport } from '../utils/reportContent';
import { reportReasonsFor } from '../utils/reportReasons';
// One reason table (utils/reportReasons.js): the chip label is translated (ui.reportBlock.reason.<key>); what is saved is
// the reason's fixed `legacy` value, which the database maps to its stable code (20270370). Never a translated string.
// A report about a business (target 'business', 20270381) offers the business reasons only.
const reasonChips = (target) => reportReasonsFor(target).map((r) => ({ value: r.legacy, key: r.key }));
import { disabledButtonStyle, PRIMARY_BUTTON } from '../constants/buttonStates';

// reportOnly: the caller owns blocking (a host's Block in Manage attendees also takes the person off the gathering), so
// the sheet shows only the report.
// reportedContent: optional { type, id } of what is being reported (a long-pressed message, or { type: 'match_chat',
// id: matchId } from a 1:1 chat); the server keeps its own copy of it (utils/reportContent.js).
// target 'business' + reportedContent { type: 'business', id: partnerId } (20270381, "Report business"): report only, no
// person named (the server sets nobody), title = title prop ("Report {name}").
// target 'media' + reportedContent { type: 'story', id } (20270391, a Story or a gathering memory): the reasons about a photo;
// Block stays, since the person who posted it is known.
// target 'gathering' / 'community' + reportedContent { type, id } (20270392): report only, reportedUserId = the host or creator (the
// server sets it from the object; the client value is only the older-database fallback).
export default function ReportBlockModal({ visible, onClose, onBlocked, reportedUserId, reportedUserName, reportOnly: reportOnlyProp = false, reportedContent = null, target = 'person', title = null }) {
  const REPORT_REASON_CHIPS = reasonChips(target);
  const reportOnly = reportOnlyProp || target === 'business' || target === 'gathering' || target === 'community';
  const { t } = useLanguage();
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const [selectedReason, setSelectedReason] = useState(null);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function submitReport() {
    if (!selectedReason) {
      return Alert.alert(t('ui.reportBlock.selectAReason'), t('ui.reportBlock.pleaseChooseAReasonFor'));
    }
    setSubmitting(true);
    const { data: sessionData } = await supabase.auth.getSession();
    const reporterId = sessionData?.session?.user?.id;

    const row = reportRow({ reporterId, reportedId: target === 'business' ? null : reportedUserId, reason: selectedReason, details: details.trim(), content: reportedContent });
    const { error } = await insertReport((r) => supabase.from('reports').insert(r), row);

    setSubmitting(false);
    if (error && !isDuplicateReport(error)) {
      presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => submitReport() });
      return;
    }
    if (error) showSuccessToast(t('ui.reportBlock.alreadyReported'), t('ui.reportBlock.thankYouOurTeamWill')); // a duplicate: nothing lost
    else showSuccessToast(t('ui.reportBlock.reportSubmitted'), t('ui.reportBlock.thankYouOurTeamWill'));
    setSelectedReason(null);
    setDetails('');
    onClose();
  }

  async function blockUser() {
    Alert.alert(
      t('ui.reportBlock.block', { reportedUserName: reportedUserName || t('ui.reportBlock.thisUser') }),
      t('ui.reportBlock.theyWontBeAbleTo'),
      [
        { text: t('ui.reportBlock.cancel'), style: 'cancel' },
        {
          text: t('ui.reportBlock.block2'),
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase.rpc('block_and_unmatch', { blocked_user_id: reportedUserId });
            if (error) {
              presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => blockUser() });
              return;
            }
            onBlocked && onBlocked();
          },
        },
      ]
    );
  }

  return (
    <Modal visible={visible} animationType={modalAnimation('slide')} transparent onRequestClose={onClose}>
      <KeyboardSafeSheet style={styles.overlay}>
        <View style={styles.sheet}>
          <Text style={styles.title}>{title || t('ui.reportBlock.reportOrBlock')}</Text>

          <Text style={styles.label}>{t('ui.reportBlock.reasonForReport')}</Text>
          <View style={styles.reasonsWrap}>
            {REPORT_REASON_CHIPS.map(({ value, key }) => (
              <TouchableOpacity
                key={value}
                style={[styles.reasonChip, selectedReason === value && styles.reasonChipSelected]}
                onPress={() => setSelectedReason(value)}
                accessibilityRole="button"
                accessibilityState={{ selected: selectedReason === value }}
              >
                <Text style={[styles.reasonText, selectedReason === value && styles.reasonTextSelected]}>{t(`ui.reportBlock.reason.${key}`)}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <TextInput
            style={styles.detailsInput}
            placeholder={t('ui.reportBlock.additionalDetailsOptional')}
            placeholderTextColor={colors.textTertiary}
            value={details}
            onChangeText={setDetails}
            multiline
          />

          <TouchableOpacity style={[styles.reportButton, (submitting) && disabledButtonStyle(colors)]} onPress={submitReport} disabled={submitting} accessibilityRole="button" accessibilityState={{ disabled: submitting }}>
            <Text style={styles.reportButtonText}>{submitting ? t('ui.reportBlock.submitting') : t('ui.reportBlock.submitReport')}</Text>
          </TouchableOpacity>

          {!reportOnly && (
            <TouchableOpacity style={styles.blockButton} onPress={blockUser} accessibilityRole="button">
              <Text style={styles.blockButtonText}>{t('ui.reportBlock.blockUser')}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity onPress={onClose} style={{ marginTop: spacing.md }} accessibilityRole="button">
            <Text style={styles.cancelText}>{t('ui.reportBlock.cancel')}</Text>
          </TouchableOpacity>
        </View>
      </KeyboardSafeSheet>
    </Modal>
  );
}

const getStyles = (colors) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.background, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg },
  title: { ...typography.headline, color: colors.textPrimary, marginBottom: spacing.md },
  label: { ...typography.caption, color: colors.textTertiary, marginBottom: spacing.sm },
  reasonsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginBottom: spacing.md },
  reasonChip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  reasonChipSelected: { backgroundColor: colors.primary, borderColor: colors.primaryBorder },
  reasonText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  reasonTextSelected: { color: colors.onPrimary },
  detailsInput: {
    backgroundColor: colors.surface, color: colors.textPrimary, borderRadius: radius.sm,
    padding: spacing.md, minHeight: 70, textAlignVertical: 'top', borderWidth: 1, borderColor: colors.border,
    marginBottom: spacing.md,
  },
  reportButton: { ...PRIMARY_BUTTON, backgroundColor: colors.primary, alignItems: 'center' },
  reportButtonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 15 },
  blockButton: { paddingVertical: 12, alignItems: 'center', marginTop: spacing.sm },
  blockButtonText: { color: colors.danger, fontWeight: '700', fontSize: 15 },
  cancelText: { color: colors.textTertiary, textAlign: 'center' },
});