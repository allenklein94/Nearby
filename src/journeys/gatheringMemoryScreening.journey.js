// M7 (owner, 2026-11-29; migration 20270444): a gathering memory photo reaches the host + approved attendees only after
// the server's photo check approved THOSE stored bytes. Every read runs under the real role + JWT claims (stories RLS,
// storage.objects RLS); verdicts are recorded through the real service functions, as moderate-photo does.
//   A. a fresh memory: the poster sees it and its file; the host and another attendee see neither; a stranger nothing
//   B. bypass: a client can't call the verdict functions or read the screening table; inserting a story directly (the API)
//      still creates a pending row (the trigger), never a shared one
//   C. a verdict bound to the wrong object = 'stale' (nothing shared); the right object = shared with exactly the people
//      who were there (never the stranger); a replaced file (new object) is hidden again
//   D. refused = never shared; outage = stays pending, retried with backoff; the poster's Try again; nobody else's
//   E. admin decision after review; the poster can't decide their own; a non-memory row is unaffected
// State-aware: without 20270444 it asserts today's exposure (the host sees an unscreened memory), proving it detects it.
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
const seesRow = (id) => `(select count(*) from stories where id = ${id})`;
const seesFile = (pathVar) => `(select count(*) from storage.objects where bucket_id = 'stories' and name = ${pathVar})`;
const obj = (pathVar) => `(select id from storage.objects where bucket_id = 'stories' and name = ${pathVar})`;
const ver = (pathVar) => `(select to_jsonb(o) ->> 'version' from storage.objects o where bucket_id = 'stories' and name = ${pathVar})`;

