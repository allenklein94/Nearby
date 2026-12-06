#!/usr/bin/env node
// 20270451 (owner 2026-12-06, R1, mandatory pre-launch safety requirement) through the REAL hosted API, STAGING ONLY:
// a block ends the other person's place at the other's not-yet-ended gatherings, in both directions, whatever client
// sends the block.
//   SUPABASE_ACCESS_TOKEN=$(cat .claude/staging-access-token) node scripts/replay/block-ends-gatherings-api.js
// Four labelled test accounts (block-ends-test, verified fictional 561-555-01xx phones, random passwords) are created
// through the Auth admin API and deleted afterwards; their rows go by id. One staging job at a time (stagingLock inside
// runSqlOnRef). Production is refused in every form (scripts/lib/stagingTarget.js).
//   Phase 0 (no block): A reads gathering G1, its meet-up point and its chat, and can post in the chat (proves the reads work).
//   Phase 1 (host blocks with a DIRECT REST insert into blocks, i.e. a modified client): A's rows at G1 (upcoming) and GL
//     (under way, checked in) are gone; A can't read G1, its meet-up point or chat, post, check in, rejoin by RPC or by a
//     direct insert; X (unrelated attendee) is untouched; no push to A or H; H unblocks (direct DELETE): nothing comes back.
//   Phase 2 (attendee blocks host through the app's block_and_unmatch): B loses G3 and its meet-up point.
// Not covered: realtime delivery, the phone.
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

let passes = 0; let failures = 0;
const check = (ok, msg, detail) => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}${!ok && detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
};

