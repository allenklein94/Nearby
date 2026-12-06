// Sensitive profile fields, server-enforced (owner D1 + D2, 2026-12-06, Round 6; 20270459). One rolled-back transaction,
// real roles. A and B are in Dating, C is Friends-only.
//   * dating answers (religion, family plans, ...) are stored apart from basics; nobody else can read them directly, through
//     people_visible_to_me or through the Dating rows, until A turns one on for Dating, and then only Dating viewers see
//     that one; the owner sees all of their own through get_my_profile;
//   * ethnicity is private by default (existing and new accounts), shown only when A turns it on;
//   * Dating's ethnicity preference still works without showing the value (fits_ethnicity_preference, server-judged);
//   * the person's own save that leaves an answer out clears it; a server write keeps answers it doesn't name;
//   * nobody writes private_basics directly; only allowed keys can be made visible; nobody changes A's choices.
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
// what viewer v sees of A, through each read path
const SEES = (step, v) => as(step, v, `perform 1`, `jsonb_build_object(
    'people', (select jsonb_build_object('basics', basics, 'ethnicity', ethnicity) from people_visible_to_me where id = v_a),
    'dating', (select jsonb_build_object('basics', basics, 'ethnicity', ethnicity, 'fits', fits_ethnicity_preference)
                 from dating_candidates_visible_to_me where id = v_a))`);

