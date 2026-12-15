#!/usr/bin/env node
// STAGING ONLY. Every edge function and database path that depends on the secret key, checked with requests that change nothing
// (secret key rotation rehearsal, 2026-12-15). Prints names, statuses and 8-hex fingerprints, never a key or a token.
//   node scripts/staging/key-rotation/matrix.js check                 every path once, with the new and the old key
//   node scripts/staging/key-rotation/matrix.js swap-back | swap-fwd  rename the keys while every function is kept warm and time
//                                                                     when each one changes over (swap-back = the runbook's revert)
//   node scripts/staging/key-rotation/matrix.js rotate                the switch in production's order, counting lost pushes
//   node scripts/staging/key-rotation/matrix.js push <label>          one real push through the outbox to a fixture account
//   node scripts/staging/key-rotation/matrix.js requeue <outbox id>   hand a lost push off again
//   node scripts/staging/key-rotation/matrix.js delete-old            delete the old key while everything is warm, then time it
const fs = require('fs'); const crypto = require('crypto');
const { readToken } = require('../../lib/supabaseTokens');
const { swapVault } = require('../../release/vault-secret-key-update');

const realFetch = globalThis.fetch;
const fetch = (u, o = {}) => realFetch(u, { signal: AbortSignal.timeout(15e3), ...o }).catch((e) => (u.includes('api.supabase.com') ? Promise.reject(e) : new Response('no answer', { status: 599 })));
const REF = 'hxsioiiulubavhogzipo';
const BASE = `https://${REF}.supabase.co`;
const API = `https://api.supabase.com/v1/projects/${REF}`;
const CFG = '/workspaces/Nearby/.claude/staging.json';
const FIXTURE = '7bfdc2ed-fce2-42e5-963f-19a545d21873'; // a @staging.nearby.invalid account, checked before use
const NOBODY = '00000000-0000-4000-8000-00000000dead';
const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const redact = (t) => String(t).replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted]');
const cfg = () => { const c = JSON.parse(fs.readFileSync(CFG, 'utf8')); if (c.ref !== REF) throw new Error('not staging'); return c; };

