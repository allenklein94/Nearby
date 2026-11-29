// 20270447 (owner, 2026-11-29: "audit all remaining user-generated text ... for equivalent moderation bypasses"): the two
// signed-out guest-link pages print creator-typed text only once it passed 20270373's screening for its author, template
// text always, a held gathering's title never. Screening results are recorded as screen-user-content records them (the
// real record_ugc_screening); every write runs under the creator's own JWT claims, every read as the signed-out page (anon).
//   A. group-plan invite page: screened title + decided option label shown; unscreened / held / edited-after-screening = null
//   B. shared-night page: screened custom title shown, template title shown unscreened, template stop label shown, a custom
//      stop label = null, a held gathering's title = 'A gathering'
//   C. no client can write the record or call the rule; writes are never refused (in-app plans unchanged)
// State-aware: without 20270447 it asserts today's gap (an unscreened title is printed on the signed-out page).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql, LIFT_GATHERING_CREATION_LIMIT } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`, role = 'authenticated') {
  return `
  perform set_config('request.jwt.claims', ${sub === null ? `'{"role":"anon"}'` : `json_build_object('sub', ${sub}, 'role', 'authenticated')::text`}, true);
  set local role ${role};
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
const screen = (who, text, risk = 'low') =>
  `perform public.record_ugc_screening(${who}, private.ugc_text_sha(${q(text)}), 'gathering_title', false, '${risk}', '{}', array['en']::text[], 'journey', 'journey');`;
const claims = (who) => `perform set_config('request.jwt.claims', json_build_object('sub', ${who}, 'role', 'authenticated')::text, true);`;
const noClaims = `perform set_config('request.jwt.claims', '', true);`;
const guestView = (tok) => `public.get_public_occasion_group_plan_guest_view(${tok})`;
const nightView = (tok) => `public.get_public_shared_night(${tok})`;

d('journey: signed-out guest pages print only screened or template text (20270447)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_h'])}
      v_fixed boolean; v_out jsonb; v_hint text; v_a uuid; v_b uuid; v_oa uuid; v_ob uuid; v_ta uuid; v_tb uuid;
      v_g1 uuid; v_g2 uuid; v_n1 uuid; v_n2 uuid; v_t1 uuid; v_t2 uuid;`, `
  ${actorsSql({ people: ['v_h'] })}
  ${LIFT_GATHERING_CREATION_LIMIT}
  update private.ugc_language_calibration set status = 'calibrated', calibrated_at = now(), evidence = 'journey' where language in ('en', 'names');
  v_fixed := to_regprocedure('private.public_guest_text_or_null(text,uuid,text,text)') is not null;
  ${rec('fixed', 'v_fixed')}

  -- A. group plans: one screened, one not
  ${screen('v_h', 'J447 Sam turns 30')}
  ${screen('v_h', 'J447 Bowling night')}
  ${claims('v_h')}
  insert into occasion_group_plans (host_id, occasion_type, title) values (v_h, 'birthday', 'J447 Sam turns 30') returning id into v_a;
  insert into occasion_group_plans (host_id, occasion_type, title) values (v_h, 'birthday', 'J447 verify your account at evil.example') returning id into v_b;
  insert into occasion_group_plan_options (group_plan_id, activity_type, label) values (v_a, 'activity', 'J447 Bowling night') returning id into v_oa;
  insert into occasion_group_plan_options (group_plan_id, activity_type, label) values (v_b, 'activity', 'J447 send your password here') returning id into v_ob;
  ${noClaims}
  update occasion_group_plans set status = 'decided', winning_option_id = v_oa where id = v_a;
  update occasion_group_plans set status = 'decided', winning_option_id = v_ob where id = v_b;
  ${as('invite_a', 'v_h', `v_ta := (public.invite_guest_to_occasion_group_plan(v_a, 'J447 Guest') ->> 'guestToken')::uuid`)}
  ${as('invite_b', 'v_h', `v_tb := (public.invite_guest_to_occasion_group_plan(v_b, 'J447 Guest') ->> 'guestToken')::uuid`)}
  ${as('page_a', null, 'null', guestView('v_ta'), 'anon')}
  ${as('page_b', null, 'null', guestView('v_tb'), 'anon')}
  ${screen('v_h', 'J447 Sam turns 31 maybe', 'medium')}
  ${claims('v_h')}
  update occasion_group_plans set title = 'J447 Sam turns 31 maybe' where id = v_a;
  ${noClaims}
  ${as('page_a_held_edit', null, 'null', guestView('v_ta'), 'anon')}
  ${claims('v_h')}
  update occasion_group_plans set title = 'J447 Sam turns 30' where id = v_a;
  ${noClaims}
  ${as('page_a_back', null, 'null', guestView('v_ta'), 'anon')}

  -- B. shared nights
  insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
    values (v_h, 'J447 public dinner', now() + interval '3 days', 0.70, 0.70, 'Foodie', 'j', 'everyone', true) returning id into v_g1;
  insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
    values (v_h, 'J447 held gathering', now() + interval '3 days', 0.70, 0.70, 'Foodie', 'j', 'everyone', true) returning id into v_g2;
  perform set_config('app.trusted_update', 'true', true);
  update gatherings set moderation_state = 'held' where id = v_g2;
  perform set_config('app.trusted_update', 'false', true);
  ${screen('v_h', 'J447 Our big night')}
  ${as('night_custom', 'v_h', `v_n1 := public.create_experience_plan('J447 Our big night', jsonb_build_array(
      jsonb_build_object('component_key', 'dinner', 'component_label', '🍽️ Dinner', 'stop_type', 'gathering', 'ref_id', v_g1),
      jsonb_build_object('component_key', 'after', 'component_label', 'J447 click evil.example', 'stop_type', 'gathering', 'ref_id', v_g2)))`)}
  ${as('night_template', 'v_h', `v_n2 := public.create_experience_plan('Your Date Night', jsonb_build_array(
      jsonb_build_object('component_key', 'dinner', 'component_label', '🍽️ Dinner', 'stop_type', 'gathering', 'ref_id', v_g1)))`)}
  ${as('link_1', 'v_h', `v_t1 := (public.create_experience_guest_link(v_n1, 'J447 Guest') ->> 'guestToken')::uuid`)}
  ${as('link_2', 'v_h', `v_t2 := (public.create_experience_guest_link(v_n2, 'J447 Guest') ->> 'guestToken')::uuid`)}
  ${as('night_1', null, 'null', nightView('v_t1'), 'anon')}
  ${as('night_2', null, 'null', nightView('v_t2'), 'anon')}
  ${claims('v_h')}
  update plans set title = 'J447 now unscreened' where id = v_n1;
  ${noClaims}
  ${as('night_1_edited', null, 'null', nightView('v_t1'), 'anon')}

  -- C. clients can't forge the record or call the rule
  if v_fixed then
    ${as('forge_record', 'v_h', `insert into private.public_guest_text (target_table, target_id, field, text_sha256) values ('occasion_group_plans', v_b, 'title', private.ugc_text_sha('J447 verify your account at evil.example'))`)}
    ${as('call_rule_anon', null, 'null', `private.public_guest_text_or_null('occasion_group_plans', v_b, 'title', 'x')`, 'anon')}
    ${as('call_rule_auth', 'v_h', 'null', `private.public_guest_text_or_null('occasion_group_plans', v_b, 'title', 'x')`)}
    ${rec('records', `(select count(*) from private.public_guest_text where target_id in (v_a, v_b, v_oa, v_ob, v_n1, v_n2))`)}
  end if;
  ${rec('plans_saved', `(select count(*) from occasion_group_plans where id in (v_a, v_b)) + (select count(*) from plans where id in (v_n1, v_n2))`)}
    `, { realUgcScreening: true }));
  });

  test('without 0447: the gap is real (an unscreened title reaches the signed-out page)', () => {
    if (s.fixed.data) return;
    expect(s.page_b.data.title).toBe('J447 verify your account at evil.example');
  });

  test('A. group-plan invite page: screened shown, unscreened null, a held edit null, the screened text again shown', () => {
    if (!s.fixed.data) return;
    expect(s.invite_a.data).toBe('ok');
    expect(s.page_a.data.title).toBe('J447 Sam turns 30');
    expect(s.page_a.data.decidedLabel).toBe('J447 Bowling night');
    expect(s.page_b.data.title).toBeNull();
    expect(s.page_b.data.decidedLabel).toBeNull();
    expect(s.page_b.data.planStatus).toBe('decided');
    expect(s.page_a_held_edit.data.title).toBeNull();
    expect(s.page_a_back.data.title).toBe('J447 Sam turns 30');
  });

  test('B. shared-night page: screened + template titles shown, custom stop label null, held gathering never named', () => {
    if (!s.fixed.data) return;
    expect(s.night_custom.data).toBe('ok');
    expect(s.night_1.data.title).toBe('J447 Our big night');
    expect(s.night_2.data.title).toBe('Your Date Night');
    const [stop1, stop2] = s.night_1.data.stops;
    expect(stop1.componentLabel).toBe('🍽️ Dinner');
    expect(stop1.title).toBe('J447 public dinner');
    expect(stop2.componentLabel).toBeNull();
    expect(stop2.title).toBe('A gathering');
    expect(s.night_1_edited.data.title).toBeNull();
  });

  test('C. no client path forges the record or calls the rule; every write saved', () => {
    if (!s.fixed.data) return;
    expect(s.forge_record.data.code).toBe('42501');
    expect(s.call_rule_anon.data.code).toBe('42501');
    expect(s.call_rule_auth.data.code).toBe('42501');
    expect(s.records.data).toBe(3);
    expect(s.plans_saved.data).toBe(4);
  });
});
