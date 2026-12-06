#!/usr/bin/env node
// 20270453 (owner 2026-12-06: live-location privacy) through the REAL hosted API, STAGING ONLY.
//   SUPABASE_ACCESS_TOKEN=$(cat .claude/staging-access-token) node scripts/replay/live-tracking-api.js
// Three labelled test accounts (live-tracking-test, fictional 561-555-01xx phones, random passwords) via the Auth admin API,
// deleted afterwards. One staging job at a time (stagingLock inside runSqlOnRef). Production refused (stagingTarget.js).
// Checks: start (app's own insert) -> position -> public link reads it; direct API: anon / another account can't read or change
// the row; stop -> public link empty + coordinates gone; reactivation refused; late update after stop keeps nothing; > 24 h
// refused; automatic expiry with nobody opening the app (waits for the real 5-minute cron); block (bearer link: documented
// behaviour); account deletion through the real delete-account function; no ended share on staging holds a position.
// Not covered: the track.html page in a browser, the phone's background location task.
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
const SKIP_CRON_WAIT = process.env.LIVE_TRACKING_SKIP_CRON_WAIT === '1';

let passes = 0; let failures = 0;
const check = (ok, msg, detail) => {
  if (ok) passes += 1; else failures += 1;
  console.log(`  ${ok ? '✓' : '✗ FAIL:'} ${msg}${!ok && detail !== undefined ? ` ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
};

async function authAdmin(method, p, body) {
  const res = await fetch(`${cfg.url}/auth/v1${p}`, { method, headers: { apikey: keys.service, Authorization: `Bearer ${keys.service}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) throw new Error(`auth admin ${method}: HTTP ${res.status} ${JSON.stringify(data).slice(0, 160)}`);
  return data;
}
const tokens = {};
async function rest(who, method, p, body, prefer) {
  const headers = { apikey: keys.anon, Authorization: `Bearer ${who === 'anon' ? keys.anon : tokens[who]}`, 'content-type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${cfg.url}/rest/v1/${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text; try { data = JSON.parse(text); } catch { /* not json */ }
  return { ok: res.ok, status: res.status, data };
}
const rpc = (who, fn, args) => rest(who, 'POST', `rpc/${fn}`, args);
const pub = async (id) => { const r = await rpc('anon', 'get_live_tracking_session', { session_id_param: id }); if (!r.ok) throw new Error(`public read ${r.status}`); return r.data; };
const row = async (id) => (await runSql(`select active, current_lat, current_lng, expires_at from live_tracking_sessions where id = '${id}'`))[0] || null;
const sqlCount = async (q) => Number((await runSql(q))[0].n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const U = {};
const ids = () => Object.values(U);
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();

async function seed() {
  const taken = new Set((await runSql(`select phone from auth.users where phone like '1561555%'`)).map((r) => r.phone));
  const free = []; for (let n = 150; n < 199 && free.length < 3; n += 1) { const ph = `15615550${n}`; if (!taken.has(ph)) free.push(ph); }
  if (free.length < 3) throw new Error('no free fictional test numbers');
  const creds = {};
  for (const [k, i] of [['S', 0], ['X', 1], ['D', 2]]) {
    const password = crypto.randomBytes(24).toString('base64url');
    const email = `live-tracking-test-${k.toLowerCase()}-${crypto.randomBytes(4).toString('hex')}@staging.nearby.invalid`;
    const u = await authAdmin('POST', '/admin/users', { email, password, email_confirm: true, phone: free[i], phone_confirm: true, user_metadata: { purpose: 'live-tracking-test' } });
    U[k] = u.id; creds[k] = [email, password];
  }
  const sql = [`select set_config('app.trusted_update', 'on', true)`];
  for (const [k, u] of Object.entries(U)) {
    sql.push(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden)
      values ('${u}', 'Live tracking ${k} (test)', date '1994-05-01', now() - interval '20 days', now(), 'America/New_York', true, false)
      on conflict (id) do update set display_name = excluded.display_name, birthdate = excluded.birthdate, terms_accepted_at = excluded.terms_accepted_at,
        timezone = excluded.timezone, photo_verified = true, profile_hidden = false`);
  }
  await runSql(`begin; ${sql.join(';\n')}; commit;`);
  for (const [k, [email, password]] of Object.entries(creds)) {
    const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: keys.anon, 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const d = await res.json();
    if (!d.access_token) throw new Error(`sign-in of ${k} failed: HTTP ${res.status}`);
    tokens[k] = d.access_token;
  }
}

async function startShare(who, hours = 3) {
  const r = await rest(who, 'POST', 'live_tracking_sessions', { user_id: U[who], expires_at: inHours(hours) }, 'return=representation');
  if (!r.ok) throw new Error(`start share ${who}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  return r.data[0].id;
}
const move = (who, id, lat, lng) => rest(who, 'PATCH', `live_tracking_sessions?id=eq.${id}`, { current_lat: lat, current_lng: lng, updated_at: new Date().toISOString() });

async function cleanup() {
  if (!ids().length) return 0;
  const list = `('${ids().join("','")}')`;
  try {
    await runSql(`begin; select set_config('app.trusted_update', 'on', true);
      delete from live_tracking_sessions where user_id in ${list};
      delete from push_outbox where recipient_id in ${list};
      delete from blocks where blocker_id in ${list} or blocked_id in ${list};
      delete from profiles where id in ${list}; commit;`);
  } catch (e) { console.log(`cleanup rows: ${e.message}`); }
  for (const u of ids()) await authAdmin('DELETE', `/admin/users/${u}`).catch((e) => console.log(`cleanup user: ${e.message}`));
  return sqlCount(`select (select count(*) from auth.users where id in ${list}) + (select count(*) from profiles where id in ${list})
    + (select count(*) from live_tracking_sessions where user_id in ${list}) n`);
}

(async () => {
  let leftover = -1;
  try {
    const ledger = await sqlCount(`select count(*) n from private.migration_ledger where version = '20270453'`);
    if (ledger !== 1) throw new Error('20270453 is not recorded on staging');
    await seed();

    console.log('Start, position, public link');
    const A = await startShare('S');
    check((await move('S', A, 26.6001, -80.0501)).ok, 'the sharer sends a position (the app\'s own update)');
    const p1 = await pub(A);
    check(p1.length === 1 && Number(p1[0].current_lat) === 26.6001, 'the public link (no sign-in) shows the position', p1);

    console.log('Direct API access');
    const anonRead = await rest('anon', 'GET', `live_tracking_sessions?id=eq.${A}&select=current_lat`);
    check(!anonRead.ok || anonRead.data.length === 0, 'signed out: the table itself gives nothing', anonRead);
    const xRead = await rest('X', 'GET', `live_tracking_sessions?id=eq.${A}&select=current_lat,current_lng`);
    check(!xRead.ok || xRead.data.length === 0, 'another signed-in account can\'t read the row', xRead);
    const ownRead = await rest('S', 'GET', `live_tracking_sessions?id=eq.${A}&select=current_lat`);
    check(ownRead.ok && ownRead.data.length === 1, 'the sharer can read their own share (their own position)', ownRead);
    await rest('X', 'PATCH', `live_tracking_sessions?id=eq.${A}`, { current_lat: 1, current_lng: 1 });
    await rest('anon', 'PATCH', `live_tracking_sessions?id=eq.${A}`, { active: false });
    const afterX = await row(A);
    check(Number(afterX.current_lat) === 26.6001 && afterX.active === true, 'another account / signed out can\'t move or stop it', afterX);
    const xIns = await rest('X', 'POST', 'live_tracking_sessions', { user_id: U.S, expires_at: inHours(1) });
    check(!xIns.ok, 'nobody can start a share in someone else\'s name', xIns.status);

    console.log('Stop (manual termination)');
    check((await rest('S', 'PATCH', `live_tracking_sessions?id=eq.${A}`, { active: false })).ok, 'the sharer stops it');
    check((await pub(A)).length === 0, 'the public link shows nothing');
    let r = await row(A);
    check(r.current_lat === null && r.current_lng === null, 'no coordinates are kept', r);
    await move('S', A, 26.7, -80.1);
    r = await row(A);
    check(r.current_lat === null, 'a late position update from the phone after the stop keeps nothing', r);
    const re = await rest('S', 'PATCH', `live_tracking_sessions?id=eq.${A}`, { active: true });
    check(!re.ok && re.data?.hint === 'live_share_ended', 'switching the stopped share back on is refused (old link stays dead)', re);
    check((await pub(A)).length === 0, 'the old link still shows nothing');

    console.log('Length cap');
    const long = await rest('S', 'POST', 'live_tracking_sessions', { user_id: U.S, expires_at: inHours(25) });
    check(!long.ok && long.data?.hint === 'live_share_too_long', 'a share longer than 24 hours is refused', long);

    console.log('Block (the link is a bearer link for the sharer\'s trusted contact)');
    const B = await startShare('S');
    await move('S', B, 26.61, -80.06);
    check((await rpc('S', 'block_and_unmatch', { blocked_user_id: U.X })).ok, 'the sharer blocks X');
    const afterBlock = await rpc('X', 'get_live_tracking_session', { session_id_param: B });
    check(afterBlock.ok && afterBlock.data.length === 1,
      'documented: a block does not end a share (whoever holds the link still sees it until the sharer stops it or it expires)', afterBlock);
    await rest('S', 'PATCH', `live_tracking_sessions?id=eq.${B}`, { active: false });

    console.log('Account deletion (the real delete-account function)');
    const C = await startShare('D');
    await move('D', C, 26.62, -80.07);
    check((await pub(C)).length === 1, 'baseline: D\'s link works');
    const del = await fetch(`${cfg.url}/functions/v1/delete-account`, { method: 'POST', headers: { apikey: keys.anon, Authorization: `Bearer ${tokens.D}`, 'content-type': 'application/json' }, body: '{}' });
    const delBody = await del.json().catch(() => ({}));
    check(del.ok, 'delete-account accepts D\'s request', { status: del.status, delBody });
    check((await pub(C)).length === 0, 'after deletion the link shows nothing');
    check(await sqlCount(`select count(*) n from live_tracking_sessions where id = '${C}'`) === 0, 'the share row itself is gone');

    console.log('Automatic expiry with nobody opening the app (the real 5-minute cron job)');
    const job = (await runSql(`select active, schedule from cron.job where jobname = 'expire-live-tracking-sessions'`))[0];
    check(job && job.active === true && job.schedule === '*/5 * * * *', 'the expiry job is scheduled and active on staging', job);
    const E = await startShare('S');
    await move('S', E, 26.63, -80.08);
    await runSql(`update live_tracking_sessions set expires_at = now() - interval '1 second' where id = '${E}'`); // time passes; app closed
    check((await pub(E)).length === 0, 'once its time passes the link shows nothing at once');
    if (SKIP_CRON_WAIT) {
      console.log('  (cron wait skipped)');
    } else {
      const t0 = Date.now(); let cleared = false;
      while (Date.now() - t0 < 6.5 * 60e3) {
        r = await row(E);
        if (r.active === false && r.current_lat === null) { cleared = true; break; }
        await sleep(20e3);
      }
      check(cleared, `the job ends it and clears the coordinates without the app (${Math.round((Date.now() - t0) / 1000)} s)`, r);
      const last = (await runSql(`select d.status, d.end_time from cron.job_run_details d join cron.job j on j.jobid = d.jobid
        where j.jobname = 'expire-live-tracking-sessions' order by d.start_time desc limit 1`))[0];
      check(last && last.status === 'succeeded', 'the latest run of the job succeeded', last);
    }

    console.log('Historical ended shares');
    check(await sqlCount(`select count(*) n from live_tracking_sessions where (current_lat is not null or current_lng is not null)
      and (not active or expires_at <= now())`) === 0, 'no ended share anywhere on staging still holds a position');
  } catch (e) {
    failures += 1; console.log(`  ✗ FAIL: run stopped: ${e.message}`);
  } finally {
    leftover = await cleanup();
  }
  console.log(`\n${passes} passed, ${failures} failed; leftover test rows/accounts: ${leftover}`);
  process.exit(failures || leftover ? 1 : 0);
})();
