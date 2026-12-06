#!/usr/bin/env node
// 20270452 (owner 2026-12-06, mandatory pre-launch safety requirement) through the REAL hosted API, STAGING ONLY: a block is
// one rule for every shared plan, in both directions, whatever client sends the block.
//   SUPABASE_ACCESS_TOKEN=$(cat .claude/staging-access-token) node scripts/replay/block-ends-plans-api.js
// Five labelled test accounts (block-plans-test, verified fictional 561-555-01xx phones, random passwords) are created through
// the Auth admin API and deleted afterwards; their rows go by id. Test requests sit at 40.0,-75.0 (no staging business is
// near). One staging job at a time (stagingLock inside runSqlOnRef). Production is refused (scripts/lib/stagingTarget.js).
//   Phase 0 (no block): every read below works first (so a later "gone" proves something).
//   Phase 1 (organizer I blocks A with a DIRECT REST insert, i.e. a modified client): A leaves I's group plan and occasion plan
//     (can't read either), O stays; in T's plan (third party) nobody is removed but I no longer sees A in the participants
//     or A's chat line, while T still does; I loses A's shared night; I's invite can't bring A back; A can't write a place
//     back directly; no push to either; the removal record isn't reachable; unblocking restores nothing.
//   Phase 2 (participant B blocks organizer I through block_and_unmatch): B leaves I's occasion plan.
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
const sqlCount = async (q) => Number((await runSql(q))[0].n);

const U = {}; const pw = {};
const GP1 = crypto.randomUUID(); const OP1 = crypto.randomUUID(); const SN = crypto.randomUUID();
let PL3 = null; let RB3 = null; let SRC_I = null;
const ids = () => Object.values(U);
const LAT = 40.0; const LNG = -75.0;

