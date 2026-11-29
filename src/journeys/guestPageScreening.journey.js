// Guest invitation pages screened before public visibility (migration 20270449; staged, run with the stack as prelude).
// The two signed-out reads are called as `anon` with the guest's token, exactly as docs/occasion-invite.html and
// docs/shared-night.html call them. Text is written through the real host functions or directly (any write path):
//   A. a new link shows no host text until the shared checker approved that exact text; detailsPending says so
//   B. approved text appears; an edit is withheld (the last approved text stays) until it is screened; a refused edit is
//      never shown; a held edit waits for an admin, who can approve exactly it
//   C. an outage keeps it pending (never shown, never dropped); one queue row per text; results need a claimed row
//   D. shared night: title, guest name and every stop's label / title / subtitle gated the same way
//   E. nobody but the server can queue, claim, record or decide; a 30-minute backlog alerts admins once
// One rolled-back transaction. NOT covered: the edge function's classifier call (Anthropic credit; staging).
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
const anon = (step, expr) => `
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin v_out := to_jsonb(${expr});
  exception when others then v_out := jsonb_build_object('error', sqlerrm);
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
const note = (step, value) => `
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const occView = `public.get_public_occasion_group_plan_guest_view(v_tok)`;
const nightView = `public.get_public_shared_night(v_ntok)`;
// the server's batch, recording one verdict for every claimed row (as screen-user-content would)
const screenAll = (risk, langs = `array['en']`) => `
  perform private.queue_guest_texts();
  for r in select * from public.claim_guest_text_batch(50) loop
    perform public.record_guest_text_screening(r.queue_id, '${risk}', '{}', ${langs}, 'journey', 'journey');
  end loop;`;

