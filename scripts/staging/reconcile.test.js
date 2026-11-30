const fs = require('fs');
const path = require('path');
const { plan, DIR } = require('./reconcile');
const { stagingRunner } = require('../migrations/ledger');

const migration = fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20270353_crossed_paths_push_consent.sql'), 'utf8');
const recon = fs.readFileSync(path.join(DIR, '20270353_presence_minimisation.sql'), 'utf8');

test('0353 reconciliation = section 4 of the candidate 0353, verbatim', () => {
  const section = migration.slice(migration.indexOf('-- 4. Presence minimisation (Option B).'));
  expect(section.length).toBeGreaterThan(500);
  expect(recon.endsWith(section)).toBe(true);
});

test('no later migration redefines the reconciled objects (applying after 0432 regresses nothing)', () => {
  const dir = path.join(__dirname, '../../supabase/migrations');
  const later = fs.readdirSync(dir).filter((f) => f.slice(0, 8) > '20270353' && f.endsWith('.sql'))
    .filter((f) => /presence_allowed|presence_pool_guard|purge_stale_presence_reports/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  expect(later).toEqual([]);
});

test('plan: one transaction, audit before the record, check mode rolls back, bad ids refused', () => {
  const a = plan('20270353_presence_minimisation', false, 'abcdefghijklmnopqrst').text;
  expect(a.startsWith('begin;')).toBe(true);
  expect(a.trim().endsWith('commit;')).toBe(true);
  expect(a.indexOf('insert into private.staging_reconciliation')).toBeGreaterThan(a.indexOf('-- 4. Presence minimisation'));
  const c = plan('20270353_presence_minimisation', true, 'abcdefghijklmnopqrst').text;
  expect(c).toContain('NEARBY_RECONCILE_CHECK_ROLLBACK');
  expect(c).not.toContain('commit;');
  expect(() => plan('../x', false, 'r')).toThrow();
  expect(() => plan('20270000_missing', false, 'r')).toThrow();
});

test('only the staging runner: production ref and the production token are refused', () => {
  expect(() => stagingRunner({ NEARBY_STAGING_REF: 'enmosvippabmuqslzrox', NEARBY_STAGING_ACCESS_TOKEN: 'x' })).toThrow(/PRODUCTION/);
  expect(() => stagingRunner({ NEARBY_STAGING_REF: 'hxsioiiulubavhogzipo', NEARBY_STAGING_ACCESS_TOKEN: 't', SUPABASE_ACCESS_TOKEN: 't' })).toThrow(/same token/);
});

test('migration mode: the committed 0417 file verbatim, ledger row with a note, refuses a recorded version', () => {
  const { migrationPlan } = require('./reconcile');
  const env = { NEARBY_SESSION_ID: 's', NEARBY_APPROVAL_REF: 'owner' };
  const { text, sha } = migrationPlan('20270417', false, 'abcdefghijklmnopqrst', env);
  const file = fs.readFileSync(path.join(__dirname, '../../supabase/migrations/20270417_dating_tattoo_piercing_preferences.sql'), 'utf8');
  expect(text).toContain(file);
  expect(text).toContain(`'${sha}'`);
  expect(text).toContain('already recorded');
  expect(text).toMatch(/notes\)\nvalues .*out of number order/s);
  expect(() => migrationPlan('20270417', false, 'r', {})).toThrow(/NEARBY_SESSION_ID/);
  expect(() => migrationPlan('2027041', false, 'r', env)).toThrow();
});
