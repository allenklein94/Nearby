#!/usr/bin/env node
// Restore gate (owner, 2026-12-12). Run against a RESTORED copy, never against the live database.
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js close    # right after pg_restore: install + close
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js status
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/restore-gate.js open     # refused unless reconciled with a COMPLETE record
//                                                                           # (outside store or live database) + every match gone
// Reviewed procedure (owner, 2026-12-12 evening), ONLY when no complete record exists (the outside store itself is lost):
//   1. reapply-deletions.js with every source that still exists (newest ledger file), or --no-outside-record, then the deletion job
//   2. ... restore-gate.js review --reason="<what was lost and why opening can't wait>"   -> prints what the owner approves + a code
//   3. the OWNER, not the operator, decides and gives back the code; then
//      NEARBY_RESTORE_APPROVAL=<code> ... restore-gate.js open --reviewed --reason="<the same reason>"
// No typed sentence opens a copy. Until opened, the copy is closed to the API and to sign-in: emergency recovery work
// happens in isolation through a direct superuser connection only. Exit 0 = done; 1 = refused or failed (stays closed).
const fs = require('fs');
const path = require('path');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');

(async () => {
  const cmd = process.argv[2];
  const url = process.env.NEARBY_RESTORED_DB_URL;
  if (!url || !['close', 'status', 'open', 'review'].includes(cmd)) {
    console.error('usage: NEARBY_RESTORED_DB_URL=... restore-gate.js close|status|open|review'); process.exit(2);
  }
  if (process.argv.some((a) => a.startsWith('--without-record'))) {
    console.error('REFUSED: --without-record no longer exists. Use the reviewed procedure (see the top of this file).'); process.exit(1);
  }
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    if (cmd === 'close') {
      await c.query(fs.readFileSync(path.join(__dirname, 'restore-gate.sql'), 'utf8'));
      console.log((await c.query('select private.restore_close() as r')).rows[0].r);
    } else if (cmd === 'review') {
      const reason = arg('reason');
      const s = (await c.query('select private.restore_status() as s')).rows[0].s;
      if (!s.closed) throw new Error('the copy is not closed');
      if (!s.reconciled_at) throw new Error('not reconciled: run reapply-deletions.js with every source that exists first');
      if (s.matched_still_present > 0) throw new Error(`${s.matched_still_present} matched account(s) still exist: run the deletion job first`);
      if (reason.trim().length < 40) throw new Error('--reason must say what was lost and why (at least 40 characters)');
      const code = (await c.query('select private.restore_review_code($1) as c', [reason])).rows[0].c;
      console.log([
        'FOR THE OWNER TO DECIDE (the operator never approves this alone):',
        '  Open this restored copy WITHOUT a complete deletion record.',
        `  Reconciled with: ${s.record_source}. Accounts matched and deleted again: ${s.matched}.`,
        '  Risk: any account deleted after that source was written comes back, with its private data, once the copy opens.',
        `  Reason given: ${reason}`,
        `  Approval code for exactly this restore and reason: ${code}`,
      ].join('\n'));
    } else if (cmd === 'open') {
      if (process.argv.includes('--reviewed')) {
        const code = process.env.NEARBY_RESTORE_APPROVAL || '';
        console.log((await c.query('select private.restore_release_reviewed($1, $2) as r', [code, arg('reason')])).rows[0].r);
      } else {
        console.log((await c.query('select private.restore_release() as r')).rows[0].r);
      }
    }
    console.log(JSON.stringify((await c.query('select private.restore_status() as s')).rows[0].s));
  } finally { await c.end(); }
})().catch((e) => { console.error('REFUSED/FAILED:', e.message); process.exit(1); });
