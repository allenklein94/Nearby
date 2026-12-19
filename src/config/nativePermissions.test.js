// Nearby declares only the device permissions a shipped feature uses (owner, 2026-12-06: the Bluetooth declaration was
// left from the original app, no code or native dependency used it, and its purpose string claimed a feature that
// doesn't exist). A permission is added back only together with the feature that needs it.
const app = require('../../app.json').expo;

describe('native permission declarations', () => {
  test('no Bluetooth permission on iOS or Android (no feature uses it)', () => {
    expect(Object.keys(app.ios.infoPlist).filter((k) => /bluetooth/i.test(k))).toEqual([]);
    expect((app.android.permissions || []).filter((p) => /bluetooth/i.test(p))).toEqual([]);
  });
  test('Android never asks to change contacts (Nearby only reads them) and covers the features iOS asks for', () => {
    expect(app.android.blockedPermissions).toContain('android.permission.WRITE_CONTACTS');
    for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'FOREGROUND_SERVICE_LOCATION', 'RECORD_AUDIO']) expect(app.android.permissions).toContain(`android.permission.${p}`);
  });
  test('every iOS purpose string that remains is non-empty', () => {
    Object.entries(app.ios.infoPlist)
      .filter(([k]) => /UsageDescription$/.test(k))
      .forEach(([, v]) => expect(String(v).trim().length).toBeGreaterThan(20));
  });
  // Owner-approved wording (2026-12-06, Round 6), adjusted to the uses found in code: camera = profile, stories (photo +
  // video), business moments, ID verification (chats + gathering covers pick from the library only); library adds
  // videos, gathering memories and business media; the microphone also records a story/moment video's sound; the
  // calendar permission is first a READ (occasion suggestions), so it says so.
  const plugin = (name) => (app.plugins.find((p) => Array.isArray(p) && p[0] === name) || [])[1] || {};
  test('no "precise location is never shown" absolute claim: live sharing shows it to chosen recipients', () => {
    const all = JSON.stringify(app.ios.infoPlist);
    expect(all).not.toMatch(/never show your exact location/i);
    expect(app.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription).toMatch(/selected recipients can see it/);
    expect(app.ios.infoPlist.NSLocationWhenInUseUsageDescription).toMatch(/not automatically shared/);
  });
  test('every location prompt variant carries Nearby\'s own text, never a plugin default', () => {
    expect(plugin('expo-location').locationAlwaysPermission).toBe(app.ios.infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription);
  });
  test('no reminders permission string: Nearby has no reminders feature', () => {
    expect(plugin('expo-calendar').remindersPermission).toBe(false);
  });
  test('the calendar text names both the read (suggestions) and the person-saved event', () => {
    expect(plugin('expo-calendar').calendarPermission).toMatch(/calendars you choose to share/);
    expect(plugin('expo-calendar').calendarPermission).toMatch(/You control which events are saved/);
  });
  test('camera / library / microphone name the features that really use them', () => {
    expect(app.ios.infoPlist.NSCameraUsageDescription).toMatch(/identity verification/);
    expect(app.ios.infoPlist.NSPhotoLibraryUsageDescription).toMatch(/gathering memories/);
    expect(app.ios.infoPlist.NSMicrophoneUsageDescription).toMatch(/voice introduction/);
  });
  // Round 6 (owner 2026-12-12): the same prompts in every app language, machine-authored, awaiting native review.
  test('every app language has every permission text (iOS locale files, same keys as English)', () => {
    const fs = require('fs');
    const path = require('path');
    const english = ['NSLocationWhenInUseUsageDescription', 'NSLocationAlwaysAndWhenInUseUsageDescription', 'NSLocationAlwaysUsageDescription',
      'NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSMicrophoneUsageDescription', 'NSContactsUsageDescription',
      'NSCalendarsUsageDescription', 'NSCalendarsFullAccessUsageDescription'].sort();
    const langs = /SUPPORTED_LANGUAGES = \[([^\]]+)\]/.exec(fs.readFileSync(path.join(__dirname, '../context/LanguageContext.js'), 'utf8'))[1]
      .match(/'([a-z]+)'/g).map((k) => k.slice(1, -1)).filter((l) => l !== 'en');
    const fileFor = { zh: 'zh-Hans' };
    expect(app.ios.infoPlist.CFBundleAllowMixedLocalizations).toBe(true);
    for (const l of [...langs, 'fil']) {
      const name = fileFor[l] || l;
      expect(app.locales[name]).toBe(`./locales/${name}.json`);
      const j = JSON.parse(fs.readFileSync(path.join(__dirname, '../../locales', `${name}.json`), 'utf8'));
      expect(Object.keys(j)).toEqual(['ios']);
      expect(Object.keys(j.ios).sort()).toEqual(english);
      Object.values(j.ios).forEach((v) => { expect(v.length).toBeGreaterThan(20); expect(v).not.toMatch(/Nearby uses|Nearby can check/); });
      expect(j.ios.NSLocationAlwaysUsageDescription).toBe(j.ios.NSLocationAlwaysAndWhenInUseUsageDescription);
    }
  });
});
