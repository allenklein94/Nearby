import React, { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Animated, Alert } from 'react-native';
import { installReducedMotionPolicy } from './src/motion/motionPolicy';
import { AuthProvider } from './src/context/AuthContext';
import { ThemeProvider, useTheme } from './src/context/ThemeContext';
import { LanguageProvider } from './src/context/LanguageContext';
import { PostHogProvider } from 'posthog-react-native';
import { installWebAlert } from './src/utils/webAlert';
import BusinessWebNavigator from './src/navigation/BusinessWebNavigator';
import { ENVIRONMENT_ERROR } from './src/services/supabase';
import ConfigErrorScreen from './src/components/ConfigErrorScreen';
import AppUpdateGate from './src/components/AppUpdateGate';
import { SuccessToastHost } from './src/motion';

// Item 127: enforce OS Reduce Motion for every Animated.spring/loop, once, at startup.
installReducedMotionPolicy(Animated);
// react-native-web's Alert.alert is a no-op; without this every confirmation/error on the website silently vanished.
installWebAlert(Alert);

// Phase 7 (Business Web, CLAUDE.md) -- Metro resolves this file in place of
// App.js for web builds automatically (standard .web.js platform-extension
// convention, no config needed). Deliberately a smaller root than the
// native app's: Sentry/PostHog/Stripe/push-notification-tap-handling are
// app-wide instrumentation and payment scaffolding, not business logic, so
// omitting them here isn't duplicating or altering any business logic --
// AuthProvider/ThemeProvider/LanguageProvider (pure JS/AsyncStorage, no
// native deps) and every screen underneath are reused verbatim.
function StatusBarWithTheme() {
  const { isDark, colors } = useTheme();
  // F5 follow-up: the page itself (html/body) takes the theme's background, so scrolling past the edge (Safari's
  // rubber-band) and the browser's own controls never show white behind a dark page; color-scheme tells the browser.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      el.style.backgroundColor = colors.background;
      el.style.colorScheme = isDark ? 'dark' : 'light';
    }
  }, [isDark, colors.background]);
  return <StatusBar style={isDark ? 'light' : 'dark'} />;
}

export default function App() {
  // A missing or mixed environment = nothing else renders (src/config/environments.js).
  if (ENVIRONMENT_ERROR) return <ConfigErrorScreen message={ENVIRONMENT_ERROR} />;
  return (
    // The shared gathering screens call usePostHog(); outside a provider its client is undefined and capture() would throw.
    // A disabled client keeps them working without sending any analytics from the business website.
    // autocapture off: its screen tracker runs outside the NavigationContainer and logged an error on every page.
    <PostHogProvider apiKey="disabled" options={{ disabled: true }} autocapture={false}>
    <ThemeProvider>
      <LanguageProvider>
        {/* 20270434: a website older than the server's enforced 'web' minimum shows "Reload" instead of the dashboard. */}
        <AppUpdateGate>
          <AuthProvider>
            <StatusBarWithTheme />
            <BusinessWebNavigator />
            {/* D1 (staging run 2026-11-21): without the host every showSuccessToast on the website was dropped silently. */}
            <SuccessToastHost />
          </AuthProvider>
        </AppUpdateGate>
      </LanguageProvider>
    </ThemeProvider>
    </PostHogProvider>
  );
}
