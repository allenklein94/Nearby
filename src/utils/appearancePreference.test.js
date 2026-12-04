// F5: System / Light / Dark (utils/appearancePreference.js, ThemeContext, AppearancePicker).
import fs from 'fs';
import path from 'path';
import { APPEARANCE_STORAGE_KEY, nativeSchemeFor, resolveIsDark, storedPreference } from './appearancePreference';

test('nothing stored (or junk) = System; an explicit old choice is kept', () => {
  expect(storedPreference(null)).toBe('system');
  expect(storedPreference(undefined)).toBe('system');
  expect(storedPreference('purple')).toBe('system');
  expect(storedPreference('dark')).toBe('dark');   // the old Dark Mode switch wrote 'dark' / 'light' under this key
  expect(storedPreference('light')).toBe('light');
  expect(APPEARANCE_STORAGE_KEY).toBe('nearby-theme-preference');
});

test('System follows the device / browser live; Light and Dark ignore it', () => {
  expect(resolveIsDark('system', 'dark')).toBe(true);
  expect(resolveIsDark('system', 'light')).toBe(false);
  expect(resolveIsDark('system', null)).toBe(false);
  expect(resolveIsDark(null, 'dark')).toBe(true); // a person who never chose follows their device
  expect(resolveIsDark('light', 'dark')).toBe(false);
  expect(resolveIsDark('dark', 'light')).toBe(true);
});

test('native controls are forced only for an explicit choice', () => {
  expect(nativeSchemeFor('system')).toBe('unspecified');
  expect(nativeSchemeFor('dark')).toBe('dark');
  expect(nativeSchemeFor('light')).toBe('light');
});

test('wiring: the app lets iOS report the device appearance; Settings + the website show the picker; strings in 11 languages', () => {
  const root = path.join(__dirname, '../..');
  expect(JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo.userInterfaceStyle).toBe('automatic');
  const ctx = fs.readFileSync(path.join(root, 'src/context/ThemeContext.js'), 'utf8');
  expect(ctx).toMatch(/useColorScheme\(\)/);
  expect(ctx).toMatch(/resolveIsDark\(preference, systemScheme\)/);
  expect(fs.readFileSync(path.join(root, 'src/screens/SettingsScreen.js'), 'utf8')).toMatch(/<AppearancePicker /);
  expect(fs.readFileSync(path.join(root, 'src/screens/BusinessDashboardScreen.js'), 'utf8')).toMatch(/Platform\.OS === 'web' && \(\s*<View[^>]*>\s*<Text[^>]*>\{t\('settings\.appearance'\)\}<\/Text>\s*<AppearancePicker/);
  const s = fs.readFileSync(path.join(root, 'src/i18n/ui/settings.js'), 'utf8');
  for (const k of ['appearanceSystem', 'appearanceLight', 'appearanceDark', 'appearanceSystemHint']) {
    expect((s.match(new RegExp(`\\n\\s+${k}: `, 'g')) || []).length).toBe(11);
  }
});
