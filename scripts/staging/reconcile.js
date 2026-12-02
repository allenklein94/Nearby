#!/usr/bin/env node
// STAGING-ONLY drift reconciliation (owner approved 2026-11-30). Applies one file from scripts/staging/reconcile/ to the
// staging project and records it in private.staging_reconciliation, in ONE transaction, with the same outbound audit
// deploy.js runs on staging (nothing commits if any production reference exists afterwards).
//   node scripts/staging/reconcile.js <id> [--check]     id = file name without .sql (e.g. 20270353_presence_minimisation)
//   node scripts/staging/reconcile.js --migration=<version> [--check]
//     applies a COMMITTED, unmodified supabase/migrations file that staging skipped (e.g. 20270417) verbatim, out of number
//     order, and writes its private.migration_ledger row (record_kind 'deployed', its real sha256 + commit) with a note
//     saying so. Refused if the version is already recorded or the file is uncommitted/modified. deploy.js itself still
//     refuses out-of-order versions; this is the one recorded exception, staging only.
//   node scripts/staging/reconcile.js --record-applied=<version> --applied-commit=<sha> --applied-before=<ISO time> [--check]
//     RECORD ONLY (owner approved 2026-12-02 for 20270345): for a migration staging already applied but never recorded. Runs
//     NOTHING from the migration file: runs its read-only presence check (scripts/staging/reconcile/presence/<version>.sql,
//     raises unless every object is there), checks the file is byte-identical at --applied-commit (the commit it was applied
//     from), then inserts ONE 'historical' ledger row (applied_at = --applied-before, an upper bound, said in the note) and a
//     private.staging_reconciliation row. Refused if the version is already recorded. Existing rows are never touched (the
//     ledger is append-only anyway).
// Target: ONLY ledger.js's stagingRunner (ref from .claude/staging.json / NEARBY_STAGING_REF, token NEARBY_STAGING_ACCESS_TOKEN,
// production's ref and token refused). --check = same transaction, always rolled back. Refuses an id already recorded.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { stagingRunner } = require('../migrations/ledger');
const { auditSql } = require('./outboundAudit');

const DIR = path.join(__dirname, 'reconcile');
const MARK = 'NEARBY_RECONCILE_CHECK_ROLLBACK';
const ID_RE = /^[0-9]{8}_[a-z0-9_]+$/;
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

function plan(id, check, ref) {
  if (!ID_RE.test(id || '')) throw new Error('usage: reconcile.js <id> [--check]');
  const file = path.join(DIR, `${id}.sql`);
  if (!fs.existsSync(file)) throw new Error(`no such reconciliation: ${id}`);
  const sql = fs.readFileSync(file, 'utf8');
  const sha = crypto.createHash('sha256').update(sql).digest('hex');
  const reason = (sql.match(/^-- Why: (.*)$/m) || [])[1] || 'staging drift';
  const tail = check
    ? `do $$ begin raise exception '${MARK}'; end $$;`
    : 'commit;';
  return { sha, text: `begin;\n${sql}\n;\n${auditSql(ref)}\n;
do $$ begin if exists (select 1 from private.staging_reconciliation where id = ${lit(id)}) then
  raise exception 'reconciliation ${id} already recorded'; end if; end $$;
insert into private.staging_reconciliation (id, reason, file_sha256) values (${lit(id)}, ${lit(reason)}, ${lit(sha)});
${tail}` };
}

function migrationPlan(version, check, ref, env, repoRoot = path.join(__dirname, '../..')) {
  if (!/^[0-9]{8}$/.test(version || '')) throw new Error('--migration needs an 8-digit version');
  const L = require('../migrations/ledger');
  const file = fs.readdirSync(path.join(repoRoot, 'supabase/migrations')).find((f) => f.startsWith(`${version}_`) && f.endsWith('.sql'));
  if (!file) throw new Error(`no migration ${version}`);
  const f = L.migrationFacts(`supabase/migrations/${file}`, repoRoot);
  if (!f.tracked || !f.clean || f.headSha256 !== f.sha256 || !f.commit) throw new Error(`${file} must be committed and unmodified`);
  const sess = String(env.NEARBY_SESSION_ID || '').trim();
  const appr = String(env.NEARBY_APPROVAL_REF || '').trim();
  if (!sess || !appr) throw new Error('needs NEARBY_SESSION_ID and NEARBY_APPROVAL_REF');
  const note = `STAGING reconciliation: applied out of number order by scripts/staging/reconcile.js (staging had skipped it)`;
  const tail = check ? `do $$ begin raise exception '${MARK}'; end $$;` : 'commit;';
  return { sha: f.sha256, text: `begin;
do $$ begin if exists (select 1 from private.migration_ledger where version = ${lit(version)}) then
  raise exception 'migration ${version} already recorded'; end if; end $$;
${f.content}
;
${auditSql(ref)}
;
insert into private.migration_ledger (version, record_kind, file_sha256, git_commit, applied_at, approval_ref, session_id, notes)
values (${lit(version)}, 'deployed', ${lit(f.sha256)}, ${lit(f.commit)}, now(), ${lit(appr)}, ${lit(sess)}, ${lit(note)});
${tail}` };
}

