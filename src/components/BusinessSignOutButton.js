// W5 (owner, 2026-11-28): the business website's sign-out. One control, shown in the dashboard header and on the website's
// home screen, so every signed-in website view can sign out. Reuses Settings' words (ui.settings.signOut / signingOut /
// signOutA11y). One tap at a time (a ref, not state: two clicks in one frame never send two sign-outs). The work is
// services/webSignOut.js; navigation to Login follows from the session ending (BusinessWebNavigator).
import React, { useRef, useState } from 'react';
import { Alert, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { signOutOfWebsite } from '../services/webSignOut';
import { spacing } from '../theme';

export default function BusinessSignOutButton({ signOut = signOutOfWebsite, style }) {
  const { colors } = useTheme();
  const { t } = useLanguage();
  const busy = useRef(false);
  const [signingOut, setSigningOut] = useState(false);

  async function onPress() {
    if (busy.current) return;
    busy.current = true;
    setSigningOut(true);
    const { serverConfirmed } = await signOut();
    // Signed out on this browser either way; say so when the server couldn't confirm it (never a false "all done").
    if (!serverConfirmed) Alert.alert(t('ui.settings.signedOutHere'), t('ui.settings.signedOutHereBody'));
    // The screen unmounts once the session ends; resetting covers the rare case it doesn't.
    busy.current = false;
    setSigningOut(false);
  }

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={signingOut}
      accessibilityRole="button"
      accessibilityLabel={t('ui.settings.signOutA11y')}
      accessibilityState={{ disabled: signingOut, busy: signingOut }}
      style={[styles.button, { borderColor: colors.border }, style]}
      testID="business-sign-out"
    >
      <Text style={[styles.text, { color: colors.textPrimary }]}>
        {signingOut ? t('ui.settings.signingOut') : t('ui.settings.signOut')}
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: 999 },
  text: { fontWeight: '600' },
});
