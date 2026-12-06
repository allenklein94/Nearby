// A live location share keeps no location once it ends (20270453): stop, expiry job, late update from the app, an
// insert already ended, and the one-off clean of old rows; an active share keeps its position and the public read works.
// 20270455: at most 3 hours, never extended. One rolled-back transaction; real roles for the app's own writes. Not covered: the public tracking page in a browser.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: a live location share keeps no location once it ends', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      v_u uuid := gen_random_uuid(); v_a uuid; v_b uuid; v_c uuid; v_e uuid; v_err text;`, `
  insert into auth.users (id, aud, role, email) values (v_u, 'authenticated', 'authenticated', v_u || '@lt.test');
  insert into profiles (id, display_name, birthdate) values (v_u, 'LT-' || left(v_u::text, 4), date '1990-01-01');
  perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into live_tracking_sessions (user_id, expires_at) values (v_u, now() + interval '3 hours') returning id into v_a;
  insert into live_tracking_sessions (user_id, expires_at) values (v_u, now() + interval '3 hours') returning id into v_b;
  update live_tracking_sessions set current_lat = 40.1234, current_lng = -75.4321, updated_at = now() where id in (v_a, v_b);
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'active', 'ok', true, 'data', (
    select jsonb_build_object('lat', current_lat, 'pub', (select count(*) from get_live_tracking_session(v_a)))
    from live_tracking_sessions where id = v_a)));
  -- the person stops one share (the app's own update)
  perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update live_tracking_sessions set active = false where id = v_a;
  -- a late position update from the app after the stop
  update live_tracking_sessions set current_lat = 41.0, current_lng = -76.0 where id = v_a;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'stopped', 'ok', true, 'data', (
    select jsonb_build_object('lat', current_lat, 'lng', current_lng, 'pub', (select count(*) from get_live_tracking_session(v_a)))
    from live_tracking_sessions where id = v_a)));
  -- the other expires and the 5-minute job runs
  update live_tracking_sessions set expires_at = now() - interval '1 minute' where id = v_b;
  perform expire_live_tracking_sessions();
  log := log || jsonb_build_array(jsonb_build_object('step', 'expired', 'ok', true, 'data', (
    select jsonb_build_object('lat', current_lat, 'lng', current_lng, 'active', active) from live_tracking_sessions where id = v_b)));
  -- an active share past its time that the job hasn't reached yet gets a late update: no position kept
  insert into live_tracking_sessions (user_id, expires_at, current_lat, current_lng) values (v_u, now() + interval '1 hour', 40.5, -75.5) returning id into v_c;
  update live_tracking_sessions set expires_at = now() - interval '1 second' where id = v_c;
  update live_tracking_sessions set current_lat = 40.6, current_lng = -75.6 where id = v_c;
  log := log || jsonb_build_array(jsonb_build_object('step', 'pastDue', 'ok', true, 'data', (
    select jsonb_build_object('lat', current_lat, 'active', active) from live_tracking_sessions where id = v_c)));
  -- an insert already ended keeps no position
  insert into live_tracking_sessions (user_id, expires_at, active, current_lat, current_lng) values (v_u, now() + interval '1 hour', false, 40.7, -75.7) returning id into v_e;
  log := log || jsonb_build_array(jsonb_build_object('step', 'insertEnded', 'ok', true, 'data', (
    select jsonb_build_object('lat', current_lat) from live_tracking_sessions where id = v_e)));
  -- the sharer tries to switch the stopped share back on through the API: refused, the old link stays dead
  perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    update live_tracking_sessions set active = true, current_lat = 42.0, current_lng = -77.0 where id = v_a;
    v_err := 'allowed';
  exception when others then
    get stacked diagnostics v_err = pg_exception_hint;
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'reactivate', 'ok', true, 'data', (
    select jsonb_build_object('hint', v_err, 'active', active, 'lat', current_lat, 'pub', (select count(*) from get_live_tracking_session(v_a)))
    from live_tracking_sessions where id = v_a)));
  -- a share asked for longer than 3 hours gets 3 hours (20270455); its end can never move later, by anyone
  perform set_config('request.jwt.claims', json_build_object('sub', v_u, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into live_tracking_sessions (user_id, expires_at) values (v_u, now() + interval '25 hours') returning id into v_c;
  begin
    update live_tracking_sessions set expires_at = now() + interval '20 hours' where id = v_c;
    v_err := 'allowed';
  exception when others then
    v_err := sqlstate;
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'capped', 'ok', true, 'data', (
    select jsonb_build_object('withinThree', expires_at <= now() + interval '3 hours', 'nearThree', expires_at > now() + interval '2 hours 59 minutes',
      'clientExtend', v_err) from live_tracking_sessions where id = v_c)));
  begin
    update live_tracking_sessions set expires_at = expires_at + interval '1 hour' where id = v_c;
    v_err := 'allowed';
  exception when others then
    get stacked diagnostics v_err = pg_exception_hint;
  end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'serverExtend', 'ok', true, 'data', v_err));
  update live_tracking_sessions set expires_at = expires_at - interval '1 hour' where id = v_c;
  log := log || jsonb_build_array(jsonb_build_object('step', 'shorten', 'ok', true, 'data', (
    select expires_at <= now() + interval '2 hours 1 minute' from live_tracking_sessions where id = v_c)));
  log := log || jsonb_build_array(jsonb_build_object('step', 'leftover', 'ok', true, 'data', (
    select count(*) from live_tracking_sessions where (current_lat is not null or current_lng is not null) and (not active or expires_at <= now()))));`);
    s = stepMap(log);
  }, 90000);

  test('an active share keeps its position and the public link reads it', () => {
    expect(s.active.data.lat).toBe(40.1234);
    expect(s.active.data.pub).toBe(1);
  });
  test('a stopped share keeps no position, even after a late update from the app', () => {
    expect(s.stopped.data).toEqual({ lat: null, lng: null, pub: 0 });
  });
  test('an expired share keeps no position once the expiry job runs', () => {
    expect(s.expired.data).toEqual({ lat: null, lng: null, active: false });
  });
  test('a share past its time that the job has not reached yet keeps no position on a late update', () => {
    expect(s.pastDue.data.lat).toBeNull();
  });
  test('a share inserted already ended keeps no position', () => {
    expect(s.insertEnded.data.lat).toBeNull();
  });
  test('a stopped share can never be switched back on, so an old link stays dead', () => {
    expect(s.reactivate.data).toEqual({ hint: 'live_share_ended', active: false, lat: null, pub: 0 });
  });
  test('a share lasts at most 3 hours: a longer request gets 3 hours (20270455)', () => {
    expect(s.capped.data.withinThree).toBe(true);
    expect(s.capped.data.nearThree).toBe(true);
  });
  test('a share can never be extended: no client grant, and the database refuses it for every role', () => {
    expect(s.capped.data.clientExtend).toBe('42501');
    expect(s.serverExtend.data).toBe('live_share_fixed_end');
  });
  test('a share can still be shortened', () => {
    expect(s.shorten.data).toBe(true);
  });
  test('no ended share anywhere still holds a position (includes the one-off clean of older rows)', () => {
    expect(s.leftover.data).toBe(0);
  });
});
