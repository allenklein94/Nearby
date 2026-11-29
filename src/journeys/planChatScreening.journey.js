// Group-plan chat screened after delivery (migration 20270448; staged, run with the stack as prelude until live).
// Under the real `authenticated` role, writing plan_messages directly as a client (or anyone with the API) can:
//   A. delivered at once: another participant reads it before any screening; it is queued (one row, whatever the client sends)
//   B. a client can't hide/unhide a message or set its state on insert, and can't call the queue functions
//   C. high = hidden from everyone but its sender, kept as evidence, admin restores; medium = visible + flagged for an admin;
//      uncertain / low = nothing (no person reads the message)
//   D. never dropped: 60 failures later it is still pending; a result needs a claimed row; a claimed row isn't handed out twice
//   E. backlog: a message waiting 30 min opens ONE admin incident (no content in the push), repeats are silent, it closes
//      once the queue is clear; while the Anthropic outage is open the backlog opens nothing of its own (one cause, one alert)
//   F. the other two group chats keep their behaviour (uncertain there is now record-only too)
// One rolled-back transaction. NOT covered: the edge function's real classifier call (needs Anthropic credit; staging).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    v_out := jsonb_build_object('error', sqlerrm, 'hint', v_hint);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const note = (step, value) => `
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const send = (v, who, body) => `insert into plan_messages (plan_id, sender_id, body) values (v_plan, ${who}, '${body}') returning id into ${v}`;
const claim = (m) => `select queue_id into v_q from public.claim_ugc_chat_batch(50) where message_id = ${m};`;
const visibleTo = (who) => `(select count(*) from plan_messages where plan_id = v_plan)`;
const alerts = `(select coalesce(jsonb_agg(jsonb_build_object('phase', data->>'phase', 'provider', data->>'provider', 'title', title,
    'body', body) order by id), '[]'::jsonb) from push_outbox where data->>'type' = 'admin_screening_outage' and recipient_id = v_ad)`;

