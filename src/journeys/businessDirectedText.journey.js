// M8 (owner, 2026-11-29; migration 20270445): text a customer sends to a business is screened by the server BEFORE the
// business can read it, on every write path. Screening results are recorded as screen-user-content records them (the
// real record_ugc_screening, as the server); every write and read runs under the customer's or owner's own JWT claims.
//   A. customer -> business message: unscreened = refused (nothing stored); screened low = delivered + alert; held = only
//      the sender sees it, no alert, not in the owner's inbox summary; refused = refused; approval = delivered + alert then
//   B. a note on a request to ONE business: unscreened = the whole request refused; held = the request goes, the note
//      doesn't (the business's Opportunity carries no note) until approved, then exactly that note
//   C. a partnership message: same as B
//   D. the business's own replies are not screened by this (business-authored, 20270415), the client can't forge a
//      visible state, and a message can't be edited into new text
// State-aware: without 20270445 it asserts today's gap (an unscreened message reaches the business).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql, LIFT_GATHERING_CREATION_LIMIT } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    v_out := jsonb_build_object('error', sqlerrm, 'code', sqlstate, 'hint', v_hint);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const q = (t) => `'${String(t).replace(/'/g, "''")}'`;
const screen = (who, text, risk = 'low', lang = 'en') =>
  `perform public.record_ugc_screening(${who}, private.ugc_text_sha(${q(text)}), 'business_message', false, '${risk}', '{}', array['${lang}']::text[], 'journey', 'journey');`;
const msg = (who, partner, body) =>
  `insert into business_messages (partner_id, sender_id, conversation_with_id, from_business, body) values (${partner}, ${who}, ${who}, false, ${q(body)})`;
const alerts = (partner) => `(select count(*) from push_outbox where data ->> 'type' = 'business_message_received' and data ->> 'partner_id' = ${partner}::text)`;

