// Account deletion leaves no notification addressed to the person and no id in the event log (20270454). One rolled-back
// transaction: D and F; a notification to D (queued + pending), an event-layer notification to D, an event D caused, and a
// notification to F about D; D's profile + sign-in go (as delete-account does); then what remains is read.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: account deletion clears notifications addressed to the person', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      v_d uuid := gen_random_uuid(); v_f uuid := gen_random_uuid(); v_ev bigint;`, `
  insert into auth.users (id, aud, role, email) values (v_d, 'authenticated', 'authenticated', v_d || '@adn.test'), (v_f, 'authenticated', 'authenticated', v_f || '@adn.test');
  insert into profiles (id, display_name, birthdate) values (v_d, 'ADN-D', date '1990-01-01'), (v_f, 'ADN-F', date '1990-01-01');
  insert into push_outbox (recipient_id, title, body, status) values
    (v_d, 'F', 'a message F sent to D', 'queued'), (v_d, 'Reminder', 'pending to D', 'pending'), (v_f, 'D', 'a message D sent to F', 'queued');
  insert into domain_events (type, object_kind, object_id, actor_id, source, payload, idempotency_key)
    values ('GATHERING_CREATED', 'gathering', gen_random_uuid(), v_d, 'journey', '{}'::jsonb, 'adn-' || v_d) returning id into v_ev;
  insert into domain_event_notifications (event_id, recipient_id, notification_type, outcome) values (v_ev, v_d, 'journey_test', 'sent');
  log := log || jsonb_build_array(jsonb_build_object('step', 'before', 'ok', true, 'data', jsonb_build_object(
    'toD', (select count(*) from push_outbox where recipient_id = v_d),
    'eventNotes', (select count(*) from domain_event_notifications where recipient_id = v_d),
    'actor', (select count(*) from domain_events where actor_id = v_d))));
  delete from profiles where id = v_d;
  delete from auth.users where id = v_d;
  log := log || jsonb_build_array(jsonb_build_object('step', 'after', 'ok', true, 'data', jsonb_build_object(
    'toD', (select count(*) from push_outbox where recipient_id = v_d),
    'eventNotes', (select count(*) from domain_event_notifications where recipient_id = v_d),
    'actor', (select count(*) from domain_events where actor_id = v_d),
    'eventKept', (select count(*) from domain_events where id = v_ev),
    'toF', (select count(*) from push_outbox where recipient_id = v_f))));`);
    s = stepMap(log);
  }, 90000);

  test('baseline: D has notifications and an event', () => {
    expect(s.before.data).toEqual({ toD: 2, eventNotes: 1, actor: 1 });
  });
  test('after deletion nothing is addressed to D and the event log no longer names D', () => {
    expect(s.after.data.toD).toBe(0);
    expect(s.after.data.eventNotes).toBe(0);
    expect(s.after.data.actor).toBe(0);
  });
  test('the event itself stays (for counting) and F\'s own notification is untouched', () => {
    expect(s.after.data.eventKept).toBe(1);
    expect(s.after.data.toF).toBe(1);
  });
});
