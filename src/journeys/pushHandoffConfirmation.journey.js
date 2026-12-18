// Journey (PUSH-1, owner 2026-12-14/15; migration 20270473): a push handed to send-push is settled, never silently lost.
//   * a hand-off carries its outbox id to send-push (in the pg_net request body) and stamps handed_off_at;
//   * send-push's claim: the first claim of an id wins, a repeat is refused (no duplicate push); an outcome is noted once;
//   * the sweep: claimed + Expo accepted / no token / dead device = sent; claimed + rate limit or a pre-send error = claim
//     released + retry; claimed + any other Expo refusal = failed; claimed but unfinished after 10 min = failed (may have
//     reached Expo: never resent); NOT claimed + send-push refused / timed out / silent 10 min = retry (it never reached Expo);
//     NOT claimed + 2xx = an older send-push = sent; too-recent rows wait;
//   * the job: re-hands off retry rows (a new hand-off), gives up after 5 attempts, opens ONE "push:handoff" incident on a
//     failed row and closes it an hour later; nothing new is reachable by a client.
// One rolled-back transaction; pg_net answers are written into net._http_response as pg_net writes them. Not covered here:
// send-push's own run (Jest: sendPushOutboxClaim.test.js runs the real handler) and a real 401 on staging (post-deploy plan).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
// one handed-off row per case: dedupe key j473-<key>, a fake pg_net request id, handed off <ago> ago
const row = (key, ago, n) => `insert into push_outbox (recipient_id, title, body, data, dedupe_key, status, attempts, net_request_id, handed_off_at, created_at)
  values (v_person, 'T', 'B', '{"type":"message"}', 'j473-${key}', 'queued', 1, ${947300000 + n}, now() - interval '${ago}', now() - interval '${ago}');`;
const id = (key) => `(select id from push_outbox where dedupe_key = 'j473-${key}')`;
const claim = (key, ago, outcome) => `insert into private.push_send_claims (outbox_id, claimed_at, outcome, finished_at)
  values (${id(key)}, now() - interval '${ago}', ${outcome ? `'${outcome}'` : 'null'}, ${outcome ? 'now()' : 'null'});`;
const answer = (n, code, timedOut = false) => `insert into net._http_response (id, status_code, content, timed_out, error_msg)
  values (${947300000 + n}, ${code === null ? 'null' : code}, ${code === null ? 'null' : `'{"error":"x"}'`}, ${timedOut}, ${timedOut ? `'Timeout was reached'` : 'null'});`;
const state = `(select jsonb_object_agg(substr(dedupe_key, 6), jsonb_build_object('status', status, 'error', last_error,
    'settled', settled_at is not null, 'claim', exists (select 1 from private.push_send_claims c where c.outbox_id = o.id)))
  from push_outbox o where dedupe_key like 'j473-%' and dedupe_key <> 'j473-real')`;

