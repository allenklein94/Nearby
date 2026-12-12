// Every module-level cache in services/ that holds per-person data is reset at sign-out / account switch (Round 6).
// A new cache must be registered in accountMemory.js or listed here as not per-person, on purpose.
import fs from 'fs';
import path from 'path';

jest.mock('./supabase', () => ({ supabase: {} }));
// the registry's modules pull in native code Jest can't load; the scan below reads their source instead
for (const [m, fn] of [['./behaviorSignals', 'resetLearnedAffinityCache'], ['./experienceFeedback', 'resetExperienceFeedbackCache'],
  ['./familiarHosts', 'resetFamiliarHostsCache'], ['./friendNearby', 'resetFriendNearbyState'],
  ['./learnedProximity', 'resetLearnedProximityCache'], ['./sponsored', 'resetSponsoredSession']]) {
  jest.doMock(m, () => ({ [fn]: jest.fn() }));
}
const NOT_PER_PERSON = {
  'services/businessLogos': 'public screened business logos, keyed by business',
  'services/deviceAccountData': 'the sign-out module itself (account ids for parking only)',
};
test('every per-person memory cache in services/ is registered for reset', () => {
  const { ACCOUNT_MEMORY_RESETS } = require('./accountMemory');
  const dir = __dirname;
  const found = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && !f.includes('.test.'))
    .filter((f) => /^(let|const) \w*([cC]ache)\w* = (null|new Map\(\))/m.test(fs.readFileSync(path.join(dir, f), 'utf8')))
    .map((f) => `services/${f.replace(/\.js$/, '')}`);
  const unlisted = found.filter((m) => !(m in ACCOUNT_MEMORY_RESETS) && !(m in NOT_PER_PERSON));
  expect(unlisted).toEqual([]);
  for (const fn of Object.values(ACCOUNT_MEMORY_RESETS)) expect(typeof fn).toBe('function');
});
test('resetAccountMemory runs every reset and survives one throwing', () => {
  const m = require('./accountMemory');
  const fns = Object.values(m.ACCOUNT_MEMORY_RESETS);
  fns[0].mockImplementation(() => { throw new Error('x'); });
  expect(() => m.resetAccountMemory()).not.toThrow();
  for (const fn of fns) expect(fn).toHaveBeenCalled();
});
test('each registered reset exists in its module source', () => {
  const m = require('./accountMemory');
  const src = fs.readFileSync(path.join(__dirname, 'accountMemory.js'), 'utf8');
  for (const [mod, fn] of Object.entries(m.ACCOUNT_MEMORY_RESETS)) {
    const name = src.match(new RegExp(`'${mod}': (\\w+)`))[1];
    expect(fs.readFileSync(path.join(__dirname, '..', `${mod}.js`), 'utf8')).toMatch(new RegExp(`export function ${name}\\(`));
    expect(typeof fn).toBe('function');
  }
});
test('the reset module reads and writes nothing: only reset imports, no database or network call (keeps the 4 guards\' exemptions safe)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'accountMemory.js'), 'utf8');
  const imports = [...src.matchAll(/^import (.*) from '([^']+)';$/gm)];
  expect(src.match(/^import /gm).length).toBe(imports.length);           // no other import form
  for (const [, what, from] of imports) {
    expect(from).toMatch(/^\.\/\w+$/);
    expect(what).toMatch(/^\{ reset\w+ \}$/);                             // exactly one name, a reset
  }
  expect(src).not.toMatch(/require\(|supabase|\.rpc\(|\.from\(|fetch\(|AsyncStorage|SecureStore|get_my_/);
});
