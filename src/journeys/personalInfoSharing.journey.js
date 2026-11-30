// Owner decisions 2026-11-28 (migrations 20270439 + 20270440): sexual orientation and birthday are shared only by the
// person's own choice, enforced by the database, private by default. Every attempt runs as an ORDINARY signed-in user
// under the real `authenticated` role + JWT claims (what a direct REST call with the app's key can do), or as the
// scheduled job (postgres) for the two birthday pushes. One rolled-back transaction.
//   Orientation (0439): another person never reads it while it's private (view value NULL, filtering on it finds nothing,
//     the profiles column itself is refused); the person reads + edits their own; turning it on shows it; nobody can flip
//     someone else's switch or read it; no Dating / discovery function returns it.
//   Birthdays (0440): get_upcoming_connected_birthdays + the "today" / "in 7 days" pushes only for people who turned
//     sharing on, never across a block either way, never for hidden / suspended people; look-ahead capped at 31 days;
//     never a year or a date.
// State-aware: before 0439/0440 it asserts today's exposure instead, so the same journey shows before and after.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql, profileReadGrant } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then
    v_out := jsonb_build_object('error', sqlerrm, 'code', sqlstate);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
// Birthday N days from today (UTC; the fixtures' timezone is set to UTC), any year in the past.
const bday = (days) => `(make_date(1990, extract(month from current_date + ${days})::int, extract(day from current_date + ${days})::int))`;
const BDAYS = (sub, ahead) => `select coalesce(jsonb_agg(jsonb_build_object('id', connection_id, 'days', days_until) order by connection_id), '[]')
  into v_out2 from get_upcoming_connected_birthdays(${ahead})`;
const pushesTo = (who, type) => `(select count(*) from push_outbox o where o.recipient_id = ${who} and o.data->>'type' = '${type}')`;

d('journey: orientation + birthday are shared only by choice (0439 / 0440)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b', 'v_c', 'v_e', 'v_h', 'v_x', 'v_far'])}
      v_out jsonb; v_out2 jsonb; v_n int; v_s text;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_c', 'v_e', 'v_h', 'v_x', 'v_far'],
    friends: [['v_a', 'v_b'], ['v_a', 'v_c'], ['v_a', 'v_e'], ['v_a', 'v_h'], ['v_a', 'v_far']] })}
  ${profileReadGrant('v_a', ['v_b', 'v_x'])}
  ${rec('state', `jsonb_build_object(
      'orient', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'sexual_orientation_visible'),
      'bday', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'share_birthday_with_connections'))`)}
  update profiles set sexual_orientation = 'Journey-O', timezone = 'UTC' where id in (v_b, v_c, v_e, v_h, v_far, v_x);

  -- ===== Orientation =====
  ${rec('orient_default', `(select to_jsonb(p) -> 'sexual_orientation_visible' from profiles p where id = v_b)`)}
  ${as('orient_view_private', 'v_a', `select sexual_orientation into v_s from people_visible_to_me where id = v_b`, 'v_s')}
  ${as('orient_filter_private', 'v_a', `select count(*) into v_n from people_visible_to_me where sexual_orientation = 'Journey-O'`, 'v_n')}
  ${as('orient_direct', 'v_a', `select sexual_orientation into v_s from profiles where id = v_b`, 'v_s')}
  ${as('orient_flag_other', 'v_a', `execute 'select sexual_orientation_visible::text from profiles where id = $1' into v_s using v_b`, 'v_s')}
  ${as('orient_own_view', 'v_b', `select sexual_orientation into v_s from people_visible_to_me where id = v_b`, 'v_s')}
  ${as('orient_own_rpc', 'v_b', `select sexual_orientation into v_s from get_my_profile()`, 'v_s')}
  ${as('orient_flip_other', 'v_a', `execute 'update profiles set sexual_orientation_visible = true where id = $1' using v_b; get diagnostics v_n = row_count`, 'v_n')}
  ${as('orient_after_flip_other', 'v_a', `select sexual_orientation into v_s from people_visible_to_me where id = v_b`, 'v_s')}
  ${as('orient_turn_on', 'v_b', `execute 'update profiles set sexual_orientation_visible = true where id = $1' using v_b; get diagnostics v_n = row_count`, 'v_n')}
  ${as('orient_view_shown', 'v_a', `select sexual_orientation into v_s from people_visible_to_me where id = v_b`, 'v_s')}
  ${as('orient_still_hidden_x', 'v_a', `select sexual_orientation into v_s from people_visible_to_me where id = v_x`, 'v_s')}
  ${rec('orient_other_readers', `(select coalesce(jsonb_agg(p.proname::text order by p.proname), '[]') from pg_proc p
      where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosrc ilike '%sexual_orientation%'
        and has_function_privilege('authenticated', p.oid, 'execute'))`)}
  ${rec('orient_in_dating_view', `exists (select 1 from information_schema.columns where table_name = 'dating_candidates_visible_to_me' and column_name = 'sexual_orientation')`)}

  -- ===== Birthdays =====
  -- v_b: friend, birthday in 5 days. v_c: friend, in 3 days, blocked v_a. v_e: friend, in 4 days, suspended.
  -- v_h: friend, in 6 days, hidden profile. v_far: friend, in 60 days. v_x: not a connection, in 2 days.
  update profiles set birthdate = ${bday(5)} where id = v_b;
  update profiles set birthdate = ${bday(3)} where id = v_c;
  update profiles set birthdate = ${bday(4)} where id = v_e;
  update profiles set birthdate = ${bday(6)}, profile_hidden = true where id = v_h;
  update profiles set birthdate = ${bday(60)} where id = v_far;
  update profiles set birthdate = ${bday(2)} where id = v_x;
  insert into blocks (blocker_id, blocked_id) values (v_c, v_a);
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'suspended_at') then
    execute 'update profiles set suspended_at = now() where id = $1' using v_e;
  end if;
  ${as('bday_default', 'v_a', BDAYS('v_a', 14), 'v_out2')}
  -- everyone turns sharing on (each for themselves, through the API)
  ${['v_b', 'v_c', 'v_e', 'v_h', 'v_far', 'v_x'].map((v) => as(`bday_on_${v}`, v, `if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'share_birthday_with_connections') then
      execute 'update profiles set share_birthday_with_connections = true where id = $1' using ${v}; end if`)).join('\n')}
  ${as('bday_on', 'v_a', BDAYS('v_a', 14), 'v_out2')}
  ${as('bday_huge', 'v_a', BDAYS('v_a', 400), 'v_out2')}
  ${as('bday_flag_other', 'v_a', `execute 'select share_birthday_with_connections::text from profiles where id = $1' into v_s using v_b`, 'v_s')}
  ${as('bday_flip_other', 'v_a', `execute 'update profiles set share_birthday_with_connections = false where id = $1' using v_b; get diagnostics v_n = row_count`, 'v_n')}
  ${rec('ids', `jsonb_build_object('b', v_b, 'c', v_c, 'e', v_e, 'h', v_h, 'far', v_far, 'x', v_x)`)}

  -- The scheduled jobs (postgres, no signed-in user). Today's birthday: v_b (shares) and v_c (shares, blocked v_a).
  update profiles set birthdate = ${bday(0)} where id in (v_b, v_c);
  delete from push_outbox where recipient_id = v_a;
  perform send_birthday_reminders();
  ${rec('push_today', `jsonb_build_object('total', ${pushesTo('v_a', 'birthday')},
      'about_b', (select count(*) from push_outbox o where o.recipient_id = v_a and o.data->>'birthday_user_id' = v_b::text),
      'about_c', (select count(*) from push_outbox o where o.recipient_id = v_a and o.data->>'birthday_user_id' = v_c::text))`)}
  -- v_b stops sharing: no "today" push about them.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'share_birthday_with_connections') then
    execute 'update profiles set share_birthday_with_connections = false where id = $1' using v_b; end if;
  delete from push_outbox where recipient_id = v_a;
  perform send_birthday_reminders();
  ${rec('push_today_off', pushesTo('v_a', 'birthday'))}
  -- In 7 days: v_far moved to 7 days (shares) -> one nudge; v_b in 7 days (not sharing) -> none.
  update profiles set birthdate = ${bday(7)} where id in (v_far, v_b);
  delete from push_outbox where recipient_id = v_a;
  perform send_birthday_planning_nudges();
  ${rec('push_week', `jsonb_build_object('total', ${pushesTo('v_a', 'birthday_upcoming')},
      'about_far', (select count(*) from push_outbox o where o.recipient_id = v_a and o.data->>'birthday_user_id' = v_far::text))`)}
