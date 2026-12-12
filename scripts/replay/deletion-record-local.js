#!/usr/bin/env node
// Local proof (owner, 2026-12-12): deletions survive the loss of the database, and a restored copy stays closed until it
// is reconciled with the OUTSIDE deletion record. LOCAL ONLY: a replay container at 20270465 (KEEP=1) + Supabase's real
// Storage API as the S3-compatible outside store, in its own database. Started by deletion-record-local.sh, which passes:
//   DB=<container>  LIVE_URL / ADMIN_URL (postgres db)  STORE_* + DELETION_RECORD_KEY  W=<repo>  NEARBY_PG_MODULE
// Scenarios: older backup (taken before 20270466), deletions after it, a failed send retried, reconciliation of an entry
// lost by the store, complete loss of the live database (the restore never reads it), the store unreachable at restore,
// an interrupted restore (closed twice), the gate refusing to open early, a backup older than the deletion tables
// (--delete-now), the escape hatch, and minimum information in the store.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Client } = require(process.env.NEARBY_PG_MODULE);

const E = process.env;
const W = E.W;
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`PASS ${m}`); } else { fail += 1; console.log(`FAIL ${m}`); } };
const psql = (db, sql) => execFileSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', E.DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin',
  '-d', db, '-XAt', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' }).trim();
const urlFor = (db) => E.ADMIN_URL.replace(/\/postgres$/, `/${db}`);
const node = (script, args, env = {}) => spawnSync('node', [path.join(W, script), ...args], { env: { ...E, ...env }, encoding: 'utf8' });
const uuid = () => require('crypto').randomUUID();

async function rpcFor(db) {
  const c = new Client({ connectionString: urlFor(db) }); await c.connect();
  const rpc = async (fn, args) => {
    const keys = Object.keys(args);
    const sql = `select * from public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})`;
    return (await c.query(sql, keys.map((k) => args[k]))).rows;
  };
  return { c, rpc };
}

