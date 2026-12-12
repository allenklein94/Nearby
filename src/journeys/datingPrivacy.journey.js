// Dating privacy, server-enforced (owner D3 + diet + cultural values, 2026-12-12, Round 6; 20270463). One rolled-back
// transaction, real roles. A, B, E are in Dating; C (A's accepted friend) and D (a stranger with a Notice) are not.
// B and A are matched. Proves, for every read path (Dating rows, Browse, people view, direct profiles reads):
//   * only people in Dating get Dating rows (a non-Dating account gets nothing, even by direct API calls);
//   * relationship intention, gender identity and a "Date" goal reach only Dating viewers; friendship grants nothing;
//   * the genders someone is interested in stay private unless shown, and show_me never leaves the server; mutual
//     matching still works through wants_me;
//   * diet is private unless shown on the profile (then friends see it, never as a Dating-only field); cultural values are
//     private unless shown on the Dating profile; both are still the owner's own; unscreened cultural text is refused;
//   * leaving Dating removes the person from Dating at once; a block hides everything both ways.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const AREA = '-89.6,-179.6';

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
// what viewer v sees of A through every path
const SEES = (step, v) => as(step, v, `perform 1`, `jsonb_build_object(
    'people', (select jsonb_build_object('basics', basics, 'intention', relationship_intention, 'goal', connection_goal,
                 'identity', gender_identity, 'interested', interested_in_genders) from people_visible_to_me where id = v_a),
    'dating', (select jsonb_build_object('basics', basics, 'intention', relationship_intention, 'identity', gender_identity,
                 'interested', interested_in_genders, 'show_me', show_me, 'wants_me', wants_me)
                 from dating_candidates_visible_to_me where id = v_a),
    'browse', (select count(*) from public.browse_dating_candidates(array['${AREA}']) r where r.id = v_a))`);

