#!/usr/bin/env node
// Account deletion completeness (owner 2026-12-06: mandatory pre-launch) through the REAL hosted API, STAGING ONLY.
//   SUPABASE_ACCESS_TOKEN=$(cat .claude/staging-access-token) node scripts/replay/account-deletion-completeness-api.js
// One person D (deleted) and one F (D's match, stays). D gets a file in every bucket a person writes to (profile photo + extra,
// chat photo + voice note, voice intro, story, memory photo, hosted gathering cover, ID selfie + document) and rows in the
// places the owner listed (messages, match, hosted gathering, location: presence, friend-nearby fix, live share, sighting;
// typed ask; activity signal; push token; queued notification). Signed links are made for every file BEFORE deletion.
// Then D deletes the account through the real delete-account function; the story-file worker is run twice (it is the hourly
// job's function); and EVERY table in public, private, auth and storage is scanned for D's id or D's file names.
// Prints what survives with its table, so each can be classified (deleted / anonymised / deliberate record / defect).
// Labelled test accounts, fictional 561-555-01xx phones, random passwords; F and every test row/file removed after.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stagingRef } = require('../lib/stagingTarget');

const cfgFile = [path.join(__dirname, '../../.claude/staging.json'), '/workspaces/Nearby/.claude/staging.json'].find((f) => fs.existsSync(f));
const { ref } = stagingRef({ file: cfgFile });
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
if (!cfg.url.includes(ref)) { console.error('staging.json url does not match the staging ref'); process.exit(2); }
const keys = { anon: cfg.publishableKey, service: cfg.secretKey };
const runSql = (q) => require('../live-verify/lib/db').runSqlOnRef(ref, q);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passes = 0; let failures = 0;
const check = (ok, msg, detail) => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}${!ok && detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
};
async function authAdmin(method, p, body) {
  const res = await fetch(`${cfg.url}/auth/v1${p}`, { method, headers: { apikey: keys.service, Authorization: `Bearer ${keys.service}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) throw new Error(`auth admin ${method}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 160)}`);
  return data;
}
const svc = { apikey: keys.service, Authorization: `Bearer ${keys.service}` };
// smallest valid JPEG (1x1) / a few bytes for audio
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
async function upload(bucket, name, type = 'image/jpeg') {
  const res = await fetch(`${cfg.url}/storage/v1/object/${bucket}/${name}`, { method: 'POST', headers: { ...svc, 'content-type': type, 'x-upsert': 'true' }, body: type.startsWith('audio') ? Buffer.from('nearby-test-audio') : JPEG });
  if (!res.ok) throw new Error(`upload ${bucket}/${name}: ${res.status} ${(await res.text()).slice(0, 160)}`);
}
async function sign(bucket, name) {
  const res = await fetch(`${cfg.url}/storage/v1/object/sign/${bucket}/${name}`, { method: 'POST', headers: { ...svc, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }) });
  const d = await res.json();
  if (!res.ok || !d.signedURL) throw new Error(`sign ${bucket}/${name}: ${res.status}`);
  return `${cfg.url}/storage/v1${d.signedURL}`;
}

const U = {}; const tok = {};
const FILES = []; const SIGNED = {};
let GID = null; let GPAST = null;

async function seed() {
  const taken = new Set((await runSql(`select phone from auth.users where phone like '1561555%'`)).map((r) => r.phone));
  const free = []; for (let n = 150; n < 199 && free.length < 2; n += 1) { const ph = `15615550${n}`; if (!taken.has(ph)) free.push(ph); }
  if (free.length < 2) throw new Error('no free fictional test numbers');
  const creds = {};
  for (const [k, i] of [['D', 0], ['F', 1]]) {
    const password = crypto.randomBytes(24).toString('base64url');
    const email = `deletion-test-${k.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`;
    const u = await authAdmin('POST', '/admin/users', { email, password, email_confirm: true, phone: free[i], phone_confirm: true, user_metadata: { purpose: 'deletion-completeness-test' } });
    U[k] = u.id; creds[k] = [email, password];
  }
  const D = U.D; const F = U.F; const t = Date.now();
  GID = crypto.randomUUID(); GPAST = crypto.randomUUID();
  const f = (bucket, name, type) => { FILES.push({ bucket, name, type }); return name; };
  const photo = f('profile-photos', `${D}/main-${t}.jpg`);
  f('profile-photos', `${D}/extra-${t}.jpg`);
  const chatPhoto = f('chat-media', `${D}/${t}.jpg`);
  const voiceNote = f('chat-media', `${D}/voice-${t}.m4a`, 'audio/m4a');
  f('profile-audio', `${D}/voice-intro-${t}.m4a`, 'audio/m4a');
  const story = f('stories', `${D}/${t}.jpg`);
  const memory = f('stories', `${D}/${t + 1}.jpg`);
  const cover = f('gathering-photos', `${GID}/cover-${t}.jpg`);
  const selfie = f('id-verification', `${D}/selfie-${t}.jpg`);
  const idDoc = f('id-verification', `${D}/id-${t}.jpg`);
  for (const x of FILES) await upload(x.bucket, x.name, x.type);
  for (const x of FILES) SIGNED[`${x.bucket}/${x.name}`] = await sign(x.bucket, x.name);

  const sql = [`select set_config('app.trusted_update', 'on', true)`];
  for (const [k, u] of Object.entries(U)) {
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden, photo_url)
      values ('${u}', 'Deletion ${k} (test)', date '1994-05-01', now() - interval '20 days', now(), 'America/New_York', true, false, ${k === 'D' ? `'${photo}'` : 'null'})
      on conflict (id) do update set display_name = excluded.display_name, photo_url = excluded.photo_url, terms_accepted_at = excluded.terms_accepted_at`);
  }
  await runSql(`begin; ${sql.join(';\n')}; commit;`);
  const steps = [
    ['match + messages', `with m as (insert into matches (user_a, user_b) values ('${D}', '${F}') returning id)
      insert into messages (match_id, sender_id, body, media_url, media_type) select id, '${D}', 'deletion test message from D', '${chatPhoto}', 'image' from m`],
    ['voice note', `insert into messages (match_id, sender_id, body, audio_url) select id, '${D}', '', '${voiceNote}' from matches where user_a = '${D}'`],
    ['message from F', `insert into messages (match_id, sender_id, body) select id, '${F}', 'deletion test reply from F' from matches where user_a = '${D}'`],
    // stories are paused on staging (as on production after 0390): switched on and back off inside this one transaction
    ['story', `update private.story_media_settings set friends_stories_enabled = true;
      insert into stories (user_id, media_path, expires_at) values ('${D}', '${story}', now() + interval '20 hours');
      update private.story_media_settings set friends_stories_enabled = false`],
    ['hosted gathering + cover', `insert into gatherings (id, host_id, title, scheduled_at, cover_photo_path, is_public, visibility, area)
      values ('${GID}', '${D}', 'Deletion test gathering', now() + interval '3 days', '${cover}', true, 'everyone', 'test')`],
    ['past gathering for a memory', `insert into gatherings (id, host_id, title, scheduled_at, is_public, visibility, area)
      values ('${GPAST}', '${F}', 'Deletion test past gathering', now() - interval '2 days', true, 'everyone', 'test')`],
    ['attendance', `insert into gathering_interest (gathering_id, user_id, status) values ('${GPAST}', '${D}', 'approved')`],
    ['memory photo', `insert into stories (user_id, media_path, gathering_id, expires_at) values ('${D}', '${memory}', '${GPAST}', now() + interval '300 days')`],
    ['ID submission', `update private.id_document_settings set uploads_enabled = true;
      insert into id_verification_submissions (user_id, selfie_path, id_photo_path) values ('${D}', '${selfie}', '${idDoc}');
      update private.id_document_settings set uploads_enabled = false`],
    ['presence', `insert into presence_reports (user_id, area) values ('${D}', 'test-area')`],
    ['friend-nearby fix', `insert into friend_nearby_fixes (user_id, lat, lng) values ('${D}', 26.6, -80.05)`],
    ['live share', `insert into live_tracking_sessions (user_id, expires_at, current_lat, current_lng) values ('${D}', now() + interval '2 hours', 26.6, -80.05)`],
    ['sighting', `insert into sightings (user_a, user_b, approx_area, expires_at) values ('${D}', '${F}', 'test', now() + interval '1 day')`],
    ['typed ask', `insert into intent_submissions (user_id, raw_text, raw_text_expires_at) values ('${D}', 'deletion test typed ask', now() + interval '180 days')`],
    ['activity signal', `insert into behavior_events (user_id, event_type, entity_type, entity_id, category) values ('${D}', 'open', 'gathering', '${GPAST}', 'Coffee')`],
    ['push token', `insert into private.push_tokens (user_id, expo_push_token) values ('${D}', 'ExponentPushToken[deletion-test-${t}]')`],
    ['queued notification', `insert into push_outbox (recipient_id, title, body, status) values ('${D}', 'Deletion test', 'deletion test push body', 'pending')`],
  ];
  for (const [label, q] of steps) {
    try { await runSql(`begin; select set_config('app.trusted_update', 'on', true); ${q}; commit;`); console.log(`  seeded: ${label}`); } catch (e) { console.log(`  (could not seed ${label}: ${e.message.slice(0, 200)})`); }
  }
  for (const [k, [email, password]] of Object.entries(creds)) {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: keys.anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await res.json();
    if (!d.access_token) throw new Error(`sign-in of ${k} failed: HTTP ${res.status}`);
    tok[k] = d.access_token;
  }
}

