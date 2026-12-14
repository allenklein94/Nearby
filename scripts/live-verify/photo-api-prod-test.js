#!/usr/bin/env node
// Controlled PRODUCTION photo test through the real API (owner authorized 2026-11-29; dedicated test account ONLY).
// WRITES to production: creates the test account's profile row, uploads 3 benign generated JPEGs (gradients, no faces) to
// its own folder, one profile_photos row per extra, and calls moderate-photo + swap_main_photo exactly as build 87 does.
// Then deletes ONLY what it created (recorded ids/paths) and verifies the final state equals the initial state.
// Refuses unless NEARBY_PHOTO_TEST_APPROVED=1, the account starts with no profile, no files, no extras, no reports.
// Other-viewer checks run as a SIMULATED signed-in viewer inside rolled-back SQL transactions (read-only).
// Credentials: .claude/live-test-account.json (gitignored) + the production WINDOW token (.claude/prod-window-token, scripts/lib/supabaseTokens.js: it writes test rows); never printed.
// usage: NEARBY_PHOTO_TEST_APPROVED=1 node scripts/live-verify/photo-api-prod-test.js <dir with a.jpg b.jpg c.jpg>
const fs = require('fs');
const path = require('path');

const REF = 'enmosvippabmuqslzrox';
const URL_ = `https://${REF}.supabase.co`;
const KEY = 'sb_publishable_NU_9KSD7wft-FDSHclDHuw_6vsUDrZW'; // the app's own publishable key
const root = path.join(__dirname, '..', '..');
const MGMT = require('../lib/supabaseTokens').readToken('prod-write');
const ACCT = require(path.join(root, '.claude/live-test-account.json'));
const IMG = process.argv[2];

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
}

// API errors are never empty results: any non-2xx or an error body throws.
async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${MGMT}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`SQL HTTP ${r.status}: ${text.slice(0, 300)}`);
  const j = JSON.parse(text);
  if (!Array.isArray(j)) throw new Error(`SQL unexpected body: ${text.slice(0, 300)}`);
  return j;
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

// Rolled-back read as a simulated signed-in viewer.
async function asViewer(viewer, select) {
  return sql(`begin; set local role authenticated;
    select set_config('request.jwt.claims', json_build_object('sub', ${q(viewer)}, 'role', 'authenticated')::text, true);
    ${select}; rollback;`);
}