`);
    s = stepMap(log);
  }, 120000);
  const data = (k) => s[k].data;
  const code = (k) => (data(k) && data(k).code) || null;
  const st = () => data('state');
  const ids = () => data('ids');

  test('orientation is private by default: no view value, no filter hit, no direct read, no reading the switch', () => {
    if (!st().orient) {
      expect(data('orient_view_private')).toBe('Journey-O'); // today's exposure (finding, 2026-11-28)
      return;
    }
    expect(data('orient_default')).toBe(false);
    expect(data('orient_view_private')).toBeNull();
    expect(data('orient_filter_private')).toBe(0);
    expect(code('orient_direct')).toBe('42501');
    expect(code('orient_flag_other')).toBe('42501');
  });

  test('the person sees + controls their own; nobody else can flip it; on = shown, only for that person', () => {
    expect(data('orient_own_view')).toBe('Journey-O');
    expect(data('orient_own_rpc')).toBe('Journey-O');
    if (!st().orient) return;
    expect(data('orient_flip_other')).toBe(0);
    expect(data('orient_after_flip_other')).toBeNull();
    expect(data('orient_turn_on')).toBe(1);
    expect(data('orient_view_shown')).toBe('Journey-O');
    expect(data('orient_still_hidden_x')).toBeNull();
  });

  test('matching is unaffected: no client-callable function or the Dating view returns orientation', () => {
    // The one other reader: admin moderation of held text (admins only, returns a status word, never the value).
    expect(data('orient_other_readers')).toEqual(['admin_decide_held_user_content']);
    expect(data('orient_in_dating_view')).toBe(false);
  });

  test('birthday list: only connections who turned sharing on, never blocked / suspended / hidden, at most 31 days', () => {
    const i = ids();
    if (!st().bday) {
      expect(data('bday_default').map((r) => r.id)).toContain(i.b); // today: shared without a choice
      return;
    }
    expect(data('bday_default')).toEqual([]);
    expect(data('bday_on')).toEqual([{ id: i.b, days: 5 }]);
    expect(data('bday_huge')).toEqual([{ id: i.b, days: 5 }]); // 400 is capped at 31: v_far (60 days) not listed
    expect(code('bday_flag_other')).toBe('42501');
    expect(data('bday_flip_other')).toBe(0);
  });

  test('pushes: "today" + "in 7 days" only about people who share, never across a block', () => {
    if (!st().bday) return;
    expect(data('push_today')).toEqual({ total: 1, about_b: 1, about_c: 0 });
    expect(data('push_today_off')).toBe(0);
    expect(data('push_week')).toEqual({ total: 1, about_far: 1 });
  });
});
