#!/usr/bin/env node
// Checks what ONE Supabase Management API token can actually reach (owner, 2026-12-14), without printing it.
//   node scripts/infra/supabase-token-reach.js --role=staging              (the installed role file)
//   node scripts/infra/supabase-token-reach.js --role=staging --file=.claude/staging-access-token.new   (a candidate)
//   node scripts/infra/supabase-token-reach.js --role=prod-read
// Every probe is read-only: GET project, GET project list, and `select 1` through the SQL endpoint. Nothing is written.
// Expectations per role:
//   staging    staging GET + SQL allowed; production GET + SQL refused; project list shows staging only; and staging's
//              read endpoints its scripts use (secrets digests, Auth config, edge functions; preflight.js, provider-secrets.js)
//   prod-read  production GET allowed, production SQL `select 1` allowed (read endpoint), staging refused; production's
//              privileged reads (secrets, revealed API keys, Auth config) refused; every SQL endpoint runs as
//              supabase_read_only_user in a read-only transaction (checked with a SELECT; nothing is written)
// Exit 0 only when every expectation holds.
const path = require('path');
const { PROD_REF, STAGING_REF, readToken } = require('../lib/supabaseTokens');

const API = 'https://api.supabase.com/v1';

const EXPECT = Object.freeze({
  staging: { [STAGING_REF]: { get: true, sql: true }, [PROD_REF]: { get: false, sql: false }, list: [STAGING_REF] },
  'prod-read': { [PROD_REF]: { get: true, sql: true }, [STAGING_REF]: { get: false, sql: false }, list: [PROD_REF] },
});

const allowed = (status) => status >= 200 && status < 300;
// Staging read endpoints the staging scripts need (GET only; the API returns secrets as SHA-256 digests, never values).
const STAGING_NEEDS = Object.freeze(['secrets', 'config/auth', 'functions']);
const PROD_PRIVILEGED = Object.freeze(['secrets', 'api-keys?reveal=true', 'config/auth']);
const ROLE_SQL = "select current_user as role, current_setting('transaction_read_only') as ro";

// Pure: compare observed results to the role's expectations; returns a list of failure lines (empty = pass).
function judge(role, obs) {
  const exp = EXPECT[role];
  if (!exp) throw new Error(`no expectations for role ${role}`);
  const fails = [];
  for (const ref of [STAGING_REF, PROD_REF]) {
    for (const k of ['get', 'sql']) {
      const got = allowed(obs[ref][k]);
      if (got !== exp[ref][k]) fails.push(`${ref === PROD_REF ? 'production' : 'staging'} ${k}: HTTP ${obs[ref][k]}, expected ${exp[ref][k] ? 'allowed' : 'refused'}`);
    }
  }
  for (const [ep, st] of Object.entries(obs.needs || {})) if (!allowed(st)) fails.push(`staging ${ep}: HTTP ${st}, expected allowed`);
  for (const [ep, st] of Object.entries(obs.privileged || {})) if (allowed(st)) fails.push(`production ${ep}: HTTP ${st}, expected refused`);
  for (const [ep, r] of Object.entries(obs.dbRole || {})) {
    if (r.status >= 200 && r.status < 300 && !(r.role === 'supabase_read_only_user' && r.ro === 'on')) fails.push(`production ${ep} runs as ${r.role} (read_only=${r.ro}): can write`);
  }
  const extra = (obs.list || []).filter((r) => !exp.list.includes(r));
  if (extra.length) fails.push(`project list shows other projects: ${extra.join(', ')}`);
  return fails;
}

async function probe(token, ref, sqlPath) {
  const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const get = (await fetch(`${API}/projects/${ref}`, { headers: h })).status;
  const sql = (await fetch(`${API}/projects/${ref}/${sqlPath}`, { method: 'POST', headers: h, body: JSON.stringify({ query: 'select 1 as ok' }) })).status;
  return { get, sql };
}

async function main() {
  const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3) || null;
  const role = arg('role');
  if (!EXPECT[role]) throw new Error('usage: --role=staging|prod-read [--file=PATH]');
  const file = arg('file') ? path.resolve(arg('file')) : undefined;
  const token = readToken(role, file ? { file } : {});
  // prod-read may only use the read-only SQL endpoint; staging uses the normal one (its scripts need it).
  const sqlPath = role === 'prod-read' ? 'database/query/read-only' : 'database/query';
  const obs = {
    [STAGING_REF]: await probe(token, STAGING_REF, sqlPath),
    [PROD_REF]: await probe(token, PROD_REF, sqlPath),
  };
  if (role === 'staging') {
    obs.needs = {};
    for (const ep of STAGING_NEEDS) obs.needs[ep] = (await fetch(`${API}/projects/${STAGING_REF}/${ep}`, { headers: { Authorization: `Bearer ${token}` } })).status;
  }
  if (role === 'prod-read') {
    const h = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    obs.privileged = {};
    for (const ep of PROD_PRIVILEGED) obs.privileged[ep] = (await fetch(`${API}/projects/${PROD_REF}/${ep}`, { headers: h })).status;
    obs.dbRole = {};
    for (const ep of ['database/query', 'database/query/read-only']) {
      const r = await fetch(`${API}/projects/${PROD_REF}/${ep}`, { method: 'POST', headers: h, body: JSON.stringify({ query: ROLE_SQL }) });
      const row = r.ok ? (await r.json())[0] || {} : {};
      obs.dbRole[ep] = { status: r.status, role: row.role, ro: row.ro };
    }
  }
  const lr = await fetch(`${API}/projects`, { headers: { Authorization: `Bearer ${token}` } });
  obs.list = lr.ok ? (await lr.json()).map((p) => p.id || p.ref) : [];
  console.log(JSON.stringify({ role, file: file ? path.basename(file) : 'role file', listStatus: lr.status, ...obs }));
  const fails = judge(role, obs);
  for (const f of fails) console.log(`FAIL ${f}`);
  console.log(fails.length ? 'RESULT: FAIL' : 'RESULT: PASS');
  process.exit(fails.length ? 1 : 0);
}

module.exports = { judge, EXPECT, STAGING_NEEDS, PROD_PRIVILEGED };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
