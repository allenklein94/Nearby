// B1 (owner, 2026-11-28; migration 20270437): personal activity stays separate from business activity. A gathering or
// community is business-hosted only when its insert names the business AND the signed-in person acts for it (and, with
// 2+ locations, the request names that location). Approval no longer re-links earlier personal rows; an explicit
// partnership request still links that one object; personal attendees never reach the business's Most Engaged.
// Real client roles, ONE rolled-back transaction. Not covered: the Business Mode button itself (Jest wiring test).
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { locationAwareSessionSql, runJourney, stepMap, hasToken, actorDeclares, actorsSql, LIFT_GATHERING_CREATION_LIMIT } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const as = (sub, header = null) => `perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  perform set_config('request.headers', ${header ? `json_build_object('x-nearby-business', ${header})::text` : `'{}'`}, true);
  set local role authenticated;`;
const asServer = `reset role; perform set_config('request.jwt.claims', '', true); perform set_config('request.headers', '{}', true);`;
const rec = (step, expr) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', ${expr}));`;
const tryAs = (step, sub, sql, header = null) => `${as(sub, header)}
  begin
    ${sql}
    ${asServer}
    ${rec(step, `jsonb_build_object('result', 'allowed')`)}
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    ${asServer}
    ${rec(step, `jsonb_build_object('result', 'refused', 'hint', v_hint)`)}
  end;`;
const g = (host, title, partner = null) =>
  `insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public${partner ? ', hosting_partner_id' : ''})
   values (${host}, '${title}', now() + interval '2 days', 40.0, -75.0, 'Coffee', 'j', 'everyone', true${partner ? `, ${partner}` : ''});`;
const c = (who, name, partner = null) =>
  `insert into communities (creator_id, name, interest_tag, is_public${partner ? ', hosting_partner_id' : ''})
   values (${who}, '${name}', 'Coffee', true${partner ? `, ${partner}` : ''});`;
const link = (title) => `(select to_jsonb(hosting_partner_id) from gatherings where title = '${title}')`;
const clink = (name) => `(select to_jsonb(hosting_partner_id) from communities where name = '${name}')`;
const app = (who, name, lat) => `${as(who)}
  insert into business_partner_requests (requester_id, business_name, category, subcategory, address, latitude, longitude, location_source)
    values (auth.uid(), '${name}', 'food_drink', 'Coffee', '1 ${name} St', ${lat}, -75.0, 'host_pin') returning id into v_req;
  ${asServer}`;