// every row in public/private/auth/storage tables whose text contains one of the needles
async function scan(needles) {
  const arr = `array[${needles.map((n) => `'%${n}%'`).join(',')}]`;
  return runSql(`
    do $$ declare r record; n bigint; begin
      create temp table if not exists _scan (tbl text, n bigint) on commit preserve rows; truncate _scan;
      for r in select table_schema s, table_name t from information_schema.tables
               where table_type = 'BASE TABLE' and table_schema in ('public', 'private', 'auth', 'storage') loop
        execute format('select count(*) from %I.%I t where t::text like any ($1)', r.s, r.t) into n using ${arr};
        if n > 0 then insert into _scan values (r.s || '.' || r.t, n); end if;
      end loop; end $$;
    select tbl, n from _scan order by tbl;`);
}

async function cleanup() {
  const ids = Object.values(U); if (!ids.length) return 0;
  const list = `('${ids.join("','")}')`;
  for (const x of FILES) await fetch(`${cfg.url}/storage/v1/object/${x.bucket}/${x.name}`, { method: 'DELETE', headers: svc }).catch(() => null);
  try {
    await runSql(`begin; select set_config('app.trusted_update', 'on', true);
      delete from messages where sender_id in ${list}; delete from matches where user_a in ${list} or user_b in ${list};
      delete from stories where user_id in ${list}; delete from gathering_interest where user_id in ${list};
      delete from gatherings where id in ('${GID}', '${GPAST}') or host_id in ${list};
      delete from sightings where user_a in ${list} or user_b in ${list};
      delete from push_outbox where recipient_id in ${list};
      delete from profiles where id in ${list}; commit;`);
  } catch (e) { console.log(`cleanup rows: ${e.message}`); }
  for (const u of ids) await authAdmin('DELETE', `/admin/users/${u}`).catch(() => null);
  return Number((await runSql(`select (select count(*) from auth.users where id in ${list}) + (select count(*) from profiles where id in ${list})
    + (select count(*) from storage.objects where name like '${U.D}/%' or name like '${GID}/%' or name like '${U.F}/%') n`))[0].n);
}