let token = null;
let uid = null;
const auth = () => ({ apikey: KEY, Authorization: `Bearer ${token}` });
async function rest(method, p, body, extra = {}) {
  const r = await fetch(`${URL_}/rest/v1/${p}`, {
    method, headers: { ...auth(), 'Content-Type': 'application/json', Prefer: 'return=representation', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, json };
}
async function upload(objPath, file) {
  const r = await fetch(`${URL_}/storage/v1/object/profile-photos/${objPath}`, {
    method: 'POST', headers: { ...auth(), 'Content-Type': 'image/jpeg', 'cache-control': '900' }, body: fs.readFileSync(file),
  });
  return { status: r.status, text: await r.text() };
}
async function moderate(body) {
  const r = await fetch(`${URL_}/functions/v1/moderate-photo`, {
    method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function signUrl(objPath, bearer = token) {
  const r = await fetch(`${URL_}/storage/v1/object/sign/profile-photos/${objPath}`, {
    method: 'POST', headers: { apikey: KEY, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 60 }),
  });
  return r.status;
}

async function state() {
  const [row] = await sql(`select
    (select count(*) from profiles where id=${q(uid)})::int prof,
    (select count(*) from storage.objects where bucket_id='profile-photos' and name like ${q(uid + '/%')})::int files,
    (select count(*) from profile_photos where user_id=${q(uid)})::int extras,
    (select count(*) from reports where reporter_id=${q(uid)} or reported_id=${q(uid)})::int reports,
    (select count(*) from profiles)::int all_profiles, (select count(*) from profile_photos)::int all_extras,
    (select count(*) from storage.objects where bucket_id='profile-photos')::int all_files,
    (select count(*) from reports)::int all_reports,
    (select count(*) from push_outbox)::int all_push`);
  return row;
}

async function main() {
  if (process.env.NEARBY_PHOTO_TEST_APPROVED !== '1') throw new Error('refused: set NEARBY_PHOTO_TEST_APPROVED=1 (owner authorization)');
  for (const f of ['a.jpg', 'b.jpg', 'c.jpg']) if (!fs.existsSync(path.join(IMG, f))) throw new Error(`missing ${f}`);

  const si = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ACCT.email, password: ACCT.password }),
  });
  const sj = await si.json();
  if (!si.ok || !sj.access_token) throw new Error(`sign-in failed: HTTP ${si.status}`);
  token = sj.access_token; uid = sj.user.id;

  const before = await state();
  console.log('initial', JSON.stringify(before));
  if (before.prof || before.files || before.extras || before.reports) throw new Error('refused: test account is not clean at start');
  const [{ viewer }] = await sql(`select id::text viewer from profiles where id <> ${q(uid)} and coalesce(profile_hidden,false)=false order by created_at limit 1`);

  const created = { files: [], extras: [] };
  try {
    // Own profile, the way build 87's sign-up writes it (saveMyNewProfile: plain insert).
    const ins = await rest('POST', 'profiles', { id: uid, display_name: 'Nearby API test (not a real person)', birthdate: '1990-01-01' }, { Prefer: 'return=minimal' });
    check('profile insert (own row, build 87 shape)', ins.status === 201, `HTTP ${ins.status}`);
    created.profile = ins.status === 201;
    if (!created.profile) throw new Error('profile insert failed: ' + JSON.stringify(ins.json));

    const mine = await rest('POST', 'rpc/get_my_profile', {});
    check('own-row: get_my_profile returns exactly the caller with private columns',
      mine.status === 200 && Array.isArray(mine.json) && mine.json.length === 1 && mine.json[0].id === uid && mine.json[0].birthdate === '1990-01-01',
      `HTTP ${mine.status}, rows ${Array.isArray(mine.json) ? mine.json.length : '?'}`);
    const directPriv = await rest('GET', `profiles?id=eq.${uid}&select=birthdate`);
    check('own-row: a direct select of a private column is refused (column grant)', directPriv.status >= 400, `HTTP ${directPriv.status}`);
    const otherPriv = await rest('GET', `profiles?id=eq.${viewer}&select=birthdate`);
    check('another profile\'s private column refused', otherPriv.status >= 400, `HTTP ${otherPriv.status}`);
    const forge = await rest('PATCH', `profiles?id=eq.${uid}`, { photo_verified: true });
    check('client cannot set its own photo_verified', forge.status >= 400 || (Array.isArray(forge.json) && forge.json.every((r) => r.photo_verified !== true)), `HTTP ${forge.status}`);

    // Main photo, exactly as uploadProfilePhoto: upload, set photo_url + photo_verified false, call moderate-photo.
    const mainPath = `${uid}/main-${Date.now()}.jpg`;
    const up = await upload(mainPath, path.join(IMG, 'a.jpg'));
    check('main photo upload to own folder', up.status === 200, `HTTP ${up.status}`);
    if (up.status === 200) created.files.push(mainPath);
    const setUrl = await rest('PATCH', `profiles?id=eq.${uid}`, { photo_url: mainPath, photo_verified: false }, { Prefer: 'return=minimal' });
    check('profile photo_url set (unverified)', setUrl.status === 204, `HTTP ${setUrl.status}`);

    const seeBefore = await asViewer(viewer, `select count(*)::int n from storage.objects where bucket_id='profile-photos' and name=${q(mainPath)}`);
    check('before screening: another signed-in account cannot read the main photo', seeBefore[0].n === 0, `visible ${seeBefore[0].n}`);
    check('before screening: signed-out link refused', (await signUrl(mainPath, null)) >= 400);
    check('before screening: owner can sign own photo', (await signUrl(mainPath)) === 200);

    const m1 = await moderate(null);
    check('moderate-photo (main) answers ok + verified', m1.status === 200 && m1.json?.ok && m1.json?.verified === true, `HTTP ${m1.status} ${JSON.stringify(m1.json)}`);
    const [p1] = await sql(`select p.photo_verified, p.photo_object_id = o.id bound from profiles p left join storage.objects o on o.bucket_id='profile-photos' and o.name=p.photo_url where p.id=${q(uid)}`);
    check('main photo: verified and bound to the exact storage object', p1.photo_verified === true && p1.bound === true, JSON.stringify(p1));
    const seeAfter = await asViewer(viewer, `select count(*)::int n from storage.objects where bucket_id='profile-photos' and name=${q(mainPath)}`);
    check('after screening: another signed-in account can read the main photo', seeAfter[0].n === 1, `visible ${seeAfter[0].n}`);
    check('after screening: signed-out link still refused', (await signUrl(mainPath, null)) >= 400);

    // Two extras: b screened, c left unscreened.
    const extra = async (file, screen) => {
      const p = `${uid}/extra-${Date.now()}-${file[0]}.jpg`;
      const u = await upload(p, path.join(IMG, file));
      if (u.status === 200) created.files.push(p);
      const row = await rest('POST', 'profile_photos', { user_id: uid, photo_url: p, position: created.extras.length + 1, photo_verified: false });
      const id = Array.isArray(row.json) ? row.json[0]?.id : null;
      if (id) created.extras.push(id);
      check(`extra ${file}: upload + row`, u.status === 200 && row.status === 201 && id, `upload ${u.status}, row ${row.status}`);
      if (screen) {
        const m = await moderate({ extraPhotoId: id });
        check(`extra ${file}: moderate-photo ok + verified`, m.status === 200 && m.json?.verified === true, `HTTP ${m.status} ${JSON.stringify(m.json)}`);
      }
      return { id, p };
    };
    const xb = await extra('b.jpg', true);
    const xc = await extra('c.jpg', false);
    const ex = await sql(`select x.id::text, x.photo_verified, x.screened_object_id = o.id bound from profile_photos x left join storage.objects o on o.bucket_id='profile-photos' and o.name=x.photo_url where x.user_id=${q(uid)} order by x.position`);
    const eb = ex.find((r) => r.id === xb.id); const ec = ex.find((r) => r.id === xc.id);
    check('extra b: own result = verified + bound', eb?.photo_verified === true && eb?.bound === true, JSON.stringify(eb));
    check('extra c: own result = unverified (never screened)', ec?.photo_verified === false && !ec?.bound, JSON.stringify(ec));
    const forgeX = await rest('PATCH', `profile_photos?id=eq.${xc.id}`, { photo_verified: true });
    const [fx] = await sql(`select photo_verified from profile_photos where id=${q(xc.id)}`);
    check('client cannot mark its unscreened extra verified', fx.photo_verified === false, `HTTP ${forgeX.status}`);
    const vis = await asViewer(viewer, `select name from storage.objects where bucket_id='profile-photos' and name in (${q(xb.p)}, ${q(xc.p)})`);
    check('viewer sees the screened extra and not the unscreened one', vis.length === 1 && vis[0].name === xb.p, JSON.stringify(vis.map((v) => v.name.slice(-8))));

    // Set as Main Photo (build 87: swap_main_photo).
    const s1 = await rest('POST', 'rpc/swap_main_photo', { extra_photo_id_param: xb.id });
    const [m2] = await sql(`select p.photo_url, p.photo_verified, p.photo_object_id = o.id bound from profiles p left join storage.objects o on o.bucket_id='profile-photos' and o.name=p.photo_url where p.id=${q(uid)}`);
    const [x2] = await sql(`select x.photo_url, x.photo_verified, x.screened_object_id = o.id bound from profile_photos x left join storage.objects o on o.bucket_id='profile-photos' and o.name=x.photo_url where x.id=${q(xb.id)}`);
    check('Set as Main (screened extra): main = that photo, verified + bound', s1.status < 300 && m2.photo_url === xb.p && m2.photo_verified === true && m2.bound === true, `HTTP ${s1.status} ${JSON.stringify(m2)}`);
    check('Set as Main: the old main moved to the extra slot with its own result', x2.photo_url === mainPath && x2.photo_verified === true && x2.bound === true, JSON.stringify(x2));
    const s2 = await rest('POST', 'rpc/swap_main_photo', { extra_photo_id_param: xc.id });
    const [m3] = await sql(`select photo_url, photo_verified from profiles where id=${q(uid)}`);
    check('Set as Main (unscreened extra): main stays unverified, never inherits a verdict', s2.status < 300 && m3.photo_url === xc.p && m3.photo_verified === false, `HTTP ${s2.status} ${JSON.stringify(m3)}`);
    const vis2 = await asViewer(viewer, `select count(*)::int n from storage.objects where bucket_id='profile-photos' and name=${q(xc.p)}`);
    check('unscreened photo still hidden from others after becoming main', vis2[0].n === 0, `visible ${vis2[0].n}`);
    const [r0] = await sql(`select count(*)::int n from reports where reporter_id=${q(uid)} or reported_id=${q(uid)}`);
    check('no automated moderation report for benign images', r0.n === 0, `reports ${r0.n}`);
  } finally {
    // Cleanup: only what this run created.
    if (created.files.length) {
      const r = await fetch(`${URL_}/storage/v1/object/profile-photos`, {
        method: 'DELETE', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: created.files }),
      });
      console.log('cleanup: storage remove HTTP', r.status);
    }
    if (created.extras.length) await sql(`delete from profile_photos where user_id=${q(uid)} and id in (${created.extras.map(q).join(',')})`);
    if (created.profile) await sql(`delete from profiles where id=${q(uid)}`);
    const after = await state();
    console.log('final', JSON.stringify(after));
    check('cleanup: test account back to no profile, no files, no extras, no reports', !after.prof && !after.files && !after.extras && !after.reports, JSON.stringify(after));
    for (const k of ['all_profiles', 'all_extras', 'all_files', 'all_reports', 'all_push']) check(`cleanup: ${k} restored`, after[k] === before[k], `${before[k]} -> ${after[k]}`);
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exitCode = failed ? 1 : 0;
  }
}
main().catch((e) => { console.error('ERROR', e.message); process.exitCode = 2; });