d('journey: personal vs business activity (20270437, B1)', () => {
  let s;
  beforeAll(async () => {
    const people = ['v_admin', 'v_owner', 'v_multi', 'v_out', 'v_guest', 'v_new'];
    s = stepMap(await runJourney(`${actorDeclares(people)} v_req uuid; v_pa uuid; v_pb uuid; v_pn uuid; v_sess uuid; v_hint text; v_g uuid; v_r uuid;`, `
  ${actorsSql({ people })}
  ${LIFT_GATHERING_CREATION_LIMIT}
  update profiles set is_admin = true where id = v_admin;
  ${app('v_owner', 'B1 Cafe', 40.0)}
  ${as('v_admin')} v_pa := approve_business_partner_request(v_req); ${asServer}

  -- one location: personal by default, business only when named
  ${tryAs('owner_personal', 'v_owner', g('v_owner', 'Owner dinner party'))}
  ${tryAs('owner_business', 'v_owner', g('v_owner', 'Cafe tasting', 'v_pa'))}
  ${rec('links_one_location', `jsonb_build_object('personal', ${link('Owner dinner party')}, 'business', ${link('Cafe tasting')} = to_jsonb(v_pa))`)}
  ${tryAs('outsider_names_business', 'v_out', g('v_out', 'Outsider claims cafe', 'v_pa'))}
  ${tryAs('owner_forged_host', 'v_owner', g('v_out', 'Forged', 'v_pa'))}
  ${tryAs('community_personal', 'v_owner', c('v_owner', 'Owner book club'))}
  ${tryAs('community_business', 'v_owner', c('v_owner', 'Cafe regulars', 'v_pa'))}
  ${tryAs('community_outsider', 'v_out', c('v_out', 'Outsider cafe club', 'v_pa'))}
  ${rec('community_links', `jsonb_build_object('personal', ${clink('Owner book club')}, 'business', ${clink('Cafe regulars')} = to_jsonb(v_pa))`)}

  -- a guest attends the owner's PERSONAL gathering and the business's gathering: Most Engaged counts only the business one
  select id into v_g from gatherings where title = 'Owner dinner party';
  insert into gathering_interest (gathering_id, user_id, status) values (v_g, v_guest, 'approved');
  select id into v_g from gatherings where title = 'Cafe tasting';
  ${as('v_owner')} v_r := null; ${asServer}
  ${as('v_owner')}
  ${rec('top_members_before', `(select coalesce(jsonb_agg(m), '[]'::jsonb) from public.get_business_top_members(v_pa) m)`)}
  ${asServer}

  -- two locations: naming one needs the request to name the same location
  ${app('v_multi', 'B1 Loc A', 40.1)}
  ${as('v_admin')} v_pa := approve_business_partner_request(v_req); ${asServer}
  ${locationAwareSessionSql('v_multi')}
  ${app('v_multi', 'B1 Loc B', 40.2)}
  ${as('v_admin')} v_pb := approve_business_partner_request(v_req); ${asServer}
  ${tryAs('multi_unnamed', 'v_multi', g('v_multi', 'Multi no header', 'v_pb'))}
  ${tryAs('multi_wrong_header', 'v_multi', g('v_multi', 'Multi header A for B', 'v_pb'), 'v_pa')}
  ${tryAs('multi_named', 'v_multi', g('v_multi', 'Multi header B', 'v_pb'), 'v_pb')}
  ${tryAs('multi_personal', 'v_multi', g('v_multi', 'Multi personal'))}
  ${rec('multi_links', `jsonb_build_object('named_b', ${link('Multi header B')} = to_jsonb(v_pb), 'personal', ${link('Multi personal')})`)}

  -- a person with earlier personal gatherings + a community becomes a business: those stay personal
  ${tryAs('new_personal_before', 'v_new', g('v_new', 'Before business'))}
  ${tryAs('new_community_before', 'v_new', c('v_new', 'Before business club'))}
  ${app('v_new', 'B1 New Shop', 40.4)}
  ${as('v_admin')} v_pn := approve_business_partner_request(v_req); ${asServer}
  ${rec('approval_relinks', `jsonb_build_object('gathering', ${link('Before business')}, 'community', ${clink('Before business club')})`)}

  -- an explicit partnership request still links that one object once the business accepts
  select id into v_g from gatherings where title = 'Before business';
  ${as('v_new')} v_r := request_business_partnership('gathering', v_g, v_pn, null); ${asServer}
  ${as('v_new')} perform respond_to_business_partnership_request(v_r, true); ${asServer}
  ${rec('partnership_links', `${link('Before business')} = to_jsonb(v_pn)`)}

  -- a server-side insert (recurring series cron: no signed-in person) keeps the value it copies
  ${g('v_owner', 'Series copy personal')}
  ${g('v_owner', 'Series copy business', 'v_pa')}
  ${rec('server_copies', `jsonb_build_object('personal', ${link('Series copy personal')}, 'business', ${link('Series copy business')} is not null)`)}

  -- the link can't be changed by an update (unchanged guard)
  ${tryAs('owner_relink_update', 'v_owner', `update gatherings set hosting_partner_id = (select managed_partner_id from profiles where id = v_owner) where title = 'Owner dinner party';`)}
  ${rec('after_update', link('Owner dinner party'))}
`));
  });
  const data = (k) => s[k]?.data;
  const refused = (k) => expect([k, data(k)]).toEqual([k, { result: 'refused', hint: 'hosting_business_not_allowed' }]);
  const allowed = (k) => expect([k, data(k)?.result]).toEqual([k, 'allowed']);

  test('one location: a manager\'s gathering is personal unless it names the business', () => {
    allowed('owner_personal'); allowed('owner_business');
    expect(data('links_one_location')).toEqual({ personal: null, business: true });
  });

  test('nobody else can host as that business', () => {
    refused('outsider_names_business');
    expect(data('owner_forged_host').result).toBe('refused');
    refused('community_outsider');
  });

  test('communities follow the same rule', () => {
    allowed('community_personal'); allowed('community_business');
    expect(data('community_links')).toEqual({ personal: null, business: true });
  });

  test('a personal gathering\'s attendee never reaches the business\'s Most Engaged', () => {
    expect(JSON.stringify(data('top_members_before'))).not.toContain('"Owner dinner party"');
    expect(data('top_members_before')).toEqual([]);
  });

  test('two locations: only when the request names that same location', () => {
    refused('multi_unnamed'); refused('multi_wrong_header'); allowed('multi_named'); allowed('multi_personal');
    expect(data('multi_links')).toEqual({ named_b: true, personal: null });
  });

  test('approval keeps earlier personal rows personal; an explicit partnership request links that one', () => {
    expect(data('approval_relinks')).toEqual({ gathering: null, community: null });
    expect(data('partnership_links')).toBe(true);
  });

  test('server-side copies keep their value; updates never move the link', () => {
    expect(data('server_copies')).toEqual({ personal: null, business: true });
    expect(data('after_update')).toBeNull();
  });
});
