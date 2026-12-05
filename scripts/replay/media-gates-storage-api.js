#!/usr/bin/env node
// Media storage gates (20270441 + 20270442) through the REAL Supabase Storage API, on the LOCAL replay stack only (refuses
// anything else): the replay database + scripts/replay/storage-api-up.sh's storage-api container. Every storage call is an
// HTTP request with a real JWT, so the Storage API itself applies storage.objects RLS, bucket privacy and bucket limits
// (things SQL alone can't prove: the /object/public/ route ignores RLS on a public bucket, signed URLs, real uploads).
//   NEARBY_LOCAL_DB_URL=postgres://... NEARBY_PG_MODULE=/path/to/pg NEARBY_LOCAL_STORAGE_URL=http://...:5000 \
//   NEARBY_LOCAL_STORAGE_KEYS=.../storage-keys.json node scripts/replay/media-gates-storage-api.js
// Checks: offer media is readable only by its business and the customer whose reply uses that exact file, never signed out
// or by a stranger, never an unpublished file, by any route; a pending logo sits in a PRIVATE bucket (own folder only, no
// public route) and the public logo bucket takes no client write; voice intros only by their owner; the four user-media
// buckets refuse HTML / SVG and oversized files and still take what the app uploads. Fixtures are committed and deleted
// afterwards (rows by id, files through the API). Exits non-zero on a database before 20270441 (15 of 41 checks fail there;
// the voice-intro read stays closed even then for these fixtures, because 0349 un-verifies a photo that isn't bound to a
// screened file: journey mediaStorageGates proves that rule with a really verified owner).
// STAGING mode (owner, 2026-12-05: hosted photo-storage test approved, isolated test data): NEARBY_STORAGE_TARGET=staging runs
// the same checks against the hosted nearby-staging Storage API. Accounts are real (Auth admin API, labelled
// media-api-test, signed in with a random password, deleted afterwards); SQL goes through the Management API with the
// ordinary staging token (SUPABASE_ACCESS_TOKEN = .claude/staging-access-token; production refuses it), one job at a
// time (scripts/lib/stagingLock.js). Production is refused in every form (scripts/lib/stagingTarget.js).
const STAGING = process.env.NEARBY_STORAGE_TARGET === 'staging';
const fs = require('fs');
const crypto = require('crypto');
let dbUrl; let api; let keys; let staging;
if (STAGING) {
  const { stagingRef } = require('../lib/stagingTarget');
  const cfgFile = [require('path').join(__dirname, '../../.claude/staging.json'), '/workspaces/Nearby/.claude/staging.json'].find((f) => fs.existsSync(f));
  const { ref } = stagingRef({ file: cfgFile });
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  if (!cfg.url.includes(ref)) { console.error('staging.json url does not match the staging ref'); process.exit(2); }
  api = `${cfg.url}/storage/v1`;
  keys = { anon: cfg.publishableKey, service: cfg.secretKey };
  staging = { ref, url: cfg.url };
} else {
  dbUrl = process.env.NEARBY_LOCAL_DB_URL;
  api = process.env.NEARBY_LOCAL_STORAGE_URL;
  const local = /^(postgres:\/\/[^@]+@|http:\/\/)(localhost|127\.|172\.|10\.|192\.168\.)/;
  if (!dbUrl || !api || !local.test(dbUrl) || !local.test(api)) {
    console.error('NEARBY_LOCAL_DB_URL and NEARBY_LOCAL_STORAGE_URL must point at the local replay stack (or NEARBY_STORAGE_TARGET=staging).');
    process.exit(2);
  }
  keys = JSON.parse(fs.readFileSync(process.env.NEARBY_LOCAL_STORAGE_KEYS, 'utf8'));
}
const { Client } = STAGING ? { Client: null } : require(process.env.NEARBY_PG_MODULE || 'pg');

