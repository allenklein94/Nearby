#!/usr/bin/env node
// 20270438 (people finding), 20270439 (orientation), 20270440 (birthday) through a REAL PostgREST with real JWTs
// (owner, 2026-11-28: verify the privacy settings through direct API requests, not just the interface), on the LOCAL
// replay database only. Rows it creates are deleted afterwards.
//   NEARBY_LOCAL_DB_URL=postgres://... NEARBY_PG_MODULE=/path/to/pg NAME=<db container> node scripts/replay/personal-privacy-api-local.js
// EXPECT=open = 0438-0440 rolled back: every privacy check must then FAIL (proves the checks can fail); `keep` checks hold
// in both modes. Switch-only checks (writing the new columns) are skipped when the columns don't exist.
const dbUrl = process.env.NEARBY_LOCAL_DB_URL;
const local = /^postgres:\/\/[^@]+@(localhost|127\.|172\.|10\.|192\.168\.)/;
if (!dbUrl || !local.test(dbUrl)) { console.error('NEARBY_LOCAL_DB_URL must point at the local replay database.'); process.exit(2); }
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const { PostgrestClient } = require('@supabase/postgrest-js');

const DB = process.env.NAME || 'nearby-replay';
const REST = `${DB}-personal-rest`;
const NET = process.env.REPLAY_NETWORK || 'nearby-replay-internal';
const IMAGE = process.env.POSTGREST_IMAGE || 'postgrest/postgrest:v13.0.7';
const SECRET = crypto.randomBytes(32).toString('hex');
const sh = (args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims) => {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}`;
  return `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('base64url')}`;
};
const open = process.env.EXPECT === 'open';
let failed = 0; let passed = 0;
const say = (good, name, detail) => { if (good) { passed += 1; console.log(`  ok  ${name}`); } else { failed += 1; console.log(`FAIL  ${name} ${detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)}`); } };
const priv = (name, ok, detail) => say(open ? !ok : ok, name, detail);
const keep = (name, ok, detail) => say(ok, name, detail);
const refused = (r) => r.error?.code === '42501';
const ids = (r) => (r.data ?? []).map((x) => x.id ?? x.connection_id).sort();

(async () => {
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const [ME, FRIEND, BLOCKER, HIDDEN, MF, X] = Array.from({ length: 6 }, () => crypto.randomUUID());
  const people = [ME, FRIEND, BLOCKER, HIDDEN, MF, X];
  const clean = async () => {
    await db.query(`delete from blocks where blocker_id = any($1::uuid[]) or blocked_id = any($1::uuid[])`, [people]);
    await db.query(`delete from occasions where user_id = any($1::uuid[])`, [people]);
    await db.query(`delete from friendships where user_a = any($1::uuid[]) or user_b = any($1::uuid[])`, [people]);
    await db.query(`delete from push_outbox where recipient_id = any($1::uuid[])`, [people]).catch(() => {});
    await db.query(`delete from profiles where id = any($1::uuid[])`, [people]);
    await db.query(`delete from auth.users where id = any($1::uuid[])`, [people]);
  };
  try {
    const cols = (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='profiles' and column_name in ('sexual_orientation_visible','share_birthday_with_connections')`)).rows.map((x) => x.column_name);
    const hasSwitches = cols.length === 2;
    sh(['exec', '-e', 'PGPASSWORD=postgres', DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'postgres', '-c', `alter role authenticator with password 'postgres';`]);
    try { sh(['rm', '-f', REST]); } catch { /* none */ }
    sh(['run', '-d', '--name', REST, '--network', NET, '-e', `PGRST_DB_URI=postgres://authenticator:postgres@${DB}:5432/postgres`,
      '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${SECRET}`, IMAGE]);
    const ip = sh(['inspect', '-f', `{{(index .NetworkSettings.Networks "${NET}").IPAddress}}`, REST]).trim();
    const url = `http://${ip}:3000`;
    for (let i = 0; i < 60; i += 1) {
      try { const r = await fetch(`${url}/`, { signal: AbortSignal.timeout(1000) }); if (r.status < 500) break; } catch { /* starting */ }
      await new Promise((f) => setTimeout(f, 1000));
    }
    const as = (id) => new PostgrestClient(url, { headers: { Authorization: `Bearer ${jwt({ role: 'authenticated', sub: id })}` } });

    await db.query(`select set_config('app.trusted_update', 'on', false)`);
    // birthdays: FRIEND + BLOCKER + HIDDEN have one 5 days from today (UTC)
    const soon = (await db.query(`select make_date(1990, extract(month from current_date + 5)::int, extract(day from current_date + 5)::int)::text d`)).rows[0].d;
    for (const id of people) {
      await db.query(`insert into auth.users (id, aud, role, email, phone, phone_confirmed_at, created_at) values ($1::uuid, 'authenticated', 'authenticated', $1::text || '@pp.invalid', '1555' || lpad((('x0' || substr(md5($1::text), 1, 7))::bit(32)::int % 100000000)::text, 8, '0'), now(), now() - interval '30 days')`, [id]);
      await db.query(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden) values ($1, 'PP Test', $2::date, now() - interval '30 days', now(), 'UTC', true, false) on conflict (id) do update set display_name = 'PP Test', birthdate = $2::date, timezone = 'UTC'`, [id, soon]);
    }
    await db.query(`update profiles set sexual_orientation = 'Bisexual' where id = $1`, [FRIEND]);
    await db.query(`update profiles set profile_hidden = true where id = $1`, [HIDDEN]);
    for (const [a, b] of [[ME, FRIEND], [ME, BLOCKER], [ME, HIDDEN], [ME, MF], [ME, X], [X, MF], [X, BLOCKER]]) {
      await db.query(`insert into friendships (user_a, user_b, status, requested_by) values ($1, $2, 'accepted', $1)`, [a, b]);
    }
    await db.query(`insert into blocks (blocker_id, blocked_id) values ($1, $2)`, [BLOCKER, ME]); // direct insert: friendship stays
    if (hasSwitches) await db.query(`update profiles set share_birthday_with_connections = true where id = any($1::uuid[])`, [[BLOCKER, HIDDEN]]);
    const phone = async (id) => (await db.query(`select phone from auth.users where id = $1`, [id])).rows[0].phone;
    const me = as(ME);

    console.log('== sexual orientation (0439)');
    let r = await me.from('people_visible_to_me').select('id, sexual_orientation').eq('id', FRIEND);
    priv('switch off: a friend reads sexual_orientation = null through the people view', !r.error && r.data.length === 1 && r.data[0].sexual_orientation === null, r.error ?? r.data);
    r = await me.from('people_visible_to_me').select('id').eq('sexual_orientation', 'Bisexual');
    priv('switch off: filtering the view on the real value finds nothing', !r.error && !(r.data ?? []).some((x) => x.id === FRIEND), r.error ?? r.data);
    r = await me.from('people_visible_to_me').select('id').order('sexual_orientation').eq('id', FRIEND);
    keep('ordering on it answers (no error, no oracle: value is null)', !r.error, r.error);
    r = await me.from('profiles').select('sexual_orientation').eq('id', FRIEND);
    keep('profiles.sexual_orientation of another person refused (0348 column allowlist)', refused(r), r.error ?? r.data);
    r = await as(FRIEND).from('people_visible_to_me').select('sexual_orientation').eq('id', FRIEND);
    keep('the person reads their own value', !r.error && r.data[0]?.sexual_orientation === 'Bisexual', r.error ?? r.data);
    if (hasSwitches) {
      r = await me.from('profiles').select('sexual_orientation_visible').eq('id', FRIEND);
      keep('another person cannot read the switch', refused(r), r.error ?? r.data);
      r = await me.from('profiles').update({ sexual_orientation_visible: true }).eq('id', FRIEND).select('id');
      keep('another person cannot flip it', (refused(r) || (!r.error && r.data.length === 0)) && !(await db.query(`select sexual_orientation_visible v from profiles where id = $1`, [FRIEND])).rows[0].v, r.error ?? r.data);
      r = await as(FRIEND).from('profiles').update({ sexual_orientation_visible: true }).eq('id', FRIEND).select('id');
      keep('the person turns it on through the API (the app\'s exact call)', !r.error && r.data.length === 1, r.error ?? r.data);
      r = await me.from('people_visible_to_me').select('sexual_orientation').eq('id', FRIEND);
      keep('switch on: the friend now sees it', !r.error && r.data[0]?.sexual_orientation === 'Bisexual', r.error ?? r.data);
      await db.query(`update profiles set sexual_orientation_visible = false where id = $1`, [FRIEND]);
    }
    r = await me.from('dating_candidates_visible_to_me').select('sexual_orientation').limit(1);
    keep('the Dating view has no orientation column (matching never reads it)', !!r.error, r.data);

    console.log('== birthday sharing (0440)');
    r = await me.rpc('get_upcoming_connected_birthdays', { days_ahead_param: 14 });
    priv('switch off: a friend\'s birthday is not listed', !r.error && !ids(r).includes(FRIEND), r.error ?? r.data);
    priv('blocked either way: never listed, even when they share', !r.error && !ids(r).includes(BLOCKER), r.error ?? r.data);
    priv('hidden: never listed, even when they share', !r.error && !ids(r).includes(HIDDEN), r.error ?? r.data);
    keep('rows carry name + days only, never a date or year', !r.error && (r.data ?? []).every((x) => Object.keys(x).sort().join() === 'connection_id,days_until,display_name'), r.data);
    if (hasSwitches) {
      r = await me.from('profiles').select('share_birthday_with_connections').eq('id', FRIEND);
      keep('another person cannot read the birthday switch', refused(r), r.error ?? r.data);
      r = await as(FRIEND).from('profiles').update({ share_birthday_with_connections: true }).eq('id', FRIEND).select('id');
      keep('the person turns sharing on through the API', !r.error && r.data.length === 1, r.error ?? r.data);
      r = await me.rpc('get_upcoming_connected_birthdays', { days_ahead_param: 14 });
      keep('switch on: listed, 5 days', !r.error && (r.data ?? []).some((x) => x.connection_id === FRIEND && x.days_until === 5), r.error ?? r.data);
      await db.query(`update profiles set birthdate = (current_date + 200 - interval '30 years')::date where id = $1`, [FRIEND]);
      r = await me.rpc('get_upcoming_connected_birthdays', { days_ahead_param: 400 });
      keep('look-ahead capped at 31 days (400 asked, birthday in 200 days not listed)', !r.error && !ids(r).includes(FRIEND), r.error ?? r.data);
    }
    r = await me.from('profiles').select('birthdate').eq('id', FRIEND);
    keep('profiles.birthdate of another person refused (0348)', refused(r), r.error ?? r.data);

    console.log('== contact matching + mutual friends (0438)');
    r = await me.rpc('match_contacts_to_users', { phone_numbers: [await phone(BLOCKER), await phone(HIDDEN), await phone(FRIEND)] });
    keep('contacts: someone who blocked you never comes back (0382 on this branch; 0347 production leaks it)', !r.error && !ids(r).includes(BLOCKER), r.error ?? r.data);
    keep('contacts: hidden never comes back (0382)', !r.error && !ids(r).includes(HIDDEN), r.error ?? r.data);
    keep('contacts: an ordinary contact comes back with name + photo only', !r.error && ids(r).includes(FRIEND) && Object.keys(r.data[0]).sort().join() === 'display_name,id,photo_url', r.error ?? r.data);
    r = await me.rpc('get_mutual_friends', { other_user_id: X });
    priv('mutual friends: the friend who blocked you is not listed', !r.error && !ids(r).includes(BLOCKER), r.error ?? r.data);
    keep('mutual friends: an ordinary mutual friend is listed', !r.error && ids(r).includes(MF), r.error ?? r.data);
    await db.query(`delete from blocks where blocker_id = $1 and blocked_id = $2`, [BLOCKER, ME]);
    r = await me.rpc('match_contacts_to_users', { phone_numbers: [await phone(BLOCKER)] });
    keep('after the unblock the contact is found again', !r.error && ids(r).includes(BLOCKER), r.error ?? r.data);
  } finally {
    await clean().catch((e) => console.log('cleanup error', e.message));
    await db.end();
    try { sh(['rm', '-f', REST]); } catch { /* gone */ }
  }
  console.log(`\n${passed} passed, ${failed} failed${open ? ' (EXPECT=open: privacy checks inverted)' : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