(async () => {
  let leftover = -1;
  try {
    await seed();
    const before = await scan([U.D]);
    console.log(`Before deletion: D appears in ${before.length} tables`);
    for (const x of FILES) {
      const r = await fetch(SIGNED[`${x.bucket}/${x.name}`]);
      check(r.ok, `baseline: signed link works for ${x.bucket}`, r.status);
    }

    console.log('D deletes the account (real delete-account)');
    const del = await fetch(`${cfg.url}/functions/v1/delete-account`, { method: 'POST', headers: { apikey: keys.anon, Authorization: `Bearer ${tok.D}`, 'content-type': 'application/json' }, body: '{}' });
    const delBody = await del.json().catch(() => ({}));
    check(del.ok, 'delete-account succeeds', { status: del.status, delBody });
    // the hourly workers: story files (delete_expired_stories) and ID documents (run_id_document_retention)
    for (let i = 0; i < 3; i += 1) { await runSql('select delete_expired_stories(); select private.run_id_document_retention();'); await sleep(15e3); }

    console.log('Files');
    const left = await runSql(`select bucket_id, name from storage.objects where name in ('${FILES.map((x) => x.name).join("','")}')`);
    for (const x of FILES) {
      const still = left.some((o) => o.bucket_id === x.bucket && o.name === x.name);
      check(!still, `${x.bucket}: ${x.name.split('/').slice(1).join('/')} removed from Storage`);
    }
    // a link signed before deletion: the CDN may serve a copy it fetched earlier until its purge reaches the edge
    const t0 = Date.now(); const served = {};
    for (;;) {
      for (const x of FILES) served[`${x.bucket}/${x.name}`] = (await fetch(SIGNED[`${x.bucket}/${x.name}`], { headers: { 'cache-control': 'no-cache' } })).status;
      const live = Object.entries(served).filter(([, st]) => st === 200);
      if (!live.length || Date.now() - t0 > 4 * 60e3) {
        console.log(`  links checked for ${Math.round((Date.now() - t0) / 1000)} s; still served: ${JSON.stringify(live.map(([k]) => k.split('/')[0]))}`);
        break;
      }
      await sleep(20e3);
    }
    for (const x of FILES) check(served[`${x.bucket}/${x.name}`] !== 200, `${x.bucket}: a link signed before deletion no longer serves it`, served[`${x.bucket}/${x.name}`]);
    const queued = await runSql(`select 'account_file_cleanup' q, count(*) n from private.account_file_cleanup where object_name like '${U.D}/%' or object_name like '${GID}/%'
      union all select 'story_file_cleanup', count(*) from private.story_file_cleanup where media_path like '${U.D}/%'`);
    console.log(`  still queued: ${JSON.stringify(queued)}`);

    console.log('Rows: every table scanned for D\'s id and file names');
    const after = await scan([U.D, ...FILES.map((x) => x.name)]);
    for (const r of after) console.log(`  SURVIVES ${r.tbl}: ${r.n}`);
    const de = await runSql(`select type, object_kind, source, (actor_id = '${U.D}') as actor, created_at, left(payload::text, 200) payload from domain_events where t::text like '%${U.D}%' or actor_id = '${U.D}'`.replace('where t::text', 'd where d::text'));
    console.log(`  domain_events: ${JSON.stringify(de)}`);
    const po = await runSql(`select status, data->>'type' type, left(title, 60) title, left(body, 60) body, created_at from push_outbox where recipient_id = '${U.D}'`);
    console.log(`  push_outbox: ${JSON.stringify(po)}`);
    check(!after.some((r) => r.tbl === 'public.profiles' || r.tbl === 'auth.users'), 'profile + sign-in account gone');
    check(po.length === 0, 'no notification addressed to D remains (20270454)', po);
    check(de.length === 0, 'the event log no longer names D (20270454)', de);
    // allowed: other people's own notification log mentioning D (purged after 7 days), nothing else
    const unexpected = after.filter((r) => r.tbl !== 'public.push_outbox');
    check(unexpected.length === 0, 'nothing else anywhere names D or D\'s files', unexpected);
    fs.writeFileSync(process.env.DELETION_SCAN_OUT || '/dev/null', JSON.stringify({ before, after, queued }, null, 2));
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: run stopped: ${e.message}`);
  } finally {
    leftover = await cleanup();
  }
  console.log(`\n${passes} passed, ${failures} failed; leftover test accounts/files: ${leftover}`);
  process.exit(failures || leftover ? 1 : 0);
})();
