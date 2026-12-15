#!/usr/bin/env node
// Put a NEW secret API key into the database's vault entry `service_role_key` (secret key rotation, owner 2026-12-14),
// without the key ever appearing in a terminal, shell history, transcript, Git, SQL editor history or a log line.
//   node scripts/release/vault-secret-key-update.js --target=staging
//   NEARBY_PROD_APPROVAL=vault-secret-key node scripts/release/vault-secret-key-update.js --target=prod
// The OWNER runs it in their own terminal (not through Claude, not with the `!` prefix). It:
//   1. asks for the new key with input hidden (never an argument or env var, so no history/process-list copy);
//   2. checks it is an sb_secret_ key the project's gateway ACCEPTS (a harmless REST read) before touching anything;
//   3. waits (up to 15 min) until send-push accepts the key, i.e. the owner has renamed it to `default`; only then
//   4. writes it with vault.update_secret through the Management API SQL endpoint (TLS; production logs only DDL
//      statements, log_statement = ddl, pgaudit off; pg_stat_statements stores the statement with the constant replaced);
//   5. reads back ONLY a sha256 fingerprint computed inside the database and compares it to the local one.
// Prints fingerprints only. Token: staging role, or prod-write (.claude/prod-window-token, created for this window).
const crypto = require('crypto');
const { STAGING_REF, PROD_REF, readToken } = require('../lib/supabaseTokens');

const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);

function hiddenPrompt(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('run this in an interactive terminal (the key is pasted with input hidden)'));
    stdout.write(question);
    let v = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const onData = (ch) => {
      if (ch === '\u0003') { stdin.setRawMode(false); process.exit(130); }
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); stdout.write('\n');
          return resolve(v.trim());
        }
        if (c === '\u007f') v = v.slice(0, -1); else v += c; // nothing is echoed
      }
    };
    stdin.on('data', onData);
  });
}

async function sql(ref, token, query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
  const text = await r.text();
  if (!r.ok) throw new Error(`SQL HTTP ${r.status}: ${text.replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 200)}`);
  return JSON.parse(text);
}

// Pure, tested: the statement that stores the key, with a dollar-quote tag the key can't contain.
function updateStatement(key, tag = `k${crypto.randomBytes(8).toString('hex')}`) {
  if (!/^sb_secret_[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error('not an sb_secret_ key (nothing written)');
  if (key.includes(`$${tag}$`)) throw new Error('quote tag collision');
  return `select vault.update_secret(id, $${tag}$${key}$${tag}$) from vault.secrets where name = 'service_role_key'`;
}
const FINGERPRINT_SQL = "select left(encode(sha256(convert_to(decrypted_secret, 'utf8')), 'hex'), 8) as fp from vault.decrypted_secrets where name = 'service_role_key'";

async function main() {
  const target = (process.argv.find((a) => a.startsWith('--target=')) || '').slice(9);
  if (!['staging', 'prod'].includes(target)) throw new Error('usage: --target=staging|prod');
  if (target === 'prod' && process.env.NEARBY_PROD_APPROVAL !== 'vault-secret-key') throw new Error('production needs NEARBY_PROD_APPROVAL=vault-secret-key');
  const ref = target === 'prod' ? PROD_REF : STAGING_REF;
  const token = readToken(target === 'prod' ? 'prod-write' : 'staging');
  const before = (await sql(ref, token, FINGERPRINT_SQL))[0]?.fp;
  if (!before) throw new Error('vault entry service_role_key not found: nothing written');
  console.log(`${target}: vault service_role_key now = ${before}`);
  const key = await hiddenPrompt('Paste the NEW secret key (input hidden), then Enter: ');
  const stmt = updateStatement(key);
  const gw = await fetch(`https://${ref}.supabase.co/rest/v1/brand_partners?select=id&limit=1`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (gw.status !== 200) throw new Error(`the ${target} gateway refused this key (HTTP ${gw.status}): wrong project or not created yet; nothing written`);
  if (fp(key) === before) { console.log(`vault already holds ${before}: nothing to do`); return; }
  console.log(`key ${fp(key)} checked. NOW do the two renames in the dashboard; this script waits and updates the vault by itself.`);
  const ok = await swapVault({ ref, key, runSql: (q) => sql(ref, token, q) });
  process.exit(ok ? 0 : 1);
}

// Waits until send-push accepts `key` (= the key is now NAMED `default` in the running functions), then writes it to the vault at
// once. Order matters (staging rehearsal 2026-12-15): the database's pushes use the vault key and send-push accepts only
// `default`, so every second the two differ loses pushes. Waiting first leaves only one poll + one write between them, and
// nothing is lost while the owner is still clicking. An empty body is refused by send-push itself (400): nothing is sent.
async function swapVault({ ref, key, runSql, log = console.log, every = 1000, maxWaitMs = 15 * 60e3, confirm = 5, http = fetch }) {
  const stmt = updateStatement(key); // refuses a wrong kind of key before anything else
  const ask = async () => {
    try {
      return (await http(`https://${ref}.supabase.co/functions/v1/send-push`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(10e3) })).status;
    } catch { return 'no answer'; }
  };
  const t0 = Date.now(); let st;
  while ((st = await ask()) !== 400) {
    if (Date.now() - t0 > maxWaitMs) { log(`send-push still does not accept this key (${st}): vault NOT changed. STOP and tell Claude (the old key still works).`); return false; }
    await new Promise((res) => setTimeout(res, every));
  }
  const seen = Date.now();
  await runSql(stmt);
  const after = (await runSql(FINGERPRINT_SQL))[0]?.fp;
  log(`send-push accepted the key after ${Math.round((seen - t0) / 1000)} s; vault written ${((Date.now() - seen) / 1000).toFixed(1)} s later = ${after} | ${after === fp(key) ? 'MATCH' : 'MISMATCH'}`);
  if (after !== fp(key)) { log('MISMATCH: run this again with the right key before going on'); return false; }
  for (let good = 0, n = 0; good < confirm; n += 1) {
    good = (await ask()) === 400 ? good + 1 : 0;
    if (n > 60) { log('vault is updated but send-push does not answer steadily: tell Claude'); return false; }
    await new Promise((res) => setTimeout(res, every));
  }
  log('send-push accepts the key steadily: done, tell Claude');
  return true;
}

module.exports = { updateStatement, FINGERPRINT_SQL, swapVault };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
