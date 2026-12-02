// Migration deployment safeguards (owner approved 2026-10-24, after 20270344 was applied by a session that was cut off before
// recording it). ONE production apply path: scripts/migrations/deploy.js. It sends the migration AND its row in
// private.migration_ledger (20270345) as one transaction, so a migration is live with its record or not at all.
// Read-only status: scripts/migrations/status.js. Pure checks live here so Jest can prove every refusal without a database.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const LEDGER_MIGRATION = '20270345'; // creates the ledger; the only version deployable before the ledger exists
const BASELINE_MAX = '20270343'; // the 'pre-ledger' baseline row stands for every version up to and including this one
const MIGRATIONS_DIR = 'supabase/migrations';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;

function git(repoRoot, args) {
  return execFileSync('git', args, { cwd: repoRoot, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'] });
}

// The file's identity: version from its name, exact bytes on disk, and what git holds for it at HEAD.
function migrationFacts(file, repoRoot) {
  const abs = path.resolve(repoRoot, file);
  const rel = path.relative(repoRoot, abs).split(path.sep).join('/');
  const m = /^supabase\/migrations\/(\d{8})_[A-Za-z0-9_]+\.sql$/.exec(rel);
  const content = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  const facts = { rel, version: m ? m[1] : null, inMigrationsDir: !!m, exists: !!content, content: content && content.toString('utf8'),
    sha256: content ? sha256(content) : null, tracked: false, clean: false, headSha256: null, commit: null };
  if (!content) return facts;
  try { git(repoRoot, ['ls-files', '--error-unmatch', '--', rel]); facts.tracked = true; } catch { return facts; }
  facts.clean = git(repoRoot, ['status', '--porcelain', '--', rel]).toString().trim() === '';
  try { facts.headSha256 = sha256(git(repoRoot, ['show', `HEAD:${rel}`])); } catch { facts.headSha256 = null; }
  const c = git(repoRoot, ['log', '-1', '--format=%H', '--', rel]).toString().trim();
  facts.commit = /^[0-9a-f]{40}$/.test(c) ? c : null;
  facts.gateFailures = predeployGateFailures(facts.version, repoRoot);
  return facts;
}

// Owner-required checks a migration must have passed BEFORE it may be deployed (not after). Each is evidence committed in
// the repo, so the refusal is the same one Jest proves. A version not listed has no extra gate.
//   20270414 (owner, 2026-11-12): the business-comparison disclosure published in docs/privacy.html (marker), and a committed
//   evidence file recording a passing `deno check` of screen-business-content and a passing real two-business identical-
//   image upload (that needs 0414 + the edge function on a NON-production project first: no staging project exists yet).
const PREDEPLOY_GATES = {
  20270414: {
    marker: { file: 'docs/privacy.html', text: 'business-disclosure:duplicate-check' },
    evidence: { file: 'PRODUCT_AUDIT/evidence/20270414_predeploy.md', checks: ['deno-check', 'real-upload-test'] },
  },
};
function predeployGateFailures(version, repoRoot) {
  const g = PREDEPLOY_GATES[version];
  if (!g) return [];
  // Evidence counts only as COMMITTED at HEAD: an uncommitted or edited copy on disk never passes (and says so).
  const read = (f) => { try { return git(repoRoot, ['show', `HEAD:${f}`]).toString('utf8'); } catch { return null; } };
  const dirty = (f) => { try { return git(repoRoot, ['status', '--porcelain', '--', f]).toString().trim() !== ''; } catch { return true; } };
  const r = [];
  [g.marker.file, g.evidence.file].forEach((f) => { if (dirty(f)) r.push(`pre-deploy gate: ${f} has uncommitted changes; only the committed copy counts`); });
  const page = read(g.marker.file);
  if (!page || !page.includes(g.marker.text)) r.push(`pre-deploy gate: ${g.marker.file} does not carry the approved disclosure (marker ${g.marker.text})`);
  const ev = read(g.evidence.file);
  // Fail closed: only a line "<check>: PASS <where/when>" passes. A recorded FAIL, a missing line, two answers for one check,
  // or anything malformed refuses, each with its own reason.
  g.evidence.checks.forEach((c) => {
    const lines = (ev || '').split(/\r?\n/).filter((l) => l.trim().toLowerCase().startsWith(`${c}:`));
    const want = `${g.evidence.file}: "${c}: PASS <where/when>"`;
    if (!ev) r.push(`pre-deploy gate: no evidence file (${want} required)`);
    else if (!lines.length) r.push(`pre-deploy gate: ${c} has no result recorded (${want} required)`);
    else if (lines.length > 1) r.push(`pre-deploy gate: ${c} is recorded ${lines.length} times; keep exactly one result`);
    else if (/^\S+:\s*FAIL\b/i.test(lines[0].trim())) r.push(`pre-deploy gate: ${c} is recorded as FAILED: "${lines[0].trim().slice(0, 120)}"`);
    else if (!new RegExp(`^${c}: PASS \\S+`).test(lines[0].trim())) r.push(`pre-deploy gate: ${c} result is malformed: "${lines[0].trim().slice(0, 120)}" (${want} required)`);
  });
  return r;
}

// Statements that would break the single-transaction guarantee (or can't run inside one). plpgsql `end;` is fine; a
// plpgsql block's `begin` never ends in a semicolon.
const FORBIDDEN = [
  [/^\s*(begin|start\s+transaction)\s*(transaction|work)?\s*;/im, 'own transaction control (BEGIN)'],
  [/^\s*commit\s*(transaction|work)?\s*;/im, 'own transaction control (COMMIT)'],
  [/^\s*rollback\b[^;]*;/im, 'own transaction control (ROLLBACK)'],
  [/\bconcurrently\b/i, 'CONCURRENTLY (cannot run inside a transaction)'],
  [/^\s*vacuum\b/im, 'VACUUM (cannot run inside a transaction)'],
  [/^\s*alter\s+system\b/im, 'ALTER SYSTEM (cannot run inside a transaction)'],
];
function forbiddenStatements(sql) {
  // strip comments first so a mention in a comment never trips (or hides) a check
  const code = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return FORBIDDEN.filter(([re]) => re.test(code)).map(([, why]) => why);
}

// The approval must name THIS version and THIS exact file hash: `<version>:<sha256>`. Nothing generic ("true", "yes") passes.
// Staging (owner approval B, 2026-11-15) has its own approval variable and token, so a production approval can never be
// replayed on staging or the reverse; each database keeps its own private.migration_ledger.
const approvalVar = (target) => (target === 'staging' ? 'NEARBY_STAGING_APPROVAL' : 'NEARBY_PROD_APPROVAL');
const approvalToken = (facts, target) => `${target === 'staging' ? 'staging:' : ''}${facts.version}:${facts.sha256}`;
// Production --check (owner, 2026-11-28): the always-rolled-back test run has its OWN code, so the owner can approve the
// test without approving the deploy. A check code never deploys (deploy reads only NEARBY_PROD_APPROVAL, and the
// "check:" prefix never matches the deploy token); a deploy code never runs a check.
const CHECK_APPROVAL_VAR = 'NEARBY_PROD_CHECK_APPROVAL';
const checkApprovalToken = (facts) => `check:${facts.version}:${facts.sha256}`;

// Every reason to refuse, before anything is sent. `ledger` = { exists, rows: [{ version, ... }] } read by status SQL.
// target: the pre-deploy gates guard PRODUCTION only (their evidence comes from non-production runs: staging + local); a
// missing target counts as production, so it fails closed.
function preflight({ facts, env, ledger, target, check = false }) {
  const r = [];
  if (!facts.exists) return [`file not found: ${facts.rel}`];
  if (!facts.inMigrationsDir) r.push(`not a migration file under ${MIGRATIONS_DIR}/ named <8 digits>_<name>.sql: ${facts.rel}`);
  if (!facts.tracked) r.push('file is not committed (untracked)');
  else {
    if (!facts.clean) r.push('file has uncommitted changes');
    if (facts.headSha256 !== facts.sha256) r.push(`file hash ${facts.sha256} differs from the committed one ${facts.headSha256}`);
    if (!facts.commit) r.push('no commit found for the file');
  }
  forbiddenStatements(facts.content).forEach((w) => r.push(`migration contains ${w}`));
  if (target !== 'local' && target !== 'staging') (facts.gateFailures || []).forEach((w) => r.push(w));
  const prodCheck = check && target !== 'staging' && target !== 'local';
  const varName = prodCheck ? CHECK_APPROVAL_VAR : approvalVar(target);
  const token = prodCheck ? checkApprovalToken(facts) : approvalToken(facts, target);
  const otherVar = approvalVar(target === 'staging' ? 'prod' : 'staging');
  if ((env[otherVar] || '').trim()) r.push(`${otherVar} is set during a ${target === 'staging' ? 'staging' : 'production'} deploy: unset it (approvals never cross environments)`);
  if (prodCheck && (env.NEARBY_PROD_APPROVAL || '').trim()) r.push('NEARBY_PROD_APPROVAL is set during a --check: unset it (the test run takes only its own check code)');
  if (!prodCheck && target !== 'staging' && (env[CHECK_APPROVAL_VAR] || '').trim()) r.push(`${CHECK_APPROVAL_VAR} is set during a deploy: unset it (a check code never deploys)`);
  const approval = (env[varName] || '').trim();
  if (!approval) r.push(`missing approval: set ${varName}=${token} (the owner's approval of this ${prodCheck ? 'rolled-back test of this' : ''} version + hash)`.replace('this  version', 'this version'));
  else if (approval !== token) r.push(`approval "${approval}" does not match this migration (${token})`);
  if (!(env.NEARBY_APPROVAL_REF || '').trim()) r.push('missing NEARBY_APPROVAL_REF (where/when the owner approved it)');
  if (!(env.NEARBY_SESSION_ID || '').trim()) r.push('missing NEARBY_SESSION_ID (the deploying session)');
  if (facts.version) {
    if (!ledger.exists) {
      if (facts.version !== LEDGER_MIGRATION) r.push(`the ledger does not exist yet: deploy ${LEDGER_MIGRATION} first`);
    } else {
      const have = ledger.rows.find((x) => x.version === facts.version);
      if (have) r.push(`already recorded (${have.record_kind}, applied ${have.applied_at || 'n/a'}): never re-applied`);
      if (facts.version <= BASELINE_MAX) r.push(`version ${facts.version} is covered by the pre-ledger baseline (<= ${BASELINE_MAX})`);
      const later = ledger.rows.filter((x) => /^\d{8}$/.test(x.version) && x.version > facts.version).map((x) => x.version);
      if (later.length) r.push(`out of order: later version(s) already recorded: ${later.join(', ')}`);
    }
  }
  return r;
}

function ledgerInsertSql(facts, env) {
  return `insert into private.migration_ledger (version, record_kind, file_sha256, git_commit, applied_at, approval_ref, session_id)
values (${lit(facts.version)}, 'deployed', ${lit(facts.sha256)}, ${lit(facts.commit)}, now(), ${lit(env.NEARBY_APPROVAL_REF.trim())}, ${lit(env.NEARBY_SESSION_ID.trim())});`;
}

// The ONE apply: migration + ledger row inside one explicit transaction. The row goes last, so a duplicate (primary key)
// or any error anywhere aborts the whole thing, DDL included; an interruption before COMMIT leaves nothing.
// Owner (2026-11-28): both modes cap how long they may wait for a lock and how long any one statement may run, set LOCAL so
// they end with the transaction. A lock not granted in 5 s or a statement over 120 s aborts the whole transaction (nothing
// commits); app requests then queue behind it for at most that long. idle_in_transaction ends a stalled session.
const TX_LIMITS_SQL = "set local lock_timeout = '5s';\nset local statement_timeout = '120s';\nset local idle_in_transaction_session_timeout = '30s';";
function deploySql(facts, env) {
  return `begin;\n${TX_LIMITS_SQL}\n${facts.content}\n;\n${ledgerInsertSql(facts, env)}\ncommit;\n`;
}

// Verification mode: the same statements, always rolled back (raise at the end, like the journeys), never committed.
const DRY_RUN_MARK = 'NEARBY_DRY_RUN_OK';
function dryRunSql(facts, env) {
  return `begin;\n${TX_LIMITS_SQL}\n${facts.content}\n;\n${ledgerInsertSql(facts, env)}\ndo $nearby_dry$ begin raise exception '${DRY_RUN_MARK}'; end $nearby_dry$;\n`;
}

// Status reads: each one single SELECT, nothing else (status.js sends only these).
const LEDGER_EXISTS_SQL = `select to_regclass('private.migration_ledger') is not null as exists`;
const LEDGER_ROWS_SQL = `select coalesce(json_agg(json_build_object('version', version, 'record_kind', record_kind,
  'file_sha256', file_sha256, 'git_commit', git_commit, 'applied_at', applied_at, 'approval_ref', approval_ref,
  'session_id', session_id) order by version), '[]'::json) as rows from private.migration_ledger`;

// Repo files vs the ledger, per version.
function statusReport(repoFiles, ledger) {
  const byVersion = new Map((ledger.rows || []).map((x) => [x.version, x]));
  return repoFiles.map(({ version, rel, sha256: fileSha }) => {
    if (!ledger.exists) return { version, rel, state: version <= BASELINE_MAX ? 'pre-ledger (no ledger yet)' : 'unknown (no ledger yet)' };
    const row = byVersion.get(version);
    if (row) return { version, rel, state: row.file_sha256 === fileSha ? `recorded (${row.record_kind})` : `HASH MISMATCH (ledger ${row.file_sha256}, file ${fileSha})`, applied_at: row.applied_at };
    if (version <= BASELINE_MAX && byVersion.has('pre-ledger')) return { version, rel, state: 'pre-ledger (baseline)' };
    return { version, rel, state: 'NOT RECORDED' };
  });
}

function repoMigrations(repoRoot) {
  const dir = path.join(repoRoot, MIGRATIONS_DIR);
  return fs.readdirSync(dir).filter((f) => /^\d{8}_.*\.sql$/.test(f)).sort().map((f) => ({
    version: f.slice(0, 8), rel: `${MIGRATIONS_DIR}/${f}`, sha256: sha256(fs.readFileSync(path.join(dir, f))),
  }));
}

// Targets. 'prod' = the Management API (scripts/live-verify/lib/db.js); 'local' = a disposable database by URL, refused if it
// looks like a hosted Supabase address. Every query goes over one connection per call, like the Management API.
function runner(target, env = process.env) {
  const { PRODUCTION_REF } = require('../lib/stagingTarget');
  if (target === 'prod') {
    const url = env.NEARBY_LOCAL_DB_URL;
    if (url) throw new Error('NEARBY_LOCAL_DB_URL is set: refusing --target=prod (unset it to make the target unambiguous)');
    if (env.SUPABASE_PROJECT_REF && env.SUPABASE_PROJECT_REF !== PRODUCTION_REF) throw new Error('SUPABASE_PROJECT_REF names another project: refusing --target=prod (unset it)');
    if (env.NEARBY_STAGING_REF) throw new Error('NEARBY_STAGING_REF is set: refusing --target=prod (unset it to make the target unambiguous)');
    if (env.NEARBY_STAGING_ACCESS_TOKEN) throw new Error('NEARBY_STAGING_ACCESS_TOKEN is set: refusing --target=prod (unset it to make the target unambiguous)');
    const { runSqlOnRef } = require('../live-verify/lib/db');
    return { name: 'production (Management API)', ref: PRODUCTION_REF, run: (sql) => runSqlOnRef(PRODUCTION_REF, sql) };
  }
  if (target === 'staging') return stagingRunner(env);
  if (target === 'local') {
    const url = process.env.NEARBY_LOCAL_DB_URL;
    if (!url) throw new Error('--target=local needs NEARBY_LOCAL_DB_URL (a disposable database)');
    if (/supabase\.(co|com)/i.test(url)) throw new Error('NEARBY_LOCAL_DB_URL points at a hosted Supabase address: refused');
    const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
    return {
      name: `local (${url.replace(/\/\/[^@]*@/, '//')})`,
      run: async (sql) => {
        const client = new Client({ connectionString: url });
        await client.connect();
        try {
          const res = await client.query(sql);
          const list = Array.isArray(res) ? res : [res];
          return list[list.length - 1].rows || [];
        } finally { await client.end(); }
      },
    };
  }
  throw new Error('--target=prod, --target=staging or --target=local is required');
}

// 'staging' (owner approval B, 2026-11-15; PRODUCT_AUDIT/STAGING_PROJECT_PLAN_2026-11-15.md): the separate staging project
// through the Management API, never production. The ref comes ONLY from scripts/lib/stagingTarget.js (NEARBY_STAGING_REF or
// the gitignored .claude/staging.json; production's ref refused in any form); the token ONLY from NEARBY_STAGING_ACCESS_TOKEN,
// which must differ from SUPABASE_ACCESS_TOKEN (an access token reaches every project in the account, so the REF isolates;
// a separate token keeps a production session's token from ever being the one that touches staging, and the reverse).
// Refused too: NEARBY_LOCAL_DB_URL or SUPABASE_PROJECT_REF set (the target must be unambiguous).
const realFetch = (...a) => fetch(...a);
function stagingRunner(env = process.env, fetchImpl = realFetch, opts = {}) {
  if (env.NEARBY_LOCAL_DB_URL) throw new Error('NEARBY_LOCAL_DB_URL is set: refusing --target=staging (unset it)');
  if (env.SUPABASE_PROJECT_REF) throw new Error('SUPABASE_PROJECT_REF is set: refusing --target=staging (the ref comes only from NEARBY_STAGING_REF or .claude/staging.json)');
  const { stagingRef } = require('../lib/stagingTarget');
  const { ref } = stagingRef({ env, ...(opts.file ? { file: opts.file } : {}) });
  const token = String(env.NEARBY_STAGING_ACCESS_TOKEN || '').trim();
  if (!token) throw new Error('--target=staging needs NEARBY_STAGING_ACCESS_TOKEN (a separate token, never SUPABASE_ACCESS_TOKEN)');
  if (env.SUPABASE_ACCESS_TOKEN && token === String(env.SUPABASE_ACCESS_TOKEN).trim()) {
    throw new Error('NEARBY_STAGING_ACCESS_TOKEN is the same token as SUPABASE_ACCESS_TOKEN: use a separate staging token');
  }
  return {
    name: `staging ${ref} (Management API)`,
    ref,
    // 429 = the Management API's throttler refused the request before any SQL ran (no transaction started), so it is the
    // ONE status retried, with backoff (found on the hosted bootstrap 2026-11-18). Every other failure surfaces at once.
    run: async (sql) => {
      if (fetchImpl === realFetch) require('../lib/stagingLock').acquireStagingLock({ env }); // one job at a time on staging
      const waits = opts.retryWaitsMs || [5000, 10000, 20000, 40000, 60000, 60000, 60000];
      for (let attempt = 0; ; attempt += 1) {
        const res = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: sql }),
        });
        const text = await res.text();
        if (res.status === 429 && attempt < waits.length) { await new Promise((r) => setTimeout(r, waits[attempt])); continue; }
        if (!res.ok) throw new Error(`staging query failed (${res.status}): ${text.slice(0, 8000)}`);
        return text ? JSON.parse(text) : [];
      }
    },
  };
}

async function readLedger(run) {
  const [{ exists }] = await run(LEDGER_EXISTS_SQL);
  if (!exists) return { exists: false, rows: [] };
  const [{ rows }] = await run(LEDGER_ROWS_SQL);
  return { exists: true, rows: typeof rows === 'string' ? JSON.parse(rows) : rows };
}

module.exports = {
  PREDEPLOY_GATES, predeployGateFailures,
  LEDGER_MIGRATION, BASELINE_MAX, DRY_RUN_MARK, TX_LIMITS_SQL, LEDGER_EXISTS_SQL, LEDGER_ROWS_SQL,
  migrationFacts, forbiddenStatements, approvalVar, approvalToken, checkApprovalToken, CHECK_APPROVAL_VAR, preflight, deploySql, dryRunSql, statusReport, repoMigrations, runner, stagingRunner, readLedger,
};