d('journey: gathering memory photos are shared only once screened (M7, 0444)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_h', 'v_a', 'v_b', 'v_x', 'v_adm'])}
      v_fixed boolean; v_out jsonb; v_hint text; v_g uuid; v_m1 uuid; v_m2 uuid; v_m3 uuid; v_p1 text; v_p2 text; v_p3 text;
      v_old_obj uuid;`, `
  ${actorsSql({ people: ['v_h', 'v_a', 'v_b', 'v_x', 'v_adm'] })}
  ${LIFT_GATHERING_CREATION_LIMIT}
  perform set_config('app.trusted_update', 'true', true);
  update profiles set is_admin = true where id = v_adm;
  perform set_config('app.trusted_update', 'false', true);
  v_fixed := to_regclass('private.memory_photo_screening') is not null;
  ${rec('fixed', 'v_fixed')}
  insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public)
    values (v_h, 'J444 picnic', now() - interval '3 hours', 10.02, -10.03, 'Pickleball', 'j', 'everyone', true) returning id into v_g;
  insert into gathering_interest (gathering_id, user_id, status) values (v_g, v_a, 'approved'), (v_g, v_b, 'approved');

  -- A. attendee A posts a memory (file first, as the app does)
  v_p1 := v_a || '/j444-1.jpg';
  insert into storage.objects (bucket_id, name, owner) values ('stories', v_p1, v_a);
  ${as('post', 'v_a', `insert into stories (user_id, media_path, media_type, is_public, gathering_id) values (v_a, v_p1, 'image', false, v_g) returning id into v_m1`)}
  select id into v_m1 from stories where media_path = v_p1;
  ${as('a_row', 'v_a', 'null', seesRow('v_m1'))}
  ${as('a_file', 'v_a', 'null', seesFile('v_p1'))}
  ${as('h_row', 'v_h', 'null', seesRow('v_m1'))}
  ${as('h_file', 'v_h', 'null', seesFile('v_p1'))}
  ${as('b_row', 'v_b', 'null', seesRow('v_m1'))}
  ${as('x_row', 'v_x', 'null', seesRow('v_m1'))}
  ${as('h_count', 'v_h', 'null', `(select count(*) from stories where gathering_id = v_g)`)}

  if v_fixed then
    ${rec('status_new', `(select status from private.memory_photo_screening where story_id = v_m1)`)}
    -- B. bypass attempts
    ${as('client_record', 'v_a', `perform public.record_memory_screening(v_m1, ${obj('v_p1')}, ${ver('v_p1')}, true)`)}
    ${as('client_read_table', 'v_a', `perform 1 from private.memory_photo_screening`)}
    ${as('client_claim', 'v_h', `perform public.claim_due_memory_screenings(10)`)}
    ${as('a_mine', 'v_a', 'null', `(select jsonb_agg(jsonb_build_object('s', status, 'w', waiting_for_retry)) from public.get_my_memory_screening(v_g))`)}
    ${as('h_mine', 'v_h', 'null', `(select count(*) from public.get_my_memory_screening(v_g))`)}

    -- C. the worker: claim, wrong object = stale, right object = approved
    perform set_config('app.memory_screening_dispatch_dry_run', 'on', true);
    ${rec('dispatched', 'public.dispatch_memory_screenings()')}
    ${rec('claimed_attempts', `(select attempts from private.memory_photo_screening where story_id = v_m1)`)}
    ${rec('verdict_wrong_object', `public.record_memory_screening(v_m1, gen_random_uuid(), ${ver('v_p1')}, true)`)}
    ${as('h_row_after_stale', 'v_h', 'null', seesRow('v_m1'))}
    ${rec('verdict', `public.record_memory_screening(v_m1, ${obj('v_p1')}, ${ver('v_p1')}, true)`)}
    ${rec('verdict_again', `public.record_memory_screening(v_m1, ${obj('v_p1')}, ${ver('v_p1')}, false)`)}
    ${as('h_row_ok', 'v_h', 'null', seesRow('v_m1'))}
    ${as('h_file_ok', 'v_h', 'null', seesFile('v_p1'))}
    ${as('b_file_ok', 'v_b', 'null', seesFile('v_p1'))}
    ${as('x_row_ok', 'v_x', 'null', seesRow('v_m1'))}
    ${as('x_file_ok', 'v_x', 'null', seesFile('v_p1'))}
    -- the file is replaced under the same name (a new object): hidden again until screened
    v_old_obj := ${obj('v_p1')};
    delete from storage.objects where bucket_id = 'stories' and name = v_p1;
    insert into storage.objects (bucket_id, name, owner) values ('stories', v_p1, v_a);
    ${as('h_file_replaced', 'v_h', 'null', seesFile('v_p1'))}
    ${as('h_row_replaced', 'v_h', 'null', seesRow('v_m1'))}
    ${as('a_file_replaced', 'v_a', 'null', seesFile('v_p1'))}

    -- D. refused, outage, Try again
    v_p2 := v_b || '/j444-2.jpg';
    insert into storage.objects (bucket_id, name, owner) values ('stories', v_p2, v_b);
    ${as('post2', 'v_b', `insert into stories (user_id, media_path, media_type, is_public, gathering_id) values (v_b, v_p2, 'image', false, v_g)`)}
    select id into v_m2 from stories where media_path = v_p2;
    ${rec('refused', `public.record_memory_screening(v_m2, ${obj('v_p2')}, ${ver('v_p2')}, false)`)}
    ${as('h_refused_row', 'v_h', 'null', seesRow('v_m2'))}
    ${as('a_refused_file', 'v_a', 'null', seesFile('v_p2'))}
    ${as('b_refused_own', 'v_b', 'null', seesRow('v_m2'))}
    ${as('b_retry_refused', 'v_b', 'null', `public.retry_my_memory_screening(v_m2)`)}

    v_p3 := v_h || '/j444-3.jpg';
    insert into storage.objects (bucket_id, name, owner) values ('stories', v_p3, v_h);
    ${as('post3', 'v_h', `insert into stories (user_id, media_path, media_type, is_public, gathering_id) values (v_h, v_p3, 'image', false, v_g)`)}
    select id into v_m3 from stories where media_path = v_p3;
    update private.memory_photo_screening set auto_attempts = 3 where story_id = v_m3;
    perform public.fail_memory_screening(v_m3, 'provider_error');
    ${rec('outage', `(select jsonb_build_object('status', status, 'failure', last_failure, 'later', next_attempt_at > now() + interval '4 minutes') from private.memory_photo_screening where story_id = v_m3)`)}
    ${as('a_outage_row', 'v_a', 'null', seesRow('v_m3'))}
    update private.memory_photo_screening set auto_attempts = 24 where story_id = v_m3;
    ${as('h_waiting', 'v_h', 'null', `(select waiting_for_retry from public.get_my_memory_screening(v_g) where story_id = v_m3)`)}
    ${as('a_retry_others', 'v_a', 'null', `public.retry_my_memory_screening(v_m3)`)}
    ${as('h_retry', 'v_h', 'null', `public.retry_my_memory_screening(v_m3)`)}
    ${rec('after_retry', `(select jsonb_build_object('due', next_attempt_at <= now(), 'auto', auto_attempts) from private.memory_photo_screening where story_id = v_m3)`)}

    -- E. admin after review; own content refused
    ${as('poster_decides', 'v_b', `perform public.admin_decide_memory_photo(v_m2, true)`)}
    ${as('admin_approves', 'v_adm', 'null', `public.admin_decide_memory_photo(v_m2, true)`)}
    ${as('h_after_admin', 'v_h', 'null', seesRow('v_m2'))}
    ${as('h_file_after_admin', 'v_h', 'null', seesFile('v_p2'))}
    ${rec('decided_by', `(select decided_by = v_adm from private.memory_photo_screening where story_id = v_m2)`)}
    ${as('profile_photo_unaffected', 'v_x', 'null', `(select count(*) from storage.objects where bucket_id = 'stories' and name not like '%j444%')`)}
  end if;
    `));
  });

  test('without 0444: the exposure is real (the host sees an unscreened memory)', () => {
    if (s.fixed.data) return;
    expect(s.h_row.data).toBe(1);
  });

  test('A. pending: only the poster sees the memory and its file', () => {
    if (!s.fixed.data) return;
    expect(s.status_new.data).toBe('pending');
    expect(s.a_row.data).toBe(1);
    expect(s.a_file.data).toBe(1);
    expect([s.h_row.data, s.h_file.data, s.b_row.data, s.x_row.data, s.h_count.data]).toEqual([0, 0, 0, 0, 0]);
  });

  test('B. no client path forges or reads a verdict; a direct API insert is pending too', () => {
    if (!s.fixed.data) return;
    expect(s.client_record.data.code).toBe('42501');
    expect(s.client_read_table.data.code).toBe('42501');
    expect(s.client_claim.data.code).toBe('42501');
    expect(s.a_mine.data).toEqual([{ s: 'pending', w: false }]);
    expect(s.h_mine.data).toBe(0);
  });

  test('C. the verdict binds to the stored object; shared with exactly the people who were there', () => {
    if (!s.fixed.data) return;
    expect(s.dispatched.data).toBe(1);
    expect(s.claimed_attempts.data).toBe(1);
    expect(s.verdict_wrong_object.data).toBe('stale');
    expect(s.h_row_after_stale.data).toBe(0);
    expect(s.verdict.data).toBe('approved');
    expect(s.verdict_again.data).toBe('stale');  // decided once
    expect([s.h_row_ok.data, s.h_file_ok.data, s.b_file_ok.data]).toEqual([1, 1, 1]);
    expect([s.x_row_ok.data, s.x_file_ok.data]).toEqual([0, 0]);
    expect([s.h_file_replaced.data, s.h_row_replaced.data, s.a_file_replaced.data]).toEqual([0, 0, 1]);
  });

  test('D. refused never shared; an outage stays pending with backoff; Try again only for the poster', () => {
    if (!s.fixed.data) return;
    expect(s.refused.data).toBe('refused');
    expect([s.h_refused_row.data, s.a_refused_file.data, s.b_refused_own.data]).toEqual([0, 0, 1]);
    expect(s.b_retry_refused.data).toBe(null);
    expect(s.outage.data).toEqual({ status: 'pending', failure: 'provider_error', later: true });
    expect(s.a_outage_row.data).toBe(0);
    expect(s.h_waiting.data).toBe(true);
    expect(s.a_retry_others.data).toBe(null);
    expect(s.h_retry.data).toBe(true);
    expect(s.after_retry.data).toEqual({ due: true, auto: 21 });
  });

  test('E. an admin decides after review (recorded); never the poster', () => {
    if (!s.fixed.data) return;
    expect(s.poster_decides.data.code).toBe('42501');
    expect(s.admin_approves.data).toBe('approved');
    expect([s.h_after_admin.data, s.h_file_after_admin.data]).toEqual([1, 1]);
    expect(s.decided_by.data).toBe(true);
  });
});