async function mgmt(role, method, path, body) {
  const tok = role === 'keys' ? fs.readFileSync('/workspaces/Nearby/.claude/staging-apikeys-token', 'utf8').trim() : readToken('staging');
  const r = await fetch(`${API}/${path}`, { method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} HTTP ${r.status}: ${redact(t).slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
const sql = (query) => mgmt('sql', 'POST', 'database/query', { query });
const keyList = async () => (await mgmt('keys', 'GET', 'api-keys?reveal=true')).filter((k) => k.type === 'secret');

// Functions that compare the caller's bearer with the `default` secret key. `ok` = the status that proves the key was accepted.
const EXACT = [
  { fn: 'send-push', body: {}, ok: 400 }, // its own "recipient_id and title are required"
  { fn: 'resweep-business-content', body: { partnerId: NOBODY, targetType: 'business_profile' }, ok: 200 }, // "partner no longer exists"
  { fn: 'screen-business-content', body: { autoRetrySubmissionId: NOBODY }, ok: 200 }, // { skipped: true }
  { fn: 'publish-business-logo', body: { quarantineObjectId: NOBODY }, ok: 200 }, // { skipped: true }
  { fn: 'moderate-photo', body: { worker: true, memoryStoryId: NOBODY }, ok: 404 }, // "Memory not found"
  { fn: 'screen-user-content', body: { mode: 'chat_batch' }, ok: 200, dueSql: 'ugc' },
  { fn: 'mirror-deletions', body: { mode: 'send' }, ok: 200 },
  { fn: 'delete-account', body: { purge_due: true }, ok: 200, dueSql: 'deletions' }, // only run when nothing is due (checked below)
];
async function call(t, bearer) {
  const r = await fetch(`${BASE}/functions/v1/${t.fn}`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' }, body: JSON.stringify(t.body) });
  return { status: r.status, text: redact(await r.text()).replace(/\s+/g, ' ').slice(0, 70) };
}
// The service-key jobs below do real work when something is due; nothing may be due, so the check changes nothing.
async function assertNothingDue() {
  const [d] = await sql(`select (select count(*) from public.account_deletions_due())::int del,
    (select count(*) from private.account_file_cleanup q where private.account_file_due(q))::int files`);
  if (d.del || d.files) throw new Error(`staging has due deletions (${JSON.stringify(d)}): not running the delete-account check`);
}

async function fixtureSession(admin, c) {
  const H = { apikey: admin, Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' };
  const u = await (await fetch(`${BASE}/auth/v1/admin/users/${FIXTURE}`, { headers: H })).json();
  if (!String(u.email || '').endsWith('@staging.nearby.invalid')) throw new Error('fixture account missing');
  const l = await (await fetch(`${BASE}/auth/v1/admin/generate_link`, { method: 'POST', headers: H, body: JSON.stringify({ type: 'magiclink', email: u.email }) })).json();
  const s = await (await fetch(`${BASE}/auth/v1/verify`, { method: 'POST', headers: { apikey: c.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: l.hashed_token || l.properties?.hashed_token }) })).json();
  if (!s.access_token) throw new Error('fixture sign-in failed');
  return s.access_token;
}
// Functions still reading the legacy-named SUPABASE_SERVICE_ROLE_KEY. They use it to look up the signed-in caller, so a dead
// key shows as 401 "Invalid session" (revenuecat-webhook: 500 from its database call; the event names an account that doesn't exist).
const LEGACY = ['get-online-status', 'translate-message', 'moderate-text', 'generate-icebreaker', 'rehearsal-chat', 'moderate-chat-image',
  'generate-courage-message', 'generate-introduction', 'generate-strengths'];
async function legacyCall(fn, jwt, c) {
  if (fn === 'revenuecat-webhook') {
    const r = await fetch(`${BASE}/functions/v1/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: { type: 'EXPIRATION', app_user_id: NOBODY } }) });
    return { status: r.status, broken: r.status !== 200, text: redact(await r.text()).slice(0, 70) };
  }
  const r = await fetch(`${BASE}/functions/v1/${fn}`, { method: 'POST', headers: { apikey: c.publishableKey, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: fn === 'get-online-status' ? JSON.stringify({ userIds: [FIXTURE] }) : '{}' });
  const text = redact(await r.text()).replace(/\s+/g, ' ').slice(0, 70);
  return { status: r.status, broken: r.status === 401 || r.status === 599 || /invalid (session|api key)/i.test(text), text };
}
const ALL_LEGACY = [...LEGACY, 'revenuecat-webhook'];
// moderate-text records the (real) missing-AWS outage on every call: in `check` once, never in the timed loops.
const LOOP_LEGACY = ALL_LEGACY.filter((f) => f !== 'moderate-text');

async function probe(key) {
  const r = await fetch(`${BASE}/functions/v1/key-env-probe`, { headers: { Authorization: `Bearer ${key}` } });
  return r.ok ? r.json() : { status: r.status };
}
async function viaDatabase() { // the same call the database makes: vault key, pg_net
  const out = [];
  const vault = "(select decrypted_secret from vault.decrypted_secrets where name='service_role_key')";
  const list = [...EXACT.map((t) => ({ name: t.fn, url: `${BASE}/functions/v1/${t.fn}`, body: t.body, ok: t.ok })),
    { name: 'Storage (stories / ID-document cleanup path)', url: `${BASE}/storage/v1/object/list/stories`, body: { prefix: '__key_rotation_probe__', limit: 1 }, ok: 200 }];
  for (const t of list) {
    const [{ id }] = await sql(`select net.http_post(url := '${t.url}', headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || ${vault}),
      body := '${JSON.stringify(t.body)}'::jsonb, timeout_milliseconds := 20000) as id`);
    let res; for (let i = 0; i < 20 && !res; i += 1) { await sleep(1500); [res] = await sql(`select status_code, error_msg from net._http_response where id = ${Number(id)}`); }
    out.push({ name: t.name, status: res?.status_code ?? res?.error_msg ?? 'no answer', pass: res?.status_code === t.ok });
  }
  return out;
}

async function check() {
  const c = cfg(); await assertNothingDue(); let fail = 0;
  const line = (ok, s) => { if (!ok) fail += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${s}`); };
  const oldDeleted = !(await keyList()).some((k) => k.api_key === c.secretKeyOld);
  console.log(`new ${fp(c.secretKeyNext)} | old ${fp(c.secretKeyOld)} (${oldDeleted ? 'deleted' : 'still exists'}) | ${new Date().toISOString()}`);
  const [{ fp: v }] = await sql("select left(encode(sha256(convert_to(decrypted_secret,'utf8')),'hex'),8) fp from vault.decrypted_secrets where name='service_role_key'");
  line(v === fp(c.secretKeyNext), `vault holds ${v}`);
  for (const t of EXACT) {
    const n = await call(t, c.secretKeyNext); const o = await call(t, c.secretKeyOld); const x = await call(t, 'sb_secret_notakey000000000000_00000000');
    line(n.status === t.ok && [401, 403].includes(o.status) && [401, 403].includes(x.status), `${t.fn}: new ${n.status}, old ${o.status}, made-up ${x.status}${n.status === t.ok ? '' : ` ${n.text}`}`);
  }
  for (const r of await viaDatabase()) line(r.pass, `database -> ${r.name}: ${r.status}`);
  const jwt = await fixtureSession(c.secretKeyNext, c);
  for (const fn of ALL_LEGACY) { const r = await legacyCall(fn, jwt, c); line(!r.broken, `legacy ${fn}: ${r.status} ${r.text}`); }
  const p = await probe(c.secretKeyNext);
  line(p.legacyServiceRole?.fp === fp(c.secretKeyNext), `legacy variable (also used by review-login, setup-review-account) = ${p.legacyServiceRole?.fp}; instance booted ${p.boot}`);
  for (const [l, k, want] of [['new', c.secretKeyNext, 200], ['old', c.secretKeyOld, oldDeleted ? 401 : 200]]) {
    for (const [n, u] of [['REST', '/rest/v1/brand_partners?select=id&limit=1'], ['Auth admin', `/auth/v1/admin/users/${FIXTURE}`], ['Storage', '/storage/v1/bucket']]) {
      const r = await fetch(BASE + u, { headers: { apikey: k, Authorization: `Bearer ${k}` } });
      const ok = want === 200 ? r.status === 200 : [400, 401, 403].includes(r.status);
      line(ok, `${n} with the ${l} key: ${r.status}`);
    }
  }
  console.log(fail ? `RESULT: ${fail} FAILED` : 'RESULT: all passed'); process.exitCode = fail ? 1 : 0;
}

// Keep every function warm, make the change, then call everything in a loop and note when each one switches over.
async function timed(label, change, wantNew, { seconds = 150, legacy = true } = {}) {
  const c = cfg(); await assertNothingDue();
  const want = wantNew ? c.secretKeyNext : c.secretKeyOld; const other = wantNew ? c.secretKeyOld : c.secretKeyNext;
  const jwt = legacy ? await fixtureSession(c.secretKeyNext, c) : null;
  for (let i = 0; i < 3; i += 1) await Promise.all([...EXACT.map((t) => call(t, other)), ...EXACT.map((t) => call(t, want)), ...(legacy ? LOOP_LEGACY.map((f) => legacyCall(f, jwt, c)) : [])]);
  const before = (await probe(c.secretKeyNext)).boot || (await probe(c.secretKeyOld)).boot;
  const at = Date.now(); let done = null; let failed = null;
  const running = change().then(() => { done = Date.now(); }, (e) => { failed = e; });
  const S = {}; const note = (k, good, status) => { const s = (S[k] ??= { first: null, lastBad: null, n: 0, bad: 0, wrong: {} }); if (!good) s.wrong[status] = (s.wrong[status] || 0) + 1; const t = (Date.now() - at) / 1000; s.n += 1; if (good) { s.first ??= t; } else { s.lastBad = t; s.bad += 1; } };
  const boots = {};
  while (!failed && (done === null || Date.now() - done < seconds * 1000)) {
    await Promise.all([
      ...EXACT.map(async (t) => { const r = await call(t, want); note(`${t.fn} accepts the right key`, r.status === t.ok, r.status); }),
      ...EXACT.map(async (t) => { const r = await call(t, other); note(`${t.fn} refuses the other key`, [401, 403].includes(r.status), r.status); }),
      ...(legacy ? LOOP_LEGACY.map(async (f) => { const r = await legacyCall(f, jwt, c); note(`legacy ${f} works`, !r.broken, r.status); }) : []),
      ...[['REST', '/rest/v1/brand_partners?select=id&limit=1'], ['Storage', '/storage/v1/bucket'], ['Auth admin', `/auth/v1/admin/users/${FIXTURE}`]].map(async ([n, u]) => {
        if (!label.startsWith('DELETE')) return;
        const go = async (k) => (await fetch(BASE + u, { headers: { apikey: k, Authorization: `Bearer ${k}` } })).status;
        const o = await go(other); note(`${n} refuses the deleted key`, [400, 401, 403].includes(o), o); const w = await go(want); note(`${n} accepts the new key`, w === 200, w); }),
      (async () => { const p = await probe(want); if (p.boot) boots[p.boot] ??= { at: Math.round((Date.now() - at) / 1000), default: p.secretKeys.find((k) => k.name === 'default')?.fp, legacy: p.legacyServiceRole.fp }; })(),
    ]);
    await sleep(1000);
  }
  await running; if (failed) throw failed;
  console.log(`${label}: change sent ${new Date(at).toISOString()}, finished after ${((done - at) / 1000).toFixed(1)} s (times below count from the start); probe instance before: ${before}`);
  for (const [k, s] of Object.entries(S)) console.log(`${s.first != null && (s.lastBad == null || s.lastBad < seconds * 0.7) ? 'ok  ' : 'BAD '} ${k}: first at ${s.first?.toFixed(1) ?? 'never'} s, last wrong answer ${s.lastBad == null ? 'none' : `${s.lastBad.toFixed(1)} s`} (${s.bad}/${s.n}${s.bad ? ` ${JSON.stringify(s.wrong)}` : ''})`);
  console.log('probe instances seen after the change:', JSON.stringify(boots));
}
async function rename(from, to) { const k = (await keyList()).find((x) => x.name === from); if (!k) throw new Error(`no key named ${from}`); await mgmt('keys', 'PATCH', `api-keys/${k.id}`, { name: to }); console.log(`renamed ${from} (${fp(k.api_key)}) -> ${to}`); }

const steps = {
  check,
  'swap-back': () => timed('REVERT (old key is default again)', async () => { await rename('default', 'rotation_next'); await rename('retired_2026_12', 'default'); }, false),
  'swap-fwd': () => timed('FORWARD (new key is default)', async () => { await rename('default', 'retired_2026_12'); await rename('rotation_next', 'default'); }, true),
  // The whole switch as production will do it: the vault script waiting in parallel with the two renames, a real push through the
  // outbox about every second, so the pushes lost in between are counted, then each lost one is handed off again.
  async rotate() {
    const c = cfg(); if (!c.secretKeyNext) throw new Error('run rehearse.js create first');
    if (!c.secretKeyOld) { c.secretKeyOld = c.secretKey; fs.writeFileSync(CFG, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 }); }
    const tag = `keyrot-rotate-${Date.now()}`; let stop = false; let n = 0;
    const pushes = (async () => { while (!stop) { n += 1; await sql(`select public._send_push('${FIXTURE}', 'Key rotation test', 'Staging only', '{"type":"account_security_notice"}'::jsonb, '${tag}-${n}')`); await sleep(700); } })();
    await timed('ROTATE (new key becomes default, vault follows)', async () => {
      const v = swapVault({ ref: REF, key: c.secretKeyNext, runSql: sql }); await sleep(8000); // the owner is still clicking
      await rename('default', 'retired_2026_12'); await rename('rotation_next', 'default');
      if (!await v) throw new Error('vault step failed');
    }, true, { seconds: 60 });
    stop = true; await pushes; await sleep(5000);
    const rows = await sql(`select o.id, o.status, r.status_code, o.created_at from public.push_outbox o left join net._http_response r on r.id = o.net_request_id where o.dedupe_key like '${tag}-%' order by o.id`);
    const lost = rows.filter((r) => r.status_code !== 200);
    console.log(`pushes sent through the outbox: ${rows.length}; accepted ${rows.length - lost.length}; lost in the switch ${lost.length}${lost.length ? ` (${JSON.stringify(lost.map((r) => [r.id, r.status, r.status_code, String(r.created_at).slice(11, 21)]))})` : ''}`);
    for (const r of lost) await steps.requeue(String(r.id));
  },
  async push(label = 'test') {
    const [f] = await sql(`select email from auth.users where id = '${FIXTURE}'`);
    if (!String(f?.email).endsWith('@staging.nearby.invalid')) throw new Error('not a fixture');
    const key = `keyrot-${label.replace(/[^a-z0-9-]/gi, '')}-${Date.now()}`;
    const [r] = await sql(`select public._send_push('${FIXTURE}', 'Key rotation test', 'Staging only', '{"type":"account_security_notice"}'::jsonb, '${key}') as r`);
    await steps.outcome(`dedupe_key = '${key}'`, r.r);
  },
  async requeue(id) {
    if (!/^\d+$/.test(id || '')) throw new Error('outbox id required');
    // _push_outbox_deliver skips a row marked 'queued' (rehearsal finding 2026-12-15), so a lost push goes back to 'retry' first;
    // only a row whose own hand-off was refused is touched, never one send-push accepted (that would send it twice)
    const [x] = await sql(`with lost as (update public.push_outbox o set status = 'retry', last_error = 'send-push refused the hand-off', updated_at = now()
      from net._http_response r where o.id = ${id} and r.id = o.net_request_id and o.status = 'queued' and r.status_code in (401, 403) returning o.id)
      select count(*)::int n from lost`);
    if (x.n !== 1) throw new Error('not a push whose hand-off was refused: nothing changed');
    await sql(`select public._push_outbox_deliver(${id})`); await steps.outcome(`id = ${id}`, 'handed off again');
  },
  async outcome(where, first) {
    for (let i = 0; i < 20; i += 1) {
      await sleep(1500);
      const [o] = await sql(`select o.id, o.status, r.status_code, left(r.content, 160) answer from public.push_outbox o left join net._http_response r on r.id = o.net_request_id where o.${where}`);
      if (o?.status_code || i === 19) { console.log(JSON.stringify({ handOff: first, ...o })); return; }
    }
  },
  'delete-old': () => timed('DELETE old key', async () => {
    const c = cfg(); const ks = await keyList(); const old = ks.find((k) => k.name === 'retired_2026_12'); const def = ks.find((k) => k.name === 'default');
    if (!old || old.api_key !== c.secretKeyOld || def?.api_key !== c.secretKeyNext) throw new Error('refusing: the keys are not where they should be');
    await mgmt('keys', 'DELETE', `api-keys/${old.id}?was_compromised=true&reason=${encodeURIComponent('rotation rehearsal')}`);
    console.log(`deleted retired_2026_12 (${fp(old.api_key)})`);
  }, true, { seconds: 420 }),
};
const [, , step, arg] = process.argv;
if (!steps[step] || step === 'outcome') { console.error('usage: matrix.js check|rotate|swap-back|swap-fwd|push <label>|requeue <id>|delete-old'); process.exit(1); }
steps[step](arg).catch((e) => { console.error(redact(e.message)); process.exit(1); });