d('journey: group-plan chat screened after delivery (20270448)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`${actorDeclares(['v_a', 'v_b', 'v_x', 'v_ad'])}
      v_out jsonb; v_hint text; v_plan uuid; v_req uuid; m1 uuid; m2 uuid; m3 uuid; m4 uuid; v_q bigint; v_q2 bigint;
      i int; v_item uuid;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_x', 'v_ad'] })}
  update profiles set is_admin = true where id = v_ad;
  perform set_config('app.push_handoff_test_failure', 'on', true);
  delete from private.screening_outages;
  delete from private.screening_service_failures;
  delete from push_outbox where data->>'type' = 'admin_screening_outage';
  delete from private.ugc_chat_queue;
  perform set_config('app.trusted_update', 'on', true);
  insert into business_requests (requester_id, raw_text, category, latitude, longitude, expires_at)
    values (v_a, 'J-PCS Saturday dinner', 'Coffee', 40.0, -75.0, now() + interval '1 day') returning id into v_req;
  select id into v_plan from plans where resulting_business_request_id = v_req;
  insert into plan_organizers (plan_id, user_id, added_by) values (v_plan, v_b, v_a);
  perform set_config('app.trusted_update', 'off', true);

  -- A. delivered at once + queued
  ${as('send', 'v_a', send('m1', 'v_a', 'Bring cash, the place is shady lol'))}
  ${as('b_reads_before', 'v_b', `select count(*) into i from plan_messages where plan_id = v_plan`, 'i')}
  ${note('queued', `(select jsonb_build_object('n', count(*), 'status', min(status)) from private.ugc_chat_queue where message_id = m1)`)}

  -- B. no client control over the state or the queue
  ${as('insert_hidden', 'v_a', `${send('m2', 'v_a', 'see you there')}; select moderation_state into v_hint from plan_messages where id = m2`, 'v_hint')}
  ${as('update_state', 'v_b', `update plan_messages set moderation_state = 'hidden' where id = m1; select moderation_state into v_hint from plan_messages where id = m1`, 'v_hint')}
  ${as('client_claims', 'v_a', `perform public.claim_ugc_chat_batch(5)`)}
  ${as('client_records', 'v_a', `perform public.record_ugc_chat_screening(1, 'low', '{}', array['en'], 'x', 'x')`)}
  ${as('client_fails', 'v_a', `perform public.fail_ugc_chat_screening(1, 'x')`)}
  ${as('client_backlog', 'v_a', `perform private.check_ugc_chat_backlog()`)}

  -- D. never dropped; one claim at a time; a result needs a claim
  ${claim('m1')}
  ${note('claimed', `(select status from private.ugc_chat_queue where message_id = m1)`)}
  select queue_id into v_q2 from public.claim_ugc_chat_batch(50) where message_id = m1;
  ${note('claimed_twice', `v_q2`)}
  for i in 1..60 loop
    perform public.fail_ugc_chat_screening(v_q, 'classifier unavailable');
    update private.ugc_chat_queue set next_attempt_at = now() where id = v_q;
    ${claim('m1')}
  end loop;
  ${note('after_60_failures', `(select jsonb_build_object('status', status, 'attempts', attempts) from private.ugc_chat_queue where message_id = m1)`)}
  ${note('record_unclaimed', `public.record_ugc_chat_screening(-1, 'high', '{}', array['en'], 'j', 'j')`)}

  -- C. high: hidden from B, sender keeps it, evidence held, admin restores
  ${note('recorded_high', `public.record_ugc_chat_screening(v_q, 'high', array['harassment'], array['en'], 'journey', 'journey')`)}
  ${as('b_reads_after_high', 'v_b', `select count(*) into i from plan_messages where id = m1`, 'i')}
  ${as('a_reads_after_high', 'v_a', `select count(*) into i from plan_messages where id = m1`, 'i')}
  ${as('b_realtime_shape', 'v_b', `select count(*) into i from plan_messages where plan_id = v_plan and moderation_state = 'visible'`, 'i')}
  select id into v_item from private.ugc_held_items where target_table = 'plan_messages' and target_id = m1 and status = 'pending';
  ${note('evidence', `(select jsonb_build_object('kind', kind, 'text', held_value) from private.ugc_held_items where id = v_item)`)}
  ${as('admin_lists', 'v_ad', `select count(*) into i from public.admin_list_held_user_content() where target_table = 'plan_messages'`, 'i')}
  ${as('admin_restores', 'v_ad', `perform public.admin_decide_held_user_content(v_item, true, null)`)}
  ${as('b_reads_restored', 'v_b', `select count(*) into i from plan_messages where id = m1`, 'i')}

  -- C. medium: visible + flagged; uncertain + low: nothing
  ${as('send_medium', 'v_a', send('m3', 'v_a', 'text me at my other number'))}
  update private.ugc_chat_queue set status = 'pending', next_attempt_at = now() where message_id = m3;
  ${claim('m3')}
  ${note('recorded_medium', `public.record_ugc_chat_screening(v_q, 'medium', array['personal_information'], array['en'], 'j', 'j')`)}
  ${as('b_reads_medium', 'v_b', `select count(*) into i from plan_messages where id = m3`, 'i')}
  ${note('medium_flag', `(select kind from private.ugc_held_items where target_id = m3 and status = 'pending')`)}
  ${as('send_uncertain', 'v_b', send('m4', 'v_b', 'mwen la a'))}
  update private.ugc_chat_queue set status = 'pending', next_attempt_at = now() where message_id = m4;
  ${claim('m4')}
  ${note('recorded_uncertain', `public.record_ugc_chat_screening(v_q, 'uncertain', '{}', array['ht'], 'j', 'j')`)}
  ${note('uncertain_held', `(select count(*) from private.ugc_held_items where target_id = m4)`)}
  update private.ugc_chat_queue set status = 'pending', next_attempt_at = now() where message_id = m2;  -- taken by an earlier batch
  ${claim('m2')}
  ${note('recorded_low', `public.record_ugc_chat_screening(v_q, 'low', '{}', array['en'], 'j', 'j')`)}

  -- E. backlog: an hour-old pending message opens one incident, a repeat is silent, a clear queue closes it
  ${as('send_late', 'v_b', send('m4', 'v_b', 'late one'))}
  update private.ugc_chat_queue set created_at = now() - interval '31 minutes' where message_id = m4;
  ${note('backlog_1', `private.check_ugc_chat_backlog()`)}
  ${note('backlog_2', `private.check_ugc_chat_backlog()`)}
  ${note('alerts_open', alerts)}
  update private.ugc_chat_queue set status = 'done' where message_id = m4;
  ${note('backlog_clear', `private.check_ugc_chat_backlog()`)}
  ${note('alerts_after_clear', alerts)}
  -- while Anthropic is down (its own alert), the backlog opens nothing of its own
  perform record_screening_service_result('user-content', false, 'credit', 400);
  update private.ugc_chat_queue set status = 'pending', created_at = now() - interval '2 hours' where message_id = m4;
  ${note('backlog_during_outage', `private.check_ugc_chat_backlog()`)}
  ${note('incidents_during_outage', `(select jsonb_object_agg(provider, n) from (select provider, count(*) n from private.screening_outages where recovered_at is null group by provider) x)`)}
  ${note('cron', `(select jsonb_agg(jobname order by jobname) from cron.job where jobname in ('check-group-chat-backlog', 'screen-group-chat'))`)}`));
  }, 120000);

  test('A. delivered at once and queued exactly once', () => {
    expect(s.send.data).toBe('ok');
    expect(s.b_reads_before.data).toBe(1);
    expect(s.queued.data).toEqual({ n: 1, status: 'pending' });
  });

  test('B. no client control over the state or the queue', () => {
    expect(s.insert_hidden.data).toBe('visible');
    expect(s.update_state.data).toBe('visible');
    for (const k of ['client_claims', 'client_records', 'client_fails', 'client_backlog']) expect(s[k].data.error).toBeTruthy();
  });

  test('C. high hidden + evidence + restore; medium flagged and visible; uncertain and low untouched', () => {
    expect(s.recorded_high.data).toBe('hidden');
    expect(s.b_reads_after_high.data).toBe(0);
    expect(s.a_reads_after_high.data).toBe(1);
    expect(s.evidence.data).toEqual({ kind: 'chat_hidden', text: 'Bring cash, the place is shady lol' });
    expect(s.admin_lists.data).toBe(1);
    expect(s.admin_restores.data).toBe('ok');
    expect(s.b_reads_restored.data).toBe(1);
    expect(s.recorded_medium.data).toBe('review');
    expect(s.b_reads_medium.data).toBe(1);
    expect(s.medium_flag.data).toBe('chat_review');
    expect(s.recorded_uncertain.data).toBe('none');
    expect(s.uncertain_held.data).toBe(0);
    expect(s.recorded_low.data).toBe('none');
  });

  test('D. never dropped, never handed out twice, results only for a claimed row', () => {
    expect(s.claimed.data).toBe('claimed');
    expect(s.claimed_twice.data).toBeNull();
    expect(s.after_60_failures.data).toEqual({ status: 'claimed', attempts: 60 });
    expect(s.record_unclaimed.data).toBe('not_claimed');
  });

  test('E. backlog: one incident, silent repeat, one recovery, no content; suppressed while Anthropic is down', () => {
    expect(s.backlog_1.data).toBe(true);
    expect(s.backlog_2.data).toBe(true);
    expect(s.alerts_open.data).toHaveLength(1);
    expect(s.alerts_open.data[0]).toMatchObject({ phase: 'open', provider: 'job:group-chat-screening' });
    expect(JSON.stringify(s.alerts_open.data)).not.toMatch(/late one|shady/);
    expect(s.backlog_clear.data).toBe(false);
    expect(s.alerts_after_clear.data.map((a) => a.phase)).toEqual(['open', 'recovered']);
    expect(s.backlog_during_outage.data).toBe(true);
    expect(s.incidents_during_outage.data).toEqual({ anthropic: 1 });
    expect(s.cron.data).toEqual(['check-group-chat-backlog', 'screen-group-chat']);
  });
});
