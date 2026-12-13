// (2026-12-13) Supabase loads pg-safeupdate for API sessions (authenticator's session_preload_libraries): an UPDATE or
// DELETE without a WHERE clause is refused when it runs inside a function called through PostgREST (RPC). Local replays
// don't load it, so journeys can't catch it: 20270466's requeue_deletion_records failed on staging's first real
// reconciliation ("UPDATE requires a WHERE clause"), fixed by 20270467. Every UPDATE in a migration needs a WHERE, except the
// reviewed one-time backfills below (they run in the migration session, never through the API) and the superseded body.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'supabase', 'migrations');
const ALLOWED = new Set([
  '20261005_notification_categories.sql: profiles', // one-time backfill at migration time
  '20261202_split_friends_dating_notifications.sql: profiles', // one-time backfill at migration time
  '20270466_deletion_record_mirror.sql: private.deletion_record_settings', // superseded by 20270467 (where singleton)
]);

function unqualifiedUpdates(sql) {
  const out = [];
  const text = sql.replace(/--[^\n]*/g, '');
  for (const m of text.matchAll(/\bupdate\s+([\w.]+)\s+set\b([\s\S]*?);/gi)) if (!/\bwhere\b/i.test(m[2])) out.push(m[1]);
  return out;
}

// DELETE without WHERE is refused the same way. Reviewed exceptions: one-time reloads at migration time, and functions no
// API role can execute (run by cron or by direct SQL only; checked live on staging 2026-12-13: 1,212 functions scanned).
const ALLOWED_DELETES = new Set([
  '20270233_taxonomy_code_dependencies.sql: category_code_dependencies', // sync_category_code_dependencies: direct SQL only
  '20270258_notification_preferences_central.sql: public.notification_type_groups', // one-time reload
  '20270259_business_owner_notification_preferences.sql: public.notification_type_groups', // one-time reload
  '20270375_account_takeover_protection.sql: private.account_recovery_marker', // purge job: cron only, no API grant
  '20270403_deletion_hardening.sql: private.account_recovery_marker', // same purge job, replaced body
]);

function unqualifiedDeletes(sql) {
  const out = [];
  const text = sql.replace(/--[^\n]*/g, '');
  for (const m of text.matchAll(/\bdelete\s+from\s+(?:only\s+)?([\w.]+)([^;]*);/gi)) if (!/\bwhere\b/i.test(m[2])) out.push(m[1]);
  return out;
}

test('every DELETE in a migration has a WHERE clause, except the reviewed ones', () => {
  expect(unqualifiedDeletes('delete from private.x;')).toEqual(['private.x']);
  expect(unqualifiedDeletes('delete from private.x where id = 1;')).toEqual([]);
  const found = [];
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.sql')).sort()) {
    for (const t of unqualifiedDeletes(fs.readFileSync(path.join(DIR, f), 'utf8'))) found.push(`${f}: ${t}`);
  }
  expect(found.filter((x) => !ALLOWED_DELETES.has(x))).toEqual([]);
});

test('the detector sees a missing WHERE and accepts a present one', () => {
  expect(unqualifiedUpdates('update private.s set a = now();')).toEqual(['private.s']);
  expect(unqualifiedUpdates('update private.s set a = now() where singleton;')).toEqual([]);
});

test('every UPDATE in a migration has a WHERE clause (pg-safeupdate refuses it through the API)', () => {
  const found = [];
  for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.sql')).sort()) {
    for (const t of unqualifiedUpdates(fs.readFileSync(path.join(DIR, f), 'utf8'))) found.push(`${f}: ${t}`);
  }
  expect(found.filter((x) => !ALLOWED.has(x))).toEqual([]);
});

test('20270467 replaces requeue_deletion_records with a WHERE on the settings update', () => {
  const sql = fs.readFileSync(path.join(DIR, '20270467_deletion_record_reconcile_fix.sql'), 'utf8');
  expect(sql).toMatch(/update private\.deletion_record_settings set last_reconciled_at = now\(\), updated_at = now\(\) where singleton;/);
});
