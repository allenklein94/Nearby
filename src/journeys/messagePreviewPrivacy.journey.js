// Message previews are off unless the person turns them on (owner, 2026-12-06, Round 6; 20270456). Proven on what the
// database writes to push_outbox, i.e. exactly what would be handed to the push provider (Expo):
//   * a new account starts with previews off; a 1:1 message, a photo message and a group-plan message each reach the other
//     person as title 'Nearby' / body 'You have a new message.', with no message text, sender name or plan title anywhere
//     in title, body or data (data keeps only ids, so the tap still opens the right chat);
//   * the person turns previews on themselves (the app's own update) -> the sender's name and the text appear again;
//   * another account can neither read nor change someone's choice, and cannot call the shared rule;
//   * a disappearing chat (24-hour, instant or the older flag) stays generic even with previews on.
// One rolled-back transaction; app.push_handoff_test_failure keeps every push in the outbox (never sent).
// Not covered (device only): how the generic notification looks on a phone; the Settings switch itself.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}

const OUTBOX = (step, where) => `
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', (
    select coalesce(jsonb_agg(jsonb_build_object('to_b', o.recipient_id = v_b, 'title', o.title, 'body', o.body,
      'leak', (o.title || ' ' || o.body || ' ' || o.data::text) ~* '(MPV-SECRET|MPV-PLAN|Journey )',
      'type', o.data->>'type', 'hasId', coalesce(o.data ? 'match_id', false) or coalesce(o.data ? 'plan_id', false)) order by o.id), '[]')
    from push_outbox o where o.id > v_start and ${where})));
  select coalesce(max(id), 0) into v_start from push_outbox;`;

