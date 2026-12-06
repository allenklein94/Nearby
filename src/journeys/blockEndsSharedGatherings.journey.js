// A block ends the other person's place at either person's not-yet-ended HOSTED gatherings (migration 20270451, owner
// 2026-12-06: R1, mandatory pre-launch safety requirement). Staged: run with it as JOURNEY_PRELUDE_FILE until live. Every
// block below is made the way a client can make one, under the real client role, in ONE rolled-back transaction:
//   a direct API insert into blocks (what a modified client sends) and the app's block_and_unmatch.
// People: H host, A approved, P pending, C checked in at a gathering under way, O unrelated approved, WL waitlisted
// (unblocked), T a third host, Q an inviter.
//   g1 (H, upcoming, 2 guests): A approved, O approved, WL waitlisted, P pending. H blocks A (direct insert) then P (RPC).
//   g2 (H, under way): C approved + checked in. C blocks H (the attendee blocks the host).
//   g3 (H, ended): A approved = history, kept.   g4 (T, upcoming): A and H both approved = kept (a third host).
//   g5 (A hosts, upcoming): H approved: removed too (either person's hosted gatherings).
//   g6 (H, upcoming): A marked Interested: removed. Invites H->A and Q->A for g1: expired, not declined.
//   Queued push to A about g1: dropped; queued push to O about g1: kept.
//   After the block A can't read g1, get its meet-up point, check in, read or write its chat, or write the row back
//   (join_gathering or a direct insert); C can't post in g2's chat; no client reads the removal record; unblocking restores nothing.
//   Recurring: the next occurrence's "It's happening again" push skips A (blocked with H) and reaches O.
// Fails on a database without 20270451 (A keeps g1 and its meet-up point).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql, LIFT_GATHERING_CREATION_LIMIT } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const PEOPLE = ['v_h', 'v_a', 'v_p', 'v_c', 'v_o', 'v_wl', 'v_t', 'v_q'];
const LABELS = PEOPLE.map((p) => `when ${p} then '${p.slice(2)}'`).join(' ');
const who = (col) => `(case ${col} ${LABELS} end)`;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then v_out := jsonb_build_object('error', sqlerrm);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const gathering = (v, host, cap = 'null', when = "now() + interval '2 days'") => `insert into gatherings (host_id, title, scheduled_at, duration_minutes, precise_lat, precise_lng, interest_tag, area, visibility, is_public, capacity)
    values (${host}, 'Block ends attendance', ${when}, 60, 10.02, -10.03, 'Coffee', 'j', 'everyone', true, ${cap}) returning id into ${v};`;
