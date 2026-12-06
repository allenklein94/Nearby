#!/usr/bin/env node
// Blocked-user privacy through the REAL hosted API, STAGING ONLY (owner, 2026-12-06: "verify blocked-user protections in both
// directions across server-side reads and actions; confirm modified clients cannot bypass them"). Staging runs 20270382
// (profile reads) and 20270411 (host attendance reads); production (0349) does not yet.
//   SUPABASE_ACCESS_TOKEN=$(cat .claude/staging-access-token) node scripts/replay/block-privacy-api.js
// Every request is what a modified client could send: plain PostgREST reads with filters by id, embeds, direct inserts,
// RPCs, each with a real signed-in token. Three labelled test accounts (block-api-test, verified fictional 561-555-01xx phones,
// random passwords) are created through the Auth admin API and deleted afterwards; their rows go by id. One staging job at a
// time (scripts/lib/stagingLock.js). Production is refused in every form (scripts/lib/stagingTarget.js).
//
// Phases: 0 = no block (each read must WORK, so a later "hidden" means the block hid it), 1 = host blocks the person,
// 2 = the person blocks the host. Reported separately: reads the block hides, actions the block refuses, and the by-design
// exceptions (a blocker can still read the profile of someone on their own block list; someone already approved keeps that one
// gathering and its meet-up point, owner decision recorded in 20270411).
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

