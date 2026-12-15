#!/usr/bin/env node
// STAGING rehearsal of the production secret API key rotation (owner, 2026-12-14). Staging only: the ref is fixed and checked.
//   node scripts/staging/key-rotation/rehearse.js <step>
// Needs a TEMPORARY staging-only token with API Keys read-write + API Key Secrets read, saved by the owner as
// .claude/staging-apikeys-token (mode 600, expires within a day, deleted after). Key values stay in memory or in
// .claude/staging.json (mode 600, staging's own credential file); only names, ids and 8-hex fingerprints are printed.
// Steps, in order (each prints what it found; run observe.js between them):
//   list                      the secret keys (name, id, created, fingerprint of the revealed value)
//   create                    new secret key "rotation_next" -> staging.json secretKeyNext
//   wait-env                  poll the probe until running functions see the new key (answers U1: no redeploy needed?)
//   rename                    old "default" -> "retired_2026_12", "rotation_next" -> "default" (answers U2)
//   wait-default              poll until functions' `default` = the new key; reports the legacy-named variable too (U3)
//   vault                     store the new key in staging's vault (same statement as scripts/release/vault-secret-key-update.js)
//   exercise                  database -> send-push with the vault key (expect the function's own 400, not 401); old key -> 401 directly
//   delete-old                delete "retired_2026_12" (was_compromised=true); poll until the gateway refuses it (U4)
//   finish                    staging.json: secretKey = new, old/next fields removed
const fs = require('fs'); const crypto = require('crypto');
const { updateStatement, FINGERPRINT_SQL } = require('../../release/vault-secret-key-update');

