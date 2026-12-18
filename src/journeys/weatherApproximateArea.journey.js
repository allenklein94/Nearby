// OpenWeather gets an area, never a person's exact position (migration 20270475; staged, run with the stack as
// JOURNEY_PRELUDE_FILE until live). Reads the requests the database really queued for the provider.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: weather lookups send an approximate area (20270475)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a'])} v_req bigint; v_row weather_requests%rowtype;`, `
  ${actorsSql({ people: ['v_a'] })}
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_req := submit_weather_request(26.593217, -80.039874);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select * into v_row from weather_requests where request_id = v_req;
  log := log || jsonb_build_array(jsonb_build_object('step', 'queued', 'ok', true, 'data', (select jsonb_build_object(
    'n', count(*),
    'area', jsonb_agg(distinct substring(url from 'lat=[^&]*&lon=[^&]*')),
    'endpoints', jsonb_agg(distinct substring(url from '/data/2\\.5/([a-z]+)')),
    'names_person', bool_or(url like '%' || v_a::text || '%' or headers::text like '%' || v_a::text || '%'))
    from net.http_request_queue where id in (v_row.request_id, v_row.forecast_request_id))));
  log := log || jsonb_build_array(jsonb_build_object('step', 'kept', 'ok', true, 'data', jsonb_build_object(
    'own_row', v_row.user_id = v_a,
    'auth', has_function_privilege('authenticated', 'public.submit_weather_request(double precision, double precision)', 'execute'),
    'anon', has_function_privilege('anon', 'public.submit_weather_request(double precision, double precision)', 'execute'))));`);
    s = stepMap(log);
  }, 120000);

  test('both requests carry the rounded area only, and nothing that names the person', () => {
    expect(s.queued.data).toEqual({ n: 2, area: ['lat=26.6&lon=-80.0'], endpoints: ['forecast', 'weather'], names_person: false });
  });

  test('the lookup still belongs to the person; signed-in only', () => {
    expect(s.kept.data).toEqual({ own_row: true, auth: true, anon: false });
  });
});
