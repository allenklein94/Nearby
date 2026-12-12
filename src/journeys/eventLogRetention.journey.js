// Event log retention (owner, 2026-12-06, Round 6 R6-4; 20270458). One rolled-back transaction:
//   * private.purge_event_logs deletes domain_events older than 180 days (their notification rows with them),
//     domain_event_notifications older than 90 days, and never-delivered 'pending' push_outbox rows older than 7 days;
//   * everything younger stays, and 'queued' / 'retry' / 'failed' outbox rows are left to retry_push_outbox's own rules;
//   * clients cannot run it; the daily job is scheduled.
jest.mock('../services/supabase', () => ({ supabase: {} }));
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

d('journey: internal event logs are kept only for their retention period', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`
      ${actorDeclares(['v_a', 'v_b'])}
      v_old bigint; v_mid bigint; v_new bigint; v_out jsonb;`, `
  ${actorsSql({ people: ['v_a', 'v_b'] })}
  perform set_config('app.push_handoff_test_failure', 'on', true);
  insert into domain_events (type, object_kind, object_id, actor_id, source, idempotency_key)
    values ('OFFER_REDEEMED', 'retention_probe', gen_random_uuid(), v_a, 'system', 'elr-old-' || gen_random_uuid()) returning id into v_old;
  insert into domain_events (type, object_kind, object_id, actor_id, source, idempotency_key)
    values ('OFFER_REDEEMED', 'retention_probe', gen_random_uuid(), v_a, 'system', 'elr-mid-' || gen_random_uuid()) returning id into v_mid;
  insert into domain_events (type, object_kind, object_id, actor_id, source, idempotency_key)
    values ('OFFER_REDEEMED', 'retention_probe', gen_random_uuid(), v_a, 'system', 'elr-new-' || gen_random_uuid()) returning id into v_new;
  update domain_events set created_at = now() - interval '200 days' where id = v_old;
  update domain_events set created_at = now() - interval '120 days' where id = v_mid;
  insert into domain_event_notifications (event_id, recipient_id, channel, notification_type, outcome, created_at) values
    (v_old, v_a, 'push', 'elr_probe', 'sent', now() - interval '200 days'),
    (v_mid, v_a, 'push', 'elr_probe', 'sent', now() - interval '120 days'),
    (v_new, v_a, 'push', 'elr_probe', 'sent', now() - interval '80 days'),
    (v_new, v_b, 'push', 'elr_probe2', 'sent', now());
  insert into push_outbox (recipient_id, title, body, status, created_at) values
    (v_a, 'ELR', 'pending-old', 'pending', now() - interval '8 days'),
    (v_a, 'ELR', 'pending-new', 'pending', now() - interval '2 days'),
    (v_a, 'ELR', 'queued-5d', 'queued', now() - interval '5 days'),
    (v_a, 'ELR', 'failed-20d', 'failed', now() - interval '20 days');

  set local role authenticated;
  begin perform private.purge_event_logs(); v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clientRun', 'ok', true, 'data', v_out));

  log := log || jsonb_build_array(jsonb_build_object('step', 'purge', 'ok', true, 'data', private.purge_event_logs()));
  log := log || jsonb_build_array(jsonb_build_object('step', 'after', 'ok', true, 'data', jsonb_build_object(
    'events', (select jsonb_agg(case id when v_old then 'old' when v_mid then 'mid' else 'new' end order by id)
               from domain_events where id in (v_old, v_mid, v_new)),
    'notifications', (select jsonb_agg(extract(day from now() - created_at)::int order by created_at)
               from domain_event_notifications where notification_type like 'elr_probe%'),
    'outbox', (select jsonb_agg(body order by body) from push_outbox where title = 'ELR'),
    'job', (select schedule from cron.job where jobname = 'purge-event-logs'),
    'runLog', (select deleted from private.retention_job_runs order by id desc limit 1))));
  set local role authenticated;
  begin perform private.preview_event_log_purge(); v_out := to_jsonb('ok'::text);
  exception when others then v_out := to_jsonb(sqlstate); end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'clientPreview', 'ok', true, 'data', v_out));
  log := log || jsonb_build_array(jsonb_build_object('step', 'previewAfter', 'ok', true, 'data', private.preview_event_log_purge()));`);
    s = stepMap(log);
  }, 90000);

  test('clients cannot run the purge', () => {
    expect(s.clientRun.data).toBe('42501');
  });
  test('events older than 180 days go (with their notification rows); younger ones stay', () => {
    expect(s.after.data.events).toEqual(['mid', 'new']);
  });
  test('notification rows older than 90 days go; younger ones stay', () => {
    expect(s.after.data.notifications).toEqual([80, 0]);
  });
  test('only never-delivered pending outbox rows older than 7 days go; other statuses keep their own rules', () => {
    expect(s.after.data.outbox).toEqual(['failed-20d', 'pending-new', 'queued-5d']);
    expect(s.purge.data.push_outbox_pending).toBeGreaterThanOrEqual(1);
  });
  test('every run records what it deleted (20270460); the record matches the run', () => {
    expect(s.after.data.runLog).toEqual(s.purge.data);
  });
  test('the preview is service-only and shows nothing left to delete right after a run', () => {
    expect(s.clientPreview.data).toBe('42501');
    expect(s.previewAfter.data.domain_events).toBe(0);
    expect(s.previewAfter.data.push_outbox_pending).toBe(0);
  });
  test('the daily job is scheduled', () => {
    expect(s.after.data.job).toBe('29 4 * * *');
  });
});
