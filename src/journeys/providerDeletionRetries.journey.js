// A failed deletion at an outside service is never reported as done (owner, 2026-12-12, Round 6; 20270465). One rolled-back
// transaction: a failure is recorded (id + provider + status only), a second failure counts an attempt, it becomes due for the
// hourly retry after 50 minutes, a confirmed deletion removes it, a failure older than 48 hours fails the monitored job
// (20270443 turns that into one admin alert), and clients can neither read the record nor call the functions.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: provider deletion failures are recorded, retried and alerted', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_out jsonb; v_err text;`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  perform public.note_provider_deletion(v_a, 'revenuecat', false, 503);
  perform public.note_provider_deletion(v_b, 'revenuecat', false, null);
  perform public.note_provider_deletion(v_a, 'revenuecat', false, 500);
  log := log || jsonb_build_array(jsonb_build_object('step', 'recorded', 'ok', true, 'data', jsonb_build_object(
    'columns', (select jsonb_agg(column_name order by column_name) from information_schema.columns where table_schema = 'private' and table_name = 'provider_deletion_pending'),
    'a', (select jsonb_build_object('attempts', attempts, 'status', last_status) from private.provider_deletion_pending where user_id = v_a),
    'due_now', (select count(*) from public.provider_deletions_due() x where x.user_id in (v_a, v_b)))));
  update private.provider_deletion_pending set last_tried_at = now() - interval '51 minutes' where user_id in (v_a, v_b);
  log := log || jsonb_build_array(jsonb_build_object('step', 'due', 'ok', true, 'data',
    (select count(*) from public.provider_deletions_due() x where x.user_id in (v_a, v_b))));
  perform public.note_provider_deletion(v_b, 'revenuecat', true, 404);
  v_err := null;
  begin perform private.check_provider_deletions(); exception when others then v_err := sqlerrm; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'confirmed', 'ok', true, 'data', jsonb_build_object(
    'b', exists (select 1 from private.provider_deletion_pending where user_id = v_b),
    'check_before_48h', v_err)));
  update private.provider_deletion_pending set first_failed_at = now() - interval '49 hours' where user_id = v_a;
  v_err := null;
  begin perform private.check_provider_deletions(); exception when others then v_err := sqlerrm; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'alert', 'ok', true, 'data', jsonb_build_object(
    'err', v_err,
    'job', (select schedule from cron.job where jobname = 'check-provider-deletions'),
    'monitored', exists (select 1 from private.monitored_moderation_jobs where jobname = 'check-provider-deletions'),
    'inventory', (select decision from private.personal_data_inventory where tbl = 'private.provider_deletion_pending'))));
  set local role authenticated;
  v_out := '[]'::jsonb;
  begin perform 1 from private.provider_deletion_pending; v_out := v_out || to_jsonb('read'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.note_provider_deletion(v_a, 'revenuecat', true, 200); v_out := v_out || to_jsonb('note'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.provider_deletions_due(); v_out := v_out || to_jsonb('due'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clients', 'ok', true, 'data', v_out));`);
    s = stepMap(log);
  }, 90000);

  test('a failure records only id, provider and status; a second failure counts', () => {
    expect(s.recorded.data.columns).toEqual(['attempts', 'first_failed_at', 'last_status', 'last_tried_at', 'provider', 'user_id']);
    expect(s.recorded.data.a).toEqual({ attempts: 2, status: 500 });
    expect(s.recorded.data.due_now).toBe(0);
  });
  test('failures become due for the hourly retry after 50 minutes', () => {
    expect(s.due.data).toBe(2);
  });
  test('a confirmed deletion (404 = already gone) clears the record; nothing alerts before 48 hours', () => {
    expect(s.confirmed.data.b).toBe(false);
    expect(s.confirmed.data.check_before_48h).toBe(null);
  });
  test('a failure still open after 48 hours fails the monitored hourly job (one admin alert)', () => {
    expect(s.alert.data.err).toMatch(/still failing after 48 hours/);
    expect(s.alert.data.job).toBe('17 * * * *');
    expect(s.alert.data.monitored).toBe(true);
    expect(s.alert.data.inventory).toBe('exclude');
  });
  test('clients cannot read the record or call either function', () => {
    expect(s.clients.data).toEqual(['42501', '42501', '42501']);
  });
});
