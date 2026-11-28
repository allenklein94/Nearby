#!/usr/bin/env node
// N6 / 20270348 through a REAL PostgREST with real JWTs (owner, 2026-11-28), on the LOCAL replay database only.
// Covers what the SQL journey can't: PostgREST's own syntax. Embeds, filters, ordering, or= / like on a private column
// must be REFUSED (an empty result could still be an oracle: "a row came back, so her birthdate is X").
// Also: the column grant equals the app's PUBLIC_PROFILE_COLUMNS exactly, hidden demographics stay hidden in both views
// (incl. filtering the view on the real hidden value), the new helpers answer only for the caller, signed out reads nothing.
// Rows it creates are deleted afterwards.
//   NEARBY_LOCAL_DB_URL=postgres://... NEARBY_PG_MODULE=/path/to/pg NAME=<db container> node scripts/replay/profile-privacy-api-local.js
// EXPECT=open = the OLD behaviour (20270348 rolled back): every privacy check must then FAIL, which proves the checks can fail.
const dbUrl = process.env.NEARBY_LOCAL_DB_URL;
const local = /^postgres:\/\/[^@]+@(localhost|127\.|172\.|10\.|192\.168\.)/;
if (!dbUrl || !local.test(dbUrl)) { console.error('NEARBY_LOCAL_DB_URL must point at the local replay database.'); process.exit(2); }
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
const { PostgrestClient } = require('@supabase/postgrest-js');

// Same list as src/constants/publicProfileColumns.js (ES module; kept in step by the check below).
const PUBLIC = ['id', 'display_name', 'bio', 'photo_url', 'photo_verified', 'is_premium', 'created_at', 'interests', 'pronouns',
  'profile_hidden', 'basics', 'prompts', 'relationship_intention', 'read_receipts_enabled', 'women_message_first',
  'favorite_tracks', 'voice_intro_path', 'connection_goal', 'open_to_friend_discovery'];

const DB = process.env.NAME || 'nearby-replay';
const REST = `${DB}-profile-rest`;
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
// A privacy check: must hold after 0348 and must FAIL on the old schema (EXPECT=open inverts it).
const priv = (name, ok, detail) => { const good = open ? !ok : ok; if (good) { passed += 1; console.log(`  ok  ${name}`); } else { failed += 1; console.log(`FAIL  ${name} ${detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)}`); } };
// A function check: must hold in both modes (the app keeps working).
const keep = (name, ok, detail) => { if (ok) { passed += 1; console.log(`  ok  ${name}`); } else { failed += 1; console.log(`FAIL  ${name} ${detail === undefined ? '' : JSON.stringify(detail).slice(0, 300)}`); } };
const refused = (r) => r.error?.code === '42501';
const leaks = (r, col, value) => !r.error && (r.data ?? []).some((x) => x[col] === value);

