// B3 (owner, 2026-11-28): one Publish = at most one gathering (migration 20270436). A second insert by the same host with
// the same creation-request id is refused with 23505 + hint `creation_request_exists:<id>` BEFORE the rate limit and the
// other checks (a retry never reads "limit reached"); a different id with the same title + time still creates; another
// host may use the same id; a forged host_id gets no hint and is refused by RLS; an older client (no id) is unchanged; the
// id can't be changed after insert and isn't readable by anyone (insert-only column). Real client role, ONE rolled-back
// transaction. Same-instant races: scripts/replay/gathering-creation-concurrency.js (separate connections).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

function as(step, sub, stmt, value = `'ok'::text`) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb(${value});
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint, v_state = returned_sqlstate;
    v_out := jsonb_build_object('error', sqlerrm, 'hint', v_hint, 'code', v_state);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
const REQ = `'b3b3b3b3-0000-4000-8000-000000000001'::uuid`;
const REQ2 = `'b3b3b3b3-0000-4000-8000-000000000002'::uuid`;
const ins = (host, title, req) =>
  `insert into gatherings (host_id, title, scheduled_at, precise_lat, precise_lng, interest_tag, area, visibility, is_public${req ? ', creation_request_id' : ''})
   values (${host}, '${title}', date_trunc('hour', now()) + interval '2 days', 10.02, -10.03, 'Pickleball', 'j', 'everyone', true${req ? `, ${req}` : ''})`;

d('journey: gathering creation idempotency (20270436, B3)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_out jsonb; v_hint text; v_state text; v_g uuid; i int;`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  ${as('first', 'v_a', ins('v_a', 'Coffee', REQ))}
  select id into v_g from gatherings where host_id = v_a and creation_request_id = ${REQ};
  ${rec('first_id', 'v_g')}
  ${as('retry', 'v_a', ins('v_a', 'Coffee', REQ))}
  ${rec('rows_after_retry', `(select count(*) from gatherings where host_id = v_a and title = 'Coffee')`)}
  ${as('same_title_new_id', 'v_a', ins('v_a', 'Coffee', REQ2))}
  ${as('older_client_1', 'v_a', ins('v_a', 'Run', null))}
  ${as('older_client_2', 'v_a', ins('v_a', 'Run', null))}
  ${rec('older_rows', `(select count(*) from gatherings where host_id = v_a and title = 'Run')`)}
  ${as('other_host_same_id', 'v_b', ins('v_b', 'Coffee', REQ))}
  ${as('forged_host', 'v_b', ins('v_a', 'Forged', REQ))}
  -- the allowance (5 for a new account) is now used up by v_a: a retry of a gathering that exists still says "already created"
  ${as('fill_5', 'v_a', ins('v_a', 'Fill', null))}
  ${as('over_limit_new', 'v_a', ins('v_a', 'Over', `'b3b3b3b3-0000-4000-8000-000000000003'::uuid`))}
  ${as('over_limit_retry', 'v_a', ins('v_a', 'Coffee', REQ))}
  ${as('move_id', 'v_a', `update gatherings set creation_request_id = ${REQ2} where id = v_g`)}
  ${rec('id_kept', `(select creation_request_id = ${REQ} from gatherings where id = v_g)`)}
  ${as('read_id', 'v_a', `perform creation_request_id from gatherings where id = v_g`)}
  ${rec('column_grants', `(select coalesce(jsonb_agg(grantee || ':' || privilege_type order by grantee, privilege_type), '[]') from information_schema.column_privileges where table_schema = 'public' and table_name = 'gatherings' and column_name = 'creation_request_id' and grantee in ('anon', 'authenticated'))`)}
  ${rec('trigger_first', `(select tgname from pg_trigger where tgrelid = 'public.gatherings'::regclass and not tgisinternal and tgtype & 2 = 2 and tgtype & 4 = 4 order by tgname limit 1)`)}
`));
  });
  const data = (k) => s[k]?.data;

  test('the first Publish creates; a retry with the same id is refused with the existing gathering id, no second row', () => {
    expect(data('first')).toBe('ok');
    expect(data('retry')).toMatchObject({ code: '23505', hint: `creation_request_exists:${data('first_id')}` });
    expect(data('rows_after_retry')).toBe(1);
  });

  test('a different id with the same title + time still creates (similar / recurring gatherings stay creatable)', () => {
    expect(data('same_title_new_id')).toBe('ok');
  });

  test('older clients (no id) are unchanged', () => {
    expect(data('older_client_1')).toBe('ok');
    expect(data('older_client_2')).toBe('ok');
    expect(data('older_rows')).toBe(2);
  });

  test('ids are per host; a forged host_id gets no hint and is refused', () => {
    expect(data('other_host_same_id')).toBe('ok');
    expect(data('forged_host').hint ?? '').not.toMatch(/creation_request_exists/);
    expect(data('forged_host').error).toBeTruthy();
  });

  test('the duplicate check runs before the creation limit: a retry never reads "limit reached"', () => {
    expect(data('fill_5')).toBe('ok');
    expect(data('over_limit_new').hint).not.toMatch(/creation_request_exists/);
    expect(data('over_limit_new').error).toBeTruthy();
    expect(data('over_limit_retry').hint).toBe(`creation_request_exists:${data('first_id')}`);
  });

  test('the id is fixed after insert and readable by no client', () => {
    expect(data('move_id') === 'ok' || data('move_id')?.code === '42501').toBe(true);
    expect(data('id_kept')).toBe(true);
    expect(data('read_id').code).toBe('42501');
    // the table's existing UPDATE / REFERENCES grants cover every column (UPDATE is neutralised by the fixed-id trigger);
    // what matters: no client can READ it
    expect(data('column_grants')).toContain('authenticated:INSERT');
    expect(data('column_grants').filter((g) => /SELECT|^anon:/.test(g))).toEqual([]);
  });

  test('the dedupe trigger is the first BEFORE INSERT trigger', () => {
    expect(data('trigger_first')).toBe('a0_gathering_creation_request');
  });
});
