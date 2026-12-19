// 20270477 (F2): every call the app makes between signing in and saving the profile must be on the server's sign-up list, or a new
// person is stuck on "Finish your profile first". The list is read from the migration; the calls from the files that run there.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const sql = read('supabase/migrations/20270477_adult_profile_required.sql');
const listBody = /function private\._sign_up_request[\s\S]*?\$function\$([\s\S]*?)\$function\$/.exec(sql)[1];
const allowed = new Set([...listBody.matchAll(/'\/rpc\/(\w+)'/g)].map((m) => m[1]));

// Files that run before a profile exists, whole: every rpc in them has to be allowed.
const WHOLE = ['src/context/AuthContext.js', 'src/screens/CompleteProfileScreen.js', 'src/services/myProfile.js', 'src/services/ageAssurance.js',
  'src/services/deviceAccountData.js', 'src/screens/OnboardingQuestionsScreen.js', 'src/screens/LoginScreen.js'];
// Shared files: only the functions sign-up uses.
const PARTS = [['src/services/categoryTags.js', ['get_category_taxonomy', 'get_category_synonyms']]];
const rpcs = (src) => [...src.matchAll(/\.rpc\(\s*'(\w+)'/g)].map((m) => m[1]);

test('the sign-up list was found', () => expect(allowed.size).toBeGreaterThanOrEqual(8));

test.each(WHOLE)('%s calls nothing before the profile exists that the server refuses', (f) => {
  expect(rpcs(read(f)).filter((n) => !allowed.has(n))).toEqual([]);
});

test.each(PARTS)('%s: the calls sign-up makes exist and are allowed', (f, names) => {
  const found = rpcs(read(f));
  names.forEach((n) => { expect(found).toContain(n); expect(allowed.has(n)).toBe(true); });
});

test('the profile is saved before the first photo upload (stored files need a profile)', () => {
  const s = read('src/screens/CompleteProfileScreen.js');
  const save = s.indexOf('await saveMyNewProfile(');
  expect(save).toBeGreaterThan(-1);
  expect(s.indexOf('await uploadProfilePhoto(')).toBeGreaterThan(save);
});

test('nothing but creating or updating the own row is allowed on profiles', () => {
  expect(listBody).toMatch(/p_path = '\/profiles' then p_method in \('POST', 'PATCH'\)/);
});
