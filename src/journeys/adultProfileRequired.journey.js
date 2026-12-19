// 20270477 (owner F2, 2026-12-19): a signed-in account without an adult profile reads nothing through the API, can still finish
// signing up, and an "under 18" answer from the phone's own age range blocks the profile until the same system says 18+.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const rec = (step, expr) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', ${expr}));`;
const as = (who, role = 'authenticated') => `perform set_config('request.jwt.claims', json_build_object('sub', ${who}, 'role', '${role}')::text, true); set local role ${role};`;
const server = `reset role; perform set_config('request.jwt.claims', '', true);`;
const req = (step, method, path) => `perform set_config('request.headers', '{}', true); perform set_config('request.method', '${method}', true); perform set_config('request.path', '${path}', true);
  begin perform public.nearby_pre_request(); ${rec(step, `to_jsonb('allowed'::text)`)}
  exception when others then get stacked diagnostics v_hint = pg_exception_hint; ${rec(step, `to_jsonb(coalesce(nullif(v_hint, ''), sqlerrm))`)} end;`;
const attempt = (step, sql) => `begin ${sql} ${rec(step, `to_jsonb('ok'::text)`)}
  exception when others then get stacked diagnostics v_hint = pg_exception_hint; ${rec(step, `to_jsonb(coalesce(nullif(v_hint, ''), sqlerrm))`)} end;`;
const insertProfile = (who, age) => `insert into profiles (id, display_name, birthdate) values (${who}, 'Journey Person', (current_date - interval '${age}')::date);`;
const SIGN_UP = [['POST', '/rpc/get_my_profile'], ['POST', '/rpc/record_my_age_signal'], ['POST', '/rpc/get_category_taxonomy'], ['POST', '/rpc/get_category_synonyms'],
  ['POST', '/rpc/get_my_seen_markers'], ['POST', '/rpc/save_my_seen_markers'], ['GET', '/rpc/get_app_version_policy'], ['POST', '/profiles'], ['PATCH', '/profiles']];
const CLOSED = [['GET', '/profiles'], ['GET', '/gatherings'], ['GET', '/communities'], ['GET', '/brand_partners'], ['GET', '/people_visible_to_me'], ['GET', '/stories'],
  ['POST', '/rpc/get_friend_discovery_candidates'], ['POST', '/gathering_interest'], ['DELETE', '/profiles'], ['GET', '/']];

d('journey: nothing is readable without an adult profile (20270477)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_adult', 'v_new'])} v_hint text;`, `
  ${actorsSql({ people: ['v_adult', 'v_new'] })}
  delete from profiles where id = v_new;
  ${as('v_new')}
  ${SIGN_UP.map(([m, p], i) => req(`signup_${i}`, m, p)).join('\n')}
  ${CLOSED.map(([m, p], i) => req(`closed_${i}`, m, p)).join('\n')}
  ${rec('storage_new', 'to_jsonb(public.viewer_has_adult_profile())')}
  ${attempt('seventeen', insertProfile('v_new', '17 years 364 days'))}
  ${attempt('signal_declined', 'perform record_my_age_signal(null);')}
  ${attempt('signal_under', 'perform record_my_age_signal(false);')}
  ${attempt('signal_under_again', 'perform record_my_age_signal(false);')}
  ${attempt('signal_declined_after', 'perform record_my_age_signal(null);')}
  ${req('blocked_read', 'GET', '/gatherings')}
  ${attempt('blocked_insert', insertProfile('v_new', '30 years'))}
  ${attempt('table_hidden', 'perform 1 from private.age_blocks;')}
  ${server}
  ${rec('stored', `(select jsonb_build_object('n', count(*), 'columns', (select jsonb_agg(column_name order by column_name) from information_schema.columns where table_schema = 'private' and table_name = 'age_blocks')) from private.age_blocks where user_id = v_new)`)}
  ${as('v_new')}
  ${attempt('signal_corrected', 'perform record_my_age_signal(true);')}
  ${attempt('insert_adult', insertProfile('v_new', '18 years'))}
  ${req('read_after', 'GET', '/gatherings')}
  ${rec('storage_after', 'to_jsonb(public.viewer_has_adult_profile())')}
  ${server}
  -- an existing person whose phone later says under 18 loses access at once; nobody else is affected
  ${as('v_new')}
  perform record_my_age_signal(false);
  ${req('late_block', 'GET', '/gatherings')}
  ${server}
  ${as('v_adult')}
  ${req('adult_read', 'GET', '/gatherings')}
  ${req('adult_rpc', 'POST', '/rpc/get_friend_discovery_candidates')}
  ${server}
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  ${req('anon', 'POST', '/rpc/get_public_gathering_invite_preview')}
  ${attempt('anon_signal', 'perform record_my_age_signal(false);')}
  ${server}
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true); set local role service_role;
  ${req('service', 'GET', '/profiles')}
  ${server}
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true); set local role authenticated;
  ${req('no_sub', 'GET', '/gatherings')}
  ${server}
  delete from auth.users where id = v_new;
  ${rec('erased', `to_jsonb((select count(*) from private.age_blocks where user_id = v_new))`)}`);
    s = Object.fromEntries(Object.entries(stepMap(log)).map(([k, v]) => [k, v.data]));
  }, 120000);

  test('sign-up itself still works without a profile', () => SIGN_UP.forEach((r, i) => expect([r, s[`signup_${i}`]]).toEqual([r, 'allowed'])));
  test('every other read and call is refused, including the API description', () => CLOSED.forEach((r, i) => expect([r, s[`closed_${i}`]]).toEqual([r, 'profile_required'])));
  test('stored files follow the same rule', () => expect([s.storage_new, s.storage_after]).toEqual([false, true]));
  test('one day short of 18 cannot create a profile; exactly 18 can, and then reads', () => {
    expect(s.seventeen).toMatch(/must_be_18_plus/);
    expect([s.insert_adult, s.read_after]).toEqual(['ok', 'allowed']);
  });
  test('an under-18 answer blocks the profile; declining neither sets nor clears it; a corrected answer does', () => {
    expect([s.signal_declined, s.signal_under, s.signal_under_again, s.signal_declined_after]).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect([s.blocked_read, s.blocked_insert, s.signal_corrected]).toEqual(['age_ineligible', 'age_ineligible', 'ok']);
    expect(s.late_block).toBe('age_ineligible');
  });
  test('only the fact and its time are kept, unreadable to clients, gone with the account', () => {
    expect(s.stored).toEqual({ n: 1, columns: ['recorded_at', 'user_id'] });
    expect(s.table_hidden).toMatch(/permission denied/);
    expect(s.erased).toBe(0);
  });
  test('adults, signed-out pages and the server are untouched; a token without a person is refused', () => {
    expect([s.adult_read, s.adult_rpc, s.anon, s.service]).toEqual(['allowed', 'allowed', 'allowed', 'allowed']);
    expect(s.anon_signal).toMatch(/permission denied/);
    expect(s.no_sub).toBe('profile_required');
  });
});
