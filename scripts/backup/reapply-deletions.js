#!/usr/bin/env node
// After restoring a backup: delete again every account that was deleted after the backup was taken (Round 6 R6-7, 20270462).
//   NEARBY_RESTORED_DB_URL=postgres://... node scripts/backup/reapply-deletions.js --backup-taken-at=2026-11-27T20:02:58Z
//       dry run: lists how many accounts came back and their ids (nothing changes)
//   ... --apply --approval=<count>:<first 8 chars of the first id>   (the dry run prints the exact approval value)
//       queues each through the NORMAL deletion path (private.account_deletion_requests, purge due now; the hourly
//       delete-account job then removes rows, files and the sign-in account, keeping held evidence exactly as a deletion does).
// IMPORTANT: run against the RESTORED database BEFORE it serves any traffic, and BEFORE re-enabling sign-in. The record
// (private.deleted_accounts) must come from the CURRENT database if the backup predates 20270462 or its rows: copy the rows
// newer than the backup into the restored database first (step 2 of PRODUCT_AUDIT/BACKUP_RETENTION_AND_RESTORE_2026-12-12.md).
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
(async () => {
  const url = process.env.NEARBY_RESTORED_DB_URL;
  const at = arg('backup-taken-at');
  if (!url || !at || Number.isNaN(Date.parse(at))) { console.error('need NEARBY_RESTORED_DB_URL and --backup-taken-at=<ISO time>'); process.exit(2); }
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const { rows } = await c.query('select private.deletions_since($1) as id', [at]);
    const ids = rows.map((r) => r.id);
    const approval = `${ids.length}:${(ids[0] || 'none').slice(0, 8)}`;
    console.log(`${ids.length} deleted account(s) came back with the restore (deleted after ${at}).`);
    ids.forEach((id) => console.log(`  ${id}`));
    if (!process.argv.includes('--apply')) { console.log(`dry run. To delete them again: --apply --approval=${approval}`); return; }
    if (arg('approval') !== approval) { console.error(`approval mismatch: expected ${approval}`); process.exit(3); }
    await c.query('begin');
    for (const id of ids) {
      await c.query(`insert into private.account_deletion_requests (user_id, requested_at, purge_at, status)
                     values ($1, now(), now(), 'pending')
                     on conflict (user_id) do update set purge_at = now(), status = 'pending', resolved_at = null, resolved_by = null`, [id]);
    }
    await c.query('commit');
    console.log(`queued ${ids.length} for the normal deletion job (hourly). Check again after it runs: the dry run must list 0.`);
  } finally { await c.end(); }
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
