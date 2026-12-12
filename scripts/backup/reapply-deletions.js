#!/usr/bin/env node
// After restoring a backup: delete again every account that was deleted after the backup was taken (Round 6 R6-7, 20270462).
// WHY AN OUTSIDE SOURCE IS REQUIRED (found 2026-12-12): private.deleted_accounts lives in the same database, so restoring an
// older backup also restores the OLDER copy of the record, which lacks every deletion made after that backup. The restored
// database alone can never say what to delete again. The deletion list must come from outside it:
//   --deletions-from-url=<postgres URL of the database being replaced>   (normal case: the live DB is still readable), and/or
//   --deletions-file=<ledger file written by --export-ledger>             (the live DB is gone: the newest ledger export)
//   --deletions-store                (20270466: the outside record, kept up to date at every deletion; needs DELETION_RECORD_KEY
//                                     + DELETION_STORE_ENDPOINT/_REGION/_BUCKET/_ACCESS_KEY_ID/_SECRET_ACCESS_KEY; matches every
//                                     account of the restored copy, whatever the backup's date; an unreadable store = refused)
//   --no-outside-record              (owner, 2026-12-12 evening) ONLY when none of the above exists: records honestly that no
//                                     outside source was available. Only inside a closed copy; such a reconciliation can open
//                                     the copy only through restore-gate.js's REVIEWED procedure (owner approval code), never the normal open.
// Both may be given; the lists are combined with whatever the restored copy holds.
//
//   NEARBY_RESTORED_DB_URL=... node scripts/backup/reapply-deletions.js --backup-taken-at=<ISO> --deletions-from-url=...
//       dry run: lists the accounts that came back (nothing changes)
//   ... --apply --approval=<count>:<first 8 chars of the first id>   (the dry run prints the exact value)
//       queues each through the NORMAL deletion path (private.account_deletion_requests, purge due now; the hourly
//       delete-account job then removes rows, files and the sign-in account, keeping held evidence exactly as a deletion does).
//   NEARBY_LEDGER_DB_URL=... node scripts/backup/reapply-deletions.js --export-ledger=<file>
//       writes the deletion record (account ids + times only) to <file>, mode 600; encrypt it with encrypt-backup.sh and keep it
//       with each backup (and more often, if possible): it covers deletions up to the moment it was written.
// Run against the RESTORED database BEFORE it serves any traffic and BEFORE re-enabling sign-in. When the restore gate is
// installed (scripts/backup/restore-gate.js close), --apply also records the reconciliation there; the gate opens only once
// every matched account is gone (restore-gate.js open).
const fs = require('fs');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function readLedger(url) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    const { rows } = await c.query('select user_id::text as id, deleted_at from private.deleted_accounts');
    return rows.map((r) => ({ id: r.id, at: new Date(r.deleted_at).toISOString() }));
  } finally { await c.end(); }
}

