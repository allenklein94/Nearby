#!/usr/bin/env node
// STAGING ONLY. Watches a secret key rotation done BY HAND in the dashboard where keys can't be renamed (2026-12-15):
// create a second key -> edit the vault entry -> delete `default`, so the only key left has another name. Answers what the rename
// rehearsal could not: do functions (and the legacy-named variable) move to a key NOT named `default`, and how fast?
//   node scripts/staging/key-rotation/dashboard-delete-watch.js [minutes]
// Every call is made by the database with the vault key (pg_net), so no key is ever handled here. Uses the standing staging token.
// Prints names, statuses and 8-hex fingerprints only. Needs the probe deployed (probe-deploy.sh deploy).
const { STAGING_REF: REF, readToken } = require('../../lib/supabaseTokens');

const BASE = `https://${REF}.supabase.co`;
const VAULT = "(select decrypted_secret from vault.decrypted_secrets where name='service_role_key')";
const NOBODY = '00000000-0000-4000-8000-00000000dead';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const redact = (t) => String(t).replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]');
async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${readToken('staging')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(20e3) });
  const t = await r.text(); if (!r.ok) throw new Error(`SQL ${r.status}: ${redact(t).slice(0, 160)}`);
  return JSON.parse(t);
}
// requests that change nothing; `ok` = the status that proves the key was accepted
const CALLS = [
  ['probe', '/functions/v1/key-env-probe', {}, 200],
  ['send-push', '/functions/v1/send-push', {}, 400],
  ['resweep', '/functions/v1/resweep-business-content', { partnerId: NOBODY, targetType: 'business_profile' }, 200],
  ['moderate-photo', '/functions/v1/moderate-photo', { worker: true, memoryStoryId: NOBODY }, 404],
  ['publish-logo', '/functions/v1/publish-business-logo', { quarantineObjectId: NOBODY }, 200],
  ['screen-content', '/functions/v1/screen-business-content', { autoRetrySubmissionId: NOBODY }, 200],
  // a function that reads ONLY the legacy-named variable (the event names an account that doesn't exist): 500 = its key is dead
  ['legacy-function', '/functions/v1/revenuecat-webhook', { event: { type: 'EXPIRATION', app_user_id: NOBODY } }, 200],
  ['storage', '/storage/v1/object/list/stories', { prefix: '__key_rotation_probe__', limit: 1 }, 200],
];
// Pure: one readable state line from a round of answers.
function describe(vaultFp, rows) {
  const p = rows.probe?.status === 200 ? JSON.parse(rows.probe.content) : null;
  const keys = p ? p.secretKeys.map((k) => `${k.name}=${k.fp}`).join(' ') : `probe ${rows.probe?.status ?? 'no answer'}`;
  const bad = CALLS.filter(([n, , , ok]) => rows[n]?.status !== ok).map(([n]) => `${n}:${rows[n]?.status ?? rows[n]?.error ?? 'none'}`);
  return `vault=${vaultFp} | functions see: ${keys} | legacy variable=${p ? p.legacyServiceRole.fp : '?'} | ${bad.length ? `NOT OK ${bad.join(' ')}` : 'all accepted'}`;
}
async function round() {
  const cols = CALLS.map(([n, u, b], i) => `net.http_post(url := '${BASE}${u}', headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || ${VAULT}), body := '${JSON.stringify(b)}'::jsonb, timeout_milliseconds := 10000) as c${i}`);
  const [ids] = await sql(`select left(encode(sha256(convert_to(${VAULT},'utf8')),'hex'),8) as fp, ${cols.join(', ')}`);
  const want = CALLS.map((_, i) => Number(ids[`c${i}`])); let got = [];
  for (let i = 0; i < 10 && got.length < want.length; i += 1) { await sleep(700); got = await sql(`select id, status_code, left(content, 900) content, error_msg from net._http_response where id in (${want.join(',')})`); }
  const rows = {}; CALLS.forEach(([n], i) => { const g = got.find((x) => Number(x.id) === want[i]); if (g) rows[n] = { status: g.status_code, content: g.content, error: g.error_msg }; });
  return describe(ids.fp, rows);
}
async function main() {
  let last = '';
  // Quiet wait (one tiny query every 5 s, staging is a small instance) until the vault entry is edited, then the full rounds.
  if (process.argv.includes('--wait')) {
    const FP = `select left(encode(sha256(convert_to(${VAULT},'utf8')),'hex'),8) as fp`;
    const first = (await sql(FP))[0].fp; const limit = Date.now() + 4 * 3600e3;
    console.log(`${new Date().toISOString().slice(11, 19)} waiting for the vault edit (now ${first})`);
    for (;;) {
      if (Date.now() > limit) { console.log('no vault edit in 4 h: stopped'); return; }
      await sleep(5000);
      let now = first; try { now = (await sql(FP))[0].fp; } catch { /* try again */ }
      if (now !== first) { console.log(`${new Date().toISOString().slice(11, 19)} vault edited: ${first} -> ${now}`); break; }
    }
  }
  const until = Date.now() + Number(process.argv[2] || 30) * 60e3;
  while (Date.now() < until) {
    const at = new Date().toISOString().slice(11, 19);
    let s; try { s = await round(); } catch (e) { s = `check failed: ${redact(e.message)}`; }
    if (s !== last) { console.log(`${at} ${s}`); last = s; }
    await sleep(1000);
  }
  console.log(`${new Date().toISOString().slice(11, 19)} watch ended; last state: ${last}`);
}
module.exports = { describe };
if (require.main === module) main().catch((e) => { console.error(redact(e.message)); process.exit(1); });
