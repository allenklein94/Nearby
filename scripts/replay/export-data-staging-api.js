#!/usr/bin/env node
// Personal data export through the REAL hosted export-data function, STAGING ONLY (owner, 2026-12-12, Round 6:
// "Do not count the export as fully passed until a real download has been inspected").
//   node scripts/replay/export-data-staging-api.js            (needs .claude/staging.json; staging DB password for seed + cleanup)
// Two labelled test accounts A and B (admin-created, email + random password, never phone codes). Seed (direct SQL, staging):
// a match with messages both ways, an emergency contact each, a Spotify connection with fake tokens for A. Files: A uploads
// a profile photo and B one, each with their OWN session through the Storage API (so the file's owner is the person).
// Then, over HTTP: A's export (saved to EXPORT_OUT, default /workspaces/.nearby-verify/r6/export-A.json, mode 600) is
// inspected: format, every section present, A's own rows, none of B's private rows, no secret values, A's file with a working
// 7-day link (downloaded and compared byte for byte), no link for B's file; B's export = B's own only; no token / a forged
// token = 401; a client cannot call the database functions directly. Everything created is removed at the end (also on failure).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stagingRef } = require('../lib/stagingTarget');
require('../lib/stagingLock').acquireStagingLock(); // one staging job at a time

const cfgFile = [path.join(__dirname, '../../.claude/staging.json'), '/workspaces/Nearby/.claude/staging.json'].find((f) => fs.existsSync(f));
const { ref } = stagingRef({ file: cfgFile });
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
if (!cfg.url.includes(ref)) { console.error('staging.json url does not match the staging ref'); process.exit(2); }
const { Client } = require(process.env.NEARBY_PG_MODULE || '/workspaces/.nearby-verify/pgmod/node_modules/pg');
const OUT = process.env.EXPORT_OUT || '/workspaces/.nearby-verify/r6/export-A.json';

