import React, { createContext, useContext, useState, useEffect, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { lightColors, darkColors, getShadow } from '../theme';
import { webReadableColors } from '../utils/webLayout';

const ThemeContext = createContext(null);
const STORAGE_KEY = 'nearby-theme-preference';

export function ThemeProvider({ children }) {
  const [isDark, setIsDark] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((stored) => {
      if (stored === 'dark') setIsDark(true);
      setLoaded(true);
    });
  }, []);

  async function toggleTheme() {
    const next = !isDark;
    setIsDark(next);
    await AsyncStorage.setItem(STORAGE_KEY, next ? 'dark' : 'light');
  }

  // W4: on the website secondary text is darkened to meet 4.5:1 (utils/webLayout.js); the app's palette is unchanged.
  const colors = useMemo(() => webReadableColors(isDark ? darkColors : lightColors, isDark), [isDark]);
  const shadow = getShadow(isDark);

  if (!loaded) return null;

  return (
    <ThemeContext.Provider value={{ colors, shadow, isDark, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}