(async () => {
  const db = new Client({ connectionString: dbUrl });
  await db.connect();
  const A = crypto.randomUUID(); const B = crypto.randomUUID(); const ADMIN = crypto.randomUUID(); const F = crypto.randomUUID();
  const PARTNER = crypto.randomUUID();
  const people = [A, B, ADMIN, F];
  let G;
  const clean = async () => {
    await db.query(`delete from friendships where user_a = any($1::uuid[]) or user_b = any($1::uuid[])`, [people]);
    await db.query(`delete from gatherings where host_id = any($1::uuid[])`, [people]);
    await db.query(`delete from profiles where id = any($1::uuid[])`, [people]);
    await db.query(`delete from auth.users where id = any($1::uuid[])`, [people]);
    await db.query(`delete from brand_partners where id = $1`, [PARTNER]);
  };
  try {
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
    const anon = new PostgrestClient(url, { headers: { Authorization: `Bearer ${jwt({ role: 'anon' })}` } });

    await db.query(`select set_config('app.trusted_update', 'on', false)`);
    for (const id of people) {
      await db.query(`insert into auth.users (id, aud, role, email, phone, phone_confirmed_at, created_at) values ($1::uuid, 'authenticated', 'authenticated', $1::text || '@n6.invalid', '1555' || lpad((('x0' || substr(md5($1::text), 1, 7))::bit(32)::int % 100000000)::text, 8, '0'), now(), now() - interval '30 days')`, [id]);
      await db.query(`insert into profiles (id, display_name, birthdate, created_at, terms_accepted_at, timezone, photo_verified, profile_hidden) values ($1, 'N6 Test', date '1994-05-01', now() - interval '30 days', now(), 'America/New_York', true, false) on conflict (id) do update set display_name = 'N6 Test'`, [id]);
    }
    // B: visible, in Dating, hid gender + ethnicity, has an orientation, is a business manager. ADMIN: is_admin.
    await db.query(`insert into brand_partners (id, name, active, latitude, longitude, address, category, subcategory, categories, max_group_size) values ($1, 'N6 Cafe', true, 40, -75, '1 Test St', 'food_drink', 'Coffee', '{}', 40)`, [PARTNER]);
    await db.query(`update profiles set birthdate = date '1991-03-07', gender = 'female', gender_hidden = true, ethnicity = 'Hispanic or Latino', ethnicity_hidden = true,
      gender_identity = array['woman'], interested_in_genders = array['man'], onboarding_motivations = array['Go on dates'], managed_partner_id = $2,
      cuisine_preferences = array['thai'], wide_area = '40.1,-75.2', timezone = 'Europe/Paris' where id = $1`, [B, PARTNER]);
    await db.query(`update profiles set is_admin = true where id = $1`, [ADMIN]);
    await db.query(`insert into friendships (user_a, user_b, status, requested_by) values ($1, $2, 'accepted', $1)`, [A, F]);
    await db.query(`update profiles set cuisine_preferences = array['japanese'] where id = $1`, [F]);
    G = (await db.query(`insert into gatherings (host_id, title, scheduled_at, duration_minutes, precise_lat, precise_lng, interest_tag, area, visibility, is_public) values ($1::uuid, 'N6 public', now() + interval '2 days', 60, 10.02, -10.03, 'Pickleball', 'j', 'everyone', true) returning id`, [B])).rows[0].id;

    console.log('== the grant equals the app\'s public column list');
    const granted = (await db.query(`select column_name from information_schema.column_privileges where table_schema='public' and table_name='profiles' and grantee='authenticated' and privilege_type='SELECT' order by 1`)).rows.map((x) => x.column_name);
    const all = (await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name='profiles' order by 1`)).rows.map((x) => x.column_name);
    // Later staged migrations add their own deliberate grants (run on a database past 0348): 0350 id_verified (the
    // "ID Verified" badge), 0351 suspended_at. Each is accepted only when that migration's own object exists.
    const LATER = [];
    if ((await db.query(`select 1 from pg_proc where proname = '_guard_identity_verified'`)).rowCount) LATER.push('id_verified');
    if (all.includes('suspended_at')) LATER.push('suspended_at');
    const EXPECTED = [...PUBLIC, ...LATER].sort();
    priv(`authenticated SELECT columns = PUBLIC_PROFILE_COLUMNS exactly (${PUBLIC.length} of ${all.length}${LATER.length ? `, + later: ${LATER.join(', ')}` : ''})`, JSON.stringify(granted) === JSON.stringify(EXPECTED), { granted: granted.length, extra: granted.filter((c) => !EXPECTED.includes(c)), missing: EXPECTED.filter((c) => !granted.includes(c)) });
    const PRIVATE = all.filter((c) => !EXPECTED.includes(c));

    const A_ = as(A);
    console.log(`== direct reads of another person's profile (${PRIVATE.length} private columns, each one)`);
    let r = await A_.from('profiles').select('*').eq('id', B); priv('select=* refused', refused(r), r.error ?? r.data);
    let readable = [];
    for (const c of PRIVATE) { r = await A_.from('profiles').select(`id,${c}`).eq('id', B); if (!refused(r)) readable.push(c); }
    priv('every private column refused one by one', readable.length === 0, readable);
    r = await A_.from('profiles').select(PUBLIC.join(',')).eq('id', B); keep('the public columns still read', !r.error && r.data.length === 1, r.error);

    console.log('== oracles: filter / order / or / like / count on a private column');
    const oracles = [
      ['eq birthdate', (q) => q.eq('birthdate', '1991-03-07')], ['gte birthdate', (q) => q.gte('birthdate', '1990-01-01')],
      ['eq gender', (q) => q.eq('gender', 'female')], ['eq ethnicity', (q) => q.eq('ethnicity', 'Hispanic or Latino')],
      ['is_admin true', (q) => q.eq('is_admin', true)], ['like timezone', (q) => q.like('timezone', 'Europe%')],
      ['or gender/ethnicity', (q) => q.or('gender.eq.female,ethnicity.eq.x')], ['order by birthdate', (q) => q.order('birthdate')],
      ['contains interested_in_genders', (q) => q.contains('interested_in_genders', ['man'])], ['not.is managed_partner_id', (q) => q.not('managed_partner_id', 'is', null)],
    ];
    const leaked = [];
    for (const [n, f] of oracles) { r = await f(A_.from('profiles').select('id').eq('id', B)); if (!refused(r)) leaked.push(n); }
    priv(`all ${oracles.length} filter/order shapes refused (no yes/no oracle)`, leaked.length === 0, leaked);
    r = await A_.from('profiles').select('id', { count: 'exact', head: true }).eq('gender', 'female'); priv('exact count filtered on gender refused', refused(r) || r.status >= 400, r.status);

    console.log('== embeds (joins) from other tables');
    const fk = (await db.query(`select conname from pg_constraint where conrelid='public.gatherings'::regclass and contype='f' and confrelid='public.profiles'::regclass and pg_get_constraintdef(oid) like '%(host_id)%'`)).rows[0]?.conname;
    if (fk) {
      r = await A_.from('gatherings').select(`id, host:profiles!${fk}(birthdate, gender, is_admin)`).eq('id', G); priv('embed of private host columns refused', refused(r), r.error ?? r.data);
      r = await A_.from('gatherings').select(`id, host:profiles!${fk}(display_name, photo_url)`).eq('id', G); keep('embed of public host columns still works', !r.error && r.data?.[0]?.host?.display_name === 'N6 Test', r.error ?? r.data);
      r = await A_.from('gatherings').select(`id, host:profiles!${fk}!inner(id)`).eq('id', G).eq('host.gender', 'female'); priv('filter through the embed on a private column refused', refused(r), r.error ?? r.data);
    } else console.log('  (no gatherings.host_id -> profiles FK in this schema; embed checks skipped)');

    console.log('== views: hidden stays hidden');
    r = await A_.from('people_visible_to_me').select('*').eq('id', B);
    const v = r.data?.[0];
    priv('people view: hidden gender + ethnicity come back NULL, no birthdate column', !r.error && v && v.gender == null && v.ethnicity == null && !('birthdate' in v), r.error ?? v);
    keep('people view: the visible person is listed', !r.error && !!v, r.error);
    if (!open) keep('people view: age, not birthdate', v && v.age >= 18 && !('birthdate' in v), v);
    r = await A_.from('people_visible_to_me').select('id').eq('id', B).eq('gender', 'female'); priv('filtering the people view on the real hidden gender finds nothing', !r.error && r.data.length === 0, r.data);
    r = await A_.from('people_visible_to_me').select('id').eq('id', B).eq('ethnicity', 'Hispanic or Latino'); priv('filtering the people view on the real hidden ethnicity finds nothing', !r.error && r.data.length === 0, r.data);
    r = await A_.from('people_visible_to_me').select('birthdate').eq('id', B); priv('people view: birthdate is not a column', !!r.error, r.data);
    r = await A_.from('dating_candidates_visible_to_me').select('*').eq('id', B); const dv = r.data?.[0];
    priv('Dating view: no birthdate, hidden gender_identity + interested_in NULL', !r.error && (!dv || (!('birthdate' in dv) && dv.gender_identity == null && dv.interested_in_genders == null)), r.error ?? dv);
    r = await A_.from('people_visible_to_me').update({ display_name: 'x' }).eq('id', B).select(); priv('people view not writable', !!r.error, r.data);

    console.log('== helper functions answer only for the caller');
    r = await A_.rpc('get_my_profile'); priv('get_my_profile: exactly the caller\'s row', !r.error && r.data.length === 1 && r.data[0].id === A, r.error ?? r.data?.length);
    r = await as(B).rpc('get_my_profile'); priv('get_my_profile as B: own birthdate, own hidden flags', !r.error && r.data[0]?.birthdate === '1991-03-07' && r.data[0]?.gender_hidden === true, r.error);
    r = await A_.rpc('check_is_admin', { uid: ADMIN }); keep('check_is_admin(another admin) = false (no admin probe)', !r.error && r.data === false, r);
    r = await as(ADMIN).rpc('check_is_admin', { uid: ADMIN }); keep('check_is_admin(self) = true for the admin', !r.error && r.data === true, r);
    r = await A_.rpc('my_managed_partner_id'); priv('my_managed_partner_id: the caller\'s own (none), never B\'s', !r.error && r.data == null, r);
    r = await as(B).rpc('my_managed_partner_id'); priv('my_managed_partner_id as B: B\'s business', !r.error && r.data === PARTNER, r);
    r = await A_.rpc('my_gender_is_woman'); priv('my_gender_is_woman: the caller\'s own answer (A has none)', !r.error && r.data === false, r);
    r = await A_.rpc('get_friend_dining_preferences', { p_friend: B }); priv('dining answers of a NON-friend: nothing', !r.error && r.data.length === 0, r);
    r = await A_.rpc('get_friend_dining_preferences', { p_friend: F }); priv('dining answers of an accepted friend: returned', !r.error && r.data?.[0]?.cuisine_preferences?.[0] === 'japanese', r);

    console.log('== writes cannot read private columns back');
    r = await A_.from('profiles').update({ bio: 'x' }).eq('id', B).select('id'); keep('update of another profile changes nothing', (!r.error && r.data.length === 0) || refused(r), r);
    // read_receipts_enabled, not bio: from 0373 a bio edit needs a content-screening result first (hint screening_required).
    r = await A_.from('profiles').update({ read_receipts_enabled: false }).eq('id', A).select('birthdate'); priv('own update returning a private column refused (own row comes from get_my_profile)', refused(r), r.error ?? r.data);
    r = await A_.from('profiles').update({ read_receipts_enabled: false }).eq('id', A).select('id, read_receipts_enabled'); keep('own update returning public columns works', !r.error && r.data?.[0]?.read_receipts_enabled === false, r.error);
    const bNow = (await db.query(`select birthdate::text b, gender_hidden from profiles where id = $1`, [B])).rows[0];
    keep('B\'s row unchanged', bNow.b === '1991-03-07' && bNow.gender_hidden === true, bNow);

    console.log('== signed out');
    r = await anon.from('profiles').select('id').limit(1); keep('profiles refused', refused(r) || (!r.error && r.data.length === 0), r.error ?? r.data);
    r = await anon.from('people_visible_to_me').select('id').limit(1); keep('people view refused (before and after 0348)', refused(r) || !!r.error, r.error ?? r.data);
    r = await anon.rpc('get_my_profile'); keep('get_my_profile refused or absent (absent before 0348)', !!r.error, r.data);
  } finally {
    await clean().catch((e) => console.log('cleanup error', e.message));
    await db.end();
    try { sh(['rm', '-f', REST]); } catch { /* gone */ }
  }
  console.log(`\n${passed} passed, ${failed} failed${open ? ' (EXPECT=open: privacy checks inverted)' : ''}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
