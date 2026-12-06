// A block is one platform-wide rule for every shared plan (migration 20270452, owner 2026-12-06: Group Plans, Shared Nights,
// Group Occasion Plans and every other shared planning surface; mandatory pre-launch safety requirement). Staged: run with
// 20270451 + 20270452 as JOURNEY_PRELUDE_FILE until live. Blocks are made the way a client makes them, under the real client
// role, in ONE rolled-back transaction: a direct API insert into blocks (I blocks A) and the app's block_and_unmatch (B blocks I:
// the participant blocks the organizer).
// People: I organizer, A blocked by I, B blocks I, O unrelated participant, T a third-party organizer, W business owner.
//   GP1 group plan (I initiates, pending, tomorrow): I, A, O accepted -> A removed, O kept.
//   GP2 group plan (I, confirmed + BOOKED offer): A accepted + confirmed the offer -> A removed, A's confirmation KEPT
//       (transaction record), booking untouched; A loses the resulting request and its offers.
//   GP3 group plan (T initiates): T, I, A accepted -> nobody removed; I and A don't see each other in the roster, T sees both.
//   OP1 occasion plan (I hosts, voting): A joined + voted, O joined, B joined, T joined organizer -> A + B removed (A's vote
//       gone), O + T kept; afterwards neither I nor T (organizer) can bring A back.
//   OP2 occasion plan (T hosts): I + A joined, A proposed an option -> nobody removed; I doesn't see A, sees no proposer.
//   OP3 occasion plan (I hosts, surprise for A): reveal never adds or tells A.
//   PL1 business-request plan (I hosts): A co-organizer -> removed; I can't add A back.
//   PL3 business-request plan (T hosts): I + A co-organizers, A wrote in the chat -> nobody removed; I doesn't see A in the
//       participants, organizers or chat; T sees A's message.
//   SN shared night (A created, shared with I) -> I's share removed.
//   Queued push to A about GP1 dropped, to O kept; nothing new pushed to I, A or B; no client reads the removal record;
//   unblocking restores nothing.
// Fails on a database without 20270452 (A keeps GP1, OP1, PL1; I reads A's chat line in PL3).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const PEOPLE = ['v_i', 'v_a', 'v_b', 'v_o', 'v_t', 'v_w'];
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
const note = (step, value) => `select ${value} into v_out; log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
const tryAsServer = (step, stmt) => `begin ${stmt}; v_out := to_jsonb('ok'::text);
  exception when others then v_out := jsonb_build_object('error', sqlerrm);
  end;
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
const req = (v, requester, extra = '') => `insert into business_requests (requester_id, raw_text, category, latitude, longitude, expires_at${extra ? ', group_plan_id' : ''})
    values (${requester}, 'Journey request', 'Coffee', 40.0, -75.0, now() + interval '2 days'${extra ? `, ${extra}` : ''}) returning id into ${v};`;
const gpRoster = (gp) => `(select coalesce(jsonb_object_agg(${who('user_id')}, status), '{}') from group_plan_participants where proposal_id = ${gp})`;
const opRoster = (op) => `(select coalesce(jsonb_object_agg(${who('user_id')}, status), '{}') from occasion_group_plan_participants where group_plan_id = ${op})`;
const names = (json) => `(select coalesce(jsonb_agg(${who('(x->>\'id\')::uuid')} order by ${who('(x->>\'id\')::uuid')}), '[]') from jsonb_array_elements(${json}) x)`;

