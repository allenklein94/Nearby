import React, { useState } from 'react';
import { presentRecoverableError } from '../utils/recoverableError';
import { isSignInBlocked } from '../utils/accountReview';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, SafeAreaView, Alert } from 'react-native';
import { supabase, functionUrl, PUBLISHABLE_KEY } from '../services/supabase';
import { functionFetch } from '../services/functionFetch';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { typography, spacing, radius } from '../theme';
import NearbyMark from '../components/brand/NearbyMark';
import TurnstileWidget from '../components/TurnstileWidget';
import useAuthCaptcha from '../hooks/useAuthCaptcha';
import { authCaptchaOptions, captchaUnavailableError, isCaptchaRefusal, turnstileLanguage } from '../utils/captcha';
import { disabledButtonStyle } from '../constants/buttonStates';

const REVIEWER_PHONE_DIGITS = '5555550199';

function toE164(rawInput) {
  const digits = rawInput.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export default function LoginScreen({ navigation }) {
  const { colors, shadow, isDark } = useTheme();
  const { t, language } = useLanguage();
  const captcha = useAuthCaptcha();
  const [checking, setChecking] = useState(false);
  const styles = getStyles(colors, shadow);
  const [phoneInput, setPhoneInput] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [e164Phone, setE164Phone] = useState('');

  function isReviewerNumber(rawInput) {
    return rawInput.replace(/\D/g, '') === REVIEWER_PHONE_DIGITS;
  }

  async function sendOtp() {
    if (isReviewerNumber(phoneInput)) {
      setE164Phone('+1' + REVIEWER_PHONE_DIGITS);
      setOtpSent(true);
      return;
    }

    const formatted = toE164(phoneInput);
    if (!formatted) {
      return Alert.alert(t('login.invalidNumber'), t('login.invalidNumberMessage'));
    }
    setLoading(true);
    // Bot protection (Turnstile): a fresh single-use token per request, verified by Supabase Auth server-side.
    // A check that can't complete sends no token (fail open on the device): while Auth CAPTCHA is off that is today's
    // sign-in; once it is on, Auth itself refuses the tokenless request (-> Try Again below). Never blocks on the widget alone.
    let captchaToken = null;
    if (captcha.enabled) {
      setChecking(true);
      try {
        captchaToken = await captcha.take();
      } catch {
        captchaToken = null;
      }
      setChecking(false);
    }
    try {
      const { error } = await supabase.auth.signInWithOtp({ phone: formatted, options: authCaptchaOptions(captchaToken) });
      setLoading(false);
      if (captcha.enabled) captcha.reset(); // the token is spent either way
      if (error) {
        const shown = isCaptchaRefusal(error) ? captchaUnavailableError('refused') : error;
        return presentRecoverableError(Alert, { what: 'complete that', error: shown, onRetry: () => sendOtp() });
      }
      setE164Phone(formatted);
      setOtpSent(true);
    } catch (e) {
      setLoading(false);
      if (captcha.enabled) captcha.reset();
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => sendOtp() });
    }
  }

  async function verifyOtp() {
    setLoading(true);

    if (isReviewerNumber(phoneInput)) {
      try {
        const response = await functionFetch(functionUrl('review-login'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${PUBLISHABLE_KEY}`,
          },
          body: JSON.stringify({ pin: otp }),
        });
        const result = await response.json();
        setLoading(false);

        if (!response.ok || result.error) {
          return Alert.alert(t('ui.onboarding.error'), result.error || t('ui.onboarding.invalidCode'));
        }

        const { error: verifyError } = await supabase.auth.verifyOtp({
          token_hash: result.tokenHash,
          type: 'magiclink',
        });
        if (verifyError) return isSignInBlocked(verifyError) ? presentRecoverableError(Alert, { what: 'complete that', error: verifyError }) : Alert.alert(t('ui.onboarding.error'), verifyError.message);
      } catch (e) {
        setLoading(false);
        presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => verifyOtp() });
      }
      return;
    }

    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: e164Phone,
        token: otp,
        type: 'sms',
      });
      setLoading(false);
      if (error) return presentRecoverableError(Alert, { what: 'complete that', error: error, onRetry: () => verifyOtp() });
    } catch (e) {
      setLoading(false);
      presentRecoverableError(Alert, { what: 'complete that', error: e, onRetry: () => verifyOtp() });
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      {navigation?.canGoBack?.() && !otpSent && (
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.topBack}
          accessibilityLabel={t('ui.onboarding.backA11y')}
          accessibilityRole="button"
        >
          <Text style={styles.topBackText}>{t('ui.onboarding.back')}</Text>
        </TouchableOpacity>
      )}
      {/* W2: one centred column with a max width (the website stretched the field + button across the desktop). */}
      <View style={styles.column}>
      <NearbyMark size={48} style={styles.mark} />
      <Text style={styles.icon}>{otpSent ? '💬' : '📱'}</Text>
      <Text style={styles.title} accessibilityRole="header">{otpSent ? t('login.enterCode') : t('login.signIn')}</Text>

      {!otpSent ? (
        <>
          <Text style={styles.label}>{t('login.textDescription')}</Text>
          <TextInput
            style={styles.input}
            placeholder={t('login.phonePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            keyboardType="phone-pad"
            value={phoneInput}
            onChangeText={setPhoneInput}
            accessibilityLabel={t('ui.onboarding.phoneNumberA11y')}
            textContentType="telephoneNumber"
          />
          {captcha.enabled && (
            <TurnstileWidget
              ref={captcha.widget}
              config={captcha.config}
              dark={isDark}
              language={turnstileLanguage(language)}
              onEvent={captcha.onEvent}
              accessibilityLabel={t('login.securityCheckA11y')}
            />
          )}
          <TouchableOpacity
            style={[styles.button, (loading) && disabledButtonStyle(colors)]}
            onPress={sendOtp}
            disabled={loading}
            activeOpacity={0.85}
            accessibilityLabel={checking ? t('login.checking') : loading ? t('login.sending') : t('login.sendCode')}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{checking ? t('login.checking') : loading ? t('login.sending') : t('login.sendCode')}</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {/* W3: says where the code went, as one sentence (was "Enter your code" + the number). */}
          <Text style={styles.label}>{t('login.codeSentTo', { phone: phoneInput })}</Text>
          <TextInput
            style={styles.input}
            placeholder={t('login.codePlaceholder')}
            placeholderTextColor={colors.textTertiary}
            keyboardType="number-pad"
            value={otp}
            onChangeText={setOtp}
            accessibilityLabel={t('ui.onboarding.verificationCodeA11y')}
            textContentType="oneTimeCode"
          />
          <TouchableOpacity
            style={[styles.button, (loading) && disabledButtonStyle(colors)]}
            onPress={verifyOtp}
            disabled={loading}
            activeOpacity={0.85}
            accessibilityLabel={loading ? t('login.verifying') : t('login.verify')}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{loading ? t('login.verifying') : t('login.verify')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setOtpSent(false)}
            style={{ marginTop: spacing.md }}
            accessibilityLabel={t('login.differentNumber')}
            accessibilityRole="button"
          >
            <Text style={styles.backText}>{t('login.differentNumber')}</Text>
          </TouchableOpacity>
        </>
      )}
      </View>
    </SafeAreaView>
  );
}

const getStyles = (colors, shadow) => StyleSheet.create({
  // SafeAreaView replaces a style's padding with the safe-area insets (web + iOS), so the side padding lives on the column.
  container: { flex: 1, backgroundColor: colors.background, justifyContent: 'center' },
  column: { width: '100%', maxWidth: 420 + spacing.lg * 2, alignSelf: 'center', padding: spacing.lg },
  mark: { alignSelf: 'center', marginBottom: spacing.lg },
  icon: { fontSize: 40, textAlign: 'center', marginBottom: spacing.md },
  title: { ...typography.title, color: colors.textPrimary, textAlign: 'center', marginBottom: spacing.sm },
  label: { ...typography.body, color: colors.textSecondary, textAlign: 'center', marginBottom: spacing.lg },
  input: {
    backgroundColor: colors.surface,
    color: colors.textPrimary,
    borderRadius: radius.md,
    padding: spacing.md,
    fontSize: 16,
    marginBottom: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    textAlign: 'center',
  },
  button: { backgroundColor: colors.primary, borderRadius: radius.full, paddingVertical: 16, alignItems: 'center', ...shadow.button },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  topBack: { position: 'absolute', top: spacing.lg, left: spacing.lg, paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  topBackText: { color: colors.textSecondary, fontSize: 15, fontWeight: '600' },
  backText: { color: colors.textTertiary, fontSize: 13, textAlign: 'center' },
});