let passes = 0; let failures = 0; const notes = [];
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
const rows = async (who, p) => { const r = await rest(who, 'GET', p); if (!r.ok) throw new Error(`${who} GET ${p}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };

const U = {}; const pw = {}; const G = crypto.randomUUID(); const G2 = crypto.randomUUID();
const M = crypto.randomUUID(); const S = crypto.randomUUID(); // a 1:1 match (H-X) and a story of X's
const ids = () => Object.values(U);

async function seed() {
  const taken = new Set((await runSql(`select phone from auth.users where phone like '1561555%'`)).map((r) => r.phone));
  const free = []; for (let n = 150; n < 199 && free.length < 3; n += 1) { const ph = `15615550${n}`; if (!taken.has(ph)) free.push(ph); }
  if (free.length < 3) throw new Error('no free fictional test numbers');
  for (const [k, i] of [['H', 0], ['A', 1], ['X', 2]]) {
    pw[k] = crypto.randomBytes(24).toString('base64url');
    const email = `block-api-test-${k.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`;
    const u = await authAdmin('POST', '/admin/users', { email, password: pw[k], email_confirm: true, phone: free[i], phone_confirm: true, user_metadata: { purpose: 'block-api-test' } });
    U[k] = u.id; pw[k] = [email, pw[k]];
  }
  const when = new Date(Date.now() + 2 * 86400e3).toISOString();
  const sql = [`select set_config('app.trusted_update', 'on', true)`];
  for (const [k, u] of Object.entries(U)) {
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden)
      values ('${u}', 'Block API ${k} (test)', date '1994-05-01', now() - interval '20 days', now(), 'America/New_York', true, false)
      on conflict (id) do update set display_name = excluded.display_name, birthdate = excluded.birthdate, terms_accepted_at = excluded.terms_accepted_at,
        timezone = excluded.timezone, photo_verified = true, profile_hidden = false`);
  }
  for (const g of [G, G2]) {
    sql.push(`insert into gatherings (id, host_id, title, description, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
      values ('${g}', '${U.H}', 'Block API gathering (test)', 'Test row, deleted after the run.', '${when}', 26.59, -80.04, 'Coffee', 'Test area', 'everyone', true)`);
  }
  sql.push(`insert into gathering_interest (gathering_id, user_id, status) values ('${G}', '${U.X}', 'approved'), ('${G}', '${U.A}', 'approved')`);
  // Chats and stories (added 2026-12-06, second pass): a 1:1 match with one message each way, each side's line in the
  // gathering chat, no story: stories are paused (0388) and memory photos stay hidden until AWS screening approves them, so staging can't
  // make a readable baseline; the story read rule (blocked either way = hidden) is checked in the policy, not by this run.
  const [ma, mb] = [U.H, U.X].sort();
  sql.push(`insert into matches (id, user_a, user_b) values ('${M}', '${ma}', '${mb}')`);
  sql.push(`insert into messages (match_id, sender_id, body) values ('${M}', '${U.H}', 'Test message from H (block api)'), ('${M}', '${U.X}', 'Test message from X (block api)')`);
  sql.push(`insert into gathering_messages (gathering_id, sender_id, body) values ('${G}', '${U.H}', 'Test chat line from H (block api)'), ('${G}', '${U.X}', 'Test chat line from X (block api)')`);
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
      delete from gathering_questions where gathering_id in ('${G}', '${G2}');
      delete from gathering_messages where gathering_id in ('${G}', '${G2}');
      delete from messages where match_id = '${M}' or sender_id in ${list};
      delete from matches where id = '${M}' or user_a in ${list} or user_b in ${list};
      delete from stories where id = '${S}' or user_id in ${list};
      delete from gathering_interest where gathering_id in ('${G}', '${G2}') or user_id in ${list};
      delete from gatherings where id in ('${G}', '${G2}');
      delete from notices where from_user in ${list} or to_user in ${list};
      delete from friendships where user_a in ${list} or user_b in ${list};
      delete from blocks where blocker_id in ${list} or blocked_id in ${list};
      delete from profiles where id in ${list}; commit;`);
  } catch (e) { console.log(`cleanup rows: ${e.message}`); }
  for (const u of ids()) await authAdmin('DELETE', `/admin/users/${u}`).catch((e) => console.log(`cleanup user: ${e.message}`));
  const left = await runSql(`select (select count(*) from auth.users where id in ${list}) + (select count(*) from profiles where id in ${list})
    + (select count(*) from gatherings where id in ('${G}', '${G2}')) + (select count(*) from matches where id = '${M}')
    + (select count(*) from stories where id = '${S}') + (select count(*) from gathering_messages where gathering_id = '${G}') + (select count(*) from blocks where blocker_id in ${list} or blocked_id in ${list}) n`);
  return Number(left[0].n);
}

// What each side can read about the other, as a modified client would ask for it.
async function reads(label) {
  const r = {};
  r.hostSeesPersonRow = (await rows('H', `gathering_interest?select=id&gathering_id=eq.${G}&user_id=eq.${U.X}`)).length > 0;
  r.hostEmbedSeesPerson = ((await rows('H', `gatherings?select=id,gathering_interest(user_id)&id=eq.${G}`))[0]?.gathering_interest ?? []).some((x) => x.user_id === U.X);
  r.hostReadsPersonProfile = (await rows('H', `profiles?select=id&id=eq.${U.X}`)).length > 0;
  r.hostEmbedsPersonProfile = ((await rows('H', `gathering_interest?select=user_id,profiles(id)&gathering_id=eq.${G}`)).find((x) => x.user_id === U.X)?.profiles) != null;
  r.personReadsHostProfile = (await rows('X', `profiles?select=id&id=eq.${U.H}`)).length > 0;
  r.personSeesGathering = (await rows('X', `gatherings?select=id&id=eq.${G2}`)).length > 0; // one they don't attend
  r.personSeesAttendedGathering = (await rows('X', `gatherings?select=id&id=eq.${G}`)).length > 0; // kept by design (0411)
  r.otherAttendeeSeesPerson = (await rows('A', `gathering_interest?select=id&gathering_id=eq.${G}&user_id=eq.${U.X}`)).length > 0;
  r.otherAttendeeKeepsPlace = (await rows('A', `gathering_interest?select=id&gathering_id=eq.${G}&user_id=eq.${U.A}&status=eq.approved`)).length > 0;
  r.personReadsHostDm = (await rows('X', `messages?select=id&match_id=eq.${M}&sender_id=eq.${U.H}`)).length > 0;
  r.hostReadsPersonDm = (await rows('H', `messages?select=id&match_id=eq.${M}&sender_id=eq.${U.X}`)).length > 0;
  r.hostReadsPersonChatLine = (await rows('H', `gathering_messages?select=id&gathering_id=eq.${G}&sender_id=eq.${U.X}`)).length > 0;
  r.personReadsHostChatLine = (await rows('X', `gathering_messages?select=id&gathering_id=eq.${G}&sender_id=eq.${U.H}`)).length > 0;
  r.hostListScanFindsPerson = (await rows('H', `profiles?select=id&id=in.(${U.X},${U.A})`)).some((x) => x.id === U.X);
  r.personSeesHostViaRpc = await rest('X', 'POST', 'rpc/get_gathering_meetup_point', { gathering_id_param: G }).then((x) => x.ok && x.data != null && !(Array.isArray(x.data) && x.data.length === 0));
  console.log(`  [${label}] ${JSON.stringify(r)}`);
  return r;
}

// Actions toward the other side; each returns true when the server ACCEPTED it (then undone).
async function actions(from, to) {
  const out = {};
  const n = await rest(from, 'POST', 'notices', { from_user: U[from], to_user: U[to], is_super: true }, 'return=minimal');
  out.noticeAccepted = n.ok;
  out.noticeReadable = n.ok ? (await rows(to, `notices?select=id&from_user=eq.${U[from]}`)).length > 0 : false;
  const [a, b] = [U[from], U[to]].sort();
  const f = await rest(from, 'POST', 'friendships', { user_a: a, user_b: b, requested_by: U[from], status: 'pending' }, 'return=minimal');
  out.friendRequestAccepted = f.ok;
  out.friendRequestError = f.ok ? null : `${f.status} ${f.data?.code ?? ''} ${(f.data?.message ?? '').slice(0, 80)}`;
  const dm = await rest(from, 'POST', 'messages', { match_id: M, sender_id: U[from], body: 'Test message (block api)' }, 'return=minimal');
  out.dmAccepted = dm.ok;
  if (from === 'X') {
    const j = await rest('X', 'POST', 'rpc/join_gathering', { gathering_id_param: G2 });
    out.joinAccepted = j.ok && (await runSql(`select count(*) n from gathering_interest where gathering_id = '${G2}' and user_id = '${U.X}'`))[0].n > 0;
    out.joinError = j.ok ? null : `${j.status} ${(j.data?.message ?? '').slice(0, 80)}`;
    const q = await rest('X', 'POST', 'gathering_questions', { gathering_id: G, asker_id: U.X, question_body: 'Test question (block api)' }, 'return=minimal');
    out.questionAccepted = q.ok;
    out.questionError = q.ok ? null : `${q.status} ${q.data?.code ?? ''} ${(q.data?.message ?? '').slice(0, 80)}`;
  }
  await runSql(`begin; select set_config('app.trusted_update', 'on', true);
    delete from notices where from_user = '${U[from]}'; delete from messages where match_id = '${M}' and body = 'Test message (block api)'; delete from friendships where user_a in ('${a}','${b}') and user_b in ('${a}','${b}');
    delete from gathering_interest where gathering_id = '${G2}'; delete from gathering_questions where gathering_id = '${G}'; commit;`);
  console.log(`  [${from} -> ${to}] ${JSON.stringify(out)}`);
  return out;
}

(async () => {
  const has = await runSql(`select
    exists (select 1 from pg_proc where proname = 'viewer_may_read_profile') p382,
    exists (select 1 from private.migration_ledger where version = '20270411') p411`);
  console.log(`STAGING ${ref}: 20270382 ${has[0].p382 ? 'present' : 'ABSENT'}, 20270411 ${has[0].p411 ? 'present' : 'ABSENT'}`);
  let leftover = -1;
  try {
    await seed();
    console.log('Phase 0: no block (every read must work, or a later "hidden" proves nothing)');
    const r0 = await reads('no block');
    for (const [k, v] of Object.entries(r0)) check(v === true, `baseline read works: ${k}`, r0);
    const a0 = await actions('X', 'H');
    check(a0.dmAccepted, 'baseline: the person can message the host in their 1:1 chat', a0);
    check(a0.noticeReadable && a0.joinAccepted, 'baseline: the host reads the person\'s wave and the person can join the host\'s other gathering', a0);
    if (!a0.questionAccepted) notes.push(`INCONCLUSIVE: questions are refused on staging even without a block (${a0.questionError}); the block's own refusal of a question is shown by the rule (insert needs the gathering visible), not by this run`);

    console.log('Phase 1: host blocks the person');
    const b1 = await rest('H', 'POST', 'rpc/block_and_unmatch', { blocked_user_id: U.X });
    check(b1.ok, 'host blocks through the app\'s own call', b1);
    const kept = Number((await runSql(`select count(*) n from messages where match_id = '${M}'`))[0].n);
    notes.push(`after the host's block_and_unmatch, ${kept} of the 1:1 test messages still exist in the table (0 = the unmatch removed the chat; then phase 1's chat checks show removal, phase 2 tests the read rule on a restored chat)`);
    const r1 = await reads('host blocked person');
    check(!r1.hostSeesPersonRow, 'host can\'t read the person\'s attendance row by id (20270411)');
    check(!r1.hostEmbedSeesPerson, 'host can\'t see the person through an embed on the gathering');
    check(!r1.personReadsHostProfile, 'the person can\'t read the host\'s profile (20270382)');
    check(!r1.personSeesGathering, 'the person can\'t read a gathering of the host\'s they don\'t attend (20270322)');
    notes.push(`(20270411 kept an approved attendee's place; 20270451 now ends it, see block-ends-gatherings-api.js): gathering = ${r1.personSeesAttendedGathering}, meet-up point = ${r1.personSeesHostViaRpc}`);
    check(r1.otherAttendeeKeepsPlace, 'an unrelated attendee keeps their own place (not over-blocking)');
    notes.push(`20270451: the blocked person's own place at the host's gathering ends with the block; unrelated attendee still sees it = ${r1.otherAttendeeSeesPerson} (expected false)`);
    check(!r1.personReadsHostDm && !r1.hostReadsPersonDm, '1:1 chat history hidden both ways', r1);
    check(!r1.hostReadsPersonChatLine && !r1.personReadsHostChatLine, 'gathering chat lines hidden both ways', r1);
    notes.push(`by design: a blocker can still read the profile of someone on their own block list: host reads person's profile = ${r1.hostReadsPersonProfile}`);
    const a1 = await actions('X', 'H');
    check(!a1.noticeReadable, 'a notice from the person never reaches the host');
    check(!a1.friendRequestAccepted, 'the person can\'t send the host a friend request', a1);
    check(!a1.dmAccepted, 'the person can\'t message the host (1:1)', a1);
    check(!a1.joinAccepted, 'the person can\'t join the host\'s other gathering', a1);
    if (a0.questionAccepted) check(!a1.questionAccepted, 'the person can\'t ask a question on the host\'s gathering', a1);
    const a1b = await actions('H', 'X');
    check(!a1b.noticeReadable, 'a notice from the host never reaches the person');
    check(!a1b.friendRequestAccepted, 'the host can\'t send the person a friend request', a1b);
    check(!a1b.dmAccepted, 'the host can\'t message the person (1:1)', a1b);

    console.log('Phase 2: the block reversed (the person blocks the host)');
    const ub = await rest('H', 'DELETE', `blocks?blocker_id=eq.${U.H}&blocked_id=eq.${U.X}`);
    check(ub.ok, 'host removes their block', ub);
    await runSql(`begin; select set_config('app.trusted_update', 'on', true); insert into gathering_interest (gathering_id, user_id, status) values ('${G}', '${U.X}', 'approved') on conflict (gathering_id, user_id) do update set status = 'approved';
      insert into matches (id, user_a, user_b) select '${M}', least('${U.H}'::uuid, '${U.X}'::uuid), greatest('${U.H}'::uuid, '${U.X}'::uuid) where not exists (select 1 from matches where id = '${M}');
      insert into messages (match_id, sender_id, body) select '${M}', s, 'Test message from ' || s || ' (block api)' from unnest(array['${U.H}'::uuid, '${U.X}'::uuid]) s
        where not exists (select 1 from messages where match_id = '${M}' and sender_id = s);
      commit;`); // the first block's unmatch may have removed the chat: restore it so phase 2 tests the rule, not an empty table
    const b2 = await rest('X', 'POST', 'rpc/block_and_unmatch', { blocked_user_id: U.H });
    check(b2.ok, 'the person blocks the host', b2);
    const r2 = await reads('person blocked host');
    check(!r2.hostSeesPersonRow, 'host can\'t read the attendance row of someone who blocked them (20270411)');
    check(!r2.hostEmbedSeesPerson, 'nor through an embed');
    check(!r2.hostReadsPersonProfile, 'host can\'t read the profile of someone who blocked them (20270382)');
    check(!r2.hostEmbedsPersonProfile, 'nor embed it through an attendance row');
    check(!r2.personSeesGathering, 'a blocked host\'s other gathering stays hidden from the blocker too (either way)');
    check(r2.otherAttendeeKeepsPlace, 'an unrelated attendee keeps their own place');
    check(!r2.personReadsHostDm && !r2.hostReadsPersonDm, '1:1 chat history hidden both ways', r2);
    check(!r2.hostReadsPersonChatLine && !r2.personReadsHostChatLine, 'gathering chat lines hidden both ways', r2);
    check(!r2.hostListScanFindsPerson, 'a list scan of profiles by id skips someone who blocked the host (20270382)', r2);
    notes.push(`by design: the blocker (person) still reads the blocked host's profile = ${r2.personReadsHostProfile}`);
    const a2 = await actions('H', 'X');
    check(!a2.noticeReadable, 'a notice from the host never reaches the person who blocked them');
    check(!a2.friendRequestAccepted, 'the host can\'t send a friend request to someone who blocked them', a2);
    check(!a2.dmAccepted, 'the host can\'t message someone who blocked them (1:1)', a2);
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: run stopped: ${e.message}`);
  } finally {
    leftover = await cleanup();
  }
  for (const n of notes) console.log(`  note: ${n}`);
  console.log(`\n${passes} passed, ${failures} failed; leftover test rows/accounts: ${leftover}`);
  process.exit(failures || leftover ? 1 : 0);
})();