(async () => {
  const exportTo = arg('export-ledger');
  if (exportTo) {
    const url = process.env.NEARBY_LEDGER_DB_URL;
    if (!url) { console.error('need NEARBY_LEDGER_DB_URL'); process.exit(2); }
    const rows = await readLedger(url);
    fs.writeFileSync(exportTo, JSON.stringify({ written_at: new Date().toISOString(), deletions: rows }), { mode: 0o600 });
    console.log(`ledger written: ${rows.length} deletion(s) -> ${exportTo} (ids + times only). Encrypt it before storing.`);
    return;
  }
  const url = process.env.NEARBY_RESTORED_DB_URL;
  const fromStore = process.argv.includes('--deletions-store');
  const at = arg('backup-taken-at') || (fromStore ? '1970-01-01T00:00:00Z' : '');
  if (!url || !at || Number.isNaN(Date.parse(at))) { console.error('need NEARBY_RESTORED_DB_URL and --backup-taken-at=<ISO time>'); process.exit(2); }
  const fromUrl = arg('deletions-from-url');
  const fromFile = arg('deletions-file');
  const outside = [];
  if (fromUrl) outside.push(...await readLedger(fromUrl));
  if (fromFile) {
    const f = JSON.parse(fs.readFileSync(fromFile, 'utf8'));
    for (const d of f.deletions || []) if (UUID.test(d.id)) outside.push(d);
    console.log(`ledger file written ${f.written_at}: deletions after that moment are NOT covered by it.`);
  }
  const c = new Client({ connectionString: url });
  await c.connect();
  const noRecord = process.argv.includes('--no-outside-record');
  const sources = [fromUrl && 'live database', fromFile && 'ledger file', fromStore && 'outside store',
    noRecord && 'no outside record available'].filter(Boolean);
  try {
    if (fromStore) {
      // the outside store: hash every account id of the restored copy, keep those the record holds (a failure throws)
      const rec = await import('../../supabase/functions/_shared/deletionRecord.js');
      const env = process.env;
      const keys = await rec.recordKeys(env.DELETION_RECORD_KEY);
      const store = rec.storeClient({ endpoint: env.DELETION_STORE_ENDPOINT, region: env.DELETION_STORE_REGION || 'auto',
        bucket: env.DELETION_STORE_BUCKET, accessKeyId: env.DELETION_STORE_ACCESS_KEY_ID, secretAccessKey: env.DELETION_STORE_SECRET_ACCESS_KEY });
      const ids = (await c.query('select id::text as id from auth.users')).rows.map((r) => r.id);
      const { matched, storeEntries } = await rec.deletedAmong({ store, keys, ids });
      console.log(`outside store read in full: ${storeEntries} entr${storeEntries === 1 ? 'y' : 'ies'}; ${matched.length} of the restored accounts are in it.`);
      for (const id of matched) outside.push({ id, at: new Date().toISOString() });
    }
    // copy the outside record into the restored database (ids + times only), then ask the one rule which accounts came back.
    // A backup older than 20270462 has no record table: then the outside ids still present in the copy are the list.
    await c.query('begin');
    const has = async (rel) => (await c.query('select to_regclass($1) is not null as t', [rel])).rows[0].t;
    let ids;
    if (await has('private.deleted_accounts')) {
      for (const d of outside) {
        await c.query(`insert into private.deleted_accounts (user_id, deleted_at) values ($1, $2)
                       on conflict (user_id) do update set deleted_at = greatest(private.deleted_accounts.deleted_at, excluded.deleted_at)`, [d.id, d.at]);
      }
      ids = (await c.query('select private.deletions_since($1) as id', [fromStore ? '1970-01-01T00:00:00Z' : at])).rows.map((r) => r.id);
    } else {
      ids = (await c.query('select id::text as id from auth.users where id = any($1::uuid[]) order by id', [[...new Set(outside.map((d) => d.id))]])).rows.map((r) => r.id);
    }
    const approval = `${ids.length}:${(ids[0] || 'none').slice(0, 8)}`;
    console.log(`${ids.length} deleted account(s) came back with the restore${fromStore ? '' : ` (deleted after ${at})`}.`);
    ids.forEach((id) => console.log(`  ${id}`));
    if (!sources.length) {
      await c.query('rollback');
      console.error('NO OUTSIDE DELETION RECORD GIVEN: the restored copy cannot list deletions made after its own backup.'
        + ' Give --deletions-store, --deletions-from-url and/or --deletions-file. Refusing to call this complete.');
      process.exit(4);
    }
    if (!process.argv.includes('--apply')) { await c.query('rollback'); console.log(`dry run. To delete them again: --apply --approval=${approval} (add --delete-now for a backup older than the deletion queue)`); return; }
    if (arg('approval') !== approval) { await c.query('rollback'); console.error(`approval mismatch: expected ${approval}`); process.exit(3); }
    const gateInstalled = (await c.query("select to_regprocedure('private.restore_note_reconciled(text, uuid[])') is not null as g")).rows[0].g;
    if (noRecord && !(gateInstalled && (await c.query('select (private.restore_status()->>\'closed\')::boolean as x')).rows[0].x)) {
      await c.query('rollback'); console.error('--no-outside-record runs only in a restored copy closed by restore-gate.js close'); process.exit(5);
    }
    if (process.argv.includes('--delete-now')) {
      // only inside a CLOSED restored copy (never the live database): the database steps delete-account takes for an
      // account (profile, then the sign-in account; owned rows go with them by cascade). Its Storage files: a Storage
      // restore must skip these ids (the list above), or run after this so the file-cleanup job finds nothing to serve.
      const closed = gateInstalled && (await c.query('select (private.restore_status()->>\'closed\')::boolean as x')).rows[0].x;
      if (!closed) { await c.query('rollback'); console.error('--delete-now runs only in a restored copy closed by restore-gate.js close'); process.exit(5); }
      await c.query('delete from public.profiles where id = any($1::uuid[])', [ids]);
      await c.query('delete from auth.users where id = any($1::uuid[])', [ids]);
    } else {
      if (!(await has('private.account_deletion_requests'))) { await c.query('rollback'); console.error('this copy has no deletion queue: use --delete-now'); process.exit(5); }
      for (const id of ids) {
        await c.query(`insert into private.account_deletion_requests (user_id, requested_at, purge_at, status)
                       values ($1, now(), now(), 'pending')
                       on conflict (user_id) do update set purge_at = now(), status = 'pending', resolved_at = null, resolved_by = null`, [id]);
      }
    }
    if (gateInstalled) await c.query('select private.restore_note_reconciled($1, $2::uuid[])', [sources.join(' + '), ids]);
    await c.query('commit');
    console.log(process.argv.includes('--delete-now') ? `deleted ${ids.length} account(s) again in this restored copy.`
      : `queued ${ids.length} for the normal deletion job (hourly). Check again after it runs: the dry run must list 0.`);
  } finally { await c.end(); }
})().catch((e) => { console.error('FAILED (nothing recorded: the restored copy stays closed)', e.message); process.exit(1); });