d('journey: message previews stay off unless the person turns them on', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b', 'v_c'])}
      v_m uuid; v_req uuid; v_plan uuid; v_start bigint; v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_c'] })}
  perform set_config('app.push_handoff_test_failure', 'on', true);
  update profiles set notify_dating = true, notification_mutes = '{}' where id in (v_a, v_b, v_c);
  log := log || jsonb_build_array(jsonb_build_object('step', 'default', 'ok', true, 'data', (
    select jsonb_agg(show_message_previews) from profiles where id in (v_a, v_b, v_c))));
  insert into matches (user_a, user_b) values (v_a, v_b) returning id into v_m;
  insert into business_requests (requester_id, raw_text, category, latitude, longitude, expires_at)
    values (v_a, 'MPV-PLAN dinner', 'Coffee', 40.0, -75.0, now() + interval '1 day') returning id into v_req;
  select id into v_plan from plans where resulting_business_request_id = v_req;
  update plans set title = 'MPV-PLAN title' where id = v_plan;
  insert into plan_organizers (plan_id, user_id, added_by) values (v_plan, v_b, v_a);
  select coalesce(max(id), 0) into v_start from push_outbox;

  -- previews off (default): text, photo and plan messages from A
  ${as('sendText', 'v_a', `insert into messages (match_id, sender_id, body) values (v_m, v_a, 'MPV-SECRET meet at the pier')`)}
  ${OUTBOX('offText', `o.data->>'match_id' = v_m::text`)}
  ${as('sendPhoto', 'v_a', `insert into messages (match_id, sender_id, body, media_url, media_type) values (v_m, v_a, '', 'chat/x.jpg', 'image')`)}
  ${OUTBOX('offPhoto', `o.data->>'match_id' = v_m::text`)}
  ${as('sendPlan', 'v_a', `insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_a, 'MPV-SECRET table for 4')`)}
  ${OUTBOX('offPlan', `o.data->>'plan_id' = v_plan::text`)}

  -- C can't read or change B's choice, nor call the shared rule
  ${as('cReads', 'v_c', `perform show_message_previews from profiles where id = v_b`)}
  ${as('cWrites', 'v_c', `update profiles set show_message_previews = true where id = v_b`, `(select show_message_previews from profiles where id = v_b)`)}
  log := log || jsonb_build_array(jsonb_build_object('step', 'bAfterC', 'ok', true, 'data', (select show_message_previews from profiles where id = v_b)));
  ${as('cHelper', 'v_c', `perform private.message_push_text(v_b, 'x', 'y', false)`)}

  -- B turns previews on (the app's own update)
  ${as('bOn', 'v_b', `update profiles set show_message_previews = true where id = v_b`)}
  ${as('sendText2', 'v_a', `insert into messages (match_id, sender_id, body) values (v_m, v_a, 'MPV-SECRET see you')`)}
  ${OUTBOX('onText', `o.data->>'match_id' = v_m::text`)}
  -- a disappearing chat stays generic even with previews on (24-hour mode, instant mode, and the older flag)
  update matches set disappearing_mode = '24h' where id = v_m;
  ${as('sendGone24', 'v_a', `insert into messages (match_id, sender_id, body) values (v_m, v_a, 'MPV-SECRET gone tomorrow')`)}
  ${OUTBOX('gone24', `o.data->>'match_id' = v_m::text`)}
  update matches set disappearing_mode = 'instant' where id = v_m;
  ${as('sendGoneNow', 'v_a', `insert into messages (match_id, sender_id, body) values (v_m, v_a, 'MPV-SECRET gone now')`)}
  ${OUTBOX('goneNow', `o.data->>'match_id' = v_m::text`)}
  update matches set disappearing_mode = 'off', disappearing_messages_enabled = true where id = v_m;
  ${as('sendGoneOld', 'v_a', `insert into messages (match_id, sender_id, body) values (v_m, v_a, 'MPV-SECRET old flag')`)}
  ${OUTBOX('goneOld', `o.data->>'match_id' = v_m::text`)}
  -- the plan chat sends at most one push per person per plan per 2 minutes (dedupe key); free it so the second message pushes
  delete from push_outbox where data->>'plan_id' = v_plan::text;
  ${as('sendPlan2', 'v_a', `insert into plan_messages (plan_id, sender_id, body) values (v_plan, v_a, 'MPV-SECRET 7:30')`)}
  ${OUTBOX('onPlan', `o.data->>'plan_id' = v_plan::text`)}`);
    s = stepMap(log);
  }, 90000);

  const generic = { to_b: true, title: 'Nearby', body: 'You have a new message.', leak: false, hasId: true };
  test('every account starts with previews off', () => {
    expect(s.default.data).toEqual([false, false, false]);
  });
  test('previews off: a text message reaches the provider as generic text, no sender, no content, ids kept', () => {
    expect(s.sendText.data).toBe('ok');
    expect(s.offText.data).toEqual([{ ...generic, type: 'message' }]);
  });
  test('the photo message was accepted', () => {
    expect(s.sendPhoto.data).toBe('ok');
  });
  test('previews off: a photo message is generic too (no "Sent a photo" with a name)', () => {
    expect(s.offPhoto.data).toEqual([{ ...generic, type: 'message' }]);
  });
  test('previews off: a group-plan message carries neither the text, the sender nor the plan title', () => {
    expect(s.offPlan.data).toEqual([{ ...generic, type: 'plan_message' }]);
  });
  test('another account can neither read nor change the choice, nor call the shared rule', () => {
    expect(s.cReads.data).toBe('42501');
    expect(s.bAfterC.data).toBe(false);
    expect(s.cHelper.data).toBe('42501');
  });
  test('a disappearing chat is always generic, even with previews on (24 h, instant, older flag)', () => {
    for (const k of ['gone24', 'goneNow', 'goneOld']) expect(s[k].data).toEqual([{ ...generic, type: 'message' }]);
  });
  test('previews on (the person chose it): the sender and the text appear again', () => {
    expect(s.bOn.data).toBe('ok');
    expect(s.onText.data).toHaveLength(1);
    expect(s.onText.data[0].body).toBe('MPV-SECRET see you');
    expect(s.onText.data[0].title).toMatch(/^Journey /);
    expect(s.onPlan.data[0].title).toBe('MPV-PLAN title');
    expect(s.onPlan.data[0].body).toMatch(/^Journey .*: MPV-SECRET 7:30$/);
  });
});
