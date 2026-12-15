#!/usr/bin/env node
// Checks the owner's temporary production window token BEFORE it is used (secret key rotation). Changes nothing: one SELECT on
// production plus requests that must be refused. Never prints the token or any secret value.
//   node scripts/infra/prod-window-check.js             the token must work, with database write access only
//   node scripts/infra/prod-window-check.js --revoked   the token must be refused everywhere
const { PROD_REF, STAGING_REF, readToken } = require('../lib/supabaseTokens');

const SQL = `select current_user as role, current_setting('transaction_read_only') as ro,
  has_function_privilege(current_user, 'vault.update_secret(uuid,text,text,text,uuid)', 'execute') as vault_ok`;

// Pure, tested: returns failure lines (empty = pass).
function judge(o, revoked) {
  if (revoked) return [o.sql, ...Object.values(o.refuse)].every((s) => s === 401) ? [] : ['token still accepted somewhere: not revoked'];
  const f = [];
  if (!(o.sql >= 200 && o.sql < 300)) f.push(`production SQL HTTP ${o.sql}`);
  else if (o.row?.ro !== 'off' || o.row?.vault_ok !== true) f.push('token cannot update the vault (needs Database read-write)');
  for (const [k, s] of Object.entries(o.refuse)) if (s !== 403) f.push(`${k} answered HTTP ${s}: expected 403, the token reaches more than it should`);
  return f;
}

async function main() {
  const token = readToken('prod-write'); const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const go = (ref, p, body) => fetch(`https://api.supabase.com/v1/projects/${ref}/${p}`, { method: body ? 'POST' : 'GET', headers: H, body });
  const r = await go(PROD_REF, 'database/query', JSON.stringify({ query: SQL })); const t = await r.text();
  const o = { sql: r.status, row: r.ok ? JSON.parse(t)[0] : null, refuse: {} };
  for (const [k, ref, p] of [['production function secrets', PROD_REF, 'secrets'], ['production API keys', PROD_REF, 'api-keys'], ['production Auth settings', PROD_REF, 'config/auth'], ['production functions', PROD_REF, 'functions']]) o.refuse[k] = (await go(ref, p)).status;
  o.refuse['staging database'] = (await go(STAGING_REF, 'database/query/read-only', JSON.stringify({ query: 'select 1' }))).status;
  console.log(JSON.stringify(o));
  const f = judge(o, process.argv.includes('--revoked'));
  console.log(f.length ? `FAIL\n${f.join('\n')}` : 'PASS'); process.exitCode = f.length ? 1 : 0;
}
module.exports = { judge };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
