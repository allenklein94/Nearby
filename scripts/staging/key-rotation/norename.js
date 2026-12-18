#!/usr/bin/env node
// STAGING ONLY. Rehearses a key rotation done by hand in the dashboard (create / edit vault / delete; no rename), 2026-12-15.
// Production's own code for the 15 functions that read the legacy-named key runs here as temporary copies krt-<name>.
//   deploy dead|live   put the copies up (dead = a made-up key, to prove the checks notice a broken key)
//   baseline dead|live record every copy's answer      deep   one-off checks incl. disposable accounts
//   watch 1|2          follow the owner's dashboard steps, then deep + fresh instances, exit 0 = passed
//   cleanup            delete the copies
// Keys are held in memory / the mode-600 staging.json only; prints names, statuses, 8-hex fingerprints.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'); const { execFileSync } = require('child_process');
const { STAGING_REF: REF, readToken } = require('../../lib/supabaseTokens');
if (REF !== 'hxsioiiulubavhogzipo') throw new Error('not staging');
const ROOT = path.resolve(__dirname, '../../..'), KR = '/workspaces/.nearby-verify/keyrot', SRC = `${KR}/prodcopy`, CFG = '/workspaces/Nearby/.claude/staging.json';
const BASE = `https://${REF}.supabase.co`, FIXTURE = '7bfdc2ed-fce2-42e5-963f-19a545d21873', NOBODY = '00000000-0000-4000-8000-00000000dead';
const FNS = fs.readdirSync(SRC).filter((f) => f !== '_shared');
const ONCE = ['delete-account', 'setup-review-account'];
const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const red = (t) => String(t).replace(/sb_secret_[\w-]+|eyJ[\w.-]{20,}|"tokenHash":"[^"]*"/g, '[redacted]').replace(/\s+/g, ' ');
const now = () => new Date().toISOString().slice(11, 19), log = (s) => { const l = `${now()} ${s}`; console.log(l); fs.appendFileSync(`${KR}/32-norename.log`, `${l}\n`); };
const cfg = () => { const c = JSON.parse(fs.readFileSync(CFG)); if (c.ref !== REF) throw new Error('not staging'); return c; };
const save = (c) => fs.writeFileSync(CFG, `${JSON.stringify(c, null, 2)}\n`, { mode: 0o600 });
async function http(u, o = {}) { try { const r = await fetch(u, { signal: AbortSignal.timeout(20e3), ...o }); return { status: r.status, text: await r.text() }; } catch { return { status: 599, text: 'no answer' }; } }
async function sql(query) { for (let i = 0; ; i += 1) { const r = await http(`https://api.supabase.com/v1/projects/${REF}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${readToken('staging')}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }); if (r.status === 201) return JSON.parse(r.text); if (i > 3 || r.status === 400) throw new Error(`SQL ${r.status} ${red(r.text).slice(0, 160)}`); await sleep(2000); } }
const vaultKey = async () => (await sql("select decrypted_secret s from vault.decrypted_secrets where name='service_role_key'"))[0].s;
const bearer = (k) => ({ apikey: k, Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' });
const PIN = fs.existsSync(`${KR}/pin`) ? fs.readFileSync(`${KR}/pin`, 'utf8') : (() => { const p = crypto.randomUUID(); fs.writeFileSync(`${KR}/pin`, p, { mode: 0o600 }); return p; })();
const REVIEW_MAIL = 'keyrot-reviewer@staging.nearby.invalid';

async function session(k, id) {
  const u = JSON.parse((await http(`${BASE}/auth/v1/admin/users/${id}`, { headers: bearer(k) })).text);
  if (!String(u.email || '').endsWith('@staging.nearby.invalid')) throw new Error('not a staging fixture');
  const l = JSON.parse((await http(`${BASE}/auth/v1/admin/generate_link`, { method: 'POST', headers: bearer(k), body: JSON.stringify({ type: 'magiclink', email: u.email }) })).text);
  const s = JSON.parse((await http(`${BASE}/auth/v1/verify`, { method: 'POST', headers: { apikey: cfg().publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: l.hashed_token || l.properties?.hashed_token }) })).text);
  if (!s.access_token) throw new Error('fixture sign-in failed'); return { email: u.email, jwt: s.access_token, at: Date.now() };
}
function deploy(mode) {
  const W = fs.mkdtempSync(path.join(os.tmpdir(), 'krt-')); const D = `${W}/supabase/functions`; fs.mkdirSync(`${D}/_shared`, { recursive: true });
  fs.cpSync(`${SRC}/_shared`, `${D}/_shared`, { recursive: true });
  let toml = 'project_id = "krt"\n'; const mail = cfg().fixtureEmail;
  for (const f of FNS) {
    let s = fs.readFileSync(`${SRC}/${f}/index.ts`, 'utf8'); const must = (a, b) => { const n = s.replace(a, b); if (n === s) throw new Error(`${f}: ${a} not found`); s = n; };
    if (f === 'review-login') { must(/Deno\.env\.get\('REVIEW_LOGIN_PIN'\)!/, `'${PIN}'`); must(/const REVIEWER_EMAIL = '[^']*'/, `const REVIEWER_EMAIL = '${mail}'`); }
    if (f === 'setup-review-account') { must(/const REVIEWER_PHONE = '[^']*'/, "const REVIEWER_PHONE = '+15615550177'"); must(/const REVIEWER_EMAIL = '[^']*'/, `const REVIEWER_EMAIL = '${REVIEW_MAIL}'`); }
    if (mode === 'dead') must(/Deno\.env\.get\(['"]SUPABASE_SERVICE_ROLE_KEY['"]\)/, "'sb_secret_notakey000000000000_00000000'");
    s += `\n// deployed ${Date.now()}\n`; fs.mkdirSync(`${D}/krt-${f}`); fs.writeFileSync(`${D}/krt-${f}/index.ts`, s);
    toml += `[functions.krt-${f}]\nverify_jwt = ${f !== 'revenuecat-webhook'}\n`;
  }
  fs.writeFileSync(`${W}/supabase/config.toml`, toml);
  execFileSync('node', [`${ROOT}/scripts/lib/with-token.js`, 'staging', '--', 'npx', '--yes', 'supabase', 'functions', 'deploy', ...FNS.map((f) => `krt-${f}`), '--project-ref', REF, '--use-api', '--yes', '--workdir', W], { cwd: W, stdio: ['ignore', 'ignore', 'pipe'], timeout: 400e3 });
  fs.rmSync(W, { recursive: true }); log(`copies deployed (${mode}): ${FNS.length}`);
}
async function callCopy(f, jwt, k) {
  const body = { 'review-login': { pin: PIN }, 'get-online-status': { userIds: [FIXTURE] }, 'revenuecat-webhook': { event: { type: 'EXPIRATION', app_user_id: NOBODY } } }[f] || {};
  const r = await http(`${BASE}/functions/v1/krt-${f}`, { method: 'POST', headers: f === 'setup-review-account' ? { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' } : { apikey: cfg().publishableKey, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, sig: `${r.status} ${f === 'export-data' && r.status === 200 ? '(data)' : red(r.text).slice(0, 60)}` };
}
const BL = `${KR}/baseline.json`, base = () => (fs.existsSync(BL) ? JSON.parse(fs.readFileSync(BL)) : {});
// a daily-limit answer (429) also proves the key worked; after midnight it becomes the function's own 400
const same = (a, b) => a === b || (/^429/.test(b) && /^(429|400|403|200|500 (?!.*(API key|JWT)))/.test(a));
async function round(ses) { const o = {}; await Promise.all(FNS.filter((f) => !ONCE.includes(f)).map(async (f) => { o[f] = (await callCopy(f, ses.jwt)).sig; })); return o; }
// disposable accounts: production's delete-account must really delete one, setup-review-account must create one
async function once(k) {
  const out = {}; const mk = JSON.parse((await http(`${BASE}/auth/v1/admin/users`, { method: 'POST', headers: bearer(k), body: JSON.stringify({ email: `keyrot-${Date.now()}@staging.nearby.invalid`, email_confirm: true }) })).text);
  if (!mk.id) throw new Error(`disposable account not created: ${red(JSON.stringify(mk)).slice(0, 120)}`);
  const s = await session(k, mk.id); const d = await callCopy('delete-account', s.jwt);
  const gone = (await http(`${BASE}/auth/v1/admin/users/${mk.id}`, { headers: bearer(k) })).status === 404;
  out['delete-account'] = `${d.sig} | account ${gone ? 'gone' : 'still there'}`; if (!gone) await http(`${BASE}/auth/v1/admin/users/${mk.id}`, { method: 'DELETE', headers: bearer(k) });
  const r = await callCopy('setup-review-account', null, k); out['setup-review-account'] = r.sig.replace(/[0-9a-f-]{36}/, '<id>');
  const [x] = await sql(`select id from auth.users where email='${REVIEW_MAIL}'`);
  if (x) { const q = await http(`${BASE}/auth/v1/admin/users/${x.id}`, { method: 'DELETE', headers: bearer(k) }); out['setup-review-account'] += ` | account created${q.status === 200 ? ', removed' : `, REMOVE FAILED ${q.status}`}`; }
  return out;
}
async function baseline(mode) {
  const k = await vaultKey(); const b = base(); b[mode] = { ...(await round(await session(k, FIXTURE))), ...(await once(k)) }; fs.writeFileSync(BL, JSON.stringify(b, null, 1));
  for (const f of FNS) log(`${mode} ${f}: ${b[mode][f]}${b.dead && b.live ? (b.dead[f] === b.live[f] ? '  <-- NOT DISCRIMINATING' : '  ok, differs from dead') : ''}`);
}
const EXACT = [['send-push', {}, 400], ['resweep-business-content', { partnerId: NOBODY, targetType: 'business_profile' }, 200], ['screen-business-content', { autoRetrySubmissionId: NOBODY }, 200], ['publish-business-logo', { quarantineObjectId: NOBODY }, 200], ['moderate-photo', { worker: true, memoryStoryId: NOBODY }, 404]];
const GW = [['REST', '/rest/v1/brand_partners?select=id&limit=1'], ['Auth', '/auth/v1/admin/users?per_page=1'], ['Storage', '/storage/v1/bucket']];
async function state(k, olds, ses) {
  const bad = [], b = base().live; let p = {};
  const [copies] = await Promise.all([round(ses),
    ...EXACT.map(async ([f, body, ok]) => { const r = await http(`${BASE}/functions/v1/${f}`, { method: 'POST', headers: bearer(k), body: JSON.stringify(body) }); if (r.status !== ok) bad.push(`${f}:${r.status}`); }),
    ...GW.map(async ([n, u]) => { const r = await http(BASE + u, { headers: bearer(k) }); if (r.status !== 200) bad.push(`${n}:${r.status}`); }),
    (async () => { const r = await http(`${BASE}/functions/v1/key-env-probe`, { headers: bearer(k) }); if (r.status === 200) p = JSON.parse(r.text); })()]);
  for (const [f, s] of Object.entries(copies)) if (!same(s, b[f])) bad.push(`old-style ${f}:${s.slice(0, 40)}`);
  const refused = {}; for (const o of olds) refused[fp(o)] = (await Promise.all([...GW.map(async ([n, u]) => [n, (await http(BASE + u, { headers: bearer(o) })).status]), ...EXACT.map(async ([f, body]) => [f, (await http(`${BASE}/functions/v1/${f}`, { method: 'POST', headers: bearer(o), body: JSON.stringify(body) })).status])])).filter(([n, s]) => !(GW.some(([g]) => g === n) ? [400, 401, 403] : [401, 403]).includes(s)).map(([n, s]) => `${n} ${s}`);
  bad.sort();
  return { p, bad, refused, keys: (p.secretKeys || []).map((x) => `${x.name}=${x.fp}`).sort().join(' '), legacy: p.legacyServiceRole?.fp };
}
async function watch(n) {
  const c = cfg(); let k = await vaultKey(); const olds = []; let last = '', changed = 0;
  // Started after the vault edit (2026-12-17): the key saved on this machine is the old one; keep it as the key to watch die.
  const first = c.secretKey;
  if (k !== first) {
    const g = await Promise.all(GW.map(async ([n, u]) => [n, (await http(BASE + u, { headers: bearer(k) })).status]));
    if (!/^sb_secret_/.test(k) || g.some(([, s]) => s !== 200)) throw new Error(`vault key ${fp(k)} is not accepted: ${g.map((x) => x.join(' ')).join(', ')}`);
    log(`vault already edited ${fp(first)} -> ${fp(k)}; new key accepted by ${g.map(([n]) => n).join(', ')}`);
    const d = cfg(); d.secretKeyOld = first; d.secretKey = k; save(d); olds.push(first); changed = Date.now();
  } else if (c.secretKeyOld && c.secretKeyOld !== k && (await http(BASE + GW[0][1], { headers: bearer(c.secretKeyOld) })).status === 200) {
    olds.push(c.secretKeyOld); // restarted mid-rotation: the old key still works, keep watching it (a dead one = the previous rotation is over)
  }
  const start = olds[0] || first;
  let ses = await session(k, FIXTURE); let good = 0; const end = Date.now() + 6 * 3600e3;
  log(`WATCH ${n}: vault ${fp(k)}; every function is being kept running; waiting for the dashboard steps`);
  while (Date.now() < end) {
    try {
      const v = await vaultKey(); if (v !== k) { log(`vault edited ${fp(k)} -> ${fp(v)}`); const d = cfg(); d.secretKeyOld = k; d.secretKey = v; save(d); if (!olds.includes(k)) olds.push(k); k = v; changed = Date.now(); }
      if (Date.now() - ses.at > 40 * 60e3) ses = await session(k, FIXTURE);
      const s = await state(k, olds, ses);
      const stillOld = olds.some((o) => s.keys.includes(fp(o)));
      const oldTxt = Object.entries(s.refused).map(([f, a]) => `${f} ${a.length ? `still accepted by ${a.join(', ')}` : 'refused everywhere'}`).join('; ');
      const line = `functions see ${s.keys || '?'} | old-style setting ${s.legacy} | ${s.bad.length ? `NOT OK ${s.bad.join(', ')}` : 'all accept the vault key'}${oldTxt ? ` | old key ${oldTxt}` : ''}`;
      if (line !== last) { log(line); last = line; } if (s.keys.split(' ').length > 1 && !changed) changed = Date.now();
      const ok = k !== start && !stillOld && s.keys.split(' ').length === 1 && s.legacy === fp(k) && !s.bad.length && Object.values(s.refused).every((a) => !a.length);
      good = ok ? good + 1 : 0; if (good >= 4) { log(`WATCH ${n}: switch complete with the running instances`); return deep(k); }
    } catch (e) { log(`round failed: ${red(e.message).slice(0, 140)}`); good = 0; }
    await sleep(changed && Date.now() - changed < 30 * 60e3 ? 2500 : 15000);
  }
  throw new Error('6 h passed');
}
async function deep(k) {
  k ||= await vaultKey(); const b = base().live; let fail = 0; const t = (ok, s) => { if (!ok) fail += 1; log(`${ok ? 'PASS' : 'FAIL'} ${s}`); };
  const run = async (label) => { const r = { ...(await round(await session(k, FIXTURE))), ...(await once(k)) }; for (const f of FNS) t(same(r[f], b[f]), `${label} ${f}: ${r[f]}`); };
  await run('running instance'); deploy('live'); await sleep(5000); await run('NEW instance');
  const s = await state(k, [], await session(k, FIXTURE)); t(!s.bad.length, `functions + REST/Auth/Storage accept the vault key ${s.bad.join(' ')}`);
  for (const [f, body, ok] of [['storage', null, 200], ...EXACT]) {
    const u = f === 'storage' ? `${BASE}/storage/v1/object/list/stories` : `${BASE}/functions/v1/${f}`;
    const [{ id }] = await sql(`select net.http_post(url := '${u}', headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='service_role_key')), body := '${JSON.stringify(body || { prefix: '__x__', limit: 1 })}'::jsonb, timeout_milliseconds := 20000) id`);
    let r; for (let i = 0; i < 15 && !r; i += 1) { await sleep(1000); [r] = await sql(`select status_code from net._http_response where id=${Number(id)}`); } t(r?.status_code === ok, `database -> ${f}: ${r?.status_code}`);
  }
  log(`RESULT: ${fail ? `${fail} FAILED` : 'all passed'}`); process.exitCode = fail ? 1 : 0;
}
const steps = { deploy: async (m) => { const c = cfg(); if (!c.fixtureEmail) { c.fixtureEmail = (await session(await vaultKey(), FIXTURE)).email; save(c); } deploy(m); }, baseline, watch, deep: () => deep(),
  cleanup: () => { for (const f of [...FNS.map((x) => `krt-${x}`), 'key-env-probe']) execFileSync('node', [`${ROOT}/scripts/lib/with-token.js`, 'staging', '--', 'npx', '--yes', 'supabase', 'functions', 'delete', f, '--project-ref', REF, '--yes'], { stdio: 'ignore' }); fs.rmSync(`${KR}/pin`, { force: true }); log('copies + probe deleted'); } };
const [, , st, arg] = process.argv; if (!steps[st]) { console.error('usage: deploy|baseline|watch|deep|cleanup'); process.exit(1); }
Promise.resolve(steps[st](arg)).catch((e) => { log(`ERROR ${red(e.message + (e.stderr || '')).slice(0, 500)}`); process.exit(1); });