d('journey: every push hand-off is settled, never silently lost (PUSH-1, 20270473)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_person'])}
      v_r text; v_first boolean; v_second boolean; v_handed timestamptz;`, `
  ${actorsSql({ people: ['v_person'] })}
  delete from private.screening_outages where provider = 'push:handoff';
  delete from push_outbox where status = 'failed';

  -- a real hand-off carries the outbox id
  v_r := public._send_push(v_person, 'Hello', 'Body', jsonb_build_object('type', 'message'), 'j473-real');
  ${rec('real_handoff', `(select jsonb_build_object('returned', v_r, 'status', o.status, 'stamped', o.handed_off_at is not null,
      'body_has_id', (select convert_from(q.body, 'utf8')::jsonb ? 'outbox_id' and (convert_from(q.body, 'utf8')::jsonb->>'outbox_id')::bigint = o.id
                        from net.http_request_queue q where q.id = o.net_request_id))
      from push_outbox o where o.dedupe_key = 'j473-real')`)}

  -- claim: first wins, a repeat is refused; an outcome is noted once
  v_first := public._claim_push_send(${id('real')});
  v_second := public._claim_push_send(${id('real')});
  perform public._note_push_send(${id('real')}, 'expo_ok');
  perform public._note_push_send(${id('real')}, 'expo_error:Late');
  ${rec('claim_once', `jsonb_build_object('first', v_first, 'second', v_second, 'null_id', public._claim_push_send(null),
      'outcome', (select outcome from private.push_send_claims where outbox_id = ${id('real')}))`)}
  delete from private.push_send_claims where outbox_id = ${id('real')};
  update push_outbox set handed_off_at = now() + interval '1 hour' where dedupe_key = 'j473-real';  -- out of the matrix below

  -- the settle matrix
  ${row('ok', '3 minutes', 1)} ${claim('ok', '3 minutes', 'expo_ok')}
  ${row('notoken', '3 minutes', 2)} ${claim('notoken', '3 minutes', 'no_token')}
  ${row('dead', '3 minutes', 3)} ${claim('dead', '3 minutes', 'device_not_registered')}
  ${row('rate', '3 minutes', 4)} ${claim('rate', '3 minutes', 'expo_error:MessageRateExceeded')}
  ${row('rate429', '3 minutes', 5)} ${claim('rate429', '3 minutes', 'expo_http_429')}
  ${row('presend', '3 minutes', 6)} ${claim('presend', '3 minutes', 'pre_send_error')}
  ${row('refused', '3 minutes', 7)} ${claim('refused', '3 minutes', 'expo_error:InvalidCredentials')}
  ${row('unreach', '3 minutes', 8)} ${claim('unreach', '3 minutes', 'expo_unreachable')}
  ${row('hung', '12 minutes', 9)} ${claim('hung', '11 minutes', null)}
  ${row('started', '4 minutes', 10)} ${claim('started', '3 minutes', null)}
  ${row('a401', '3 minutes', 11)} ${answer(11, 401)}
  ${row('a503', '3 minutes', 12)} ${answer(12, 503)}
  ${row('timeout', '3 minutes', 13)} ${answer(13, null, true)}
  ${row('old200', '3 minutes', 14)} ${answer(14, 200)}
  ${row('fresh401', '90 seconds', 15)} ${answer(15, 401)}
  ${row('silent', '11 minutes', 16)}
  ${row('quiet', '5 minutes', 17)}
  ${row('justnow', '20 seconds', 18)} ${claim('justnow', '20 seconds', 'expo_ok')}
  ${rec('settle_counts', 'private._settle_push_handoffs()')}
  ${rec('after_settle', state)}
  ${rec('retry_scheduled', `(select bool_and(next_attempt_at > now()) from push_outbox where dedupe_key like 'j473-%' and status = 'retry')`)}
  ${rec('settle_again', 'private._settle_push_handoffs()')}

  -- the job: a due retry is handed off again (new hand-off), the cap gives up, a failed row opens one incident
  update push_outbox set next_attempt_at = now() - interval '1 second' where dedupe_key = 'j473-a401';
  update push_outbox set attempts = 5 where dedupe_key = 'j473-a503';
  v_handed := (select handed_off_at from push_outbox where dedupe_key = 'j473-a401');
  perform public.retry_push_outbox();
  ${rec('job', `(select jsonb_build_object(
      'rehanded', (select jsonb_build_object('status', status, 'attempts', attempts, 'new_handoff', handed_off_at is distinct from v_handed,
                     'error_cleared', last_error is null) from push_outbox where dedupe_key = 'j473-a401'),
      'gave_up', (select jsonb_build_object('status', status, 'error', last_error) from push_outbox where dedupe_key = 'j473-a503'),
      'incidents', (select count(*) from private.screening_outages where provider = 'push:handoff' and recovered_at is null)))`)}
  perform public.retry_push_outbox();
  ${rec('one_incident', `(select count(*) from private.screening_outages where provider = 'push:handoff')`)}
  update push_outbox set settled_at = now() - interval '2 hours' where dedupe_key like 'j473-%' and status = 'failed';
  perform public.retry_push_outbox();
  ${rec('recovered', `(select count(*) from private.screening_outages where provider = 'push:handoff' and recovered_at is not null)`)}

  -- nothing new for clients; export leaves the bookkeeping out
  ${rec('client_grants', `(select jsonb_object_agg(f, jsonb_build_object('anon', has_function_privilege('anon', f, 'execute'),
       'authenticated', has_function_privilege('authenticated', f, 'execute'), 'service_role', has_function_privilege('service_role', f, 'execute')))
     from unnest(array['public._claim_push_send(bigint)', 'public._note_push_send(bigint,text)', 'private._settle_push_handoffs()',
       'public._push_outbox_deliver(bigint)', 'public.retry_push_outbox()']) f)`)}
  ${rec('table_client_access', `has_table_privilege('authenticated', 'private.push_send_claims', 'select')
       or has_table_privilege('anon', 'private.push_send_claims', 'select')`)}
  ${rec('export_omits', `(select omit_cols @> array['handed_off_at', 'settled_at', 'net_request_id'] from private.personal_data_inventory where tbl = 'public.push_outbox')`)}
