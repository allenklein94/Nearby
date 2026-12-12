// Sign-out privacy on a shared phone (owner, 2026-12-12, Round 6; 20270464). One rolled-back transaction, real roles.
//   * a phone's push token belongs to one account: when B registers the token A had, A's registration goes (A's
//     notifications stop reaching the phone B now uses); the app's own sign-out removes the token (existing path);
//   * "already seen" markers are kept by account: each person reads and writes only their own; strings only, bounded,
//     validated; nobody reads the table directly; deleted with the account.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const TOKENS = `(select coalesce(jsonb_agg(case when user_id = v_a then 'A' when user_id = v_b then 'B' else 'other' end order by user_id), '[]'::jsonb)
                  from private.push_tokens where expo_push_token = 'ExponentPushToken[journey-shared-phone]')`;

d('journey: a shared phone never keeps the previous account\'s notifications or seen markers', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  ${as('aRegisters', 'v_a', `update profiles set expo_push_token = 'ExponentPushToken[journey-shared-phone]' where id = v_a`)}
  ${rec('afterA', TOKENS)}
  ${as('bRegisters', 'v_b', `update profiles set expo_push_token = 'ExponentPushToken[journey-shared-phone]' where id = v_b`)}
  ${rec('afterB', TOKENS)}
  ${as('bSignsOut', 'v_b', `update profiles set expo_push_token = null where id = v_b`)}
  ${rec('afterBOut', TOKENS)}

  ${as('aSaves', 'v_a', `perform public.save_my_seen_markers('{"nearby.completionMomentPlayed.v1":"[\\"g1\\"]","nearby-seen-match-ids-x":"[\\"m1\\"]"}'::jsonb)`)}
  ${as('aReads', 'v_a', `perform 1`, `public.get_my_seen_markers()`)}
  ${as('bReads', 'v_b', `perform 1`, `public.get_my_seen_markers()`)}
  ${as('bTable', 'v_b', `perform 1 from private.account_seen_markers`)}
  ${as('badKey', 'v_a', `perform public.save_my_seen_markers('{"no spaces allowed":"1"}'::jsonb)`)}
  ${as('badValue', 'v_a', `perform public.save_my_seen_markers('{"k":["not","a","string"]}'::jsonb)`)}
  ${as('tooBig', 'v_a', `perform public.save_my_seen_markers(jsonb_build_object('k', repeat('x', 300000)))`)}
  ${as('aAfterBad', 'v_a', `perform 1`, `public.get_my_seen_markers()`)}
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  begin perform public.get_my_seen_markers(); v_out := to_jsonb('ok'::text); exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  ${rec('anon', 'v_out')}
  delete from auth.users where id = v_a;
  ${rec('afterDelete', `(select count(*) from private.account_seen_markers where user_id = v_a)`)}`);
    s = stepMap(log);
  }, 90000);

  test('the phone\'s token moves to the account now using it; the previous account keeps none', () => {
    expect(s.aRegisters.data).toBe('ok');
    expect(s.afterA.data).toEqual(['A']);
    expect(s.bRegisters.data).toBe('ok');
    expect(s.afterB.data).toEqual(['B']);
    expect(s.afterBOut.data).toEqual([]);
  });
  test('seen markers are the person\'s own', () => {
    expect(s.aSaves.data).toBe('ok');
    expect(s.aReads.data).toEqual({ 'nearby.completionMomentPlayed.v1': '["g1"]', 'nearby-seen-match-ids-x': '["m1"]' });
    expect(s.bReads.data).toEqual({});
    expect(s.bTable.data).toBe('42501');
    expect(s.anon.data).toBe('42501');
  });
  test('only bounded string markers with plain keys are kept; a refused save changes nothing', () => {
    expect(s.badKey.data).toBe('22023');
    expect(s.badValue.data).toBe('22023');
    expect(s.tooBig.data).toBe('22023');
    expect(s.aAfterBad.data).toEqual(s.aReads.data);
  });
  test('deleted with the account', () => {
    expect(s.afterDelete.data).toBe(0);
  });
});