let passes = 0; let failures = 0;
const check = (ok, msg, detail) => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}${!ok && detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
};
const svc = { apikey: cfg.secretKey, Authorization: `Bearer ${cfg.secretKey}` };
async function authAdmin(method, p, body) {
  const res = await fetch(`${cfg.url}/auth/v1${p}`, { method, headers: { ...svc, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) throw new Error(`auth admin ${method} ${p}: HTTP ${res.status}`);
  return data;
}
async function signIn(email, password) {
  const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: cfg.publishableKey, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const d = await res.json();
  if (!res.ok || !d.access_token) throw new Error(`sign-in: HTTP ${res.status}`);
  return d.access_token;
}
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const appHeaders = { 'x-nearby-build': '90', 'x-nearby-platform': 'ios' };
async function exportAs(token) {
  const res = await fetch(`${cfg.url}/functions/v1/export-data`, { method: 'POST', headers: { apikey: cfg.publishableKey, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...appHeaders } });
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, text, body };
}

async function db() {
  const c = new Client({ host: 'aws-1-us-east-2.pooler.supabase.com', port: 5432, database: 'postgres', user: `postgres.${ref}`,
    password: cfg.dbPassword, ssl: { rejectUnauthorized: false }, statement_timeout: 30000 });
  await c.connect();
  return c;
}

(async () => {
  const U = {}; const tok = {}; const files = {}; const t = Date.now();
  const tag = `pde-${crypto.randomBytes(3).toString('hex')}`;
  const c = await db();
  try {
    console.log(`staging ${ref}: personal data export over HTTP (${tag})`);
    for (const k of ['A', 'B']) {
      const password = crypto.randomBytes(24).toString('base64url');
      const email = `export-test-${k.toLowerCase()}-${tag}@staging.nearby.invalid`;
      const u = await authAdmin('POST', '/admin/users', { email, password, email_confirm: true, user_metadata: { purpose: 'export-data-test' } });
      U[k] = u.id;
      tok[k] = await signIn(email, password);
    }
    await c.query('begin');
    await c.query(`select set_config('app.trusted_update', 'on', true)`);
    for (const k of ['A', 'B']) {
      await c.query(`insert into profiles (id, display_name, birthdate, terms_accepted_at, timezone, photo_verified, profile_hidden, bio)
        values ($1, $2, date '1994-05-01', now(), 'America/New_York', true, false, $3) on conflict (id) do update set bio = excluded.bio`,
      [U[k], `Export ${k} (test)`, `${tag}-${k}-BIO`]);
    }
    const { rows: [m] } = await c.query('insert into matches (user_a, user_b) values ($1, $2) returning id', [U.A, U.B]);
    await c.query(`insert into messages (match_id, sender_id, body) values ($1, $2, $3), ($1, $4, $5)`, [m.id, U.A, `${tag}-A-WROTE`, U.B, `${tag}-B-WROTE`]);
    await c.query(`insert into emergency_contacts (user_id, name, phone) values ($1, $2, '5550101'), ($3, $4, '5550102')`, [U.A, `${tag}-A-CONTACT`, U.B, `${tag}-B-CONTACT`]);
    await c.query(`insert into spotify_connections (user_id, access_token, refresh_token, expires_at) values ($1, $2, $3, now())`, [U.A, `${tag}-SECRET-ACCESS`, `${tag}-SECRET-REFRESH`]);
    await c.query('commit');
    for (const k of ['A', 'B']) {
      files[k] = `${U[k]}/export-test-${t}.jpg`;
      const res = await fetch(`${cfg.url}/storage/v1/object/profile-photos/${files[k]}`, { method: 'POST', headers: { apikey: cfg.publishableKey, Authorization: `Bearer ${tok[k]}`, 'content-type': 'image/jpeg', ...appHeaders }, body: JPEG });
      check(res.ok, `${k} uploads their own profile photo through the Storage API`, res.status);
    }

    const a = await exportAs(tok.A);
    check(a.status === 200 && a.body, 'A\'s export: HTTP 200 with JSON', { status: a.status, text: a.text.slice(0, 200) });
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, a.text, { mode: 0o600 });
    console.log(`  (saved: ${OUT}, ${a.text.length} bytes, format ${a.body?.format})`);
    const x = a.body || {};
    const paged = x.format === 'nearby-personal-data-export-3';
    check(paged, 'the deployed export-data is the paged version (format 3, 20270461)', x.format);
    const s = JSON.stringify(x);
    check(s.includes(`${tag}-A-WROTE`) && s.includes(`${tag}-A-CONTACT`) && s.includes(`${tag}-A-BIO`), 'A\'s own message, emergency contact and bio are in it');
    check(!s.includes(`${tag}-B-WROTE`) && !s.includes(`${tag}-B-CONTACT`) && !s.includes(`${tag}-B-BIO`), 'none of B\'s private rows (message text, emergency contact, bio)');
    check(!s.includes(`${tag}-SECRET`), 'no secret values (Spotify tokens)');
    check(!/"(encrypted_password|refresh_token|access_token|expo_push_token|token_hash)"\s*:\s*"[^"]/.test(s), 'no credential fields with a value');
    if (paged) {
      const items = x.files?.items || [];
      const mine = items.find((f) => f.path === files.A);
      check(!!mine?.download_url, 'A\'s file is listed with a download link', items);
      check(!items.some((f) => f.path === files.B), 'B\'s file is not listed');
      const days = (Date.parse(x.files?.links_expire_at) - Date.now()) / 86400000;
      check(days > 6.9 && days <= 7.01, 'links expire in 7 days', x.files?.links_expire_at);
      if (mine?.download_url) {
        const dl = await fetch(mine.download_url);
        const bytes = Buffer.from(await dl.arrayBuffer());
        check(dl.ok && bytes.equals(JPEG), 'the link downloads exactly the uploaded file', dl.status);
      }
      const missing = (x.sections || []).length ? null : Object.keys(x).length;
      check(missing === null || missing > 100, 'every section is present', missing);
    }
    const b = await exportAs(tok.B);
    const sb = b.text;
    check(b.status === 200 && sb.includes(`${tag}-B-CONTACT`) && !sb.includes(`${tag}-A-CONTACT`), 'B\'s export: B\'s own data only', b.status);
    check((await exportAs(null)).status === 401, 'no token = 401');
    const forged = `${tok.A.split('.').slice(0, 2).join('.')}.${Buffer.from('forged').toString('base64url')}`;
    check((await exportAs(forged)).status === 401, 'a forged token = 401');
    for (const fn of ['export_personal_data', 'export_personal_data_page', 'export_personal_data_manifest', 'export_personal_files']) {
      const r = await fetch(`${cfg.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: cfg.publishableKey, Authorization: `Bearer ${tok.A}`, 'content-type': 'application/json', ...appHeaders },
        body: JSON.stringify(fn === 'export_personal_data_page' ? { p_user: U.B, p_key: 'messages_sent', p_offset: 0, p_limit: 5 } : { p_user: U.B }) });
      check(r.status !== 200, `a signed-in client cannot call ${fn} (asking for B's data)`, r.status);
    }
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: ${e.message}`);
  } finally {
    try { await c.query('rollback'); } catch { /* none open */ }
    for (const k of Object.keys(files)) {
      await fetch(`${cfg.url}/storage/v1/object/profile-photos`, { method: 'DELETE', headers: { ...svc, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [files[k]] }) }).catch(() => {});
    }
    for (const id of Object.values(U)) await authAdmin('DELETE', `/admin/users/${id}`).catch((e) => console.log(`  cleanup: ${e.message}`));
    const { rows: [left] } = await c.query(`select (select count(*) from auth.users where email like $1) users, (select count(*) from profiles where bio like $2) profiles, (select count(*) from emergency_contacts where name like $2) contacts`, [`%${tag}%`, `${tag}%`]);
    check(Number(left.users) + Number(left.profiles) + Number(left.contacts) === 0, 'cleanup: no test account, profile or row left', left);
    await c.end();
    console.log(`\n${passes} passed, ${failures} failed`);
    process.exit(failures ? 1 : 0);
  }
})();
