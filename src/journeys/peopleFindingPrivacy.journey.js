// Contact matching + people lists respect blocks, hidden + suspended accounts and discovery rules (20270438; owner,
// 2026-11-28: critical mandatory pre-launch privacy fix). Every call runs as an ORDINARY signed-in user under the real
// `authenticated` role + JWT claims (what a direct REST call with the app's key can do). One rolled-back transaction.
//   * match_contacts_to_users: only visible, discoverable people with a confirmed number; never someone blocked either
//     way, hidden, suspended, or with an unconfirmed number.
//   * get_mutual_friends: each listed friend obeys the same rule (a direct block insert leaves the friendship row), and
//     nothing comes back for a profile the caller may not read.
//   * get_upcoming_occasions: an occasion shared with you never shows across a block or from a suspended owner.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql, fixturePhoneWrite } = require('./journeyHarness');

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
const sorted = (arr) => `(select coalesce(jsonb_agg(x order by x), '[]') from unnest(${arr}) x)`;

const PEOPLE = ['v_me', 'v_ok', 'v_blocker', 'v_iblocked', 'v_hidden', 'v_susp', 'v_unconf',
  'v_x', 'v_mfok', 'v_mfblock', 'v_mfhidden', 'v_mfsusp', 'v_z', 'v_occok', 'v_occblk', 'v_occsusp'];

d('journey: contact matching + people lists respect blocks, hidden + suspended (20270438)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(PEOPLE)}
      v_out jsonb; v_ids uuid[]; v_phones text[]; v_mephone text;`, `
  ${actorsSql({ people: PEOPLE, friends: [
    ['v_me', 'v_mfok'], ['v_me', 'v_mfblock'], ['v_me', 'v_mfhidden'], ['v_me', 'v_mfsusp'],
    ['v_x', 'v_mfok'], ['v_x', 'v_mfblock'], ['v_x', 'v_mfhidden'], ['v_x', 'v_mfsusp'], ['v_me', 'v_x'],
    ['v_z', 'v_mfok'],
    ['v_me', 'v_occok'], ['v_me', 'v_occblk'], ['v_me', 'v_occsusp']] })}
  -- direct block inserts (the blocks policy allows them; the friendship rows stay)
  insert into blocks (blocker_id, blocked_id) values
    (v_blocker, v_me), (v_me, v_iblocked), (v_mfblock, v_me), (v_occblk, v_me);
  update profiles set profile_hidden = true where id in (v_hidden, v_mfhidden);
  update profiles set suspended_at = now() where id in (v_susp, v_mfsusp, v_occsusp);
  ${fixturePhoneWrite('update auth.users set phone_confirmed_at = null where id = v_unconf;')}
  insert into occasions (user_id, connected_user_id, occasion_type, title, occasion_date, recurs_annually)
    select o, v_me, 'celebration', 'J438 party', current_date + 5, false from unnest(array[v_occok, v_occblk, v_occsusp]) o;

  -- 1. contacts: Me's address book holds six numbers (+ one duplicate)
  select array_agg(phone) into v_phones from auth.users where id in (v_ok, v_blocker, v_iblocked, v_hidden, v_susp, v_unconf);
  v_phones := v_phones || (select phone from auth.users where id = v_ok); -- a duplicate number is harmless
  ${as('contacts', 'v_me', `select array_agg(id order by id) into v_ids from match_contacts_to_users(v_phones)`, sorted('v_ids'))}
  ${rec('contacts_expected', sorted('array[v_ok]'))}
  select phone into v_mephone from auth.users where id = v_me;
  ${as('contacts_reverse', 'v_ok', `select array_agg(id order by id) into v_ids from match_contacts_to_users(array[v_mephone])`, sorted('v_ids'))}
  ${rec('contacts_me', sorted('array[v_me]'))}

  -- 2. mutual friends of X (Me can read X: friends)
  ${as('mutual', 'v_me', `select array_agg(id order by id) into v_ids from get_mutual_friends(v_x)`, sorted('v_ids'))}
  ${rec('mutual_expected', sorted('array[v_mfok]'))}
  -- Z: a stranger Me may not read who shares Me's friend mfok
  ${as('mutual_unreadable', 'v_me', `select array_agg(id order by id) into v_ids from get_mutual_friends(v_z)`, sorted('v_ids'))}
  -- X asking about Me: the rule is about the caller, so X still sees mfblock (no block involves X)
  ${as('mutual_for_x', 'v_x', `select array_agg(id order by id) into v_ids from get_mutual_friends(v_me)`, sorted('v_ids'))}
  ${rec('mutual_for_x_expected', sorted('array[v_mfok, v_mfblock]'))}

  -- 3. occasions shared with Me
  ${as('occasions', 'v_me', `select array_agg(owner_id order by owner_id) into v_ids from get_upcoming_occasions(30) where owner_id <> v_me`, sorted('v_ids'))}
  ${rec('occasions_expected', sorted('array[v_occok]'))}
  ${as('occasions_names', 'v_me', `select array_agg(owner_display_name) into v_phones from get_upcoming_occasions(30) where owner_id <> v_me`, 'v_phones')}
  ${rec('occok_name', '(select array[display_name] from profiles where id = v_occok)')}
`);
    s = stepMap(log);
  }, 120000);

  test('contacts: only a visible, discoverable person with a confirmed number; never blocked either way, hidden, suspended, unconfirmed', () => {
    expect(s.contacts.data).toEqual(s.contacts_expected.data);
  });
  test('contacts still work in the other direction for an ordinary pair', () => {
    expect(s.contacts_reverse.data).toEqual(s.contacts_me.data);
  });
  test('mutual friends: a friend who blocked you, a hidden friend and a suspended friend never appear', () => {
    expect(s.mutual.data).toEqual(s.mutual_expected.data);
  });
  test('mutual friends: nothing for a profile you may not read', () => {
    expect(s.mutual_unreadable.data).toEqual([]);
  });
  test('mutual friends: the rule is about the caller (X, not blocked by anyone, still sees the friend who blocked Me)', () => {
    expect(s.mutual_for_x.data).toEqual(s.mutual_for_x_expected.data);
  });
  test('shared occasions: never across a block, never from a suspended owner', () => {
    expect(s.occasions.data).toEqual(s.occasions_expected.data);
    expect(s.occasions_names.data).toEqual(s.occok_name.data);
  });
});
