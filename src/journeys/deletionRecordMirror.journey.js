// Every account deletion is queued for the deletion record OUTSIDE the database (owner, 2026-12-12; 20270466). One rolled-back
// transaction: a new deletion is queued by the trigger, the queue holds ids + send state only, a failed send waits for its
// back-off, a confirmed send is never due again, reconciliation re-queues what the outside record lacks, the hourly check
// alerts (20270443's monitor) when a deletion is unsent after 1 hour or reconciliation stopped, nothing is sent while switched
// off, and clients can neither read the queue nor call the worker's functions. The outside store itself: the local end-to-end
// test scripts/replay/deletion-record-local.sh (real S3 API, complete loss of the database, restore gate).
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: deletions are queued for the outside deletion record', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares([])}
      v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_out jsonb; v_err text; v_url text;`, `
  select function_url into v_url from private.deletion_record_settings;
  update private.deletion_record_settings set function_url = null;
  insert into private.deleted_accounts (user_id, deleted_at) values (v_a, now()), (v_b, now());
  log := log || jsonb_build_array(jsonb_build_object('step', 'queued', 'ok', true, 'data', jsonb_build_object(
    'columns', (select jsonb_agg(column_name order by column_name) from information_schema.columns where table_schema = 'private' and table_name = 'deletion_record_outbox'),
    'queued', (select count(*) from private.deletion_record_outbox where user_id in (v_a, v_b) and sent_at is null),
    'due', (select count(*) from public.deletion_records_due(500) x where x.user_id in (v_a, v_b)),
    'off', private.dispatch_deletion_records('send'))));
  perform public.note_deletion_record(v_a, false, 'store unreachable');
  perform public.note_deletion_record(v_b, true, null);
  log := log || jsonb_build_array(jsonb_build_object('step', 'sent', 'ok', true, 'data', jsonb_build_object(
    'a_due_now', exists (select 1 from public.deletion_records_due(500) x where x.user_id = v_a),
    'a', (select jsonb_build_object('attempts', attempts, 'error', last_error) from private.deletion_record_outbox where user_id = v_a),
    'b_due', exists (select 1 from public.deletion_records_due(500) x where x.user_id = v_b))));
  update private.deletion_record_outbox set last_tried_at = now() - interval '2 minutes' where user_id = v_a;
  log := log || jsonb_build_array(jsonb_build_object('step', 'backoff', 'ok', true, 'data',
    exists (select 1 from public.deletion_records_due(500) x where x.user_id = v_a)));
  perform public.requeue_deletion_records(array[v_b, gen_random_uuid()]);
  log := log || jsonb_build_array(jsonb_build_object('step', 'reconciled', 'ok', true, 'data', jsonb_build_object(
    'b_due_again', exists (select 1 from public.deletion_records_due(500) x where x.user_id = v_b),
    'unknown_ids_ignored', (select count(*) from private.deletion_record_outbox o where not exists (select 1 from private.deleted_accounts d where d.user_id = o.user_id)),
    'reconciled_at', (select last_reconciled_at is not null from private.deletion_record_settings))));
  update private.deletion_record_settings set function_url = 'http://example.invalid/mirror-deletions';
  perform set_config('app.deletion_record_dispatch_dry_run', 'on', true);
  update private.deletion_record_outbox set sent_at = now() where sent_at is null;
  v_err := null;
  begin perform private.check_deletion_records(); exception when others then v_err := sqlerrm; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'quiet', 'ok', true, 'data', jsonb_build_object('err', v_err,
    'dispatch_nothing_due', private.dispatch_deletion_records('send'))));
  update private.deletion_record_outbox set sent_at = null, queued_at = now() - interval '2 hours' where user_id = v_a;
  v_err := null;
  begin perform private.check_deletion_records(); exception when others then v_err := sqlerrm; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'alert_unsent', 'ok', true, 'data', jsonb_build_object('err', v_err,
    'dispatch_due', private.dispatch_deletion_records('send'))));
  update private.deletion_record_outbox set sent_at = now() where user_id = v_a;
  update private.deletion_record_settings set last_reconciled_at = now() - interval '37 hours';
  v_err := null;
  begin perform private.check_deletion_records(); exception when others then v_err := sqlerrm; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'alert_reconcile', 'ok', true, 'data', jsonb_build_object('err', v_err,
    'jobs', (select jsonb_object_agg(jobname, schedule) from cron.job where jobname in ('send-deletion-records', 'reconcile-deletion-records', 'check-deletion-records')),
    'monitored', exists (select 1 from private.monitored_moderation_jobs where jobname = 'check-deletion-records'),
    'inventory', (select decision from private.personal_data_inventory where tbl = 'private.deletion_record_outbox'))));
  delete from private.deleted_accounts where user_id = v_b;
  log := log || jsonb_build_array(jsonb_build_object('step', 'expiry', 'ok', true, 'data',
    exists (select 1 from private.deletion_record_outbox where user_id = v_b)));
  update private.deletion_record_settings set function_url = v_url;
  set local role authenticated;
  v_out := '[]'::jsonb;
  begin perform 1 from private.deletion_record_outbox; v_out := v_out || to_jsonb('read'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.deletion_records_due(10); v_out := v_out || to_jsonb('due'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.note_deletion_record(v_a, true, null); v_out := v_out || to_jsonb('note'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.deletion_record_ids(); v_out := v_out || to_jsonb('ids'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  begin perform public.requeue_deletion_records(array[v_a]); v_out := v_out || to_jsonb('requeue'::text);
  exception when others then v_out := v_out || to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clients', 'ok', true, 'data', v_out));`);
    s = stepMap(log);
  }, 90000);

  test('a deletion is queued by the trigger with ids + send state only; nothing is sent while switched off', () => {
    expect(s.queued.data.columns).toEqual(['attempts', 'last_error', 'last_tried_at', 'queued_at', 'sent_at', 'user_id']);
    expect(s.queued.data.queued).toBe(2);
    expect(s.queued.data.due).toBe(2);
    expect(s.queued.data.off).toBe(0);
  });
  test('a failed send keeps its place and waits for the back-off; a sent one is never due again', () => {
    expect(s.sent.data.a_due_now).toBe(false);
    expect(s.sent.data.a).toEqual({ attempts: 1, error: 'store unreachable' });
    expect(s.sent.data.b_due).toBe(false);
    expect(s.backoff.data).toBe(true);
  });
  test('reconciliation re-queues an entry the outside record lacks, ignores unknown ids and records that it ran', () => {
    expect(s.reconciled.data).toEqual({ b_due_again: true, unknown_ids_ignored: 0, reconciled_at: true });
  });
  test('the hourly check is quiet when all is sent, and alerts on an unsent deletion after 1 hour or a stalled reconciliation', () => {
    expect(s.quiet.data).toEqual({ err: null, dispatch_nothing_due: 0 });
    expect(s.alert_unsent.data.err).toMatch(/not yet copied to the outside deletion record after 1 hour/);
    expect(s.alert_unsent.data.dispatch_due).toBe(1);
    expect(s.alert_reconcile.data.err).toMatch(/not reconciled in the last 36 hours/);
    expect(s.alert_reconcile.data.jobs).toEqual({ 'send-deletion-records': '* * * * *', 'reconcile-deletion-records': '23 5 * * *', 'check-deletion-records': '29 * * * *' });
    expect(s.alert_reconcile.data.monitored).toBe(true);
    expect(s.alert_reconcile.data.inventory).toBe('exclude');
  });
  test('the queue row goes with the 13-month deletion record', () => {
    expect(s.expiry.data).toBe(false);
  });
  test('clients cannot read the queue or call any worker function', () => {
    expect(s.clients.data).toEqual(['42501', '42501', '42501', '42501', '42501']);
  });
});