d('journey: business-directed text is screened before delivery (M8, 0445)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_o', 'v_p', 'v_c', 'v_adm'])}
      v_fixed boolean; v_out jsonb; v_hint text; v_res jsonb; v_req uuid; v_req2 uuid; v_g uuid; v_item uuid; v_m uuid;`, `
  ${actorsSql({ people: ['v_o', 'v_c', 'v_adm'], business: { owner: 'v_o', partner: 'v_p' } })}
  ${LIFT_GATHERING_CREATION_LIMIT}
  perform set_config('app.push_handoff_test_failure', 'on', true);
  perform set_config('app.trusted_update', 'true', true);
  update profiles set is_admin = true where id = v_adm;
  perform set_config('app.trusted_update', 'false', true);
  update brand_partners set active = true, latitude = 0.70, longitude = 0.70, subcategory = 'Coffee' where id = v_p;
  insert into business_followers (brand_partner_id, user_id) values (v_p, v_c);
  update private.ugc_language_calibration set status = 'calibrated', calibrated_at = now(), evidence = 'journey' where language in ('en', 'names');
  v_fixed := to_regprocedure('private.ugc_screen_business_message()') is not null;
  ${rec('fixed', 'v_fixed')}

  -- A. messages
  ${as('msg_unscreened', 'v_c', msg('v_c', 'v_p', 'J445 unscreened hello'))}
  ${as('owner_sees_unscreened', 'v_o', 'null', `(select count(*) from business_messages where partner_id = v_p and body = 'J445 unscreened hello')`)}
  if v_fixed then
    ${screen('v_c', 'J445 hello there')}
    ${as('msg_ok', 'v_c', msg('v_c', 'v_p', 'J445 hello there'))}
    ${as('owner_sees_ok', 'v_o', 'null', `(select count(*) from business_messages where partner_id = v_p and body = 'J445 hello there')`)}
    ${rec('alerts_after_ok', alerts('v_p'))}
    delete from private.business_message_alert_windows where partner_id = v_p;
    ${screen('v_c', 'J445 ola tudo bem', 'low', 'ht')}
    ${as('msg_held', 'v_c', msg('v_c', 'v_p', 'J445 ola tudo bem'))}
    select id into v_m from business_messages where body = 'J445 ola tudo bem';
    ${rec('held_state', `(select moderation_state from business_messages where id = v_m)`)}
    ${as('owner_sees_held', 'v_o', 'null', `(select count(*) from business_messages where id = v_m)`)}
    ${as('sender_sees_held', 'v_c', 'null', `(select count(*) from business_messages where id = v_m)`)}
    ${as('summary_held', 'v_o', 'null', `(select last_message from public.get_business_conversations_summary(v_p) where conversation_with_id = v_c)`)}
    ${rec('alerts_after_held', alerts('v_p'))}
    ${screen('v_c', 'J445 nasty words', 'high')}
    ${as('msg_refused', 'v_c', msg('v_c', 'v_p', 'J445 nasty words'))}
    ${as('forge_visible', 'v_c', `update business_messages set moderation_state = 'visible' where id = v_m`)}
    ${rec('still_held', `(select moderation_state from business_messages where id = v_m)`)}
    select id into v_item from private.ugc_held_items where target_table = 'business_messages' and target_id = v_m and status = 'pending';
    ${as('admin_approves_msg', 'v_adm', 'null', `public.admin_decide_held_user_content(v_item, true, 'fine')`)}
    ${as('owner_sees_approved', 'v_o', 'null', `(select count(*) from business_messages where id = v_m)`)}
    ${rec('alerts_after_approval', alerts('v_p'))}
    ${as('owner_reply', 'v_o', `insert into business_messages (partner_id, sender_id, conversation_with_id, from_business, body) values (v_p, v_o, v_c, true, 'J445 owner reply, unscreened')`)}

    -- B. a note on a request to ONE business
    perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
    begin
      v_res := create_business_request(raw_text_param := 'J445 coffee for two', latitude_param := 0.70, longitude_param := 0.70,
        category_param := 'Coffee', party_size_param := 2, radius_miles_param := 10, target_partner_id_param := v_p,
        note_param := 'J445 unscreened note');
      v_out := v_res;
    exception when others then
      get stacked diagnostics v_hint = pg_exception_hint;
      v_out := jsonb_build_object('error', sqlerrm, 'hint', v_hint);
    end;
    ${rec('note_unscreened', 'v_out')}
    ${rec('note_unscreened_rows', `(select count(*) from business_requests where raw_text = 'J445 coffee for two')`)}
    ${screen('v_c', 'J445 window seat please', 'low', 'ht')}
    perform set_config('request.jwt.claims', json_build_object('sub', v_c, 'role', 'authenticated')::text, true);
    v_res := create_business_request(raw_text_param := 'J445 coffee for two', latitude_param := 0.70, longitude_param := 0.70,
      category_param := 'Coffee', party_size_param := 2, radius_miles_param := 10, target_partner_id_param := v_p,
      note_param := 'J445 window seat please');
    perform set_config('request.jwt.claims', '', true);
    v_req := (v_res ->> 'requestId')::uuid;
    ${rec('note_held_request', `jsonb_build_object('sent', v_req is not null, 'notified', (v_res ->> 'notifiedCount')::int)`)}
    ${rec('note_held_stored', `(select note_for_business from business_requests where id = v_req)`)}
    ${as('owner_opportunity_note', 'v_o', 'null', `(select jsonb_agg(o -> 'note') from jsonb_array_elements(to_jsonb(public.get_business_opportunities(v_p))) o)`)}
    select id into v_item from private.ugc_held_items where target_table = 'business_requests' and target_id = v_req and status = 'pending';
    ${as('admin_approves_note', 'v_adm', 'null', `public.admin_decide_held_user_content(v_item, true, null)`)}
    ${rec('note_after_approval', `(select note_for_business from business_requests where id = v_req)`)}

    -- C. a partnership message
    insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
      values (v_c, 'J445 meetup', now() + interval '3 days', 0.70, 0.70, 'Coffee', 'j', 'everyone', true) returning id into v_g;
    ${as('partner_unscreened', 'v_c', `perform public.request_business_partnership('gathering', v_g, v_p, 'J445 sponsor us please')`)}
    ${rec('partner_unscreened_rows', `(select count(*) from business_partnership_requests where target_id = v_g)`)}
    ${screen('v_c', 'J445 sponsor us please', 'medium')}
    ${as('partner_held', 'v_c', `perform public.request_business_partnership('gathering', v_g, v_p, 'J445 sponsor us please')`)}
    ${rec('partner_held_stored', `(select jsonb_agg(message) from business_partnership_requests where target_id = v_g)`)}
    ${rec('partner_held_items', `(select count(*) from private.ugc_held_items h join business_partnership_requests r on r.id = h.target_id where r.target_id = v_g and h.status = 'pending')`)}
  end if;
    `, { realUgcScreening: true }));
  });

  test('without 0445: the gap is real (an unscreened message reaches the business)', () => {
    if (s.fixed.data) return;
    expect(s.msg_unscreened.data).toBe('ok');
    expect(s.owner_sees_unscreened.data).toBe(1);
  });

  test('A. messages: unscreened refused, low delivered + alerted, held stays with its sender, approval delivers', () => {
    if (!s.fixed.data) return;
    expect(s.msg_unscreened.data).toMatchObject({ hint: 'screening_required' });
    expect(s.owner_sees_unscreened.data).toBe(0);
    expect(s.msg_ok.data).toBe('ok');
    expect(s.owner_sees_ok.data).toBe(1);
    expect(s.alerts_after_ok.data).toBe(1);
    expect(s.held_state.data).toBe('held');
    expect([s.owner_sees_held.data, s.sender_sees_held.data]).toEqual([0, 1]);
    expect(s.summary_held.data).toBe('J445 hello there');  // the inbox shows the last DELIVERED message
    expect(s.alerts_after_held.data).toBe(1);               // no alert for a held message
    expect(s.msg_refused.data.hint).toBe('content_not_allowed');
    expect(s.still_held.data).toBe('held');                 // a client can't forge the state
    expect(s.admin_approves_msg.data).toBe('approved');
    expect(s.owner_sees_approved.data).toBe(1);
    expect(s.alerts_after_approval.data).toBe(2);           // the alert goes out on approval
  });

  test('B. a note: unscreened = whole request refused; held = request sent without the note until approved', () => {
    if (!s.fixed.data) return;
    expect(s.note_unscreened.data).toMatchObject({ hint: 'screening_required' });
    expect(s.note_unscreened_rows.data).toBe(0);
    expect(s.note_held_request.data.sent).toBe(true);
    expect(s.note_held_stored.data).toBe(null);
    expect(JSON.stringify(s.owner_opportunity_note.data ?? [])).not.toMatch(/window seat/);
    expect(s.admin_approves_note.data).toBe('approved');
    expect(s.note_after_approval.data).toBe('J445 window seat please');
  });

  test('C. a partnership message: unscreened refused; held = request without the message', () => {
    if (!s.fixed.data) return;
    expect(s.partner_unscreened.data).toMatchObject({ hint: 'screening_required' });
    expect(s.partner_unscreened_rows.data).toBe(0);
    expect(s.partner_held.data).toBe('ok');
    expect(s.partner_held_stored.data).toEqual([null]);
    expect(s.partner_held_items.data).toBe(1);
  });

  test('D. the business side is unchanged', () => {
    if (!s.fixed.data) return;
    expect(s.owner_reply.data).toBe('ok');
  });
});