d('journey: a block ends the other person\'s place in plans either one organizes; third-party plans hide each from the other (20270452)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(PEOPLE)}
      v_partner uuid := gen_random_uuid();
      gp1 uuid; gp2 uuid; gp3 uuid; op1 uuid; op2 uuid; op3 uuid; opt1 uuid; opt2 uuid; pl1 uuid; pl3 uuid; sn uuid;
      r_i1 uuid; r_a1 uuid; r_o1 uuid; r_i2 uuid; r_a2 uuid; r_g2 uuid; r_t3 uuid; r_i3 uuid; r_a3 uuid; rb1 uuid; rb3 uuid;
      v_offer uuid; v_out jsonb; v_n int; v_j jsonb; v_push_max bigint;`, `
  ${actorsSql({ people: PEOPLE, friends: [['v_i', 'v_a'], ['v_t', 'v_a'], ['v_i', 'v_t']], business: { owner: 'v_w', partner: 'v_partner' } })}

  -- GP1: I initiates, pending, tomorrow; I, A, O accepted
  ${req('r_i1', 'v_i')} ${req('r_a1', 'v_a')} ${req('r_o1', 'v_o')}
  insert into group_plan_proposals (initiator_id, category, date, status, expires_at) values (v_i, 'Coffee', current_date + 1, 'pending', now() + interval '2 days') returning id into gp1;
  insert into group_plan_participants (proposal_id, user_id, source_request_id, status) values
    (gp1, v_i, r_i1, 'accepted'), (gp1, v_a, r_a1, 'accepted'), (gp1, v_o, r_o1, 'accepted');

  -- GP2: I initiates, confirmed, an offer on its request is BOOKED; A confirmed it
  ${req('r_i2', 'v_i')} ${req('r_a2', 'v_a')}
  insert into group_plan_proposals (initiator_id, category, date, status, expires_at) values (v_i, 'Coffee', current_date + 1, 'confirmed', now() + interval '2 days') returning id into gp2;
  ${req('r_g2', 'v_i', 'gp2')}
  update group_plan_proposals set resulting_request_id = r_g2, confirmed_at = now() where id = gp2;
  insert into group_plan_participants (proposal_id, user_id, source_request_id, status) values (gp2, v_i, r_i2, 'accepted'), (gp2, v_a, r_a2, 'accepted');
  insert into business_request_offers (request_id, partner_id, status, offer_type, offer_description)
    values (r_g2, v_partner, 'accepted', 'standard', 'Table for the group.')
    on conflict (request_id, partner_id) do update set status = 'accepted', offer_type = 'standard', offer_description = 'Table for the group.'
    returning id into v_offer;
  insert into group_plan_offer_confirmations (proposal_id, offer_id, user_id) values (gp2, v_offer, v_i), (gp2, v_offer, v_a);

  -- GP3: T initiates (third party); T, I, A accepted
  ${req('r_t3', 'v_t')} ${req('r_i3', 'v_i')} ${req('r_a3', 'v_a')}
  insert into group_plan_proposals (initiator_id, category, date, status, expires_at) values (v_t, 'Coffee', current_date + 1, 'pending', now() + interval '2 days') returning id into gp3;
  insert into group_plan_participants (proposal_id, user_id, source_request_id, status) values
    (gp3, v_t, r_t3, 'accepted'), (gp3, v_i, r_i3, 'accepted'), (gp3, v_a, r_a3, 'accepted');

  -- OP1: I hosts, voting; A joined + voted, O joined, B joined, T joined organizer
  insert into occasion_group_plans (host_id, occasion_type, title, scheduled_date) values (v_i, 'birthday', 'Journey birthday', current_date + 5) returning id into op1;
  insert into occasion_group_plan_participants (group_plan_id, user_id, status, is_organizer) values
    (op1, v_a, 'joined', false), (op1, v_o, 'joined', false), (op1, v_b, 'joined', false), (op1, v_t, 'joined', true);
  insert into occasion_group_plan_options (group_plan_id, activity_type, label, proposed_by) values (op1, 'dinner', 'Dinner', v_i) returning id into opt1;
  insert into occasion_group_plan_votes (option_id, voter_id) values (opt1, v_a), (opt1, v_o);

  -- OP2: T hosts (third party); I + A joined, A proposed an option
  insert into occasion_group_plans (host_id, occasion_type, title, scheduled_date) values (v_t, 'birthday', 'Journey birthday 2', current_date + 5) returning id into op2;
  insert into occasion_group_plan_participants (group_plan_id, user_id, status) values (op2, v_i, 'joined'), (op2, v_a, 'joined');
  insert into occasion_group_plan_options (group_plan_id, activity_type, label, proposed_by) values (op2, 'party', 'Party', v_a) returning id into opt2;

  -- OP3: I hosts a surprise for A
  insert into occasion_group_plans (host_id, occasion_type, title, scheduled_date, surprise_mode, who_for_friend_id, who_for_name)
    values (v_i, 'birthday', 'Journey surprise', current_date + 5, true, v_a, 'A') returning id into op3;

  -- PL1: I's business-request plan (made by the request's own trigger), A co-organizer
  ${req('rb1', 'v_i')}
  select id into pl1 from plans where resulting_business_request_id = rb1;
  insert into plan_organizers (plan_id, user_id, added_by) values (pl1, v_a, v_i);

  -- PL3: T's business-request plan, I + A co-organizers, A and T wrote in its chat
  ${req('rb3', 'v_t')}
  select id into pl3 from plans where resulting_business_request_id = rb3;
  insert into plan_organizers (plan_id, user_id, added_by) values (pl3, v_i, v_t), (pl3, v_a, v_t);
  insert into plan_messages (plan_id, sender_id, body) values (pl3, v_a, 'from A'), (pl3, v_t, 'from T');

  -- SN: A's shared night, shared with I
  insert into plans (plan_type, created_by, title, status, scheduled_at) values ('experience', v_a, 'Journey night', 'confirmed', now() + interval '2 days') returning id into sn;
  insert into plan_shares (plan_id, user_id, added_by) values (sn, v_i, v_a);

  insert into push_outbox (recipient_id, title, body, data) values
    (v_a, 'Group plan', 'Update', jsonb_build_object('type', 'group_plan_invite', 'proposal_id', gp1)),
    (v_o, 'Group plan', 'Update', jsonb_build_object('type', 'group_plan_invite', 'proposal_id', gp1));

  -- baseline: before the block I reads A's chat line in PL3, A reads GP2's request
  ${as('i_chat_before', 'v_i', `select count(*) into v_n from plan_messages where plan_id = pl3 and sender_id = v_a`, 'v_n')}
  ${as('a_request_before', 'v_a', 'select count(*) into v_n from business_requests where id = r_g2', 'v_n')}

  select coalesce(max(id), 0) into v_push_max from push_outbox;
  ${as('i_blocks_a_direct', 'v_i', 'insert into blocks (blocker_id, blocked_id) values (v_i, v_a)')}
  ${as('b_blocks_i_rpc', 'v_b', 'perform block_and_unmatch(v_i)')}

  ${note('gp1_after', gpRoster('gp1'))}
  ${note('gp2_after', gpRoster('gp2'))}
  ${note('gp3_after', gpRoster('gp3'))}
  ${note('op1_after', opRoster('op1'))}
  ${note('op2_after', opRoster('op2'))}
  ${note('op1_votes', `(select coalesce(jsonb_agg(${who('voter_id')} order by ${who('voter_id')}), '[]') from occasion_group_plan_votes where option_id = opt1)`)}
  ${note('gp2_booking', `(select jsonb_build_object('offer', (select status from business_request_offers where id = v_offer), 'confirmations', (select jsonb_agg(${who('user_id')} order by ${who('user_id')}) from group_plan_offer_confirmations where proposal_id = gp2)))`)}
  ${note('pl1_organizers', `(select coalesce(jsonb_agg(${who('user_id')} order by ${who('user_id')}), '[]') from plan_organizers where plan_id = pl1)`)}
  ${note('pl3_organizers', `(select coalesce(jsonb_agg(${who('user_id')} order by ${who('user_id')}), '[]') from plan_organizers where plan_id = pl3)`)}
  ${note('sn_shares', '(select count(*) from plan_shares where plan_id = sn)')}
  ${note('outbox', `(select jsonb_build_object('a', (select count(*) from push_outbox where recipient_id = v_a and data->>'proposal_id' = gp1::text), 'o', (select count(*) from push_outbox where recipient_id = v_o and data->>'proposal_id' = gp1::text)))`)}
  ${note('no_new_push', `(select count(*) from push_outbox where id > v_push_max and recipient_id in (v_i, v_a, v_b))`)}
  if to_regclass('private.block_plan_removals') is not null then
    ${note('record', `(select jsonb_agg(jsonb_build_object('kind', kind, 'who', ${who('user_id')}, 'by', ${who('removed_by_block_of')}, 'booked', detail->'booked') order by kind, ${who('user_id')}, detail->>'booked') from private.block_plan_removals where user_id in (v_a, v_b, v_i))`)}
  else
  ${note('record', 'null::jsonb')}
  end if;

  -- A after the block: none of I's plans, nor their request, offers or roster
  ${as('a_reads_gp1', 'v_a', 'select count(*) into v_n from group_plan_proposals where id = gp1', 'v_n')}
  ${as('a_reads_gp2_request', 'v_a', 'select count(*) into v_n from business_requests where id = r_g2', 'v_n')}
  ${as('a_reads_gp2_offers', 'v_a', 'select count(*) into v_n from business_request_offers where request_id = r_g2', 'v_n')}
  ${as('a_op1_detail', 'v_a', 'perform get_occasion_group_plan_detail(op1)')}
  ${as('b_op1_detail', 'v_b', 'perform get_occasion_group_plan_detail(op1)')}
  ${as('a_pl1_participants', 'v_a', 'perform get_plan_participants(pl1)')}
  ${as('i_shared_night', 'v_i', 'select get_shared_night(sn) into v_j', 'v_j')}

  -- third-party plans: nobody removed, each hidden from the other; the organizer still sees both
  ${as('i_gp3_roster', 'v_i', `select coalesce(jsonb_agg(${who('user_id')} order by ${who('user_id')}), '[]') into v_j from group_plan_participants where proposal_id = gp3`, 'v_j')}
  ${as('t_gp3_roster', 'v_t', `select coalesce(jsonb_agg(${who('user_id')} order by ${who('user_id')}), '[]') into v_j from group_plan_participants where proposal_id = gp3`, 'v_j')}
  ${as('i_op2_detail', 'v_i', 'select get_occasion_group_plan_detail(op2) into v_j', `jsonb_build_object('people', (select coalesce(jsonb_agg(${who("(x->>'userId')::uuid")} order by ${who("(x->>'userId')::uuid")}), '[]') from jsonb_array_elements(v_j->'participants') x), 'proposers', (select jsonb_agg(x->'proposedBy') from jsonb_array_elements(v_j->'options') x))`)}
  ${as('i_pl3_chat', 'v_i', `select coalesce(jsonb_agg(body order by body), '[]') into v_j from plan_messages where plan_id = pl3`, 'v_j')}
  ${as('t_pl3_chat', 'v_t', `select coalesce(jsonb_agg(body order by body), '[]') into v_j from plan_messages where plan_id = pl3`, 'v_j')}
  ${as('i_pl3_participants', 'v_i', 'select get_plan_participants(pl3) into v_j', names("v_j->'participants'"))}
  ${as('i_pl3_organizers', 'v_i', 'select get_plan_organizers(rb3) into v_j', names("v_j->'organizers'"))}

  -- nobody brings A back while blocked: host, organizer, co-organizer add, surprise reveal, a direct server-side insert
  ${as('i_invites_a', 'v_i', 'perform invite_more_to_occasion_group_plan(op1, array[v_a])')}
  ${as('t_invites_a', 'v_t', 'perform invite_more_to_occasion_group_plan(op1, array[v_a])')}
  ${note('op1_a_after_invites', '(select count(*) from occasion_group_plan_participants where group_plan_id = op1 and user_id = v_a)')}
  ${as('i_adds_a_organizer', 'v_i', 'perform add_plan_organizer(rb1, v_a)')}
  ${as('i_reveals_op3', 'v_i', 'perform reveal_occasion_group_plan(op3)')}
  ${note('op3_a', '(select count(*) from occasion_group_plan_participants where group_plan_id = op3 and user_id = v_a)')}
  ${tryAsServer('server_insert_guard', "insert into group_plan_participants (proposal_id, user_id, source_request_id, status) values (gp1, v_a, r_a1, 'accepted')")}
  ${tryAsServer('server_share_guard', 'insert into plan_shares (plan_id, user_id, added_by) values (sn, v_i, v_a)')}
  ${as('a_reads_record', 'v_a', 'select count(*) into v_n from private.block_plan_removals', 'v_n')}
  ${note('no_push_after_actions', `(select count(*) from push_outbox where id > v_push_max and recipient_id = v_a)`)}

  -- unblocking restores nothing
  ${as('i_unblocks_a', 'v_i', 'delete from blocks where blocker_id = v_i and blocked_id = v_a')}
  ${note('after_unblock', `(select jsonb_build_object('gp1', (select count(*) from group_plan_participants where proposal_id = gp1 and user_id = v_a), 'op1', (select count(*) from occasion_group_plan_participants where group_plan_id = op1 and user_id = v_a), 'pl1', (select count(*) from plan_organizers where plan_id = pl1 and user_id = v_a), 'sn', (select count(*) from plan_shares where plan_id = sn)))`)}`);
    s = stepMap(log);
  }, 60000);

  test('baseline: before the block I reads A\'s chat line and A reads the group\'s request', () => {
    expect(s.i_chat_before.data).toBe(1);
    expect(s.a_request_before.data).toBe(1);
  });
  test('both client block paths work (direct insert by the organizer, block_and_unmatch by a participant)', () => {
    expect(s.i_blocks_a_direct.data).toBe('ok');
    expect(s.b_blocks_i_rpc.data).toBe('ok');
  });
  test('plans either one organizes: the other person\'s place ends; unrelated participants kept', () => {
    expect(s.gp1_after.data).toEqual({ i: 'accepted', o: 'accepted' });
    expect(s.gp2_after.data).toEqual({ i: 'accepted' });
    expect(s.op1_after.data).toEqual({ o: 'joined', t: 'joined' }); // A (blocked by host) and B (blocked the host) gone
    expect(s.op1_votes.data).toEqual(['o']);
    expect(s.pl1_organizers.data).toEqual([]);
    expect(s.sn_shares.data).toBe(0);
  });
  test('a booked group plan: the booking and A\'s confirmation are kept as the transaction record', () => {
    expect(s.gp2_booking.data).toEqual({ offer: 'accepted', confirmations: ['a', 'i'] });
  });
  test('third-party plans: nobody removed', () => {
    expect(s.gp3_after.data).toEqual({ a: 'accepted', i: 'accepted', t: 'accepted' });
    expect(s.op2_after.data).toEqual({ a: 'joined', i: 'joined' });
    expect(s.pl3_organizers.data).toEqual(['a', 'i']);
  });
  test('third-party plans: each hidden from the other in rosters, organizer lists, proposers and the chat', () => {
    expect(s.i_gp3_roster.data).toEqual(['i', 't']);
    expect(s.t_gp3_roster.data).toEqual(['a', 'i', 't']);
    expect(s.i_op2_detail.data).toEqual({ people: ['i'], proposers: [null] });
    expect(s.i_pl3_chat.data).toEqual(['from T']);
    expect(s.t_pl3_chat.data).toEqual(['from A', 'from T']);
    expect(s.i_pl3_participants.data).toEqual(['i', 't']);
    expect(s.i_pl3_organizers.data).toEqual(['i']);
  });
  test('the removed person loses the plan, its request and offers, the roster and the shared night', () => {
    expect(s.a_reads_gp1.data).toBe(0);
    expect(s.a_reads_gp2_request.data).toBe(0);
    expect(s.a_reads_gp2_offers.data).toBe(0);
    expect(s.a_op1_detail.data).toHaveProperty('error');
    expect(s.b_op1_detail.data).toHaveProperty('error');
    expect(s.a_pl1_participants.data).toHaveProperty('error');
    expect(s.i_shared_night.data).toBeNull();
  });
  test('queued pushes about the plan to the removed person dropped; nothing announced to anyone', () => {
    expect(s.outbox.data).toEqual({ a: 0, o: 1 });
    expect(s.no_new_push.data).toBe(0);
    expect(s.no_push_after_actions.data).toBe(0);
  });
  test('a private record of each removal, who blocked, and whether the plan was booked', () => {
    expect(s.record.data).toEqual([
      { kind: 'group_plan_participant', who: 'a', by: 'i', booked: false },
      { kind: 'group_plan_participant', who: 'a', by: 'i', booked: true },
      { kind: 'occasion_plan_participant', who: 'a', by: 'i', booked: null },
      { kind: 'occasion_plan_participant', who: 'b', by: 'b', booked: null },
      { kind: 'plan_organizer', who: 'a', by: 'i', booked: null },
      { kind: 'plan_share', who: 'i', by: 'i', booked: null },
    ]);
    expect(s.a_reads_record.data.error).toMatch(/permission denied/);
  });
  test('nobody brings the blocked person back: host or organizer invite, co-organizer add, surprise reveal, any server insert', () => {
    expect(s.i_invites_a.data).toBe('ok'); // skipped silently, like every other blocked invitee
    expect(s.t_invites_a.data).toBe('ok');
    expect(s.op1_a_after_invites.data).toBe(0);
    expect(s.i_adds_a_organizer.data).toHaveProperty('error');
    expect(s.op3_a.data).toBe(0);
    expect(s.server_insert_guard.data).toHaveProperty('error');
    expect(s.server_share_guard.data).toHaveProperty('error');
  });
  test('unblocking restores nothing', () => {
    expect(s.i_unblocks_a.data).toBe('ok');
    expect(s.after_unblock.data).toEqual({ gp1: 0, op1: 0, pl1: 0, sn: 0 });
  });
});