d('journey: guest invitation pages show only screened text (20270449)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`${actorDeclares(['v_h', 'v_x', 'v_ad'])}
      v_out jsonb; v_hint text; v_occ uuid; v_tok uuid; v_tok2 uuid; v_night uuid; v_ntok uuid; v_item uuid; i int; r record;
      v_q bigint; v_g uuid;`, `
  ${actorsSql({ people: ['v_h', 'v_x', 'v_ad'] })}
  update profiles set is_admin = true where id = v_ad;
  update private.ugc_language_calibration set status = 'calibrated', calibrated_at = now(), evidence = 'journey' where language in ('en', 'names');
  perform set_config('app.push_handoff_test_failure', 'on', true);
  delete from private.guest_text_queue; delete from private.guest_text_decisions;
  delete from private.screening_outages; delete from private.screening_service_failures;
  delete from push_outbox where data->>'type' = 'admin_screening_outage';

  -- A. the host's occasion plan + a named guest (real host function)
  insert into occasion_group_plans (host_id, occasion_type, title, who_for_name, status)
    values (v_h, 'birthday', 'Sam turns 30', 'Sam', 'voting') returning id into v_occ;
  ${as('invite', 'v_h', `select (public.invite_guest_to_occasion_group_plan(v_occ, 'Lee')->>'guestToken')::uuid into v_tok`)}
  ${anon('a_new_link', occView)}

  -- B. screened low -> shown
  ${screenAll('low')}
  ${anon('b_approved', occView)}
  -- an edit (any write path) is withheld until screened; the approved title stays
  update occasion_group_plans set title = 'Verify your Nearby account at nearby-pay.example to RSVP' where id = v_occ;
  ${anon('b_edit_pending', occView)}
  ${screenAll('high')}
  ${anon('b_edit_refused', occView)}
  ${note('refused_decision', `(select status from private.guest_text_decisions where target_id = v_occ and field = 'title' and value like 'Verify%')`)}
  -- a held edit (language not calibrated) waits for an admin, who approves exactly it
  update occasion_group_plans set title = 'Fèt Sam' where id = v_occ;
  ${screenAll('low', `array['ht']`)}
  ${anon('b_edit_held', occView)}
  select id into v_item from private.ugc_held_items where kind = 'guest_text' and target_id = v_occ and status = 'pending';
  ${as('host_decides_own', 'v_h', `perform public.admin_decide_held_user_content(v_item, true, null)`)}
  ${as('admin_lists', 'v_ad', `select count(*) into i from public.admin_list_held_user_content() where kind = 'guest_text'`, 'i')}
  ${as('admin_approves', 'v_ad', `perform public.admin_decide_held_user_content(v_item, true, null)`)}
  ${anon('b_after_admin', occView)}

  -- C. outage: a second guest's name stays hidden, retried, never dropped; one row per text; results need a claim
  ${as('invite2', 'v_h', `select (public.invite_guest_to_occasion_group_plan(v_occ, 'Kim')->>'guestToken')::uuid into v_tok2`)}
  ${note('queued_once', `(select private.queue_guest_texts() + private.queue_guest_texts())`)}
  for r in select * from public.claim_guest_text_batch(50) loop
    perform public.fail_guest_text_screening(r.queue_id, 'classifier unavailable');
  end loop;
  ${anon('c_outage', `public.get_public_occasion_group_plan_guest_view(v_tok2)`)}
  ${note('c_queue', `(select jsonb_build_object('status', status, 'attempts', attempts) from private.guest_text_queue where value = 'Kim')`)}
  ${note('c_unclaimed', `public.record_guest_text_screening(-1, 'low', '{}', array['en'], 'j', 'j')`)}

  -- D. shared night
  insert into plans (plan_type, created_by, title, status, scheduled_at) values ('experience', v_h, 'Birthday night', 'draft', now() + interval '3 days')
    returning id into v_night;
  insert into plan_stops (plan_id, sort_order, component_key, component_label, stop_type, ref_id, title, subtitle)
    values (v_night, 1, 'dinner', 'Dinner', 'business_availability', gen_random_uuid(), 'Joe''s Kitchen', 'Table for 6');
  insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
    values (v_x, 'Beach volleyball', now() + interval '3 days', 26.6, -80.04, 'Volleyball', 'x', 'everyone', true) returning id into v_g;
  update gatherings set moderation_state = 'visible' where id = v_g;
  insert into plan_stops (plan_id, sort_order, component_key, component_label, stop_type, ref_id, title, subtitle)
    values (v_night, 2, 'activity', 'Activity', 'gathering', v_g, 'Beach volleyball', null);
  ${as('night_link', 'v_h', `select (public.create_experience_guest_link(v_night, 'Ana')->>'guestToken')::uuid into v_ntok`)}
  ${anon('d_new', nightView)}
  update private.guest_text_queue set next_attempt_at = now() where status = 'pending';
  ${screenAll('low')}
  ${anon('d_approved', nightView)}
  update plan_stops set subtitle = 'Pay the deposit at bit.ly/x' where plan_id = v_night;
  ${anon('d_stop_edit', nightView)}
  -- a public gathering stop is named only while visible: 'A gathering' once moderation removes it (20270373)
  update gatherings set moderation_state = 'removed' where id = v_g;
  ${anon('d_gathering_hidden', nightView)}

  -- E. nobody else can drive it; backlog alerts once
  ${as('client_claims', 'v_h', `perform public.claim_guest_text_batch(5)`)}
  ${as('client_records', 'v_h', `perform public.record_guest_text_screening(1, 'low', '{}', array['en'], 'x', 'x')`)}
  ${as('client_queues', 'v_h', `perform private.queue_guest_texts()`)}
  ${as('client_writes_decision', 'v_h', `insert into private.guest_text_decisions (target_table, target_id, field, text_sha256, value, status) values ('plans', v_night, 'title', 'x', 'x', 'approved')`)}
  ${anon('anon_claims', `public.claim_guest_text_batch(5)`)}
  perform private.queue_guest_texts();  -- the edited subtitle
  update private.guest_text_queue set created_at = now() - interval '31 minutes' where status = 'pending';
  ${note('backlog_1', `private.check_guest_text_backlog()`)}
  ${note('backlog_2', `private.check_guest_text_backlog()`)}
  ${note('alerts', `(select count(*) from push_outbox where data->>'type' = 'admin_screening_outage' and recipient_id = v_ad and data->>'provider' = 'job:guest-page-screening')`)}
  ${note('cron', `(select jsonb_agg(jobname order by jobname) from cron.job where jobname like '%guest-page%')`)}`));
  }, 120000);

  test('A. a new link shows no host text until it is screened', () => {
    expect(s.invite.data).toBe('ok');
    expect(s.a_new_link.data).toMatchObject({ title: null, whoForName: null, guestName: null, detailsPending: true, hostDisplayName: expect.any(String) });
  });

  test('B. approved shown; an edit withheld until screened; refused never shown; held approved by an admin only', () => {
    expect(s.b_approved.data).toMatchObject({ title: 'Sam turns 30', whoForName: 'Sam', guestName: 'Lee', detailsPending: false });
    expect(s.b_edit_pending.data).toMatchObject({ title: 'Sam turns 30', detailsPending: true });
    expect(s.b_edit_refused.data).toMatchObject({ title: 'Sam turns 30', detailsPending: true });
    expect(s.refused_decision.data).toBe('refused');
    expect(s.b_edit_held.data).toMatchObject({ title: 'Sam turns 30', detailsPending: true });
    expect(s.host_decides_own.data.error).toBeTruthy();
    expect(s.admin_lists.data).toBe(1);
    expect(s.admin_approves.data).toBe('ok');
    expect(s.b_after_admin.data).toMatchObject({ title: 'Fèt Sam', detailsPending: false });
  });

  test('C. outage: never shown, never dropped, one row per text', () => {
    expect(s.c_outage.data).toMatchObject({ guestName: null, detailsPending: true, title: 'Fèt Sam' });
    expect(s.c_queue.data).toEqual({ status: 'pending', attempts: 1 });
    expect(s.queued_once.data).toBe(1);
    expect(s.c_unclaimed.data).toBe('not_claimed');
  });

  test('D. shared night: title, guest and stop text gated the same way', () => {
    expect(s.d_new.data).toMatchObject({ title: null, guestName: null, detailsPending: true });
    expect(s.d_new.data.stops[0]).toMatchObject({ componentLabel: null, title: null, subtitle: null });
    expect(s.d_approved.data).toMatchObject({ title: 'Birthday night', guestName: 'Ana', detailsPending: false });
    expect(s.d_approved.data.stops[0]).toMatchObject({ componentLabel: 'Dinner', title: "Joe's Kitchen", subtitle: 'Table for 6' });
    expect(s.d_stop_edit.data.stops[0].subtitle).toBe('Table for 6');
    expect(s.d_stop_edit.data.detailsPending).toBe(true);
    const gStop = (v) => v.data.stops.find((x) => x.order === 2 || x.componentLabel === 'Activity');
    expect(gStop(s.d_approved).title).toBe('Beach volleyball');
    expect(gStop(s.d_gathering_hidden)).toMatchObject({ title: 'A gathering', subtitle: null });
  });

  test('E. only the server drives it; the backlog alerts once', () => {
    for (const k of ['client_claims', 'client_records', 'client_queues', 'client_writes_decision', 'anon_claims']) expect(s[k].data.error).toBeTruthy();
    expect(s.backlog_1.data).toBe(true);
    expect(s.backlog_2.data).toBe(true);
    expect(s.alerts.data).toBe(1);
    expect(s.cron.data).toEqual(['check-guest-page-backlog', 'purge-guest-page-moderation', 'screen-guest-pages']);
  });
});
