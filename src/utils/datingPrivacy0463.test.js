// 20270463 (owner, 2026-12-12): the app's lists = the server's; the Dating gender check uses the server's wants_me; each
// new switch only once the server has 20270463.
const fs = require('fs');
const path = require('path');
jest.mock('../services/supabase', () => ({ supabase: {} }));
const S = require('../constants/sensitiveBasics');

const ROOT = path.join(__dirname, '..', '..');
const MIG = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20270463_dating_privacy.sql'), 'utf8');
const PROFILE = fs.readFileSync(path.join(ROOT, 'src/screens/ProfileScreen.js'), 'utf8');
const list = (re) => re.exec(MIG)[1].split(',').map((k) => k.trim().replace(/'/g, '').replace(/::text\[\]$/, '')).filter(Boolean);

test('private answers, Dating switches and profile switches match the server', () => {
  expect(list(/sensitive_basics_keys\(\) returns text\[\]\s*language sql immutable as \$\$ select array\[([^\]]*)\]/)).toEqual([...S.PRIVATE_ANSWER_KEYS_0463]);
  expect(list(/check \(dating_basics_visible <@ array\[([^\]]*)\]/)).toEqual([...S.DATING_DISPLAY_KEYS_0463]);
  expect(list(/check \(profile_basics_visible <@ array\[([^\]]*)\]/)).toEqual([...S.PROFILE_DISPLAY_KEYS]);
});

test('switches: none before 20270463 for the new keys; toggling keeps to the allowed list', () => {
  expect(S.profileBasicsVisibleFrom({ id: 'x' })).toBeNull();
  expect(S.profileBasicsVisibleFrom({ profile_basics_visible: null })).toEqual([]);
  expect(S.datingToggleKeys(null)).not.toContain('cultural_background');
  expect(S.datingToggleKeys([])).toEqual(expect.arrayContaining(['cultural_background', 'interested_in_genders']));
  expect(S.toggledDisplayKeys([], 'diet', true, S.PROFILE_DISPLAY_KEYS)).toEqual(['diet']);
  expect(S.toggledDisplayKeys(['diet'], 'diet', false, S.PROFILE_DISPLAY_KEYS)).toEqual([]);
  expect(S.toggledDisplayKeys([], 'religion', true, S.PROFILE_DISPLAY_KEYS)).toEqual([]); // religion never on the general profile
  expect(PROFILE).toMatch(/update\(\{ profile_basics_visible: next \}\)/);
});

test('gender match: wants_me decides their direction; without it the old rule runs', () => {
  jest.isolateModules(() => {
    jest.doMock('expo-location', () => ({}), { virtual: true });
  });
  const src = fs.readFileSync(path.join(ROOT, 'src/services/proximity.js'), 'utf8');
  expect(src).toMatch(/if \(!theirProfile\[WANTS_ME_COLUMN\]\) return false;/);
  expect(src).toMatch(/FITS_ETHNICITY_COLUMN\}, \$\{WANTS_ME_COLUMN\}`, \[FITS_ETHNICITY_COLUMN, WANTS_ME_COLUMN\]/);
});
