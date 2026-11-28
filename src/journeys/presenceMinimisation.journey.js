// Journey (owner Option B, 2026-11-28, staged in 20270353): a presence report is stored only for someone a crossing could
// serve: discoverable (verified phone, not suspended) AND in a pool (Dating opted in, or open to friend discovery). Rolled
// back. Reports are written as the report-presence service writes them (no signed-in user, its upsert reproduced).
//   stored: Dating person, friend-discovery person;
//   dropped (no row, no error): neither pool, suspended Dating person;
//   leaving every pool: the next report is dropped and the presence purge deletes the old row; a fresh row stays;
//   location-targeted pushes still have notification_areas for people outside the pools (push_target_areas reads it);
//   the guard + its rule are not callable by apps.
// Not covered: the live report-presence edge function, a device.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const PEOPLE = ['v_d', 'v_f', 'v_n', 'v_s'];
const report = (who, area) => `insert into presence_reports (user_id, area, reported_at) values (${who}, '${area}', now())
    on conflict (user_id) do update set area = excluded.area, reported_at = excluded.reported_at`;
const has = (who) => `exists (select 1 from presence_reports where user_id = ${who})`;
const step = (name, ok, data = 'null') => `log := log || jsonb_build_array(jsonb_build_object('step', '${name}', 'ok', coalesce(${ok}, false), 'data', ${data}));`;

d('journey: presence is stored only for people in a Crossed Paths pool', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(PEOPLE)}
      v_msg text; v_ok boolean;`, `
  ${actorsSql({ people: PEOPLE })}
  update profiles set onboarding_motivations = array['Go on dates'] where id in (v_d, v_s);
  update profiles set onboarding_motivations = array['Make new friends'], open_to_friend_discovery = true where id = v_f;
  update profiles set onboarding_motivations = array['Find things to do'], open_to_friend_discovery = false where id = v_n;
  perform set_config('app.trusted_update', 'true', true);
  update profiles set suspended_at = now() where id = v_s;
  perform set_config('app.trusted_update', 'false', true);

  begin
    ${report('v_d', '40.0001,-75.0001')}; ${report('v_f', '40.0001,-75.0001')};
    ${report('v_n', '40.0001,-75.0001')}; ${report('v_s', '40.0001,-75.0001')};
    v_msg := 'no error';
  exception when others then v_msg := sqlerrm; end;
  ${step('writes_raise_nothing', "v_msg = 'no error'", 'to_jsonb(v_msg)')}
  ${step('dating_stored', has('v_d'))}
  ${step('friends_stored', has('v_f'))}
  ${step('neither_pool_dropped', `not ${has('v_n')}`)}
  ${step('suspended_dropped', `not ${has('v_s')}`)}

  -- v_d leaves Dating: the next report is dropped, the purge deletes the old row
  update profiles set onboarding_motivations = array['Find things to do'] where id = v_d;
  ${report('v_d', '40.0002,-75.0002')};
  ${step('left_pool_report_not_applied', `(select area from presence_reports where user_id = v_d) = '40.0001,-75.0001'`)}
  perform public.purge_stale_presence_reports();
  ${step('purge_removes_left_pool', `not ${has('v_d')}`)}
  ${step('purge_keeps_fresh_pool_row', has('v_f'))}

  -- pushes keep a coarse area for people outside the pools
  insert into notification_areas (user_id, area) values (v_n, '40.00,-75.00') on conflict (user_id) do update set area = excluded.area, updated_at = now();
  ${step('push_area_fallback', `exists (select 1 from push_target_areas where user_id = v_n)`)}

  -- not callable by apps
  perform set_config('request.jwt.claims', json_build_object('sub', v_f, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform private.presence_allowed(v_f); v_ok := true; exception when others then v_ok := false; end;
  reset role;
  ${step('rule_not_callable', 'not v_ok')}
`);
    s = stepMap(log);
  }, 120000);

  test.each([
    'writes_raise_nothing', 'dating_stored', 'friends_stored', 'neither_pool_dropped', 'suspended_dropped',
    'left_pool_report_not_applied', 'purge_removes_left_pool', 'purge_keeps_fresh_pool_row', 'push_area_fallback', 'rule_not_callable',
  ])('%s', (name) => expect(s[name]?.ok).toBe(true));
});
