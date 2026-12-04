import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import { Appearance, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { lightColors, darkColors, getShadow } from '../theme';
import { webReadableColors } from '../utils/webLayout';
import { APPEARANCE_STORAGE_KEY, nativeSchemeFor, resolveIsDark, storedPreference } from '../utils/appearancePreference';

const ThemeContext = createContext(null);

// F5: System / Light / Dark (utils/appearancePreference.js). System follows the phone's or the browser's appearance live.
export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState('system');
  const [loaded, setLoaded] = useState(false);
  const systemScheme = useColorScheme();

  useEffect(() => {
    AsyncStorage.getItem(APPEARANCE_STORAGE_KEY)
      .then((stored) => setPreferenceState(storedPreference(stored)))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  // Native date pickers, alerts and keyboards follow the in-app choice (no-op where unsupported, e.g. the website).
  useEffect(() => {
    if (!loaded) return;
    try { Appearance.setColorScheme?.(nativeSchemeFor(preference)); } catch { /* older native runtime */ }
  }, [preference, loaded]);

  async function setPreference(next) {
    const value = storedPreference(next);
    setPreferenceState(value);
    try { await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, value); } catch { /* kept for this session */ }
  }

  const isDark = resolveIsDark(preference, systemScheme);
  // W4: on the website secondary text is darkened to meet 4.5:1 (utils/webLayout.js); the app's palette is unchanged.
  const colors = useMemo(() => webReadableColors(isDark ? darkColors : lightColors, isDark), [isDark]);
  const shadow = getShadow(isDark);

  if (!loaded) return null;

  return (
    <ThemeContext.Provider value={{ colors, shadow, isDark, preference, setPreference }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