d('journey: dating answers and ethnicity stay private unless the person shows them', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b', 'v_c'])}
      v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b', 'v_c'] })}
  update profiles set onboarding_motivations = array['Go on dates'], photo_verified = true, profile_hidden = false where id in (v_a, v_b);
  update profiles set onboarding_motivations = array['Make friends'], photo_verified = true, profile_hidden = false where id = v_c;
  insert into notices (from_user, to_user) values (v_b, v_a), (v_c, v_a);  -- a connection, so A's profile is readable (0382)
  ${as('defaults', 'v_a', `perform 1`, `(select jsonb_build_object('ethnicity_visible', ethnicity_visible, 'shown', dating_basics_visible) from get_my_profile())`)}
  ${as('aSaves', 'v_a', `update profiles set ethnicity = 'Hispanic/Latino',
      basics = '{"religion":"Jewish","family_plans":"Want children","hair_color":"Brown"}' where id = v_a`)}
  log := log || jsonb_build_array(jsonb_build_object('step', 'stored', 'ok', true, 'data',
    (select jsonb_build_object('basics', basics, 'private', private_basics) from profiles where id = v_a)));
  ${as('aOwn', 'v_a', `perform 1`, `(select basics from get_my_profile())`)}
  ${SEES('bDefault', 'v_b')}
  update profiles set wide_area = '-89.7,-179.3' where id = v_a;
  ${as('bBrowse', 'v_b', `perform 1`, `(select jsonb_agg(jsonb_build_object('basics', r.basics, 'ethnicity', r.ethnicity))
      from public.browse_dating_candidates(array['-89.7,-179.3']) r where r.id = v_a)`)}
  ${SEES('cDefault', 'v_c')}
  ${as('bDirectBasics', 'v_b', `perform 1`, `(select basics from profiles where id = v_a)`)}
  ${as('bDirectPrivate', 'v_b', `perform private_basics from profiles where id = v_a`)}
  ${as('bDirectEthnicity', 'v_b', `perform ethnicity from profiles where id = v_a`)}

  ${as('aShowsReligion', 'v_a', `update profiles set dating_basics_visible = array['religion'] where id = v_a`)}
  ${SEES('bShown', 'v_b')}
  ${SEES('cShown', 'v_c')}

  ${as('aShowsEthnicity', 'v_a', `update profiles set ethnicity_visible = true where id = v_a`)}
  ${SEES('cEthnicity', 'v_c')}
  ${as('aHidesEthnicity', 'v_a', `update profiles set ethnicity_visible = false where id = v_a`)}
  ${as('bPrefFits', 'v_b', `update profiles set ethnicity_preferences = array['Hispanic/Latino'] where id = v_b`)}
  ${SEES('bFits', 'v_b')}
  ${as('bPrefOther', 'v_b', `update profiles set ethnicity_preferences = array['Asian'] where id = v_b`)}
  ${SEES('bNotFits', 'v_b')}

  ${as('aClears', 'v_a', `update profiles set basics = '{"religion":"Jewish","hair_color":"Brown"}' where id = v_a`)}
  perform set_config('request.jwt.claims', '', true);  -- a server write (no signed-in caller) naming no dating answer
  update profiles set basics = '{"hair_color":"Black"}' where id = v_a;
  log := log || jsonb_build_array(jsonb_build_object('step', 'afterClearAndServer', 'ok', true, 'data',
    (select jsonb_build_object('basics', basics, 'private', private_basics) from profiles where id = v_a)));

  ${as('aWritesPrivate', 'v_a', `update profiles set private_basics = '{"religion":"x"}' where id = v_a`)}
  ${as('aBadKey', 'v_a', `update profiles set dating_basics_visible = array['hair_color'] where id = v_a`)}
  ${as('cChangesA', 'v_c', `update profiles set dating_basics_visible = array['family_plans'], ethnicity_visible = true where id = v_a`)}
  log := log || jsonb_build_array(jsonb_build_object('step', 'aChoicesAfterC', 'ok', true, 'data',
    (select jsonb_build_object('shown', dating_basics_visible, 'eth', ethnicity_visible) from profiles where id = v_a)));`);
    s = stepMap(log);
  }, 90000);

  test('new accounts: ethnicity private, no dating answer shown', () => {
    expect(s.defaults.data).toEqual({ ethnicity_visible: false, shown: [] });
  });
  test('a save moves dating answers out of basics; the owner still sees all of their own', () => {
    expect(s.aSaves.data).toBe('ok');
    expect(s.stored.data).toEqual({ basics: { hair_color: 'Brown' }, private: { religion: 'Jewish', family_plans: 'Want children' } });
    expect(s.aOwn.data).toEqual({ hair_color: 'Brown', religion: 'Jewish', family_plans: 'Want children' });
  });
  test('by default nobody else sees dating answers or ethnicity, through any read path', () => {
    for (const k of ['bDefault', 'cDefault']) {
      expect(s[k].data.people).toEqual({ basics: { hair_color: 'Brown' }, ethnicity: null });
    }
    expect(s.bDefault.data.dating.basics).toEqual({ hair_color: 'Brown' });
    expect(s.bDefault.data.dating.ethnicity).toBeNull();
    expect(s.bDirectBasics.data).toEqual({ hair_color: 'Brown' });
    expect(s.bBrowse.data).toEqual([{ basics: { hair_color: 'Brown' }, ethnicity: null }]); // Dating browse (search) path
    expect(s.bDirectPrivate.data).toBe('42501');
    expect(s.bDirectEthnicity.data).toBe('42501');
  });
  test('an answer shown for Dating reaches Dating viewers only, and only that answer', () => {
    expect(s.bShown.data.people.basics).toEqual({ hair_color: 'Brown', religion: 'Jewish' });
    expect(s.bShown.data.dating.basics).toEqual({ hair_color: 'Brown', religion: 'Jewish' });
    expect(s.cShown.data.people.basics).toEqual({ hair_color: 'Brown' });
    if (s.cShown.data.dating) expect(s.cShown.data.dating.basics).toEqual({ hair_color: 'Brown' });
  });
  test('ethnicity appears only while the person shows it', () => {
    expect(s.cEthnicity.data.people.ethnicity).toBe('Hispanic/Latino');
    expect(s.bFits.data.people.ethnicity).toBeNull();
  });
  test('the Dating ethnicity preference works on the server without revealing the value', () => {
    expect(s.bFits.data.dating).toMatchObject({ ethnicity: null, fits: true });
    expect(s.bNotFits.data.dating).toMatchObject({ ethnicity: null, fits: false });
  });
  test('the person clears an answer by leaving it out; a server write keeps answers it does not name', () => {
    expect(s.aClears.data).toBe('ok');
    expect(s.afterClearAndServer.data).toEqual({ basics: { hair_color: 'Black' }, private: { religion: 'Jewish' } });
  });
  test('nobody writes private_basics directly, only dating answers can be shown, nobody changes another person\'s choices', () => {
    expect(s.aWritesPrivate.data).toBe('42501');
    expect(s.aBadKey.data).toBe('23514');
    expect(s.aChoicesAfterC.data).toEqual({ shown: ['religion'], eth: false });
  });
});
