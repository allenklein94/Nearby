// R6-5a: an account deletion leaves only device settings on the phone.
const fs = require('fs');
const path = require('path');
jest.mock('@react-native-async-storage/async-storage', () => ({}));
const { clearDeviceDataAfterDeletion, isDeviceSettingKey, DEVICE_SETTING_KEYS } = require('./deviceAccountData');

function memoryStorage(initial) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    getAllKeys: async () => [...m.keys()],
    multiRemove: async (keys) => keys.forEach((k) => m.delete(k)),
  };
}

describe('clearDeviceDataAfterDeletion', () => {
  test('removes personal keys, keeps device settings', async () => {
    const s = memoryStorage({
      nearby_last_location: '{"lat":1}',
      nearby_selected_calendar_ids_v1: '["a"]',
      pending_onboarding_answers: '{}',
      'draft:v1:u1:createGathering': '{}',
      hidden_gathering_chats: '[]',
      'sb-ref-auth-token': '{}',
      'nearby-language-preference': 'es',
      'nearby-theme-preference': 'dark',
      'nearby-app-version-policy:production:ios': '{}',
    });
    const n = await clearDeviceDataAfterDeletion(s);
    expect(n).toBe(6);
    expect([...s.m.keys()].sort()).toEqual(['nearby-app-version-policy:production:ios', 'nearby-language-preference', 'nearby-theme-preference']);
  });
  test('a storage failure never throws', async () => {
    await expect(clearDeviceDataAfterDeletion({ getAllKeys: async () => { throw new Error('x'); } })).resolves.toBe(0);
  });
  test('allowlist holds only device settings (no user id, location or answers)', () => {
    for (const k of DEVICE_SETTING_KEYS) expect(k).not.toMatch(/location|calendar|onboarding|draft|user|chat|\$\{/i);
    expect(isDeviceSettingKey('nearby_last_location')).toBe(false);
  });
  test('deleteAccount calls it after signing out', () => {
    const src = fs.readFileSync(path.join(__dirname, 'account.js'), 'utf8');
    const signOut = src.indexOf("signOut({ scope: 'local' })");
    const clear = src.indexOf('await clearDeviceDataAfterDeletion()');
    expect(signOut).toBeGreaterThan(0);
    expect(clear).toBeGreaterThan(signOut);
  });
});
