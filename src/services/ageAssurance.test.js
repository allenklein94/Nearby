jest.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '26.1' } }));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: jest.fn() }));
const mockRpc = jest.fn();
jest.mock('./supabase', () => ({ supabase: { rpc: (...a) => mockRpc(...a) } }));
import { askDeviceAgeRange, reportAgeVerdict, ageRangeVerdict, isAgeRefusal } from './ageAssurance';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const native = (answer) => () => ({ requestAgeRangeAsync: jest.fn(async () => { if (answer instanceof Error) throw answer; return answer; }) });

describe('what the phone answered', () => {
  test.each([
    ['ios', { lowerBound: 18, upperBound: null }, 'adult'],
    ['ios', { lowerBound: null, upperBound: 18 }, 'under_18'],
    ['ios', { lowerBound: 16, upperBound: 18 }, 'under_18'],
    ['ios', { lowerBound: null, upperBound: null }, 'under_18'],
    ['android', { lowerBound: 18, upperBound: null, userStatus: 'VERIFIED' }, 'adult'],
    ['android', { lowerBound: 13, upperBound: 17, userStatus: 'SUPERVISED' }, 'under_18'],
    ['android', { lowerBound: null, upperBound: null, userStatus: 'UNKNOWN' }, 'unknown'],
    ['ios', null, 'unknown'],
  ])('%s %j -> %s', (os, r, v) => expect(ageRangeVerdict(r, os)).toBe(v));

  test('declined, missing module and older iOS fall back to the typed birthdate', async () => {
    expect(await askDeviceAgeRange({ os: 'ios', version: '26.0', load: native(new Error('declined')) })).toBe('unknown');
    expect(await askDeviceAgeRange({ os: 'ios', version: '26.0', load: () => null })).toBe('unknown');
    const load = jest.fn(native({ lowerBound: 18 }));
    expect(await askDeviceAgeRange({ os: 'ios', version: '18.6', load })).toBe('unknown'); // the module pretends 18 there
    expect(load).not.toHaveBeenCalled();
    expect(await askDeviceAgeRange({ os: 'web', load })).toBe('unknown');
    expect(await askDeviceAgeRange({ os: 'ios', version: '26.2', load: native({ lowerBound: 18 }) })).toBe('adult');
  });
});

describe('what leaves the phone', () => {
  beforeEach(() => mockRpc.mockReset());
  test('only yes or no, never a range; nothing when unknown; a failure never throws', async () => {
    mockRpc.mockResolvedValue({ error: { code: 'PGRST202' } });
    await reportAgeVerdict('unknown');
    expect(mockRpc).not.toHaveBeenCalled();
    await reportAgeVerdict('under_18');
    expect(mockRpc).toHaveBeenLastCalledWith('record_my_age_signal', { p_over_18: false });
    await reportAgeVerdict('adult');
    expect(mockRpc).toHaveBeenLastCalledWith('record_my_age_signal', { p_over_18: true });
  });
  test('the server refusal is recognised by its hint', () => {
    expect([isAgeRefusal({ hint: 'age_ineligible' }), isAgeRefusal({ hint: 'profile_required' }), isAgeRefusal(null)]).toEqual([true, false, false]);
  });
});

describe('sign-up wiring and the server list (20270477)', () => {
  const screen = read('src/screens/CompleteProfileScreen.js');
  const sql = read('supabase/migrations/20270477_adult_profile_required.sql');
  const allowed = new Set([...sql.slice(sql.indexOf('_sign_up_request(p_method')).matchAll(/'\/rpc\/([a-z_]+)'/g)].map((m) => m[1]));
  test('asked after a valid birthdate, before the photo step; an under-18 answer stops there', () => {
    const at = (x) => { const i = screen.indexOf(x); expect(i).toBeGreaterThan(0); return i; };
    expect(at('age < MIN_AGE')).toBeLessThan(at('await askDeviceAgeRange()'));
    expect(at("verdict === 'under_18'")).toBeLessThan(at("stepKey === 'photo' && !photoAsset"));
  });
  // Everything that runs while a signed-in person has no profile yet. A new server call there must be on the server's list.
  test('every database call made before a profile exists is on the server list', () => {
    const before = ['src/context/AuthContext.js', 'src/services/myProfile.js', 'src/services/deviceAccountData.js', 'src/screens/CompleteProfileScreen.js', 'src/services/ageAssurance.js', 'src/services/appVersion.js'];
    const used = new Set(before.flatMap((f) => [...read(f).matchAll(/\.rpc\('([a-z_]+)'/g)].map((m) => m[1])));
    for (const f of ['get_category_taxonomy', 'get_category_synonyms']) used.add(f); // hydrateCategoryTags
    expect([...used].filter((f) => !allowed.has(f))).toEqual([]);
    expect(used.size).toBeGreaterThan(4);
  });
  test('the list names no people, places or gatherings read', () => {
    expect([...allowed].sort()).toEqual(['app_version_ok', 'get_app_version_policy', 'get_category_synonyms', 'get_category_taxonomy', 'get_my_profile', 'get_my_seen_markers', 'record_my_age_signal', 'save_my_seen_markers']);
  });
  test('the iPhone entitlement and the module ship together', () => {
    expect(JSON.parse(read('app.json')).expo.ios.entitlements).toEqual({ 'com.apple.developer.declared-age-range': true });
    expect(JSON.parse(read('package.json')).dependencies['expo-age-range']).toBeTruthy();
  });
});

// Native module version (2026-12-19): only 0.2.1 keeps the Swift 6 line SDK 54's core needs; 0.2.2+ (published for SDK 55) drops it,
// which would fail the iOS build. Change this together with the Expo SDK.
it('keeps the age-range module version made for SDK 54', () => {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '../..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  expect(pkg.dependencies.expo).toMatch(/54\./);
  expect(pkg.dependencies['expo-age-range']).toBe('0.2.1');
  const swift = fs.readFileSync(path.join(root, 'node_modules/expo-age-range/ios/AgeRangeModule.swift'), 'utf8');
  expect(swift).toContain('nonisolated(unsafe) let appContext');
});

it('the no-age-range build profile drops only that entitlement and keeps the production rules', () => {
  const buildConfig = require('../../app.config.js');
  const base = require('../../app.json').expo;
  const eas = require('../../eas.json').build;
  const env = { EAS_BUILD: '1', EAS_BUILD_PLATFORM: 'ios', GOOGLE_MAPS_API_KEY: 'k' };
  const normal = buildConfig({ config: base }, { ...env, EAS_BUILD_PROFILE: 'production' });
  const fallback = buildConfig({ config: base }, { ...env, EAS_BUILD_PROFILE: 'production-no-age-range', ...eas['production-no-age-range'].env });
  expect(normal.ios.entitlements).toEqual({ 'com.apple.developer.declared-age-range': true });
  expect(fallback.ios.entitlements).toEqual({});
  expect({ ...fallback, ios: { ...fallback.ios, entitlements: null } }).toEqual({ ...normal, ios: { ...normal.ios, entitlements: null } });
  expect(eas['production-no-age-range'].extends).toBe('production');
  expect(() => buildConfig({ config: base }, { EAS_BUILD: '1', EAS_BUILD_PROFILE: 'production-no-age-range' })).toThrow(/GOOGLE_MAPS_API_KEY/);
});
