#!/usr/bin/env node
// 20270477 through a REAL PostgREST on the isolated replay (no production, no outbound network): a signed-in account without an adult
// profile gets 403 on every table and function the API offers, except the sign-up list; sign-up then works end to end.
//   NEARBY_LOCAL_DB_URL=... NEARBY_PG_MODULE=... NAME=<replay container> node scripts/replay/adult-profile-api-local.js
//   EXPECT=open: run with 20270477 rolled back; the reads must then go through (proves the test can fail).
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');

const dbUrl = process.env.NEARBY_LOCAL_DB_URL; const DB = process.env.NAME;
if (!dbUrl || !DB || /supabase\.(co|com)/.test(dbUrl)) throw new Error('local replay only');
const NET = 'nearby-replay-internal'; const REST = `${DB}-adult-rest`;
const SECRET = crypto.randomBytes(32).toString('hex'); const open = process.env.EXPECT === 'open';
const sh = (args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (c) => { const b = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...c })}`; return `${b}.${crypto.createHmac('sha256', SECRET).update(b).digest('base64url')}`; };
let failed = 0; let passed = 0;
const check = (name, ok, detail) => { if (ok) { passed += 1; console.log(`  ok  ${name}`); } else { failed += 1; console.log(`FAIL  ${name} ${JSON.stringify(detail ?? null).slice(0, 500)}`); } };
const refused = (r, hint = 'profile_required') => r.status === 403 && r.body?.code === '42501' && r.body?.hint === hint;
const SIGN_UP = ['get_my_profile', 'record_my_age_signal', 'get_category_taxonomy', 'get_category_synonyms', 'get_my_seen_markers', 'save_my_seen_markers', 'get_app_version_policy', 'app_version_ok'];

(async () => {
  const db = new Client({ connectionString: dbUrl }); await db.connect();
  const NEW = crypto.randomUUID(); const MINOR = crypto.randomUUID();
  const clean = () => db.query('delete from auth.users where id = any($1::uuid[])', [[NEW, MINOR]]);
  try {
    sh(['exec', '-e', 'PGPASSWORD=postgres', DB, 'psql', '-h', 'localhost', '-U', 'supabase_admin', '-d', 'postgres', '-c', "alter role authenticator with password 'postgres';"]);
    try { sh(['rm', '-f', REST]); } catch { /* none */ }
    sh(['run', '-d', '--name', REST, '--network', NET, '-e', `PGRST_DB_URI=postgres://authenticator:postgres@${DB}:5432/postgres`,
      '-e', 'PGRST_DB_SCHEMAS=public', '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', `PGRST_JWT_SECRET=${SECRET}`, process.env.POSTGREST_IMAGE || 'postgrest/postgrest:v13.0.7']);
    const base = `http://${sh(['inspect', '-f', `{{(index .NetworkSettings.Networks "${NET}").IPAddress}}`, REST]).trim()}:3000`;
    for (let i = 0; i < 90; i += 1) { try { if ((await fetch(`${base}/`)).status === 200) break; } catch { /* not up */ } await new Promise((r) => setTimeout(r, 1000)); }
    for (const [i, id] of [NEW, MINOR].entries()) {
      await db.query(`insert into auth.users (id, aud, role, phone, phone_confirmed_at, created_at) values ($1, 'authenticated', 'authenticated', $2, now(), now())`, [id, `1561555019${i}`]);
    }
    const call = async (method, path, token, body) => {
      const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
      let json = null; try { json = await res.json(); } catch { /* empty */ }
      return { status: res.status, body: json };
    };
    const tNew = jwt({ sub: NEW, role: 'authenticated' }); const tMinor = jwt({ sub: MINOR, role: 'authenticated' });

    // every table / view and every function a signed-in client may reach, from the catalog itself
    const tables = (await db.query(`select c.relname n from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v','m','p')
      and (has_table_privilege('authenticated', c.oid, 'select') or has_any_column_privilege('authenticated', c.oid, 'select')) order by 1`)).rows.map((r) => r.n);
    const funcs = (await db.query(`select distinct p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('authenticated', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') order by 1`)).rows.map((r) => r.n);
    const openTables = []; const openFuncs = [];
    for (const t of tables) if (!refused(await call('GET', `/${t}?select=*&limit=1`, tNew))) openTables.push(t);
    if (open) {
      check(`without 20270477 a person with no profile reaches the tables (${openTables.length} of ${tables.length})`, openTables.length === tables.length);
      const p = await call('GET', '/people_visible_to_me?select=id,display_name&limit=3', tNew);
      check('without 20270477 the people list answers', p.status === 200, p);
      return;
    }
    check(`all ${tables.length} readable tables and views refuse (incl. HEAD-less direct reads)`, openTables.length === 0, openTables);
    // an unresolvable argument list answers 404 only when the gate lets the request through, so send a body that can't run anything
    for (const f of funcs) if (!SIGN_UP.includes(f)) { const r = await call('POST', `/rpc/${f}`, tNew, { zz_no_such_argument: 1 }); if (!refused(r) && r.status !== 404) openFuncs.push(`${f}:${r.status}`); }
    const noArg = (await db.query(`select p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.pronargs = 0 and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('authenticated', p.oid, 'execute') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`)).rows.map((r) => r.n).filter((f) => !SIGN_UP.includes(f));
    const openNoArg = []; for (const f of noArg) if (!refused(await call('POST', `/rpc/${f}`, tNew, {}))) openNoArg.push(f);
    check(`all ${noArg.length} no-argument functions refuse; none of the other ${funcs.length - noArg.length} runs`, openNoArg.length === 0 && openFuncs.length === 0, { openNoArg, openFuncs });
    for (const [m, p, b] of [['GET', '/', undefined], ['GET', '/Profiles?select=id', undefined], ['GET', '/profiles?select=id&limit=1', undefined], ['GET', '/rpc/get_my_profile/../profiles', undefined], ['DELETE', `/profiles?id=eq.${NEW}`, undefined], ['POST', '/rpc/get_gatherings_by_ids', { ids: [] }]]) {
      const r = await call(m, p, tNew, b); check(`${m} ${p} gives nothing`, refused(r) || r.status === 404, r);
    }

    // the display-name check the app runs first (screen-user-content, its own server key) leaves exactly this record
    for (const [id, name] of [[MINOR, 'Seventeen'], [MINOR, 'Claims Thirty'], [NEW, 'Adult Person']]) {
      await db.query(`insert into private.ugc_screenings (user_id, text_sha256, is_name, kind, source, risk_tier, outcome, reasoning, valid_until)
        values ($1, private.ugc_text_sha($2), true, 'display_name', 'classifier', 'low', 'publish', 'local test', now() + interval '1 hour')`, [id, name]);
    }
    // sign-up, the app's own calls in order
    for (const f of ['get_my_profile', 'get_category_taxonomy', 'get_category_synonyms']) { const r = await call('POST', `/rpc/${f}`, tNew, {}); check(`sign-up: ${f} answers`, r.status === 200, r); }
    const young = await call('POST', '/profiles', tMinor, { id: MINOR, display_name: 'Seventeen', birthdate: new Date(Date.now() - 17 * 365.25 * 864e5).toISOString().slice(0, 10) });
    check('a 17-year-old birthdate is refused', young.status === 400 && /must_be_18_plus/.test(young.body?.message), young);
    check('an under-18 answer from the phone is accepted', (await call('POST', '/rpc/record_my_age_signal', tMinor, { p_over_18: false })).status === 204);
    const lie = await call('POST', '/profiles', tMinor, { id: MINOR, display_name: 'Claims Thirty', birthdate: '1994-05-01' });
    check('then a typed adult birthdate is refused', refused(lie, 'age_ineligible'), lie);
    check('and every read says so', refused(await call('GET', '/gatherings?select=id', tMinor), 'age_ineligible'));
    const made = await call('POST', '/profiles', tNew, { id: NEW, display_name: 'Adult Person', birthdate: '1994-05-01', terms_accepted_at: new Date().toISOString() });
    check('an adult creates their profile', made.status === 201, made);
    const list = await call('GET', '/gatherings?select=id&limit=1', tNew);
    check('and reads at once, same token', list.status === 200, list);
    const anon = await call('GET', '/rpc/get_app_version_policy?platform_param=ios');
    check('signed-out pages unchanged', anon.status === 200, anon);
  } finally {
    await clean(); await db.end(); try { sh(['rm', '-f', REST]); } catch { /* gone */ }
    console.log(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