function recordAppliedPlan(version, check, appliedCommit, appliedBefore, env, repoRoot = path.join(__dirname, '../..')) {
  if (!/^[0-9]{8}$/.test(version || '')) throw new Error('--record-applied needs an 8-digit version');
  if (!/^[0-9a-f]{40}$/.test(appliedCommit || '')) throw new Error('--applied-commit needs the full 40-character commit');
  if (!appliedBefore || Number.isNaN(Date.parse(appliedBefore))) throw new Error('--applied-before needs an ISO time');
  const L = require('../migrations/ledger');
  const file = fs.readdirSync(path.join(repoRoot, 'supabase/migrations')).find((f) => f.startsWith(`${version}_`) && f.endsWith('.sql'));
  if (!file) throw new Error(`no migration ${version}`);
  const rel = `supabase/migrations/${file}`;
  const f = L.migrationFacts(rel, repoRoot);
  if (!f.tracked || !f.clean || f.headSha256 !== f.sha256) throw new Error(`${file} must be committed and unmodified`);
  const { execFileSync } = require('child_process');
  const then = execFileSync('git', ['-C', repoRoot, 'show', `${appliedCommit}:${rel}`]);
  if (crypto.createHash('sha256').update(then).digest('hex') !== f.sha256) throw new Error(`${file} differs at ${appliedCommit}: refused`);
  const presenceFile = path.join(DIR, 'presence', `${version}.sql`);
  if (!fs.existsSync(presenceFile)) throw new Error(`no presence check for ${version} (scripts/staging/reconcile/presence/${version}.sql)`);
  const presence = fs.readFileSync(presenceFile, 'utf8');
  const sess = String(env.NEARBY_SESSION_ID || '').trim();
  const appr = String(env.NEARBY_APPROVAL_REF || '').trim();
  if (!sess || !appr) throw new Error('needs NEARBY_SESSION_ID and NEARBY_APPROVAL_REF');
  const note = `STAGING reconciliation, RECORD ONLY: applied by scripts/staging/bootstrap.js from ${appliedCommit} but never recorded `
    + `(bootstrap off-by-one, fixed 2026-12-02). Not re-run. applied_at = the next migration's applied_at, an upper bound; `
    + `presence verified in this transaction by scripts/staging/reconcile/presence/${version}.sql.`;
  const id = `${version}_ledger_record`;
  const tail = check ? `do $$ begin raise exception '${MARK}'; end $$;` : 'commit;';
  return { sha: f.sha256, id, text: `begin;
do $$ begin if exists (select 1 from private.migration_ledger where version = ${lit(version)}) then
  raise exception 'migration ${version} already recorded'; end if; end $$;
${presence}
;
insert into private.migration_ledger (version, record_kind, file_sha256, git_commit, applied_at, approval_ref, session_id, notes)
values (${lit(version)}, 'historical', ${lit(f.sha256)}, ${lit(appliedCommit)}, ${lit(appliedBefore)}::timestamptz, ${lit(appr)}, ${lit(sess)}, ${lit(note)});
insert into private.staging_reconciliation (id, reason, file_sha256) values (${lit(id)}, ${lit(`record-only ledger row for ${version}`)}, ${lit(f.sha256)});
${tail}` };
}

async function main(argv, env = process.env) {
  const id = argv.find((a) => !a.startsWith('--'));
  const mig = (argv.find((a) => a.startsWith('--migration=')) || '').split('=')[1];
  const check = argv.includes('--check');
  const arg = (k) => (argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
  const rec = arg('record-applied');
  const { name, run, ref } = stagingRunner(env);
  if (rec) {
    const p = recordAppliedPlan(rec, check, arg('applied-commit'), arg('applied-before'), env);
    console.log(`target: ${name}\nrecord only: ${rec}\nsha256: ${p.sha}\nmode: ${check ? 'check (rolled back)' : 'apply'}`);
    try { await run(p.text); } catch (e) {
      if (check && (e.message || '').includes(MARK)) { console.log('CHECK OK: present, records cleanly (rolled back)'); return 0; }
      console.error(`FAILED (nothing committed): ${e.message}`); return 1;
    }
    if (check) { console.error('CHECK FAILED: did not end in its rollback marker'); return 1; }
    const rows = await run(`select version, record_kind, file_sha256, git_commit, applied_at from private.migration_ledger where version = ${lit(rec)}`);
    console.log(`RECORDED: ${JSON.stringify(rows)}`);
    return rows.length === 1 && rows[0].file_sha256 === p.sha && rows[0].record_kind === 'historical' ? 0 : 1;
  }
  const { sha, text } = mig ? migrationPlan(mig, check, ref, env) : plan(id, check, ref);
  console.log(`target: ${name}\nreconciliation: ${mig ? `migration ${mig}` : id}\nsha256: ${sha}\nmode: ${check ? 'check (rolled back)' : 'apply'}`);
  try { await run(text); } catch (e) {
    if (check && (e.message || '').includes(MARK)) { console.log('CHECK OK: applies cleanly with its record (rolled back)'); return 0; }
    console.error(`FAILED (nothing committed): ${e.message}`); return 1;
  }
  if (check) { console.error('CHECK FAILED: did not end in its rollback marker'); return 1; }
  const rows = mig
    ? await run(`select version as id, applied_at, file_sha256, notes from private.migration_ledger where version = ${lit(mig)}`)
    : await run(`select id, applied_at, file_sha256 from private.staging_reconciliation where id = ${lit(id)}`);
  console.log(`APPLIED + RECORDED: ${JSON.stringify(rows)}`);
  return rows.length === 1 && rows[0].file_sha256 === sha ? 0 : 1;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e.message); process.exit(1); });
module.exports = { main, plan, migrationPlan, recordAppliedPlan, DIR };