async function authAdmin(method, p, body) {
  const res = await fetch(`${cfg.url}/auth/v1${p}`, { method, headers: { apikey: keys.service, Authorization: `Bearer ${keys.service}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`auth admin ${method}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 160)}`);
  return data;
}
const tokens = {};
async function rest(who, method, p, body, prefer) {
  const headers = { apikey: keys.anon, Authorization: `Bearer ${tokens[who]}`, 'content-type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${cfg.url}/rest/v1/${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text; try { data = JSON.parse(text); } catch { /* not json */ }
  return { ok: res.ok, status: res.status, data };
}
const count = async (who, p) => { const r = await rest(who, 'GET', p); if (!r.ok) throw new Error(`${who} GET ${p}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data.length; };
const pointCount = async (who, g) => {
  const r = await rest(who, 'POST', 'rpc/get_gathering_meetup_point', { gathering_id_param: g });
  if (!r.ok) return 0; // refused = no point
  return Array.isArray(r.data) ? r.data.length : (r.data == null ? 0 : 1);
};
const sqlCount = async (q) => Number((await runSql(q))[0].n);

const U = {}; const pw = {};
const G1 = crypto.randomUUID(); const GL = crypto.randomUUID(); const G3 = crypto.randomUUID();
const ids = () => Object.values(U);
const gs = () => `('${G1}', '${GL}', '${G3}')`;

async function seed() {
  const taken = new Set((await runSql(`select phone from auth.users where phone like '1561555%'`)).map((r) => r.phone));
  const free = []; for (let n = 150; n < 199 && free.length < 4; n += 1) { const ph = `15615550${n}`; if (!taken.has(ph)) free.push(ph); }
  if (free.length < 4) throw new Error('no free fictional test numbers');
  for (const [k, i] of [['H', 0], ['A', 1], ['X', 2], ['B', 3]]) {
    const password = crypto.randomBytes(24).toString('base64url');
    const email = `block-ends-test-${k.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`;
    const u = await authAdmin('POST', '/admin/users', { email, password, email_confirm: true, phone: free[i], phone_confirm: true, user_metadata: { purpose: 'block-ends-test' } });
    U[k] = u.id; pw[k] = [email, password];
  }
  const later = new Date(Date.now() + 2 * 86400e3).toISOString();
  const sql = [`select set_config('app.trusted_update', 'on', true)`];
  for (const [k, u] of Object.entries(U)) {
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden)
      values ('${u}', 'Block ends ${k} (test)', date '1994-05-01', now() - interval '20 days', now(), 'America/New_York', true, false)
      on conflict (id) do update set display_name = excluded.display_name, birthdate = excluded.birthdate, terms_accepted_at = excluded.terms_accepted_at,
        timezone = excluded.timezone, photo_verified = true, profile_hidden = false`);
  }
  for (const g of [G1, GL, G3]) {
    sql.push(`insert into gatherings (id, host_id, title, description, scheduled_at, duration_minutes, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
      values ('${g}', '${U.H}', 'Block ends gathering (test)', 'Test row, deleted after the run.', '${later}', 60, 26.59, -80.04, 'Coffee', 'Test area', 'everyone', true)`);
  }
  sql.push(`update gatherings set scheduled_at = now() - interval '10 minutes' where id = '${GL}'`); // under way
  sql.push(`insert into gathering_interest (gathering_id, user_id, status) values ('${G1}', '${U.A}', 'approved'), ('${G1}', '${U.X}', 'approved'),
    ('${GL}', '${U.A}', 'approved'), ('${G3}', '${U.B}', 'approved')`);
  sql.push(`update gathering_interest set checked_in_at = now() where gathering_id = '${GL}' and user_id = '${U.A}'`);
  sql.push(`insert into gathering_messages (gathering_id, sender_id, body) values ('${G1}', '${U.H}', 'Test chat line from H (block ends)')`);
  await runSql(`begin; ${sql.join(';\n')}; commit;`);
  for (const k of Object.keys(U)) {
    const [email, password] = pw[k];
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: keys.anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await res.json();
    if (!d.access_token) throw new Error(`sign-in of ${k} failed: HTTP ${res.status}`);
    tokens[k] = d.access_token;
  }
}

async function cleanup() {
  const list = `('${ids().join("','")}')`;
  try {
    await runSql(`begin; select set_config('app.trusted_update', 'on', true);
      delete from gathering_messages where gathering_id in ${gs()};
      delete from gathering_interest where gathering_id in ${gs()} or user_id in ${list};
      delete from private.block_attendance_removals where user_id in ${list} or host_id in ${list};
      delete from push_outbox where recipient_id in ${list};
      delete from gatherings where id in ${gs()};
      delete from matches where user_a in ${list} or user_b in ${list};
      delete from blocks where blocker_id in ${list} or blocked_id in ${list};
      delete from profiles where id in ${list}; commit;`);
  } catch (e) { console.log(`cleanup rows: ${e.message}`); }
  for (const u of ids()) await authAdmin('DELETE', `/admin/users/${u}`).catch((e) => console.log(`cleanup user: ${e.message}`));
  return sqlCount(`select (select count(*) from auth.users where id in ${list}) + (select count(*) from profiles where id in ${list})
    + (select count(*) from gatherings where id in ${gs()}) + (select count(*) from blocks where blocker_id in ${list} or blocked_id in ${list})
    + (select count(*) from private.block_attendance_removals where user_id in ${list}) n`);
}

async function aView() {
  return {
    gathering: await count('A', `gatherings?select=id&id=eq.${G1}`),
    point: await pointCount('A', G1),
    chat: await count('A', `gathering_messages?select=id&gathering_id=eq.${G1}`),
  };
}

(async () => {
  const has = await runSql(`select exists (select 1 from private.migration_ledger where version = '20270451') p451,
    exists (select 1 from pg_trigger where tgname = 'zz_block_ends_shared_gatherings') trig`);
  console.log(`STAGING ${ref}: 20270451 ledger ${has[0].p451 ? 'present' : 'ABSENT'}, trigger ${has[0].trig ? 'present' : 'ABSENT'}`);
  let leftover = -1;
  try {
    await seed();
    console.log('Phase 0: no block (each read must work, or a later "gone" proves nothing)');
    const v0 = await aView();
    check(v0.gathering === 1 && v0.point >= 1 && v0.chat >= 1, 'A reads the gathering, its meet-up point and its chat', v0);
    const send0 = await rest('A', 'POST', 'gathering_messages', { gathering_id: G1, sender_id: U.A, body: 'Test line from A (block ends)' }, 'return=minimal');
    check(send0.ok, 'A can post in the gathering chat', send0);

    console.log('Phase 1: host blocks A with a DIRECT REST insert (a modified client)');
    const t1 = (await runSql('select now() t'))[0].t;
    const b1 = await rest('H', 'POST', 'blocks', { blocker_id: U.H, blocked_id: U.A }, 'return=minimal');
    check(b1.ok, 'the direct insert into blocks is accepted', b1);
    check(await sqlCount(`select count(*) n from gathering_interest where user_id = '${U.A}' and gathering_id in ('${G1}', '${GL}')`) === 0,
      'A\'s places at the upcoming and the under-way gathering are gone');
    check(await sqlCount(`select count(*) n from gathering_interest where user_id = '${U.X}' and gathering_id = '${G1}' and status = 'approved'`) === 1,
      'the unrelated attendee keeps their place');
    const v1 = await aView();
    check(v1.gathering === 0, 'A can no longer read the gathering', v1);
    check(v1.point === 0, 'A can no longer get the meet-up point', v1);
    check(v1.chat === 0, 'A can no longer read the gathering chat', v1);
    const send1 = await rest('A', 'POST', 'gathering_messages', { gathering_id: G1, sender_id: U.A, body: 'Test line from A (block ends)' }, 'return=minimal');
    check(!send1.ok, 'A can no longer post in the chat', send1);
    const ci = await rest('A', 'POST', 'rpc/check_in_to_gathering', { gathering_id_param: GL });
    check(!ci.ok, 'A can no longer check in at the gathering under way', ci);
    const j = await rest('A', 'POST', 'rpc/join_gathering', { gathering_id_param: G1 });
    check(!j.ok, 'A can\'t rejoin through join_gathering', j);
    const di = await rest('A', 'POST', 'gathering_interest', { gathering_id: G1, user_id: U.A, status: 'approved' }, 'return=minimal');
    check(!di.ok, 'A can\'t write the attendance row back directly', di);
    const rec = await rest('H', 'GET', 'block_attendance_removals?select=id');
    check(!rec.ok, 'the removal record isn\'t reachable through the API', rec.status);
    check(await sqlCount(`select count(*) n from private.block_attendance_removals where user_id = '${U.A}' and removed_by_block_of = '${U.H}'`) === 2,
      'both removals are recorded privately');
    check(await sqlCount(`select count(*) n from push_outbox where recipient_id in ('${U.A}', '${U.H}') and created_at >= '${t1}'`) === 0,
      'no push reaches either side because of the block');
    const ub = await rest('H', 'DELETE', `blocks?blocker_id=eq.${U.H}&blocked_id=eq.${U.A}`);
    check(ub.ok, 'the host unblocks (direct DELETE)', ub);
    check(await sqlCount(`select count(*) n from gathering_interest where user_id = '${U.A}' and gathering_id in ('${G1}', '${GL}')`) === 0,
      'unblocking restores nothing');

    console.log('Phase 2: attendee B blocks the host through the app\'s block_and_unmatch');
    check(await pointCount('B', G3) >= 1, 'baseline: B gets the meet-up point');
    const b2 = await rest('B', 'POST', 'rpc/block_and_unmatch', { blocked_user_id: U.H });
    check(b2.ok, 'B blocks the host', b2);
    check(await sqlCount(`select count(*) n from gathering_interest where user_id = '${U.B}' and gathering_id = '${G3}'`) === 0, 'B\'s place is gone');
    check(await pointCount('B', G3) === 0, 'B can no longer get the meet-up point');
    check(await count('B', `gatherings?select=id&id=eq.${G3}`) === 0, 'B can no longer read the gathering');
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: run stopped: ${e.message}`);
  } finally {
    leftover = await cleanup();
  }
  console.log(`\n${passes} passed, ${failures} failed; leftover test rows/accounts: ${leftover}`);
  process.exit(failures || leftover ? 1 : 0);
})();
