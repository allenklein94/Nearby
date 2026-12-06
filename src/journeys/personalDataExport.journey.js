// Personal data export (owner, 2026-12-06, Round 6 R6-3; 20270457). Proven on the database function the edge function
// calls (public.export_personal_data), as service_role, in one rolled-back transaction:
//   * every table that names a person (private.personal_data_tables) is classified in private.personal_data_inventory
//     (a new table that is not = this fails), and every exported entry's query runs;
//   * the person's own rows appear (profile, messages they sent, notices they sent, people they blocked, emergency
//     contacts, their own friend-discovery choices, Spotify connection);
//   * another person's private rows never do: B's block of A, B's notice and swipe on A, B's message text, B's emergency
//     contact; secret columns never do (Spotify tokens, push token);
//   * signed-in accounts (incl. the person themself) and signed-out callers cannot call it: only the edge function, which
//     decides the user from the caller's own session.
// Not covered here: the edge function's HTTP path (post-deploy check), files in Storage (paths only).
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: the personal data export is complete for the person and never another person\'s private data', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_m uuid; v_x jsonb; v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  insert into matches (user_a, user_b) values (v_a, v_b) returning id into v_m;
  insert into messages (match_id, sender_id, body) values (v_m, v_a, 'PDE-A-WROTE'), (v_m, v_b, 'PDE-B-WROTE');
  insert into notices (from_user, to_user) values (v_a, v_b), (v_b, v_a);
  insert into blocks (blocker_id, blocked_id) values (v_b, v_a);
  insert into friend_discovery_swipes (from_user, to_user, direction) values (v_b, v_a, 'like');
  insert into emergency_contacts (user_id, name, phone) values (v_a, 'PDE-A-CONTACT', '5550001'), (v_b, 'PDE-B-CONTACT', '5550002');
  insert into spotify_connections (user_id, access_token, refresh_token, expires_at) values (v_a, 'PDE-SECRET-ACCESS', 'PDE-SECRET-REFRESH', now());
  update profiles set expo_push_token = 'PDE-SECRET-PUSH', bio = 'PDE-A-BIO' where id = v_a;

  log := log || jsonb_build_array(jsonb_build_object('step', 'unclassified', 'ok', true, 'data', (
    select coalesce(jsonb_agg(t order by t), '[]') from private.personal_data_tables() t
     where t not in (select tbl from private.personal_data_inventory))));

  v_x := public.export_personal_data(v_a);
  log := log || jsonb_build_array(jsonb_build_object('step', 'export', 'ok', true, 'data', jsonb_build_object(
    'keys', (select count(*) from jsonb_object_keys(v_x)),
    'expectedKeys', (select count(*) + 3 from private.personal_data_inventory where decision = 'export'),
    'bio', v_x->'profile'->0->>'bio',
    'accountId', v_x->'account'->0->>'id' = v_a::text,
    'accountHasPassword', (v_x->'account'->0) ? 'encrypted_password',
    'sent', (select jsonb_agg(m->>'body' order by m->>'body') from jsonb_array_elements(v_x->'messages_sent') m),
    'noticesSent', jsonb_array_length(v_x->'notices_sent'),
    'blocked', jsonb_array_length(v_x->'people_you_blocked'),
    'contacts', (select jsonb_agg(c->>'name') from jsonb_array_elements(v_x->'emergency_contacts') c),
    'swipes', jsonb_array_length(v_x->'friend_discovery_choices'),
    'spotify', jsonb_array_length(v_x->'spotify_connection'),
    'matches', jsonb_array_length(v_x->'matches') = (select count(*) from matches where v_a in (user_a, user_b))
      and jsonb_array_length(v_x->'matches') >= 1,
    'leakOther', v_x::text ~ '(PDE-B-WROTE|PDE-B-CONTACT)',
    'leakSecret', v_x::text ~ 'PDE-SECRET',
    'notIncluded', v_x ? 'not_included')));

  -- B's export: B's own message, not A's text
  v_x := public.export_personal_data(v_b);
  log := log || jsonb_build_array(jsonb_build_object('step', 'exportB', 'ok', true, 'data', jsonb_build_object(
    'sent', (select jsonb_agg(m->>'body') from jsonb_array_elements(v_x->'messages_sent') m),
    'blocked', jsonb_array_length(v_x->'people_you_blocked'),
    'leakA', v_x::text ~ '(PDE-A-WROTE|PDE-A-CONTACT|PDE-A-BIO)')));

  perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.export_personal_data(v_a); v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'selfCall', 'ok', true, 'data', v_out));
  set local role anon;
  begin perform public.export_personal_data(v_a); v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'anonCall', 'ok', true, 'data', v_out));
  set local role authenticated;
  begin perform 1 from private.personal_data_inventory; v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'inventoryRead', 'ok', true, 'data', v_out));`);
    s = stepMap(log);
  }, 90000);

  test('every table that names a person is classified (exported or excluded with a reason)', () => {
    expect(s.unclassified.data).toEqual([]);
  });
  test('every exported entry ran and is present (+ exported_at, format, not_included)', () => {
    expect(s.export.data.keys).toBe(s.export.data.expectedKeys);
    expect(s.export.data.notIncluded).toBe(true);
  });
  test('the person\'s own data is there', () => {
    const x = s.export.data;
    expect(x.bio).toBe('PDE-A-BIO');
    expect(x.accountId).toBe(true);
    expect(x.sent).toEqual(['PDE-A-WROTE']);
    expect(x.noticesSent).toBe(1);
    expect(x.contacts).toEqual(['PDE-A-CONTACT']);
    expect(x.spotify).toBe(1);
    expect(x.matches).toBe(true); // every match A is a side of (mutual notices may add one)
  });
  test('another person\'s private rows never appear (their block, notice, swipe, message text, contacts)', () => {
    const x = s.export.data;
    expect(x.blocked).toBe(0);
    expect(x.swipes).toBe(0);
    expect(x.leakOther).toBe(false);
    expect(s.exportB.data.sent).toEqual(['PDE-B-WROTE']);
    expect(s.exportB.data.blocked).toBe(1);
    expect(s.exportB.data.leakA).toBe(false);
  });
  test('secrets never appear (Spotify tokens, push token, password hash)', () => {
    expect(s.export.data.leakSecret).toBe(false);
    expect(s.export.data.accountHasPassword).toBe(false);
  });
  test('no client can call it or read the inventory, not even for their own account', () => {
    expect(s.selfCall.data).toBe('42501');
    expect(s.anonCall.data).toBe('42501');
    expect(s.inventoryRead.data).toBe('42501');
  });
});
