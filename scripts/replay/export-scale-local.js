// Personal data export at scale (Round 6, 2026-12-12). LOCAL replay only (NEARBY_LOCAL_DB_URL), one rolled-back transaction:
// builds a very heavy account (MESSAGES messages sent + received, EVENTS behaviour events, 300 notices / friendships rows)
// and times public.export_personal_data under the 8 s statement_timeout the API role (authenticator) carries in production.
// Prints: build time, export size, sections. Usage: MESSAGES=50000 EVENTS=20000 node scripts/replay/export-scale-local.js
const h = require('../../src/journeys/journeyHarness');
const M = Number(process.env.MESSAGES || 50000);
const E = Number(process.env.EVENTS || 20000);
(async () => {
  if (!process.env.NEARBY_LOCAL_DB_URL) throw new Error('local replay only: set NEARBY_LOCAL_DB_URL');
  const log = await h.runJourney(`
    ${h.actorDeclares(['v_a', 'v_b'])}
    v_m uuid; v_x jsonb; t0 timestamptz; t1 timestamptz;`, `
  ${h.actorsSql({ people: ['v_a', 'v_b'] })}
  insert into matches (user_a, user_b) values (v_a, v_b) returning id into v_m;
  insert into messages (match_id, sender_id, body)
    select v_m, case when g % 2 = 0 then v_a else v_b end, 'scale message ' || g || ' ' || repeat('x', 80) from generate_series(1, ${M}) g;
  insert into behavior_events (user_id, event_type, entity_type, entity_id, category)
    select v_a, 'open', 'gathering', gen_random_uuid(), 'Coffee' from generate_series(1, ${E});
  set local statement_timeout = '8s';
  t0 := clock_timestamp();
  v_x := public.export_personal_data(v_a);
  t1 := clock_timestamp();
  -- paged (20270461): every page of every section, slowest page kept
  declare k text; o int; pg jsonb; p0 timestamptz; worst numeric := 0; pages int := 0; begin
    for k in select jsonb_array_elements_text(public.export_personal_data_manifest(v_a) -> 'sections') loop
      o := 0;
      loop
        p0 := clock_timestamp(); pg := public.export_personal_data_page(v_a, k, o, 2000); pages := pages + 1;
        worst := greatest(worst, extract(epoch from clock_timestamp() - p0) * 1000);
        exit when not (pg ->> 'more')::boolean; o := o + 2000;
      end loop;
    end loop;
    log := log || jsonb_build_array(jsonb_build_object('step', 'paged', 'ok', true, 'data', jsonb_build_object(
      'pages', pages, 'slowestPageMs', round(worst), 'totalMs', round(extract(epoch from clock_timestamp() - t1) * 1000))));
  end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'scale', 'ok', true, 'data', jsonb_build_object(
    'ms', round(extract(epoch from t1 - t0) * 1000), 'bytes', octet_length(v_x::text),
    'messages_sent', jsonb_array_length(v_x -> 'messages_sent'), 'events', jsonb_array_length(v_x -> 'activity_nearby_noticed'))));`);
  const m = h.stepMap(log); console.log(JSON.stringify({ oneCall: m.scale.data, paged: m.paged.data }));
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