// Staging SQL: the Management API query endpoint. 'begin' .. 'commit' are sent as ONE request (one transaction).
const lit = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
class StagingDb {
  constructor() { this.buf = null; this.run = require('../live-verify/lib/db').runSqlOnRef; }
  async connect() {}
  async end() {}
  async query(sql, params = []) {
    const q = sql.replace(/\$(\d+)/g, (_, i) => lit(params[Number(i) - 1]));
    if (/^\s*begin\s*$/i.test(q)) { this.buf = []; return { rows: [] }; }
    if (/^\s*commit\s*$/i.test(q)) { const b = this.buf; this.buf = null; if (b.length) await this.run(staging.ref, `begin; ${b.join(';\n')}; commit;`); return { rows: [] }; }
    if (this.buf) { this.buf.push(q); return { rows: [] }; }
    const rows = await this.run(staging.ref, q);
    return { rows: Array.isArray(rows) ? rows : [] };
  }
}
async function authAdmin(method, path, body) {
  const res = await fetch(`${staging.url}/auth/v1${path}`, { method, headers: { apikey: keys.service, Authorization: `Bearer ${keys.service}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`auth admin ${method} ${path.split('/')[1]}: HTTP ${res.status}`);
  return data;
}

const id = () => crypto.randomUUID();
let [O, C, S, O2] = [id(), id(), id(), id()];        // business owner, customer, stranger, another business's owner
const [P, P2] = [id(), id()];                          // the business, another business
let failures = 0; let passes = 0;
const check = (ok, msg, detail) => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}${!ok && detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 240)}` : ''}`);
};

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })}`;
  return `${body}.${crypto.createHmac('sha256', keys.secret).update(body).digest('base64url')}`;
}
let tokens = STAGING ? {} : { O: jwt(O), C: jwt(C), S: jwt(S), O2: jwt(O2), anon: keys.anon, service: keys.service };
const stagingPasswords = {};
const JPEG = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
const M4A = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

async function call(who, method, path, { json, body, type, extra } = {}) {
  // Staging's new-style keys are not JWTs: signed out = the publishable key alone, the server = the secret key alone.
  const headers = STAGING && (who === 'anon' || who === 'service')
    ? { apikey: who === 'anon' ? keys.anon : keys.service, ...(extra || {}) }
    : { apikey: keys.anon, Authorization: `Bearer ${tokens[who]}`, ...(extra || {}) };
  if (json) headers['Content-Type'] = 'application/json';
  if (body) headers['Content-Type'] = type;
  const res = await fetch(`${api}${path}`, { method, headers, body: json ? JSON.stringify(json) : body });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { ok: res.ok, status: res.status, data };
}
const upload = (who, bucket, name, body = JPEG, type = 'image/jpeg') => call(who, 'POST', `/object/${bucket}/${name}`, { body, type });
// Every way to read one file: the routes that returned it (empty = closed everywhere).
async function readRoutes(who, bucket, name) {
  const out = [];
  const s = await call(who, 'POST', `/object/sign/${bucket}/${name}`, { json: { expiresIn: 600 } });
  if (s.ok && s.data?.signedURL) {
    out.push('sign');
    const viaLink = await fetch(`${api}${s.data.signedURL.replace(/^\/storage\/v1/, '')}`);
    if (viaLink.ok) out.push('signed-link');
  }
  for (const [label, m, p] of [
    ['authenticated', 'GET', `/object/authenticated/${bucket}/${name}`],
    ['plain', 'GET', `/object/${bucket}/${name}`],
    ['public', 'GET', `/object/public/${bucket}/${name}`],
    ['head', 'HEAD', `/object/authenticated/${bucket}/${name}`],
    ['info', 'GET', `/object/info/authenticated/${bucket}/${name}`],
  ]) {
    if ((await call(who, m, p)).ok) out.push(label);
  }
  return out;
}
// The public route needs no token at all (what anyone with the address gets).
const publicGet = async (bucket, name) => (await fetch(`${api}/object/public/${bucket}/${name}`)).ok;

let db;
const uploaded = [];   // [bucket, name] for cleanup

async function seed() {
  if (STAGING) {
    // real accounts: created through the Auth admin API (labelled, random password), signed in for real tokens
    const made = [];
    for (const label of ['O', 'C', 'S', 'O2']) {
      const pw = crypto.randomBytes(24).toString('base64url');
      const u = await authAdmin('POST', '/admin/users', { email: `media-api-test-${label.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`, password: pw, email_confirm: true, user_metadata: { purpose: 'media-api-test' } });
      made.push(u.id); stagingPasswords[u.id] = [u.email, pw];
    }
    [O, C, S, O2] = made;
  }
  const actors = [O, C, S, O2];
  const sql = [];
  actors.forEach((u, i) => {
    if (!STAGING) sql.push(`insert into auth.users (id, aud, role, email, created_at) values ('${u}', 'authenticated', 'authenticated', '${u}@media-api.invalid', now() - interval '${10 - i} days')`);
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden)
      values ('${u}', 'Media API ${i} (test)', date '1994-05-01', now() - interval '${10 - i} days', now(), 'America/New_York', true, false)
      on conflict (id) do update set display_name = excluded.display_name, birthdate = excluded.birthdate, terms_accepted_at = excluded.terms_accepted_at,
        timezone = excluded.timezone, photo_verified = excluded.photo_verified, profile_hidden = excluded.profile_hidden`);
  });
  for (const [p, o, n] of [[P, O, 'A'], [P2, O2, 'B']]) {
    sql.push(`insert into brand_partners (id, name, active, latitude, longitude, address, category, subcategory, categories, max_group_size)
      values ('${p}', 'Media API Cafe ${n}', true, 40.0, -75.0, '1 Test St', 'food_drink', 'Coffee', '{}', 40)`);
    sql.push(`update profiles set managed_partner_id = '${p}' where id = '${o}'`);
  }
  await db.query('begin');
  await db.query(`select set_config('app.trusted_update', 'on', true)`);
  for (const q of sql) await db.query(q);
  await db.query('commit');
  if (STAGING) {
    tokens = { anon: keys.anon, service: keys.service };
    for (const [k, u] of [['O', O], ['C', C], ['S', S], ['O2', O2]]) {
      const [email, password] = stagingPasswords[u];
      const res = await fetch(`${staging.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: keys.anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
      const d = await res.json();
      if (!d.access_token) throw new Error(`sign-in of test account ${k} failed: HTTP ${res.status}`);
      tokens[k] = d.access_token;
    }
  }
}

async function cleanup() {
  for (const [bucket, name] of uploaded) {
    await call('service', 'DELETE', `/object/${bucket}`, { json: { prefixes: [name] } }).catch(() => {});
  }
  const ids = `('${[O, C, S, O2].join("','")}')`;
  await db.query('begin');
  await db.query(`select set_config('app.trusted_update', 'on', true)`);
  await db.query(`delete from business_request_offers where partner_id in ('${P}', '${P2}')`);
  await db.query(`delete from business_requests where requester_id in ${ids}`);
  await db.query(`delete from business_experiences where partner_id in ('${P}', '${P2}')`);
  await db.query(`update profiles set managed_partner_id = null where id in ${ids}`);
  await db.query(`delete from brand_partners where id in ('${P}', '${P2}')`);
  await db.query(`delete from profiles where id in ${ids}`);
  if (!STAGING) await db.query(`delete from auth.users where id in ${ids}`);
  await db.query('commit');
  if (STAGING) for (const u of [O, C, S, O2]) await authAdmin('DELETE', `/admin/users/${u}`).catch((e) => console.log(`cleanup: ${e.message}`));
  const left = (await db.query(`select
      (select count(*) from auth.users where id in ${ids}) + (select count(*) from brand_partners where id in ('${P}', '${P2}'))
      + (select count(*) from storage.objects where name like '${P}/%' or name like '${P2}/%' or name like '${S}/%' or name like '${C}/%') n`)).rows[0].n;
  return Number(left);
}

(async () => {
  db = STAGING ? new StagingDb() : new Client({ connectionString: dbUrl });
  await db.connect();
  const has0441 = (await db.query(`select exists (select 1 from storage.buckets where id = 'business-logo-uploads') x`)).rows[0].x;
  const has0442 = (await db.query(`select not exists (select 1 from pg_policies where schemaname = 'storage'
    and policyname = 'Business owners can upload their own logo') x`)).rows[0].x;
  console.log(`${STAGING ? 'STAGING (hosted) ' : ''}database: 20270441 ${has0441 ? 'present' : 'ABSENT'}, 20270442 ${has0442 ? 'present' : 'absent'}`);
  try {
    await seed();

    console.log('offer media (business-offer-media):');
    const sent = `${P}/offer-sent.jpg`; const draft = `${P}/offer-draft.jpg`;
    for (const n of [sent, draft]) {
      const r = await upload('O', 'business-offer-media', n);
      check(r.ok, `the business uploads ${n.split('/')[1]} into its own folder`, r);
      if (r.ok) uploaded.push(['business-offer-media', n]);
    }
    const foreign = await upload('O2', 'business-offer-media', `${P}/planted.jpg`);
    check(!foreign.ok, "another business can't upload into this business's folder", foreign.status);
    if (foreign.ok) uploaded.push(['business-offer-media', `${P}/planted.jpg`]);
    const { rows: [req] } = await db.query(`insert into business_requests (requester_id, raw_text, latitude, longitude, expires_at, party_size, category, date)
      values ($1, 'coffee', 40.0, -75.0, now() + interval '1 day', 2, 'Coffee', current_date + 1) returning id`, [C]);
    await db.query(`insert into business_request_offers (request_id, partner_id, status, offer_type, offer_description, media_path)
      values ($1, $2, 'offered', 'standard', 'We can do this.', $3)`, [req.id, P, sent]);
    check((await readRoutes('O', 'business-offer-media', sent)).length > 0, 'the business reads its own sent file');
    check((await readRoutes('O', 'business-offer-media', draft)).length > 0, 'the business reads its own unpublished file');
    const cust = await readRoutes('C', 'business-offer-media', sent);
    check(cust.includes('sign') && cust.includes('signed-link'), 'the customer whose reply uses the file can sign and open it', cust);
    check((await readRoutes('C', 'business-offer-media', draft)).length === 0, 'the customer can read no unpublished file, by any route');
    check((await readRoutes('S', 'business-offer-media', sent)).length === 0, 'a stranger can read the sent file by no route');
    check((await readRoutes('anon', 'business-offer-media', sent)).length === 0, 'signed out reads the sent file by no route');
    check(!(await publicGet('business-offer-media', sent)), 'no public address serves it');

    console.log('logos (business-logo-uploads private, business-logos public):');
    const pending = `${P}/logo-1.png`;
    const up = await upload('O', 'business-logo-uploads', pending, JPEG, 'image/png');
    check(up.ok, 'the business uploads a logo for screening into the private bucket', up);
    if (up.ok) uploaded.push(['business-logo-uploads', pending]);
    const into2 = await upload('O', 'business-logo-uploads', `${P2}/logo-x.png`, JPEG, 'image/png');
    check(!into2.ok, "it can't upload into another business's folder", into2.status);
    if (into2.ok) uploaded.push(['business-logo-uploads', `${P2}/logo-x.png`]);
    const overwrite = await call('O', 'PUT', `/object/business-logo-uploads/${pending}`, { body: JPEG, type: 'image/png' });
    check(!overwrite.ok, 'a pending logo is write-once (the screened bytes can\'t change)', overwrite.status);
    check((await readRoutes('O', 'business-logo-uploads', pending)).length > 0, 'the business sees its own pending logo');
    check((await readRoutes('S', 'business-logo-uploads', pending)).length === 0, 'a stranger reads the pending logo by no route');
    check((await readRoutes('O2', 'business-logo-uploads', pending)).length === 0, 'another business reads it by no route');
    check((await readRoutes('anon', 'business-logo-uploads', pending)).length === 0, 'signed out reads it by no route');
    check(!(await publicGet('business-logo-uploads', pending)), 'no public address serves a pending logo');
    const direct = await upload('O', 'business-logos', `${P}/direct.png`, JPEG, 'image/png');
    if (direct.ok) uploaded.push(['business-logos', `${P}/direct.png`]);
    if (has0442) check(!direct.ok, 'the public logo bucket takes no client write (20270442)', direct.status);
    if (has0442) {
      // the refusal is a storage policy, so no build or header gets around it: an old build's user agent, a forged newer build,
      // an upsert, or moving / copying the pending (unscreened) logo into the public bucket
      const asOld = await call('O', 'POST', `/object/business-logos/${P}/old.png`, { body: JPEG, type: 'image/png', extra: { 'User-Agent': 'Nearby/87 CFNetwork/3826 Darwin/25.0.0' } });
      const asForged = await call('O', 'POST', `/object/business-logos/${P}/forged.png`, { body: JPEG, type: 'image/png', extra: { 'x-nearby-build': '999', 'x-nearby-platform': 'ios' } });
      const asUpsert = await call('O', 'PUT', `/object/business-logos/${P}/upsert.png`, { body: JPEG, type: 'image/png', extra: { 'x-upsert': 'true' } });
      const moved = await call('O', 'POST', '/object/move', { json: { bucketId: 'business-logo-uploads', sourceKey: pending, destinationBucket: 'business-logos', destinationKey: `${P}/moved.png` } });
      const copied = await call('O', 'POST', '/object/copy', { json: { bucketId: 'business-logo-uploads', sourceKey: pending, destinationBucket: 'business-logos', destinationKey: `${P}/copied.png` } });
      for (const [r, n] of [[asOld, 'old'], [asForged, 'forged'], [asUpsert, 'upsert'], [moved, 'moved'], [copied, 'copied']]) if (r.ok) uploaded.push(['business-logos', `${P}/${n}.png`]);
      check(!asOld.ok && !asForged.ok && !asUpsert.ok, 'no build header or upsert writes the public logo bucket (old build UA, forged build 999, x-upsert)', `${asOld.status}/${asForged.status}/${asUpsert.status}`);
      check(!moved.ok && !copied.ok, 'a pending logo can\'t be moved or copied into the public bucket by its owner', `${moved.status}/${copied.status}`);
      check(!(await publicGet('business-logos', `${P}/moved.png`)) && !(await publicGet('business-logos', `${P}/copied.png`)), 'nothing reached a public address that way');
    }
    else check(direct.ok, 'builds <= 88 can still upload straight to the public bucket (until 20270442; the server moves it private before screening)', direct.status);
    const served = await upload('service', 'business-logos', `${P}/approved.png`, JPEG, 'image/png');
    if (served.ok) uploaded.push(['business-logos', `${P}/approved.png`]);
    check(served.ok && (await publicGet('business-logos', `${P}/approved.png`)), 'the server publishes an approved logo and its public address serves it', served.status);

    console.log('voice intros (profile-audio):');
    const clip = `${S}/voice-intro-1.m4a`;
    const a = await upload('S', 'profile-audio', clip, M4A, 'audio/m4a');
    check(a.ok, 'a person uploads their voice intro', a);
    if (a.ok) uploaded.push(['profile-audio', clip]);
    check((await readRoutes('S', 'profile-audio', clip)).length > 0, 'its owner hears it');
    check((await readRoutes('C', 'profile-audio', clip)).length === 0, 'another signed-in person (owner photo-verified) reads it by no route');
    check((await readRoutes('anon', 'profile-audio', clip)).length === 0, 'signed out reads it by no route');

    console.log('bucket limits:');
    for (const [bucket, folder, ok, limit] of [
      ['profile-photos', C, [JPEG, 'image/jpeg', 'jpg'], 10485760],
      ['chat-media', C, [JPEG, 'image/jpeg', 'jpg'], 52428800],
      ['business-offer-media', P, [JPEG, 'image/jpeg', 'jpg'], 52428800],
      ['profile-audio', C, [M4A, 'audio/m4a', 'm4a'], 10485760],
    ]) {
      const who = bucket === 'business-offer-media' ? 'O' : 'C';
      const good = await upload(who, bucket, `${folder}/ok-${Date.now()}.${ok[2]}`, ok[0], ok[1]);
      check(good.ok, `${bucket} still takes what the app uploads (${ok[1]})`, good);
      if (good.ok) uploaded.push([bucket, good.data?.Key ? good.data.Key.split('/').slice(1).join('/') : `${folder}/ok.${ok[2]}`]);
      for (const [body, type, ext] of [[HTML, 'text/html', 'html'], [SVG, 'image/svg+xml', 'svg']]) {
        const bad = await upload(who, bucket, `${folder}/bad-${Date.now()}.${ext}`, body, type);
        check(!bad.ok, `${bucket} refuses ${type}`, bad.status);
        if (bad.ok) uploaded.push([bucket, bad.data?.Key?.split('/').slice(1).join('/')]);
      }
      const big = await upload(who, bucket, `${folder}/big-${Date.now()}.${ok[2]}`, Buffer.alloc(limit + 1024, 1), ok[1]);
      check(!big.ok, `${bucket} refuses a file over its ${limit / 1048576} MB limit`, big.status);
      if (big.ok) uploaded.push([bucket, big.data?.Key?.split('/').slice(1).join('/')]);
    }
  } catch (e) {
    failures += 1;
    console.log(`  ✗ FAIL: ${e.message}`);
  } finally {
    const left = await cleanup().catch((e) => { console.log(`cleanup error: ${e.message}`); return -1; });
    check(left === 0, 'cleanup: no test account, business or file left behind', left);
    await db.end();
  }
  console.log(`${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})();
