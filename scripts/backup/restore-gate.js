#!/usr/bin/env node
// Restore gate (owner, 2026-12-12). Run against a RESTORED copy, never against the live database.
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js close    # right after pg_restore: install + close
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js status
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js open     # refused unless reconciled + every match gone
//   ... open --without-record="I accept that deleted accounts may come back: <why the outside record is lost>"
// Procedure: restore into an isolated database -> close -> reapply-deletions.js --deletions-store (+ --deletions-from-url
// when the live database is readable) dry run, then --apply -> the normal deletion job (or its steps) -> open -> only then
// may the copy serve traffic. Exit 0 = done; 1 = refused or failed (the copy stays closed).
const fs = require('fs');
const path = require('path');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');

(async () => {
  const cmd = process.argv[2];
  const url = process.env.NEARBY_RESTORED_DB_URL;
  if (!url || !['close', 'status', 'open'].includes(cmd)) { console.error('usage: NEARBY_RESTORED_DB_URL=... restore-gate.js close|status|open'); process.exit(2); }
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    if (cmd === 'close') {
      await c.query(fs.readFileSync(path.join(__dirname, 'restore-gate.sql'), 'utf8'));
      console.log((await c.query('select private.restore_close() as r')).rows[0].r);
    } else if (cmd === 'open') {
      const w = (process.argv.find((a) => a.startsWith('--without-record=')) || '').split('=').slice(1).join('=') || null;
      console.log((await c.query('select private.restore_release($1) as r', [w])).rows[0].r);
    }
    console.log(JSON.stringify((await c.query('select private.restore_status() as s')).rows[0].s));
  } finally { await c.end(); }
})().catch((e) => { console.error('REFUSED/FAILED:', e.message); process.exit(1); });
