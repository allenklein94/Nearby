// Owner D1 + D2 (2026-12-06; 20270459): the app's list of dating answers = the server's, the ethnicity preference uses the
// server's answer once it exists, and Profile shows each switch only when the server has its column.
const fs = require('fs');
const path = require('path');
const { SENSITIVE_BASICS_KEYS, datingBasicsVisibleFrom, toggledDatingBasics } = require('../constants/sensitiveBasics');
const { fitsEthnicityPreference } = require('./ethnicityPreferenceFit');

const ROOT = path.join(__dirname, '..', '..');
const MIG = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20270459_sensitive_profile_fields.sql'), 'utf8');
const PROFILE = fs.readFileSync(path.join(ROOT, 'src/screens/ProfileScreen.js'), 'utf8');
const PROX = fs.readFileSync(path.join(ROOT, 'src/services/proximity.js'), 'utf8');

test('the app and the server name the same dating answers', () => {
  const server = /sensitive_basics_keys\(\) returns text\[\]\s*language sql immutable as \$\$ select array\[([^\]]*)\]/.exec(MIG)[1]
    .split(',').map((k) => k.trim().replace(/'/g, ''));
  expect(server).toEqual([...SENSITIVE_BASICS_KEYS]);
  const check = /check \(dating_basics_visible <@ array\[([^\]]*)\]/.exec(MIG)[1].split(',').map((k) => k.trim().replace(/'/g, ''));
  expect(check).toEqual([...SENSITIVE_BASICS_KEYS]);
});

test('dating_basics_visible: missing column = no switch; showing/hiding one answer', () => {
  expect(datingBasicsVisibleFrom({ id: 'x' })).toBeNull();
  expect(datingBasicsVisibleFrom({ dating_basics_visible: null })).toEqual([]);
  expect(toggledDatingBasics([], 'religion', true)).toEqual(['religion']);
  expect(toggledDatingBasics(['religion', 'smoking'], 'religion', false)).toEqual(['smoking']);
  expect(toggledDatingBasics([], 'hair_color', true)).toEqual([]); // never a non-dating key
});

test('ethnicity preference: server answer wins; older database keeps the old comparison', () => {
  expect(fitsEthnicityPreference(['Asian'], { ethnicity: null, fits_ethnicity_preference: true })).toBe(true);
  expect(fitsEthnicityPreference(['Asian'], { ethnicity: 'Asian', fits_ethnicity_preference: false })).toBe(false);
  expect(fitsEthnicityPreference(['Asian'], { ethnicity: 'Asian' })).toBe(true);
  expect(fitsEthnicityPreference(['Asian'], { ethnicity: 'White' })).toBe(false);
  expect(fitsEthnicityPreference([], { ethnicity: null })).toBe(true);
  // Dating reads never compare the shown value directly any more
  expect(PROX).not.toMatch(/ethnicityPreferences\.includes\(/);
  expect((PROX.match(/fitsEthnicityPreference\(/g) || []).length).toBe(2);
});

test('Profile: Show my ethnicity + Show on my Dating profile, each only when the server has its column', () => {
  expect(PROFILE).toMatch(/ethnicityVisible !== null \?/);
  expect(PROFILE).toMatch(/update\(\{ ethnicity_visible: value, ethnicity_hidden: !value \}\)/);
  expect(PROFILE).toMatch(/datingSwitchShown\(field\.key\) && !!basics\[field\.key\]/);
  expect(PROFILE).toMatch(/return datingBasicsVisible !== null && datingToggleKeys\(profileBasicsVisible\)\.includes\(key\)/);
  expect(PROFILE).toMatch(/update\(\{ dating_basics_visible: next \}\)/);
});