const REF = 'hxsioiiulubavhogzipo';
const API = 'https://api.supabase.com/v1';
const CFG = '/workspaces/Nearby/.claude/staging.json';
const TOKEN_FILE = '/workspaces/Nearby/.claude/staging-apikeys-token';
const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function token() {
  const mode = fs.statSync(TOKEN_FILE).mode & 0o777;
  if (mode !== 0o600) throw new Error(`${TOKEN_FILE} must be mode 600`);
  const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  if (!/^sbp_[A-Za-z0-9_]+$/.test(t)) throw new Error('not a Supabase access token');
  return t;
}
const cfg = () => { const c = JSON.parse(fs.readFileSync(CFG, 'utf8')); if (c.ref !== REF) throw new Error('staging.json is not staging'); return c; };
const saveCfg = (c) => { fs.writeFileSync(CFG, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 }); fs.chmodSync(CFG, 0o600); };
async function api(method, path, body) {
  const r = await fetch(`${API}/projects/${REF}/${path}`, { method, headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} -> HTTP ${r.status}: ${t.replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
async function keys() {
  return (await api('GET', 'api-keys?reveal=true')).filter((k) => k.type === 'secret')
    .map((k) => ({ id: k.id, name: k.name, created: k.inserted_at, value: k.api_key }));
}
async function probe(k) {
  const r = await fetch(`https://${REF}.supabase.co/functions/v1/key-env-probe`, { headers: { Authorization: `Bearer ${k}` } });
  return r.ok ? r.json() : { status: r.status };
}
async function poll(label, fn, { tries = 60, every = 10e3 } = {}) {
  const t0 = Date.now();
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v) { console.log(`${label}: yes after ${Math.round((Date.now() - t0) / 1000)} s`); return v; }
    await sleep(every);
  }
  throw new Error(`${label}: not seen after ${Math.round((Date.now() - t0) / 1000)} s`);
}
async function sqlStaging(query) {
  const { readToken } = require('../../lib/supabaseTokens');
  const r = await fetch(`${API}/projects/${REF}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${readToken('staging')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
  const t = await r.text(); if (!r.ok) throw new Error(`SQL ${r.status}: ${t.replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]').slice(0, 200)}`);
  return JSON.parse(t);
}

const steps = {
  async list() { for (const k of await keys()) console.log(JSON.stringify({ name: k.name, id: k.id, created: k.created, fp: fp(k.value) })); },
  async create() {
    const c = cfg(); if (c.secretKeyNext) throw new Error('secretKeyNext already set: create was done');
    const k = await api('POST', 'api-keys?reveal=true', { type: 'secret', name: 'rotation_next', description: 'rotation rehearsal 2026-12-14' });
    c.secretKeyNext = k.api_key; saveCfg(c); console.log(`created rotation_next ${fp(k.api_key)} (id ${k.id})`);
  },
  async 'wait-env'() {
    const c = cfg(); const want = fp(c.secretKeyNext);
    await poll('functions see the new key (old key as caller)', async () => { const p = await probe(c.secretKey); return p.secretKeys?.some((k) => k.fp === want) && p; })
      .then((p) => console.log(JSON.stringify(p)));
  },
  async rename() {
    const ks = await keys(); const c = cfg();
    const old = ks.find((k) => k.name === 'default'); const nxt = ks.find((k) => k.value === c.secretKeyNext);
    if (!old || !nxt) throw new Error('need the old default and the new key');
    await api('PATCH', `api-keys/${old.id}`, { name: 'retired_2026_12' }); console.log(`renamed default (${fp(old.value)}) -> retired_2026_12`);
    await api('PATCH', `api-keys/${nxt.id}`, { name: 'default' }); console.log(`renamed rotation_next (${fp(nxt.value)}) -> default`);
    c.secretKeyOld = c.secretKey; saveCfg(c);
  },
  async 'wait-default'() {
    const c = cfg(); const want = fp(c.secretKeyNext);
    const p = await poll('functions see default = new key', async () => { const q = await probe(c.secretKeyNext); return q.secretKeys?.find((k) => k.name === 'default')?.fp === want && q; });
    console.log(JSON.stringify(p));
    console.log(`legacy-named SUPABASE_SERVICE_ROLE_KEY = ${p.legacyServiceRole.fp} (${p.legacyServiceRole.fp === want ? 'follows default' : 'does NOT follow default'})`);
  },
  async vault() {
    const c = cfg(); const before = (await sqlStaging(FINGERPRINT_SQL))[0]?.fp;
    await sqlStaging(updateStatement(c.secretKeyNext));
    const after = (await sqlStaging(FINGERPRINT_SQL))[0]?.fp;
    console.log(`vault ${before} -> ${after} (${after === fp(c.secretKeyNext) ? 'MATCH' : 'MISMATCH'})`);
  },
  async exercise() {
    const c = cfg();
    // database path: the vault key as bearer, an empty body the function refuses with its own 400 (no push is sent)
    const req = (await sqlStaging(`select net.http_post(url := 'https://${REF}.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='service_role_key')),
      body := '{}'::jsonb) as id`))[0].id;
    const res = await poll('pg_net response', async () => (await sqlStaging(`select status_code from net._http_response where id = ${Number(req)}`))[0], { tries: 30, every: 2e3 });
    console.log(`database -> send-push with the vault key: HTTP ${res.status_code} (${res.status_code === 401 ? 'REFUSED' : 'accepted, reached the function'})`);
    // database -> resweep-business-content (empty body: its own 400 "Missing partnerId" once the key is accepted)
    const rq = (await sqlStaging(`select net.http_post(url := 'https://${REF}.supabase.co/functions/v1/resweep-business-content',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='service_role_key')),
      body := '{}'::jsonb) as id`))[0].id;
    const rr = await poll('pg_net response (resweep)', async () => (await sqlStaging(`select status_code from net._http_response where id = ${Number(rq)}`))[0], { tries: 30, every: 2e3 });
    console.log(`database -> resweep-business-content with the vault key: HTTP ${rr.status_code} (${rr.status_code === 401 ? 'REFUSED' : 'accepted'})`);
    // database -> Storage (the stories cleanup path): a list on a prefix that holds nothing (read-only)
    const sq = (await sqlStaging(`select net.http_post(url := 'https://${REF}.supabase.co/storage/v1/object/list/stories',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='service_role_key')),
      body := '{"prefix":"__key_rotation_probe__","limit":1}'::jsonb) as id`))[0].id;
    const sr = await poll('pg_net response (storage)', async () => (await sqlStaging(`select status_code from net._http_response where id = ${Number(sq)}`))[0], { tries: 30, every: 2e3 });
    console.log(`database -> Storage (stories cleanup path) with the vault key: HTTP ${sr.status_code}`);
    // the exact-key functions called directly: new key must pass the key check (400), old key must not (401)
    for (const fn of ['send-push', 'resweep-business-content']) {
      for (const [label, k] of [['new', c.secretKeyNext], ['old', c.secretKeyOld || c.secretKey]]) {
        if (!k) continue;
        const r = await fetch(`https://${REF}.supabase.co/functions/v1/${fn}`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: '{}' });
        console.log(`${fn} with the ${label} key: HTTP ${r.status}`);
      }
    }
  },
  // The 8 legacy-named functions that check the caller with SUPABASE_SERVICE_ROLE_KEY: a staging FIXTURE account
  // (staging.nearby.invalid, no real person) signs in via a server-issued one-time link token (no email sent), then each
  // function gets an empty request. "401 Invalid session" = the function's legacy-named key no longer works; anything
  // else (400, 500 for missing AI keys, 200) = it worked. review-login / setup-review-account / revenuecat-webhook are not
  // called (they mint sessions or need a webhook signature); the probe checks the same injected variable for them.
  async legacy() {
    const c = cfg(); const admin = c.secretKeyNext || c.secretKey;
    const FIXTURE = '7bfdc2ed-fce2-42e5-963f-19a545d21873';
    const base = `https://${REF}.supabase.co`;
    const H = { apikey: admin, Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };
    const u = await (await fetch(`${base}/auth/v1/admin/users/${FIXTURE}`, { headers: H })).json();
    if (!String(u.email || '').endsWith('@staging.nearby.invalid')) throw new Error('fixture account not found or not a fixture');
    const link = await (await fetch(`${base}/auth/v1/admin/generate_link`, { method: 'POST', headers: H, body: JSON.stringify({ type: 'magiclink', email: u.email }) })).json();
    const hashed = link.hashed_token || link.properties?.hashed_token;
    const v = await fetch(`${base}/auth/v1/verify`, { method: 'POST', headers: { apikey: c.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: hashed }) });
    const session = await v.json();
    if (!session.access_token) throw new Error(`fixture sign-in failed: HTTP ${v.status}`);
    const fns = ['get-online-status', 'translate-message', 'generate-icebreaker', 'rehearsal-chat', 'moderate-chat-image', 'generate-courage-message', 'generate-introduction', 'generate-strengths'];
    let broken = 0;
    for (const f of fns) {
      const body = f === 'get-online-status' ? JSON.stringify({ userIds: [FIXTURE] }) : '{}';
      const r = await fetch(`${base}/functions/v1/${f}`, { method: 'POST', headers: { apikey: c.publishableKey, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' }, body });
      const t = (await r.text()).slice(0, 80);
      const bad = r.status === 401 && /invalid session/i.test(t);
      if (bad) broken += 1;
      console.log(`${f}: HTTP ${r.status} ${bad ? 'LEGACY KEY BROKEN' : 'legacy key ok'} ${t.replace(/\s+/g, ' ')}`);
    }
    await fetch(`${base}/auth/v1/logout`, { method: 'POST', headers: { apikey: c.publishableKey, Authorization: `Bearer ${session.access_token}` } });
    if (broken) process.exitCode = 1;
  },
  async 'delete-old'() {
    const c = cfg(); const ks = await keys(); const old = ks.find((k) => k.name === 'retired_2026_12');
    if (!old) throw new Error('no retired_2026_12 key');
    if (old.value === c.secretKeyNext) throw new Error('refusing: that is the new key');
    await api('DELETE', `api-keys/${old.id}?was_compromised=true&reason=${encodeURIComponent('rotation rehearsal')}`);
    console.log(`deleted retired_2026_12 (${fp(old.value)})`);
    await poll('gateway refuses the old key', async () => {
      const r = await fetch(`https://${REF}.supabase.co/rest/v1/brand_partners?select=id&limit=1`, { headers: { apikey: old.value, Authorization: `Bearer ${old.value}` } });
      return r.status === 401 || r.status === 403;
    }, { tries: 60, every: 5e3 });
    const n = await fetch(`https://${REF}.supabase.co/rest/v1/brand_partners?select=id&limit=1`, { headers: { apikey: c.secretKeyNext, Authorization: `Bearer ${c.secretKeyNext}` } });
    console.log(`new key at the gateway: HTTP ${n.status}`);
  },
  async finish() {
    const c = cfg(); if (!c.secretKeyNext) throw new Error('nothing to finish');
    c.secretKey = c.secretKeyNext; delete c.secretKeyNext; delete c.secretKeyOld; saveCfg(c);
    console.log(`staging.json secretKey = ${fp(c.secretKey)}`);
  },
};

const step = process.argv[2];
if (!steps[step]) { console.error(`usage: rehearse.js ${Object.keys(steps).join('|')}`); process.exit(1); }
steps[step]().catch((e) => { console.error(e.message); process.exit(1); });