`);
    s = stepMap(log);
  }, 120000);

  test('a hand-off carries its outbox id and is stamped', () => {
    expect(s.real_handoff.data).toEqual({ returned: 'queued', status: 'queued', stamped: true, body_has_id: true });
  });
  test('the first claim of an id wins; a repeat is refused (no duplicate push); the first outcome stays', () => {
    expect(s.claim_once.data).toEqual({ first: true, second: false, null_id: false, outcome: 'expo_ok' });
  });
  test('claimed rows settle by what Expo did', () => {
    const a = s.after_settle.data;
    for (const k of ['ok', 'notoken', 'dead']) expect(a[k]).toMatchObject({ status: 'sent', settled: true });
    expect(a.notoken.error).toBe('no_token');
    for (const k of ['rate', 'rate429', 'presend']) expect(a[k]).toMatchObject({ status: 'retry', claim: false, settled: false });
    expect(a.refused).toMatchObject({ status: 'failed', error: 'expo_error:InvalidCredentials', claim: true });
    expect(a.unreach).toMatchObject({ status: 'failed', error: 'expo_unreachable' });
  });
  test('a claim never finished: failed after 10 minutes (may have reached Expo, never resent), waiting before', () => {
    expect(s.after_settle.data.hung).toMatchObject({ status: 'failed', claim: true });
    expect(s.after_settle.data.hung.error).toMatch(/^unconfirmed/);
    expect(s.after_settle.data.started.status).toBe('queued');
  });
  test('never claimed: send-push never reached Expo, so a refusal, a timeout or 10 minutes of silence is retried', () => {
    const a = s.after_settle.data;
    expect(a.a401).toMatchObject({ status: 'retry', error: 'send-push answered 401: {"error":"x"}' });
    expect(a.a503.status).toBe('retry');
    expect(a.timeout).toMatchObject({ status: 'retry', error: 'send-push timed out: Timeout was reached' });
    expect(a.silent).toMatchObject({ status: 'retry', error: 'send-push never answered and never claimed it' });
    expect(s.retry_scheduled.data).toBe(true);
  });
  test('an older send-push (2xx, no claim) counts as sent; too-recent rows wait', () => {
    const a = s.after_settle.data;
    expect(a.old200).toMatchObject({ status: 'sent', error: 'unclaimed: older send-push' });
    for (const k of ['fresh401', 'quiet', 'justnow']) expect(a[k].status).toBe('queued');
  });
  test('the sweep counts once; a second run changes nothing', () => {
    expect(s.settle_counts.data).toEqual({ sent: 4, retry: 7, failed: 3 });
    expect(s.settle_again.data).toEqual({ sent: 0, retry: 0, failed: 0 });
  });
  test('the job re-hands off a due retry, gives up after 5 attempts, opens ONE incident and closes it after an hour', () => {
    expect(s.job.data.rehanded).toEqual({ status: 'queued', attempts: 2, new_handoff: true, error_cleared: true });
    expect(s.job.data.gave_up.status).toBe('failed');
    expect(s.job.data.gave_up.error).toMatch(/gave up after 5 attempts/);
    expect(s.job.data.incidents).toBe(1);
    expect(s.one_incident.data).toBe(1);
    expect(s.recovered.data).toBe(1);
  });
  test('nothing new is reachable by a client; export leaves the bookkeeping out', () => {
    for (const g of Object.values(s.client_grants.data)) expect(g).toMatchObject({ anon: false, authenticated: false });
    expect(s.client_grants.data['public._claim_push_send(bigint)'].service_role).toBe(true);
    expect(s.client_grants.data['public._note_push_send(bigint,text)'].service_role).toBe(true);
    expect(s.table_client_access.data).toBe(false);
    expect(s.export_omits.data).toBe(true);
  });
});