const rowsOf = (g) => `(select coalesce(jsonb_object_agg(${who('user_id')}, status), '{}') from gathering_interest where gathering_id = ${g})`;
const note = (step, value) => `select ${value} into v_out; log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;

d('journey: a block ends the other person\'s place at upcoming hosted gatherings, both directions (20270451)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(PEOPLE)}
      g1 uuid; g2 uuid; g3 uuid; g4 uuid; g5 uuid; g6 uuid; gr uuid; v_series uuid := gen_random_uuid(); v_out jsonb; v_n int; v_push_max bigint;`, `
  ${actorsSql({ people: PEOPLE })}
  ${LIFT_GATHERING_CREATION_LIMIT}
  ${gathering('g1', 'v_h', '3')}
  ${gathering('g2', 'v_h')}
  ${gathering('g3', 'v_h')}
  ${gathering('g4', 'v_t')}
  ${gathering('g5', 'v_a')}
  ${gathering('g6', 'v_h')}
  ${gathering('gr', 'v_h')}
  update gatherings set recurring_series_id = v_series, recurrence_rule = 'weekly' where id = gr;
  insert into gathering_interest (gathering_id, user_id, status, created_at) values
    (g1, v_a, 'approved', now() - interval '5 min'), (g1, v_o, 'approved', now() - interval '4 min'),
    (g1, v_wl, 'waitlisted', now() - interval '3 min'), (g1, v_p, 'pending', now() - interval '2 min'),
    (g2, v_c, 'approved', now()), (g3, v_a, 'approved', now()), (g4, v_a, 'approved', now()), (g4, v_h, 'approved', now()),
    (g5, v_h, 'approved', now()), (gr, v_a, 'approved', now()), (gr, v_o, 'approved', now());
  insert into gathering_interested (gathering_id, user_id) values (g6, v_a);
  insert into social_invites (inviter_id, invitee_id, invite_type, target_id) values (v_h, v_a, 'gathering', g1), (v_q, v_a, 'gathering', g1);
  insert into push_outbox (recipient_id, title, body, data) values
    (v_a, 'Reminder', 'Starts soon', jsonb_build_object('type', 'gathering_reminder', 'gathering_id', g1)),
    (v_o, 'Reminder', 'Starts soon', jsonb_build_object('type', 'gathering_reminder', 'gathering_id', g1));
  -- g2 under way with C checked in; g3 and gr ended
  update gatherings set scheduled_at = now() - interval '10 min' where id = g2;
  update gathering_interest set checked_in_at = now() - interval '5 min' where gathering_id = g2 and user_id = v_c;
  update gatherings set scheduled_at = now() - interval '3 days' where id in (g3, gr);

  -- baseline: A can read g1, get its meet-up point
  ${as('a_reads_g1_before', 'v_a', 'select count(*) into v_n from gatherings where id = g1', 'v_n')}
  ${as('a_point_before', 'v_a', 'select count(*) into v_n from get_gathering_meetup_point(g1)', 'v_n')}

  select coalesce(max(id), 0) into v_push_max from push_outbox;
  -- 1. H blocks A by a DIRECT API insert (a modified client), 2. H blocks P through the app's call, 3. C blocks H
  ${as('h_blocks_a_direct', 'v_h', 'insert into blocks (blocker_id, blocked_id) values (v_h, v_a)')}
  ${as('h_blocks_p_rpc', 'v_h', 'perform block_and_unmatch(v_p)')}
  ${as('c_blocks_h', 'v_c', 'perform block_and_unmatch(v_h)')}

  ${note('g1_after', rowsOf('g1'))}
  ${note('g2_after', rowsOf('g2'))}
  ${note('g3_after', rowsOf('g3'))}
  ${note('g4_after', rowsOf('g4'))}
  ${note('g5_after', rowsOf('g5'))}
  ${note('interested_after', '(select count(*) from gathering_interested where gathering_id = g6 and user_id = v_a)')}
  ${note('invites_after', `(select jsonb_agg(status order by status) from social_invites where invitee_id = v_a and target_id = g1)`)}
  ${note('outbox_a', `(select count(*) from push_outbox where recipient_id = v_a and data->>'gathering_id' = g1::text)`)}
  ${note('outbox_o', `(select count(*) from push_outbox where recipient_id = v_o and data->>'gathering_id' = g1::text)`)}
  ${note('no_push_to_removed', `(select count(*) from push_outbox where id > v_push_max and recipient_id in (v_a, v_p, v_c, v_h))`)}
  ${note('record', `(select jsonb_agg(jsonb_build_object('who', ${who('user_id')}, 'status', previous_status, 'checked_in', checked_in_at is not null, 'under_way', gathering_was_under_way, 'by', ${who('removed_by_block_of')}) order by ${who('user_id')}) from private.block_attendance_removals where gathering_id in (g1, g2, g5))`)}

  -- what A (and C) can still do: nothing about those gatherings
  ${as('a_reads_g1_after', 'v_a', 'select count(*) into v_n from gatherings where id = g1', 'v_n')}
  ${as('a_point_after', 'v_a', 'select count(*) into v_n from get_gathering_meetup_point(g1)', 'v_n')}
  ${as('a_check_in', 'v_a', 'perform check_in_to_gathering(g1)')}
  ${as('c_check_in', 'v_c', 'perform check_in_to_gathering(g2)')}
  ${as('c_point_after', 'v_c', 'select count(*) into v_n from get_gathering_meetup_point(g2)', 'v_n')}
  ${as('a_rejoin_while_blocked', 'v_a', 'perform join_gathering(g1)')}
  ${as('a_direct_insert', 'v_a', `insert into gathering_interest (gathering_id, user_id, status) values (g1, v_a, 'pending')`)}
  ${as('a_chat_read', 'v_a', 'select count(*) into v_n from gathering_messages where gathering_id = g1', 'v_n')}
  ${as('a_chat_send', 'v_a', `insert into gathering_messages (gathering_id, sender_id, content) values (g1, v_a, 'hello')`)}
  ${as('c_chat_send', 'v_c', `insert into gathering_messages (gathering_id, sender_id, content) values (g2, v_c, 'hello')`)}
  ${as('a_reads_record', 'v_a', 'select count(*) into v_n from private.block_attendance_removals', 'v_n')}
  ${as('h_reads_record', 'v_h', 'select count(*) into v_n from private.block_attendance_removals', 'v_n')}

  -- unblocking restores nothing
  ${as('h_unblocks_a', 'v_h', 'delete from blocks where blocker_id = v_h and blocked_id = v_a')}
  ${note('a_row_after_unblock', '(select count(*) from gathering_interest where gathering_id = g1 and user_id = v_a)')}

  -- recurring: the next occurrence is announced to O, never to A (blocked with H again for this check)
  insert into blocks (blocker_id, blocked_id) values (v_h, v_a);
  perform public.generate_next_recurring_gathering();
  ${note('recurring_push', `(select jsonb_build_object('o', (select count(*) from push_outbox po join gatherings g on g.id::text = po.data->>'gathering_id' where po.recipient_id = v_o and g.recurring_series_id = v_series and g.id <> gr), 'a', (select count(*) from push_outbox po join gatherings g on g.id::text = po.data->>'gathering_id' where po.recipient_id = v_a and g.recurring_series_id = v_series and g.id <> gr)))`)}`);
    s = stepMap(log);
  }, 60000);

  test('baseline: before the block A reads g1 and its meet-up point', () => {
    expect(s.a_reads_g1_before.data).toBe(1);
    expect(s.a_point_before.data).toBeGreaterThan(0);
  });
  test('every client block path works and ends attendance (direct insert, block_and_unmatch, attendee blocks host)', () => {
    expect(s.h_blocks_a_direct.data).toBe('ok');
    expect(s.h_blocks_p_rpc.data).toBe('ok');
    expect(s.c_blocks_h.data).toBe('ok');
    expect(s.g1_after.data).toEqual({ o: 'approved', wl: 'approved' }); // A + P gone, the freed seat went to WL
    expect(s.g2_after.data).toEqual({}); // under way: C gone too
    expect(s.g5_after.data).toEqual({}); // H removed from the gathering A hosts
  });
  test('history and third-party gatherings are kept', () => {
    expect(s.g3_after.data).toEqual({ a: 'approved' });
    expect(s.g4_after.data).toEqual({ a: 'approved', h: 'approved' });
  });
  test('Interested, invitations and queued pushes about those gatherings are cleared; others kept; nothing announced', () => {
    expect(s.interested_after.data).toBe(0);
    expect(s.invites_after.data).toEqual(['expired', 'expired']);
    expect(s.outbox_a.data).toBe(0);
    expect(s.outbox_o.data).toBe(1);
    expect(s.no_push_to_removed.data).toBe(0);
  });
  test('a private record of each removal is kept (incl. the check-in of a gathering under way)', () => {
    expect(s.record.data).toEqual([
      { who: 'a', status: 'approved', checked_in: false, under_way: false, by: 'h' },
      { who: 'c', status: 'approved', checked_in: true, under_way: true, by: 'c' },
      { who: 'h', status: 'approved', checked_in: false, under_way: false, by: 'h' },
      { who: 'p', status: 'pending', checked_in: false, under_way: false, by: 'h' },
    ]);
  });
  test('after the block: no gathering row, no meet-up point, no check-in, no rejoin', () => {
    expect(s.a_reads_g1_after.data).toBe(0);
    expect(s.a_point_after.data).toBe(0);
    expect(s.a_check_in.data).toHaveProperty('error');
    expect(s.c_check_in.data).toHaveProperty('error');
    expect(s.c_point_after.data).toBe(0);
    expect(s.a_rejoin_while_blocked.data).toHaveProperty('error');
    expect(s.a_direct_insert.data).toHaveProperty('error'); // a modified client can't write the row back
  });
  test('the gathering chat closes with the attendance (read and send), for the blocked and the blocking attendee', () => {
    expect(s.a_chat_read.data).toBe(0);
    expect(s.a_chat_send.data).toHaveProperty('error');
    expect(s.c_chat_send.data).toHaveProperty('error');
  });
  test('the removal record is never readable by a client (no grant)', () => {
    expect(s.a_reads_record.data.error).toMatch(/permission denied/);
    expect(s.h_reads_record.data.error).toMatch(/permission denied/);
  });
  test('unblocking restores nothing', () => {
    expect(s.h_unblocks_a.data).toBe('ok');
    expect(s.a_row_after_unblock.data).toBe(0);
  });
  test('recurring: the next occurrence is announced to O, never to someone blocked with the host', () => {
    expect(s.recurring_push.data).toEqual({ o: 1, a: 0 });
  });
});