(async () => {
  const rec = await import(path.join(W, 'supabase/functions/_shared/deletionRecord.js'));
  const keys = await rec.recordKeys(E.DELETION_RECORD_KEY);
  const storeCfg = { endpoint: E.DELETION_STORE_ENDPOINT, region: E.DELETION_STORE_REGION, bucket: E.DELETION_STORE_BUCKET,
    accessKeyId: E.DELETION_STORE_ACCESS_KEY_ID, secretAccessKey: E.DELETION_STORE_SECRET_ACCESS_KEY };
  const store = rec.storeClient(storeCfg);
  const deadStore = rec.storeClient({ ...storeCfg, endpoint: 'http://127.0.0.1:9/s3' });

  // start from exactly 20270465 with an empty deletion record (a rerun on the same LOCAL replay: earlier runs committed
  // their deletions and 0466): the rollback file brings the database back to 0465, which also exercises it
  psql('postgres', fs.readFileSync(path.join(W, 'scripts/rollback/20270466_deletion_record_mirror.rollback.sql'), 'utf8'));
  psql('postgres', "delete from profiles where bio like 'PRIVATE-BIO-%'; delete from auth.users where email like 'dr-%@journey.invalid'; delete from private.deleted_accounts;");
  ok(psql('postgres', "select to_regclass('private.deletion_record_outbox') is null and (select count(*) from private.deleted_accounts) = 0") === 't', 'start: database at 20270465 (0466 rolled back), deletion record empty');
  // fixture at 20270465: A (deleted before the backup), B + C (deleted after), D (already banned before), K (kept)
  const [A, B, C, D, K] = [uuid(), uuid(), uuid(), uuid(), uuid()];
  const person = (id, extra = '') => `insert into auth.users (id, aud, role, email, created_at${extra ? ', banned_until' : ''}) values ('${id}', 'authenticated', 'authenticated', 'dr-${id}@journey.invalid', now()${extra ? `, ${extra}` : ''});
    insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, bio) values ('${id}', 'Restore Test', date '1994-05-01', now(), now(), 'America/New_York', 'PRIVATE-BIO-${id}');
    insert into behavior_events (id, user_id, event_type, entity_type, entity_id, category) values (gen_random_uuid(), '${id}', 'open', 'gathering', gen_random_uuid(), 'Coffee');`;
  psql('postgres', `begin; select set_config('app.trusted_update','on',false); ${person(A)} ${person(B)} ${person(C)} ${person(D, "timestamptz '2030-01-01'")} ${person(K)} commit;`);
  const del = (id) => psql('postgres', `delete from profiles where id = '${id}'; delete from auth.users where id = '${id}';`);
  del(A);
  execFileSync('docker', ['exec', '-e', 'PGPASSWORD=postgres', E.DB, 'pg_dump', '-h', 'localhost', '-U', 'supabase_admin', '-Fc', '-d', 'postgres', '-f', '/tmp/older-backup.dump']);
  ok(true, 'older backup taken at 20270465 (before 20270466): holds B, C, D, K; A already deleted');

  // 20270466 on the live database: backfill queues A
  psql('postgres', fs.readFileSync(path.join(W, 'supabase/migrations/20270466_deletion_record_mirror.sql'), 'utf8'));
  ok(psql('postgres', `select count(*) from private.deletion_record_outbox where user_id = '${A}' and sent_at is null`) === '1', 'migration backfills the earlier deletion (A) into the outbox');
  ok(psql('postgres', `select private.dispatch_deletion_records('send')`) === '0', 'switched off (no function URL): the dispatcher sends nothing, rows wait');

  del(B);
  ok(psql('postgres', `select count(*) from private.deletion_record_outbox where user_id = '${B}'`) === '1', 'a new deletion is queued by the trigger (B)');

  const live = await rpcFor('postgres');
  let r = await rec.sendDue({ rpc: live.rpc, store: deadStore, keys });
  ok(r.failed >= 2 && r.sent === 0, `store unreachable: the send fails and is recorded (${JSON.stringify(r)})`);
  ok(psql('postgres', `select count(*) from private.deletion_record_outbox where sent_at is null and attempts = 1 and last_error is not null and user_id in ('${A}','${B}')`) === '2', 'failed rows keep their place with attempts + error');
  r = await rec.sendDue({ rpc: live.rpc, store, keys });
  ok(r.sent === 0, 'back-off: not retried within the first minute');
  psql('postgres', `update private.deletion_record_outbox set last_tried_at = now() - interval '2 minutes'`);
  r = await rec.sendDue({ rpc: live.rpc, store, keys });
  ok(r.sent === 2 && r.failed === 0, `retried after the back-off: A + B sent (${JSON.stringify(r)})`);

  del(C);                                   // after the backup AND after any ledger export: only the outside store knows
  r = await rec.sendDue({ rpc: live.rpc, store, keys });
  ok(r.sent === 1, 'C sent within the minute it was deleted');
  r = await rec.sendDue({ rpc: live.rpc, store, keys });
  ok(r.sent === 0, 'a sent row is not sent twice');

  // the store loses B's entry: reconciliation finds it and it is sent again
  const bName = await rec.entryName(keys, B);
  ok((await store._request('DELETE', rec.RECORD_PREFIX + bName)).ok, 'test removes B\'s entry through the store\'s S3 API');
  ok(!(await store.exists(bName)), 'B\'s entry removed from the store (simulated loss)');
  r = await rec.reconcile({ rpc: live.rpc, store, keys });
  ok(r.missing === 1, `reconciliation finds the one missing entry (${JSON.stringify(r)})`);
  ok(psql('postgres', 'select last_reconciled_at is not null from private.deletion_record_settings') === 't', 'reconciliation time recorded (the 36 h alert reads it)');
  r = await rec.sendDue({ rpc: live.rpc, store, keys });
  ok(r.sent === 1 && (await store.exists(bName)), 'B written again');
  await live.c.end();

  // the alert job
  psql('postgres', "update private.deletion_record_settings set function_url = 'http://example.invalid/mirror'");
  const chk = (sql) => spawnSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', E.DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'postgres', '-XAt', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8' });
  ok(chk('select private.check_deletion_records();').status === 0, 'alert job quiet while everything is sent and reconciled');
  psql('postgres', `insert into private.deleted_accounts (user_id, deleted_at) values ('${uuid()}', now() - interval '2 hours'); update private.deletion_record_outbox set queued_at = now() - interval '2 hours' where sent_at is null`);
  ok(/not yet copied/.test(chk('select private.check_deletion_records();').stderr), 'alert job fails (= one admin alert) when a deletion is unsent after 1 hour');
  ok(psql('postgres', "select set_config('app.deletion_record_dispatch_dry_run', 'on', false), private.dispatch_deletion_records('send')").endsWith('|1'), 'switched on: the dispatcher hands due rows to the worker');
  psql('postgres', "update private.deletion_record_settings set function_url = null; delete from private.deletion_record_outbox where sent_at is null");

  // minimum information in the store
  const names = await store.listNames();
  ok(names.length >= 3 && names.every((n) => rec.ENTRY_NAME.test(n)), `store entries are named by 64-hex keyed hashes only (${names.length})`);
  const bodies = await Promise.all(names.map((n) => store.get(n)));
  ok(!bodies.some((b) => /[0-9a-f]{8}-[0-9a-f]{4}-/.test(b)) && !names.some((n) => [A, B, C].some((id) => n.includes(id.slice(0, 8)))), 'no account id appears in any name or content');
  const opened = await rec.openEntry(keys, bodies[0]);
  ok(Object.keys(opened).sort().join() === 'at,v', `content decrypts to the deletion time only (${Object.keys(opened)})`);
  const otherKeys = await rec.recordKeys(Buffer.alloc(32, 7).toString('base64'));
  ok(await rec.openEntry(otherKeys, bodies[0]).then(() => false, () => true), 'content can\'t be read without the key');

  // COMPLETE LOSS of the live database: restore the older backup into a fresh database; the live one is never read again
  const restore = (db) => {
    psql('postgres', `drop database if exists ${db}`); psql('postgres', `create database ${db}`);
    spawnSync('docker', ['exec', '-e', 'PGPASSWORD=postgres', E.DB, 'pg_restore', '-h', 'localhost', '-U', 'supabase_admin', '-d', db, '--no-owner', '/tmp/older-backup.dump'], { encoding: 'utf8' });
  };
  restore('restored');
  const present = (db, id) => psql(db, `select (select count(*) from auth.users where id = '${id}') + (select count(*) from profiles where bio = 'PRIVATE-BIO-${id}') + (select count(*) from behavior_events where user_id = '${id}')`);
  ok(present('restored', B) === '3' && present('restored', C) === '3', 'restored: B and C are back with their private bio + activity');
  ok(psql('restored', `select count(*) from private.deleted_accounts where user_id in ('${B}','${C}')`) === '0', 'restored copy\'s own record lacks B and C (deleted after the backup)');
  const aclQ = "select string_agg(n.nspname||':'||case when x.grantee=0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end||':'||x.privilege_type||':'||x.is_grantable, ',' order by 1) from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) x where n.nspname in ('public','storage','graphql_public') and (x.grantee = 0 or pg_get_userbyid(x.grantee) in ('anon','authenticated'))";
  const aclBefore = psql('restored', aclQ);
  const gateEnv = { NEARBY_RESTORED_DB_URL: urlFor('restored') };

  let g = node('scripts/backup/restore-gate.js', ['close'], gateEnv);
  ok(g.status === 0 && /closed:/.test(g.stdout), `gate closes (${(g.stdout.match(/closed: [^\n]*/) || [''])[0]})`);
  const denied = (role) => spawnSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', E.DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'restored', '-XAt'],
    { input: `set role ${role}; select count(*) from public.profiles;`, encoding: 'utf8' });
  for (const role of ['anon', 'authenticated']) ok(/permission denied for schema public/.test(denied(role).stderr), `closed: ${role} can't read profiles (API refused)`);
  ok(/permission denied for schema storage/.test(spawnSync('docker', ['exec', '-i', '-e', 'PGPASSWORD=postgres', E.DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'restored', '-XAt'],
    { input: 'set role authenticated; select count(*) from storage.objects;', encoding: 'utf8' }).stderr), 'closed: Storage refused too');
  ok(psql('restored', "select count(*) from auth.users where banned_until is null or banned_until < now()") === '0', 'closed: every account is blocked from signing in');

  g = node('scripts/backup/restore-gate.js', ['open'], gateEnv);
  ok(g.status === 1 && /not reconciled/.test(g.stderr), 'open before reconciliation: refused');

  // the store is unreachable at restore time: refused, nothing recorded, still closed
  let rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--apply', '--approval=x'], { ...gateEnv, DELETION_STORE_ENDPOINT: 'http://127.0.0.1:9/s3' });
  ok(rd.status === 1 && /stays closed/.test(rd.stderr), 'outside record unreachable: reconciliation fails safely');
  ok(JSON.parse(psql('restored', 'select private.restore_status()')).closed === true, '...and the copy is still closed');
  rd = node('scripts/backup/reapply-deletions.js', ['--backup-taken-at=2026-01-01T00:00:00Z'], gateEnv);
  ok(rd.status === 4, 'no outside record named at all: refused (exit 4)');

  // interrupted restore: closing again keeps the saved state (D's own ban survives)
  g = node('scripts/backup/restore-gate.js', ['close'], gateEnv);
  ok(/already closed/.test(g.stdout), 'closed twice (interrupted run restarted): saved state kept');

  // reconcile with the outside store only
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store'], gateEnv);
  ok(rd.status === 0 && rd.stdout.includes(B) && rd.stdout.includes(C) && !rd.stdout.includes(D) && !rd.stdout.includes(K), 'dry run from the store alone lists exactly B and C');
  const approval = (rd.stdout.match(/--approval=(\S+)/) || [])[1];
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--apply', `--approval=${approval}`], gateEnv);
  ok(rd.status === 0 && /queued 2/.test(rd.stdout), 'apply queues B and C through the normal deletion queue + records the reconciliation');
  g = node('scripts/backup/restore-gate.js', ['open'], gateEnv);
  ok(g.status === 1 && /still exist/.test(g.stderr), 'open while B and C still exist: refused');
  psql('restored', `delete from profiles where id in (select user_id from private.account_deletion_requests where status = 'pending' and purge_at <= now());
    delete from auth.users where id in (select user_id from private.account_deletion_requests where status = 'pending' and purge_at <= now());`);
  g = node('scripts/backup/restore-gate.js', ['open'], gateEnv);
  ok(g.status === 0 && /open:/.test(g.stdout), 'after the deletion job: the gate opens');
  ok(present('restored', B) === '0' && present('restored', C) === '0', 'B and C: sign-in, profile and private rows gone');
  ok(present('restored', K) === '3', 'K (never deleted) kept with all its data');
  ok(psql('restored', aclQ) === aclBefore, 'API privileges restored exactly as before the gate');
  ok(psql('restored', `select banned_until = timestamptz '2030-01-01' from auth.users where id = '${D}'`) === 't'
    && psql('restored', `select banned_until is null from auth.users where id = '${K}'`) === 't', 'each account back to its own ban state (D still banned to 2030, K not banned)');
  ok(psql('restored', 'select reconciled_at is not null and record_source = \'outside store\' from private.restore_gate') === 't', 'the gate keeps the reconciliation note (source + when)');

  // a backup older than the deletion tables (prod's own backups predate 20270375 + 20270462): --delete-now
  restore('restored2');
  psql('restored2', 'drop trigger if exists zz_record_deleted_account on auth.users; drop table if exists private.deleted_accounts cascade; drop table if exists private.account_deletion_requests cascade;');
  const g2 = { NEARBY_RESTORED_DB_URL: urlFor('restored2') };
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--apply', '--delete-now', '--approval=x'], g2);
  ok(rd.status === 3, 'old backup: an apply without the dry run\'s approval is refused');
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--delete-now'], g2);
  const ap2 = (rd.stdout.match(/--approval=(\S+)/) || [])[1];
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--apply', '--delete-now', `--approval=${ap2}`], g2);
  ok(rd.status === 5, '--delete-now refused while the copy is not closed by the gate');
  node('scripts/backup/restore-gate.js', ['close'], g2);
  rd = node('scripts/backup/reapply-deletions.js', ['--deletions-store', '--apply', '--delete-now', `--approval=${ap2}`], g2);
  if (rd.status !== 0) console.log('reapply output:', rd.stdout.slice(-600), rd.stderr.slice(-600));
  ok(rd.status === 0 && /deleted 2/.test(rd.stdout), 'old backup (no deletion tables): B and C deleted again in the closed copy');
  g = node('scripts/backup/restore-gate.js', ['open'], g2);
  ok(g.status === 0 && present('restored2', B) === '0' && present('restored2', C) === '0' && present('restored2', K) === '3', 'old backup: opens with B and C gone, K kept');

  // escape hatch: only with the exact sentence, and it is kept
  restore('restored3');
  const g3 = { NEARBY_RESTORED_DB_URL: urlFor('restored3') };
  node('scripts/backup/restore-gate.js', ['close'], g3);
  psql('restored3', "select private.restore_note_reconciled('ledger file', '{}')");
  g = node('scripts/backup/restore-gate.js', ['open'], g3);
  ok(g.status === 1 && /ledger file/.test(g.stderr), 'reconciled with a ledger file only (misses later deletions): refused');
  g = node('scripts/backup/restore-gate.js', ['open', '--without-record=please'], g3);
  ok(g.status === 1, 'opening without a record: refused unless the exact risk sentence is given');
  g = node('scripts/backup/restore-gate.js', ['open', '--without-record=I accept that deleted accounts may come back: local test of the escape hatch'], g3);
  ok(g.status === 0 && psql('restored3', 'select release_note from private.restore_gate').startsWith('I accept'), 'with the sentence: opens, and the sentence is kept as the record');

  for (const db of ['restored', 'restored2', 'restored3']) psql('postgres', `drop database if exists ${db}`);
  execFileSync('docker', ['exec', E.DB, 'rm', '-f', '/tmp/older-backup.dump']);
  console.log(`deletion-record: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });

