// Nearby declares only the device permissions a shipped feature uses (owner, 2026-12-06: the Bluetooth declaration was
// left from the original app, no code or native dependency used it, and its purpose string claimed a feature that
// doesn't exist). A permission is added back only together with the feature that needs it.
const app = require('../../app.json').expo;

describe('native permission declarations', () => {
  test('no Bluetooth permission on iOS or Android (no feature uses it)', () => {
    expect(Object.keys(app.ios.infoPlist).filter((k) => /bluetooth/i.test(k))).toEqual([]);
    expect((app.android.permissions || []).filter((p) => /bluetooth/i.test(p))).toEqual([]);
  });
  test('every iOS purpose string that remains is non-empty', () => {
    Object.entries(app.ios.infoPlist)
      .filter(([k]) => /UsageDescription$/.test(k))
      .forEach(([, v]) => expect(String(v).trim().length).toBeGreaterThan(20));
  });
});