d('journey: Dating profiles and dating fields reach only people in Dating, and only what the person shows', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b', 'v_c', 'v_d', 'v_e'])}
      v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_c', 'v_d', 'v_e'] })}
  update profiles set onboarding_motivations = array['Go on dates'], photo_verified = true, profile_hidden = false, wide_area = '${AREA}'
   where id in (v_a, v_b, v_e);
  update profiles set onboarding_motivations = array['Make friends'], photo_verified = true, profile_hidden = false where id in (v_c, v_d);
  update profiles set gender_identity = array['Man'], interested_in_genders = array['Woman'] where id = v_b;
  update profiles set gender_identity = array['Woman'], interested_in_genders = array['Woman'] where id = v_e;
  insert into matches (user_a, user_b) values (least(v_a, v_b), greatest(v_a, v_b));
  insert into friendships (user_a, user_b, requested_by, status) values (least(v_a, v_c), greatest(v_a, v_c), v_c, 'accepted');
  insert into notices (from_user, to_user) values (v_d, v_a), (v_e, v_a);
  ${as('aSaves', 'v_a', `update profiles set relationship_intention = array['Long-term relationship'], connection_goal = 'Date',
      gender_identity = array['Woman'], interested_in_genders = array['Man'],
      basics = '{"diet":"Vegan","cultural_background":"Family comes first","hair_color":"Brown"}' where id = v_a`)}
  log := log || jsonb_build_array(jsonb_build_object('step', 'stored', 'ok', true, 'data',
    (select jsonb_build_object('basics', basics, 'private', private_basics) from profiles where id = v_a)));
  ${as('aOwn', 'v_a', `perform 1`, `(select jsonb_build_object('basics', basics, 'intention', relationship_intention) from get_my_profile())`)}
  ${SEES('bMatch', 'v_b')}
  ${SEES('cFriend', 'v_c')}
  ${SEES('dStranger', 'v_d')}
  ${SEES('eDating', 'v_e')}
  ${as('cDirectIntention', 'v_c', `perform relationship_intention from profiles where id = v_a`)}
  ${as('cDirectGoal', 'v_c', `perform connection_goal from profiles where id = v_a`)}
  ${as('cDirectBasics', 'v_c', `perform 1`, `(select basics from profiles where id = v_a)`)}
  ${as('cDirectShowMe', 'v_c', `perform show_me from profiles where id = v_a`)}

  ${as('aShows', 'v_a', `update profiles set dating_basics_visible = array['cultural_background', 'interested_in_genders'],
      profile_basics_visible = array['diet'] where id = v_a`)}
  ${SEES('bShown', 'v_b')}
  ${SEES('cShown', 'v_c')}
  ${as('aBadProfileKey', 'v_a', `update profiles set profile_basics_visible = array['religion'] where id = v_a`)}
  ${as('cChangesA', 'v_c', `update profiles set profile_basics_visible = '{}' where id = v_a`)}

  -- unscreened cultural text is refused (screen-user-content never recorded it)
  create or replace function private.ugc_screening_lookup(p_user uuid, p_sha text, p_is_name boolean)
    returns text language sql stable as $y$ select null::text $y$;
  ${as('aUnscreenedCulture', 'v_a', `update profiles set basics = basics || '{"cultural_background":"New unscreened words"}' where id = v_a`)}
  create or replace function private.ugc_screening_lookup(p_user uuid, p_sha text, p_is_name boolean)
    returns text language sql stable as $y$ select 'publish'::text $y$;

  ${as('bLeaves', 'v_b', `update profiles set onboarding_motivations = array['Make friends'] where id = v_b`)}
  ${SEES('bAfterLeaving', 'v_b')}
  -- an existing match keeps its conversation and the general profile after one of them leaves Dating
  ${as('bMessagesAfterLeaving', 'v_b', `insert into messages (match_id, sender_id, body)
      values ((select id from matches where user_a = least(v_a, v_b) and user_b = greatest(v_a, v_b)), v_b, 'Still here')`)}
  ${as('aReadsMatchChat', 'v_a', `perform 1`, `(select count(*) from messages m join matches x on x.id = m.match_id
      where x.user_a = least(v_a, v_b) and x.user_b = greatest(v_a, v_b) and m.body = 'Still here')`)}
  ${as('bSeesMatchProfile', 'v_b', `perform 1`, `(select display_name from people_visible_to_me where id = v_a)`)}
  ${as('aLeaves', 'v_a', `update profiles set onboarding_motivations = array['Make friends'] where id = v_a`)}
  ${SEES('eAfterALeft', 'v_e')}
  ${as('aRejoins', 'v_a', `update profiles set onboarding_motivations = array['Go on dates'] where id = v_a`)}
  ${as('eBlocksA', 'v_e', `insert into blocks (blocker_id, blocked_id) values (v_e, v_a)`)}
  ${SEES('eAfterBlock', 'v_e')}
  ${as('cBlocksA', 'v_a', `insert into blocks (blocker_id, blocked_id) values (v_a, v_c)`)}
  ${SEES('cAfterBlock', 'v_c')}`);
    s = stepMap(log);
  }, 120000);

  test('diet and cultural values are stored privately; the owner still has all of their own', () => {
    expect(s.aSaves.data).toBe('ok');
    expect(s.stored.data).toEqual({ basics: { hair_color: 'Brown' }, private: { diet: 'Vegan', cultural_background: 'Family comes first' } });
    expect(s.aOwn.data.basics).toEqual({ hair_color: 'Brown', diet: 'Vegan', cultural_background: 'Family comes first' });
    expect(s.aOwn.data.intention).toEqual(['Long-term relationship']);
  });
  test('people not in Dating get no Dating rows, by any path; friendship grants nothing extra', () => {
    for (const k of ['cFriend', 'dStranger']) {
      expect(s[k].data.dating).toBeNull();
      expect(s[k].data.browse).toBe(0);
      expect(s[k].data.people).toEqual({ basics: { hair_color: 'Brown' }, intention: null, goal: null, identity: null, interested: null });
    }
  });
  test('direct profiles reads give nothing dating-related', () => {
    expect(s.cDirectIntention.data).toBe('42501');
    expect(s.cDirectGoal.data).toBe('42501');
    expect(s.cDirectShowMe.data).toBe('42501');
    expect(s.cDirectBasics.data).toEqual({ hair_color: 'Brown' });
  });
  test('a Dating viewer (here A\'s match) sees intention + identity, never the hidden preference or show_me', () => {
    expect(s.bMatch.data.people).toEqual({ basics: { hair_color: 'Brown' }, intention: ['Long-term relationship'], goal: 'Date',
      identity: ['Woman'], interested: null });
    expect(s.bMatch.data.dating).toMatchObject({ basics: { hair_color: 'Brown' }, identity: ['Woman'], interested: null, show_me: null });
  });
  test('mutual matching still works on the server: wants_me', () => {
    expect(s.bMatch.data.dating.wants_me).toBe(true); // A wants a Man; B is one
    expect(s.eDating.data.dating.wants_me).toBe(false); // E is a Woman
    expect(s.eDating.data.browse).toBe(1);
  });
  test('shown answers: cultural values + interested-in to Dating viewers; diet to anyone who may read the profile', () => {
    expect(s.aShows.data).toBe('ok');
    expect(s.bShown.data.dating.basics).toEqual({ hair_color: 'Brown', diet: 'Vegan', cultural_background: 'Family comes first' });
    expect(s.bShown.data.dating.interested).toEqual(['Man']);
    expect(s.bShown.data.people.interested).toEqual(['Man']);
    expect(s.cShown.data.people.basics).toEqual({ hair_color: 'Brown', diet: 'Vegan' });
    expect(s.cShown.data.people.interested).toBeNull();
    expect(s.cShown.data.dating).toBeNull();
  });
  test('only diet can go on the general profile; nobody changes another person\'s choices', () => {
    expect(s.aBadProfileKey.data).toBe('23514');
    expect(s.cChangesA.data).toBe('ok'); // RLS: no row of A's is updated
    expect(s.cShown.data.people.basics.diet).toBe('Vegan');
  });
  test('unscreened cultural text is refused', () => {
    expect(s.aUnscreenedCulture.data).toBe('42501');
  });
  test('leaving Dating takes effect at once, both as viewer and as the person shown', () => {
    expect(s.bAfterLeaving.data.dating).toBeNull();
    expect(s.bAfterLeaving.data.browse).toBe(0);
    expect(s.bAfterLeaving.data.people.intention).toBeNull();
    expect(s.bAfterLeaving.data.people.identity).toBeNull();
    expect(s.eAfterALeft.data.dating).toBeNull();
    expect(s.eAfterALeft.data.browse).toBe(0);
  });
  test('an existing match keeps its chat and general profile after leaving Dating (only the Dating fields go)', () => {
    expect(s.bMessagesAfterLeaving.data).toBe('ok');
    expect(s.aReadsMatchChat.data).toBe(1);
    expect(s.bSeesMatchProfile.data).toMatch(/^Journey /);
  });
  test('a block hides everything, both ways', () => {
    expect(s.eAfterBlock.data).toEqual({ people: null, dating: null, browse: 0 });
    expect(s.cAfterBlock.data).toEqual({ people: null, dating: null, browse: 0 });
  });
});
