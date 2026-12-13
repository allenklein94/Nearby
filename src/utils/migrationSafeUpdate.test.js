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