async function seed() {
  const taken = new Set((await runSql(`select phone from auth.users where phone like '1561555%'`)).map((r) => r.phone));
  const free = []; for (let n = 150; n < 199 && free.length < 5; n += 1) { const ph = `15615550${n}`; if (!taken.has(ph)) free.push(ph); }
  if (free.length < 5) throw new Error('no free fictional test numbers');
  for (const [k, i] of [['I', 0], ['A', 1], ['O', 2], ['T', 3], ['B', 4]]) {
    const password = crypto.randomBytes(24).toString('base64url');
    const email = `block-plans-test-${k.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`;
    const u = await authAdmin('POST', '/admin/users', { email, password, email_confirm: true, phone: free[i], phone_confirm: true, user_metadata: { purpose: 'block-plans-test' } });
    U[k] = u.id; pw[k] = [email, password];
  }
  const later = new Date(Date.now() + 2 * 86400e3).toISOString();
  const sql = [`select set_config('app.trusted_update', 'on', true)`];
  for (const [k, u] of Object.entries(U)) {
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden)
      values ('${u}', 'Block plans ${k} (test)', date '1994-05-01', now() - interval '20 days', now(), 'America/New_York', true, false)
      on conflict (id) do update set display_name = excluded.display_name, birthdate = excluded.birthdate, terms_accepted_at = excluded.terms_accepted_at,
        timezone = excluded.timezone, photo_verified = true, profile_hidden = false`);
  }
  const reqRow = (who) => `insert into business_requests (requester_id, raw_text, category, latitude, longitude, expires_at)
      values ('${U[who]}', 'Block plans test request', 'Coffee', ${LAT}, ${LNG}, '${later}') returning id`;
  await runSql(`begin; ${sql.join(';\n')}; commit;`);
  const src = {};
  for (const k of ['I', 'A', 'O']) src[k] = (await runSql(`${reqRow(k)}`))[0].id;
  SRC_I = src.I;
  RB3 = (await runSql(reqRow('T')))[0].id;
  PL3 = (await runSql(`select id from plans where resulting_business_request_id = '${RB3}'`))[0].id;
  const s2 = [`select set_config('app.trusted_update', 'on', true)`,
    `insert into group_plan_proposals (id, initiator_id, category, date, status, expires_at, resulting_request_id) values ('${GP1}', '${U.I}', 'Coffee', current_date + 1, 'pending', '${later}', '${src.I}')`,
    `update business_requests set group_plan_id = '${GP1}' where id = '${src.I}'`,
    `insert into group_plan_participants (proposal_id, user_id, source_request_id, status) values
      ('${GP1}', '${U.I}', '${src.I}', 'accepted'), ('${GP1}', '${U.A}', '${src.A}', 'accepted'), ('${GP1}', '${U.O}', '${src.O}', 'accepted')`,
    `insert into occasion_group_plans (id, host_id, occasion_type, title, scheduled_date) values ('${OP1}', '${U.I}', 'birthday', 'Block plans test (test)', current_date + 5)`,
    `insert into occasion_group_plan_participants (group_plan_id, user_id, status) values ('${OP1}', '${U.A}', 'joined'), ('${OP1}', '${U.O}', 'joined'), ('${OP1}', '${U.B}', 'joined')`,
    `insert into plan_organizers (plan_id, user_id, added_by) values ('${PL3}', '${U.I}', '${U.T}'), ('${PL3}', '${U.A}', '${U.T}')`,
    `insert into plan_messages (plan_id, sender_id, body) values ('${PL3}', '${U.A}', 'Test line from A (block plans)'), ('${PL3}', '${U.T}', 'Test line from T (block plans)')`,
    `insert into plans (id, plan_type, created_by, title, status, scheduled_at) values ('${SN}', 'experience', '${U.A}', 'Block plans night (test)', 'confirmed', '${later}')`,
    `insert into friendships (user_a, user_b, status, requested_by) values ('${U.A}', '${U.I}', 'accepted', '${U.A}')`,
    `insert into plan_shares (plan_id, user_id, added_by) values ('${SN}', '${U.I}', '${U.A}')`];
  await runSql(`begin; ${s2.join(';\n')}; commit;`);
  for (const k of Object.keys(U)) {
    const [email, password] = pw[k];
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: keys.anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await res.json();
    if (!d.access_token) throw new Error(`sign-in of ${k} failed: HTTP ${res.status}`);
    tokens[k] = d.access_token;
  }
}

async function cleanup() {
  if (!ids().length) return 0;
  const list = `('${ids().join("','")}')`;
  try {
    await runSql(`begin; select set_config('app.trusted_update', 'on', true);
      delete from plan_messages where sender_id in ${list};
      delete from private.ugc_held_items where author_id in ${list};
      delete from private.ugc_screenings where user_id in ${list};
      delete from plan_organizers where user_id in ${list};
      delete from plan_shares where added_by in ${list} or user_id in ${list};
      delete from occasion_group_plans where host_id in ${list};
      delete from group_plan_proposals where initiator_id in ${list};
      delete from plans where created_by in ${list};
      delete from business_requests where requester_id in ${list};
      delete from private.block_plan_removals where user_id in ${list} or organizer_id in ${list};
      delete from push_outbox where recipient_id in ${list};
      delete from friendships where user_a in ${list} or user_b in ${list};
      delete from matches where user_a in ${list} or user_b in ${list};
      delete from blocks where blocker_id in ${list} or blocked_id in ${list};
      delete from profiles where id in ${list}; commit;`);
  } catch (e) { console.log(`cleanup rows: ${e.message}`); }
  for (const u of ids()) await authAdmin('DELETE', `/admin/users/${u}`).catch((e) => console.log(`cleanup user: ${e.message}`));
  return sqlCount(`select (select count(*) from auth.users where id in ${list}) + (select count(*) from profiles where id in ${list})
    + (select count(*) from business_requests where requester_id in ${list}) + (select count(*) from plans where created_by in ${list})
    + (select count(*) from group_plan_proposals where id = '${GP1}') + (select count(*) from occasion_group_plans where id = '${OP1}')
    + (select count(*) from blocks where blocker_id in ${list} or blocked_id in ${list})
    + (select count(*) from private.block_plan_removals where user_id in ${list}) n`);
}

const rpc = (who, fn, args) => rest(who, 'POST', `rpc/${fn}`, args);
const participantNames = (r) => (Array.isArray(r.data?.participants) ? r.data.participants.map((p) => p.id) : null);

(async () => {
  const has = await runSql(`select exists (select 1 from private.migration_ledger where version = '20270452') p452,
    exists (select 1 from pg_proc where proname = '_block_ends_shared_plans') fn`);
  console.log(`STAGING ${ref}: 20270452 ledger ${has[0].p452 ? 'present' : 'ABSENT'}, function ${has[0].fn ? 'present' : 'ABSENT'}`);
  let leftover = -1;
  try {
    await seed();
    console.log('Phase 0: no block (each read must work, or a later "gone" proves nothing)');
    check(await count('A', `group_plan_proposals?select=id&id=eq.${GP1}`) === 1, 'A reads I\'s group plan');
    check(await count('A', `business_requests?select=latitude,longitude&id=eq.${SRC_I}`) === 1, 'A reads the group plan\'s request, incl. I\'s point');
    check((await rpc('A', 'get_occasion_group_plan_detail', { plan_id_param: OP1 })).ok, 'A reads I\'s occasion plan');
    check(await count('I', `plan_messages?select=id&plan_id=eq.${PL3}&sender_id=eq.${U.A}`) === 1, 'I reads A\'s line in T\'s plan chat');
    const p0 = await rpc('I', 'get_plan_participants', { plan_id_param: PL3 });
    check((participantNames(p0) || []).includes(U.A), 'I sees A among T\'s plan participants', p0.status);
    const n0 = await rpc('I', 'get_shared_night', { plan_id_param: SN });
    check(n0.ok && n0.data && n0.data.planId === SN, 'I opens A\'s shared night', n0.status);

    console.log('Phase 1: organizer I blocks A with a DIRECT REST insert (a modified client)');
    const t1 = (await runSql('select now() t'))[0].t;
    const b1 = await rest('I', 'POST', 'blocks', { blocker_id: U.I, blocked_id: U.A }, 'return=minimal');
    check(b1.ok, 'the direct insert into blocks is accepted', b1);
    check(await sqlCount(`select count(*) n from group_plan_participants where proposal_id = '${GP1}' and user_id = '${U.A}'`) === 0, 'A\'s place in I\'s group plan is gone');
    check(await sqlCount(`select count(*) n from group_plan_participants where proposal_id = '${GP1}' and user_id = '${U.O}'`) === 1, 'the unrelated participant O keeps theirs');
    check(await sqlCount(`select count(*) n from occasion_group_plan_participants where group_plan_id = '${OP1}' and user_id = '${U.A}'`) === 0, 'A\'s place in I\'s occasion plan is gone');
    check(await count('A', `group_plan_proposals?select=id&id=eq.${GP1}`) === 0, 'A can no longer read the group plan');
    check(await count('A', `business_requests?select=latitude,longitude&id=eq.${SRC_I}`) === 0, 'A can no longer read the plan\'s request or I\'s point');
    check(!(await rpc('A', 'get_occasion_group_plan_detail', { plan_id_param: OP1 })).ok, 'A can no longer open the occasion plan');
    check(await sqlCount(`select count(*) n from plan_organizers where plan_id = '${PL3}'`) === 2, 'T\'s plan (third party): nobody removed');
    check(await count('I', `plan_messages?select=id&plan_id=eq.${PL3}&sender_id=eq.${U.A}`) === 0, 'I no longer reads A\'s chat line there');
    check(await count('T', `plan_messages?select=id&plan_id=eq.${PL3}&sender_id=eq.${U.A}`) === 1, 'T (the organizer) still reads it');
    const p1 = await rpc('I', 'get_plan_participants', { plan_id_param: PL3 });
    check(p1.ok && !(participantNames(p1) || []).includes(U.A), 'I no longer sees A among the participants', p1.status);
    const n1 = await rpc('I', 'get_shared_night', { plan_id_param: SN });
    check(n1.ok && n1.data == null, 'I can no longer open A\'s shared night', n1);
    check(await sqlCount(`select count(*) n from plan_shares where plan_id = '${SN}'`) === 0, 'the share itself is removed (unblocking can\'t bring it back)');
    const inv = await rpc('I', 'invite_more_to_occasion_group_plan', { plan_id_param: OP1, invitee_ids_param: [U.A] });
    check(inv.ok && await sqlCount(`select count(*) n from occasion_group_plan_participants where group_plan_id = '${OP1}' and user_id = '${U.A}'`) === 0,
      'I\'s invite doesn\'t bring A back', inv);
    const di = await rest('A', 'POST', 'group_plan_participants', { proposal_id: GP1, user_id: U.A, source_request_id: GP1, status: 'accepted' }, 'return=minimal');
    check(!di.ok, 'A can\'t write a place back directly', di.status);
    const rec = await rest('I', 'GET', 'block_plan_removals?select=id');
    check(!rec.ok, 'the removal record isn\'t reachable through the API', rec.status);
    check(await sqlCount(`select count(*) n from private.block_plan_removals where removed_by_block_of = '${U.I}'`) === 3, 'the three removals are recorded privately');
    check(await sqlCount(`select count(*) n from push_outbox where recipient_id in ('${U.A}', '${U.I}') and created_at >= '${t1}'`) === 0,
      'no push reaches either side because of the block');
    const ub = await rest('I', 'DELETE', `blocks?blocker_id=eq.${U.I}&blocked_id=eq.${U.A}`);
    check(ub.ok, 'I unblocks (direct DELETE)', ub);
    check(await sqlCount(`select (select count(*) from group_plan_participants where proposal_id = '${GP1}' and user_id = '${U.A}')
      + (select count(*) from occasion_group_plan_participants where group_plan_id = '${OP1}' and user_id = '${U.A}')
      + (select count(*) from plan_shares where plan_id = '${SN}') n`) === 0, 'unblocking restores nothing');

    console.log('Phase 2: participant B blocks organizer I through the app\'s block_and_unmatch');
    check((await rpc('B', 'get_occasion_group_plan_detail', { plan_id_param: OP1 })).ok, 'baseline: B opens the occasion plan');
    const b2 = await rpc('B', 'block_and_unmatch', { blocked_user_id: U.I });
    check(b2.ok, 'B blocks the organizer', b2);
    check(await sqlCount(`select count(*) n from occasion_group_plan_participants where group_plan_id = '${OP1}' and user_id = '${U.B}'`) === 0, 'B\'s place is gone');
    check(!(await rpc('B', 'get_occasion_group_plan_detail', { plan_id_param: OP1 })).ok, 'B can no longer open the plan');
    check(await sqlCount(`select count(*) n from occasion_group_plan_participants where group_plan_id = '${OP1}' and user_id = '${U.O}'`) === 1, 'O still in it');
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: run stopped: ${e.message}`);
  } finally {
    leftover = await cleanup();
  }
  console.log(`\n${passes} passed, ${failures} failed; leftover test rows/accounts: ${leftover}`);
  process.exit(failures || leftover ? 1 : 0);
})();
