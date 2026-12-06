// Plan group chat push (owner, 2026-10-11): a plan participant writes in the plan's chat -> every OTHER participant gets
// one push through _send_push, except someone blocked either way with the writer (two co-organizers of a plan; 20270452)
// and someone who muted Messages; a stranger
// never does; a burst from one writer is one push per person per plan per 2 minutes. The tap opens that plan's chat
// (notificationDestinations.js), from exactly the payload the database queued.
// One rolled-back transaction; app.push_handoff_test_failure keeps every push in the outbox (never handed to send-push).
// Not covered (device only): the push arriving on a phone, the Reply button's look, the tap on a real device.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken } = require('./journeyHarness');
const { notificationDestination } = require('../navigation/notificationDestinations');
const { notificationGroupOf } = require('../constants/notificationPreferences');
const { notificationPriority } = require('../constants/notificationTier');
const { NOTIFICATION_ACTION_BY_TYPE } = require('../constants/notificationActions');

const d = hasToken ? describe : describe.skip;

d('journey: a plan chat message -> a push to the other participants -> the tap opens the plan chat', () => {
  let s;
  let ids;
  beforeAll(async () => {
    const log = await runJourney(`
      v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_c uuid := gen_random_uuid();
      v_m uuid := gen_random_uuid(); v_x uuid := gen_random_uuid(); u uuid;
      v_start bigint; v_plan uuid; v_req uuid;`, `
  -- five throwaway people (rolled back with everything else)
  foreach u in array array[v_a, v_b, v_c, v_m, v_x] loop
    insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', u || '@planmsg.test');
    update auth.users set phone = '1555' || lpad(((('x0' || substr(md5(id::text), 1, 7))::bit(32)::int) % 100000000)::text, 8, '0'), phone_confirmed_at = now() where id in (u);
    insert into profiles (id, display_name, birthdate) values (u, 'PM-' || left(u::text, 4), date '1990-01-01');
  end loop;
  -- previews on (20270456: off by default = generic text; this journey checks the preview wording itself)
  update profiles set show_message_previews = true where id in (v_a, v_b, v_c, v_m, v_x);
  perform set_config('app.push_handoff_test_failure', 'on', true);  -- kept in the outbox as 'retry', never handed to send-push
  perform set_config('app.trusted_update', 'on', true);
  select coalesce(max(id), 0) into v_start from push_outbox;

  -- setup: a plan hosted by A with organizers B, C, M; X is not on it. C blocked B (two co-organizers in A's plan: since
  -- 20270452 nobody blocked with the plan's HOST can be on it, so a block that coexists with a place is between others).
  -- M muted Messages.
  delete from blocks where blocker_id in (v_a, v_b, v_c, v_m, v_x) or blocked_id in (v_a, v_b, v_c, v_m, v_x);
  update profiles set notification_mutes = '{}' where id in (v_a, v_b, v_c, v_x);
  update profiles set notification_mutes = '{messages}' where id = v_m;
  -- A's own request (never a production row); its trigger makes the plan
  insert into business_requests (requester_id, raw_text, category, latitude, longitude, expires_at)
    values (v_a, 'J-PM Saturday dinner', 'Coffee', 40.0, -75.0, now() + interval '1 day') returning id into v_req;
  select id into v_plan from plans where resulting_business_request_id = v_req;
  insert into plan_organizers (plan_id, user_id, added_by) values (v_plan, v_b, v_a), (v_plan, v_c, v_a), (v_plan, v_m, v_a);
  insert into blocks (blocker_id, blocked_id) values (v_c, v_b);

  -- 1. the roster the chat header shows the host (one source with the push recipients)
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  log := log || jsonb_build_array(jsonb_build_object('step', 'roster', 'ok', true, 'data', get_plan_participants(v_plan)));
  reset role;

  -- 2. A writes twice in a row (the app's own insert, under RLS)
  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_a, 'Table for 4 at 7?');
  insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_a, 'Or 7:30');
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'fromA', 'ok', true, 'data', (
    select coalesce(jsonb_agg(jsonb_build_object('to', o.recipient_id, 'title', o.title, 'body', o.body, 'data', o.data, 'status', o.status)), '[]')
    from push_outbox o where o.id > v_start and o.data->>'plan_id' = v_plan::text)));

  -- 3. B answers: A hears it, C doesn't (C blocked B), M stays muted
  select coalesce(max(id), 0) into v_start from push_outbox;
  perform set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_b, '7 works');
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'fromB', 'ok', true, 'data', (
    select coalesce(jsonb_agg(o.recipient_id), '[]') from push_outbox o where o.id > v_start and o.data->>'plan_id' = v_plan::text)));

  -- 4. a stranger cannot write into the chat, so cannot trigger a push
  perform set_config('request.jwt.claims', json_build_object('sub', v_x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_x, 'hi');
    log := log || jsonb_build_array(jsonb_build_object('step', 'stranger', 'ok', false));
  exception when others then
    log := log || jsonb_build_array(jsonb_build_object('step', 'stranger', 'ok', true));
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'meta', 'ok', true, 'data', jsonb_build_object('plan', v_plan, 'req', v_req, 'ids', jsonb_build_array(v_a, v_b, v_c, v_m, v_x))));`);
    s = stepMap(log);
    ids = s.meta.data.ids;
  }, 90000);

  test('the chat header roster (as the host sees it): host + the three organizers (one source with the recipients)', () => {
    const [a, b, c, m] = ids;
    const roster = s.roster.data.participants;
    expect(roster.map((p) => p.role)).toEqual(['host', 'organizer', 'organizer', 'organizer']);
    expect(roster[0].id).toBe(a);
    expect(roster.map((p) => p.id).sort()).toEqual([a, b, c, m].sort());
  });
  test('A writes twice: B and C get one push each (M muted Messages, A is the writer, X is not on the plan)', () => {
    const [, b, c] = ids;
    expect(s.fromA.data.map((p) => p.to).sort()).toEqual([b, c].sort());
    const p = s.fromA.data.find((x) => x.to === b);
    expect(p.title).toBe('J-PM Saturday dinner');
    expect(p.body).toMatch(/: Table for 4 at 7\?$/);
    expect(Object.keys(p.data).sort()).toEqual(['business_request_id', 'plan_id', 'type']);
    expect(p.data.type).toBe('plan_message');
    expect(p.data.business_request_id).toBe(s.meta.data.req);
    expect(p.status).toBe('retry'); // the test switch: kept in the outbox, never sent
  });
  test('B answers: only A gets it (C blocked B, a block is between two people), M stays muted', () => {
    const [a] = ids;
    expect(s.fromB.data).toEqual([a]);
  });
  test('a stranger cannot write into the plan chat', () => {
    expect(s.stranger.ok).toBe(true);
  });
  test('the queued payload opens that plan\'s chat; Messages switch, high priority, Reply button', async () => {
    const dest = await notificationDestination(s.fromA.data[0].data);
    expect(dest).toEqual({ name: 'PlanChat', params: { businessRequestId: s.meta.data.req } });
    expect(notificationGroupOf('plan_message')).toBe('messages');
    expect(notificationPriority('plan_message')).toBe('high');
    expect(NOTIFICATION_ACTION_BY_TYPE.plan_message).toBe('reply');
  });
});
