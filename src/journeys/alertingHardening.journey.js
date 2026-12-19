// Alerting hardening (migration 20270470; staged, run with the stack as JOURNEY_PRELUDE_FILE until live).
// Proves: the alert-email worker's check catches a paused or failing watchdog (one incident, one alert, silent repeats) and the
// watchdog closes it itself when it next runs to the end (one recovery); the infrastructure jobs are monitored; after a gap in
// the watchdog's own runs, stale jobs are not flagged for one run (no storm) while a paused job still is; a maintenance window
// (bounded, reasoned, logged) silences a paused job but not a failed run, and alerting resumes when it expires; accepted vs
// delivered: Resend's message id is kept, delivery/bounce events land on the right row, a bounce is never overwritten and marks
// the recipient, unknown ids change nothing; the heartbeat reports ages and counts only; clients can call none of it.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const open = (provider) => `(select count(*) from private.screening_outages where recovered_at is null and provider = '${provider}')`;
const alerts = (provider) => `(select jsonb_build_object(
    'pushes', (select coalesce(jsonb_agg(data->>'phase' order by id), '[]'::jsonb) from push_outbox
                where data->>'type' = 'admin_screening_outage' and data->>'provider' = '${provider}' and recipient_id = v_a1),
    'emails', (select coalesce(jsonb_agg(subject order by id), '[]'::jsonb) from private.alert_email_outbox
                where body like '%(${provider},%')))`;

d('journey: alerting hardening (20270470)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_wd bigint; v_j1 bigint; v_j2 bigint; v_j3 bigint; v_n integer;
      v_id bigint; v_refused text; v_hb jsonb;`, `
  ${actorsSql({ people: ['v_a1'] })}
  update profiles set is_admin = false where is_admin is true;
  update profiles set is_admin = true where id = v_a1;
  delete from private.alert_email_recipients;
  delete from private.alert_email_outbox;
  delete from private.screening_outages;
  delete from private.screening_service_failures;
  insert into private.alert_email_recipients (email, note) values ('ops@example.com', 'journey');
  select jobid into v_wd from cron.job where jobname = 'check-moderation-jobs';
  delete from cron.job_run_details where jobid = v_wd;   -- rolled back; makes the watchdog's history deterministic

  -- 1. who watches the watchdog: switched off -> one incident + push + email; repeats silent
  perform cron.alter_job(v_wd, active := false);
  v_n := private.check_watchdog_alive();
  perform private.check_watchdog_alive();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_off', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open('job:check-moderation-jobs')}, 'alerts', ${alerts('job:check-moderation-jobs')})));
  --    back on; the watchdog runs to the end -> closed, one recovery
  perform cron.alter_job(v_wd, active := true);
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_back', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:check-moderation-jobs')}, 'alerts', ${alerts('job:check-moderation-jobs')})));
  --    its last two runs failed -> job_failed
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_wd, 9000000910001, 'failed', now() - interval '20 minutes', now() - interval '20 minutes'),
    (v_wd, 9000000910002, 'failed', now() - interval '5 minutes', now() - interval '5 minutes');
  perform private.check_watchdog_alive();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_failing', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:check-moderation-jobs')},
    'kind', (select last_kind from private.screening_outages where recovered_at is null and provider = 'job:check-moderation-jobs'))));
  perform private.check_moderation_jobs();   -- runs to the end: closes it
  delete from cron.job_run_details where jobid = v_wd;

  -- 2. infrastructure jobs are monitored; the worker's cron command runs the watchdog check
  log := log || jsonb_build_array(jsonb_build_object('step', 'monitored', 'ok', true, 'data', jsonb_build_object(
    'jobs', (select jsonb_agg(jobname || '=' || every::text order by jobname) from private.monitored_moderation_jobs
              where jobname in ('send-alert-emails', 'retry-push-outbox', 'check-push-receipts', 'check-moderation-jobs')),
    'worker_checks_watchdog', exists (select 1 from cron.job where jobname = 'send-alert-emails'
              and command like '%check_watchdog_alive%' and command like '%dispatch_alert_emails%'))));

  -- 3. no storm after a cron gap: watchdog's previous run 2 h ago -> stale jobs not flagged this run, a paused one is
  perform cron.schedule('journey-hard-stale', '0 0 1 1 *', 'select 1');
  perform cron.schedule('journey-hard-paused', '0 0 1 1 *', 'select 1');
  perform cron.schedule('journey-hard-maint', '0 0 1 1 *', 'select 1');
  select jobid into v_j1 from cron.job where jobname = 'journey-hard-stale';
  select jobid into v_j2 from cron.job where jobname = 'journey-hard-paused';
  select jobid into v_j3 from cron.job where jobname = 'journey-hard-maint';
  insert into private.monitored_moderation_jobs (jobname, every) values
    ('journey-hard-stale', interval '1 minute'), ('journey-hard-paused', interval '1 minute'), ('journey-hard-maint', interval '1 minute');
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_wd, 9000000910010, 'succeeded', now() - interval '2 hours', now() - interval '2 hours'),
    (v_j1, 9000000910011, 'succeeded', now() - interval '1 hour', now() - interval '1 hour'),
    (v_j2, 9000000910012, 'succeeded', now() - interval '1 hour', now() - interval '1 hour');
  perform cron.alter_job(v_j2, active := false);
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'grace', 'ok', true, 'data', jsonb_build_object(
    'stale', ${open('job:journey-hard-stale')}, 'paused', ${open('job:journey-hard-paused')})));
  --    the watchdog has been running (previous run 2 min ago): the stale job is now flagged
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_wd, 9000000910013, 'succeeded', now() - interval '2 minutes', now() - interval '2 minutes');
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'after_grace', 'ok', true, 'data', jsonb_build_object(
    'stale', ${open('job:journey-hard-stale')})));
  --    a run still in progress is ignored (staging M5-7): clean finished run + a newer 'running' row = recovered;
  --    two failed finished runs + a newer 'running' row = failed
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_j1, 9000000910014, 'succeeded', now() - interval '30 seconds', now() - interval '29 seconds'),
    (v_j1, 9000000910015, 'running', now(), null);
  perform private.check_moderation_jobs();
  v_n := ${open('job:journey-hard-stale')};
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_j1, 9000000910016, 'failed', now() + interval '1 second', now() + interval '1 second'),
    (v_j1, 9000000910017, 'failed', now() + interval '2 seconds', now() + interval '2 seconds'),
    (v_j1, 9000000910018, 'running', now() + interval '3 seconds', null);
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'in_progress', 'ok', true, 'data', jsonb_build_object(
    'recovered_open', v_n, 'failed_open', ${open('job:journey-hard-stale')},
    'kind', (select last_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-hard-stale'))));
  --    a run STUCK in progress (pg_cron starts no new run meanwhile): last finished run 10 min ago, running since 9 min ago
  --    on a 1-minute job = missed; a run in progress for 1 min after a clean run = healthy
  perform cron.schedule('journey-hard-stuck', '0 0 1 1 *', 'select 1');
  perform cron.schedule('journey-hard-busy', '0 0 1 1 *', 'select 1');
  insert into private.monitored_moderation_jobs (jobname, every) values
    ('journey-hard-stuck', interval '1 minute'), ('journey-hard-busy', interval '1 minute');
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    ((select jobid from cron.job where jobname = 'journey-hard-stuck'), 9000000910030, 'succeeded', now() - interval '10 minutes', now() - interval '10 minutes'),
    ((select jobid from cron.job where jobname = 'journey-hard-stuck'), 9000000910031, 'running', now() - interval '9 minutes', null),
    ((select jobid from cron.job where jobname = 'journey-hard-busy'), 9000000910032, 'succeeded', now() - interval '61 seconds', now() - interval '60 seconds'),
    ((select jobid from cron.job where jobname = 'journey-hard-busy'), 9000000910033, 'running', now() - interval '1 second', null);
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'stuck', 'ok', true, 'data', jsonb_build_object(
    'stuck_open', ${open('job:journey-hard-stuck')},
    'stuck_kind', (select last_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-hard-stuck'),
    'busy_open', ${open('job:journey-hard-busy')})));

  -- 4. maintenance: bounds, then a paused job stays quiet, a failed run still alerts, expiry resumes
  begin perform private.set_job_maintenance('journey-hard-maint', 1441, 'too long'); v_refused := 'accepted';
  exception when others then v_refused := 'refused'; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_bounds', 'ok', true, 'data', jsonb_build_object('too_long', v_refused)));
  begin perform private.set_job_maintenance('journey-hard-maint', 30, ''); v_refused := 'accepted';
  exception when others then v_refused := 'refused'; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_no_reason', 'ok', true, 'data', v_refused));
  begin perform private.set_job_maintenance('not-a-job', 30, 'whatever'); v_refused := 'accepted';
  exception when others then v_refused := 'refused'; end;
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_unknown', 'ok', true, 'data', v_refused));
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_j3, 9000000910020, 'succeeded', now() - interval '1 minute', now() - interval '1 minute');
  perform private.set_job_maintenance('journey-hard-maint', 30, 'journey: planned work');
  perform cron.alter_job(v_j3, active := false);
  perform private.check_moderation_jobs();
  v_n := ${open('job:journey-hard-maint')};
  perform cron.alter_job(v_j3, active := true);
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    (v_j3, 9000000910021, 'failed', now() - interval '10 seconds', now() - interval '10 seconds'),
    (v_j3, 9000000910022, 'failed', now(), now());
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint', 'ok', true, 'data', jsonb_build_object(
    'paused_in_window', v_n, 'failed_in_window', ${open('job:journey-hard-maint')},
    'kind', (select last_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-hard-maint'),
    'logged', (select count(*) from private.job_maintenance_log where jobname = 'journey-hard-maint' and ended_at is null))));
  --    a different paused job, window expired -> alerts again by itself
  perform private.set_job_maintenance('journey-hard-paused', 30, 'journey: second window');
  update private.screening_outages set recovered_at = now() where provider = 'job:journey-hard-paused' and recovered_at is null;
  perform private.check_moderation_jobs();
  v_n := ${open('job:journey-hard-paused')};
  update private.monitored_moderation_jobs set maintenance_until = now() - interval '1 second' where jobname = 'journey-hard-paused';
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_expiry', 'ok', true, 'data', jsonb_build_object(
    'in_window', v_n, 'after', ${open('job:journey-hard-paused')})));
  perform private.set_job_maintenance('journey-hard-maint', 0, null);
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_end', 'ok', true, 'data', jsonb_build_object(
    'until', (select maintenance_until from private.monitored_moderation_jobs where jobname = 'journey-hard-maint'),
    'log_closed', (select count(*) from private.job_maintenance_log where jobname = 'journey-hard-maint' and ended_at is not null))));

  -- 5. accepted vs delivered
  delete from private.alert_email_outbox;
  insert into private.alert_email_outbox (email, subject, body, dedupe_key) values ('ops@example.com', 's', 'b', 'journey:d1')
    returning id into v_id;
  perform public.claim_alert_emails(5);
  perform public.note_alert_email(v_id, true, null, 're_journey_1');
  -- (one statement per call: a single statement sees one snapshot and would miss the calls' own updates)
  v_hb := jsonb_build_object('stored_id', (select provider_message_id from private.alert_email_outbox where id = v_id));
  v_hb := v_hb || jsonb_build_object('delivered', public.record_alert_email_event('re_journey_1', 'delivered', now()));
  v_hb := v_hb || jsonb_build_object('after_delivered', (select delivery_event from private.alert_email_outbox where id = v_id));
  v_hb := v_hb || jsonb_build_object('bounced', public.record_alert_email_event('re_journey_1', 'bounced', now()));
  v_hb := v_hb || jsonb_build_object('late_delivered', public.record_alert_email_event('re_journey_1', 'delivered', now()));
  v_hb := v_hb || jsonb_build_object('final', (select delivery_event from private.alert_email_outbox where id = v_id));
  v_hb := v_hb || jsonb_build_object('recipient_bounce', (select last_bounce_at is not null from private.alert_email_recipients where email = 'ops@example.com'));
  v_hb := v_hb || jsonb_build_object('unknown_id', public.record_alert_email_event('re_not_ours', 'bounced', now()));
  v_hb := v_hb || jsonb_build_object('bad_event', public.record_alert_email_event('re_journey_1', 'opened', now()));
  log := log || jsonb_build_array(jsonb_build_object('step', 'events', 'ok', true, 'data', v_hb));

  -- 6. heartbeat: ages + counts only
  v_hb := public.ops_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'heartbeat', 'ok', true, 'data', jsonb_build_object(
    'keys', (select jsonb_agg(k order by k) from jsonb_object_keys(v_hb) k), 'bounced', v_hb->'alert_emails_bounced_7d')));

  -- 7. clients can call none of it
  log := log || jsonb_build_array(jsonb_build_object('step', 'client', 'ok', true, 'data', jsonb_build_object(
    'anon_heartbeat', has_function_privilege('anon', 'public.ops_heartbeat()', 'execute'),
    'auth_heartbeat', has_function_privilege('authenticated', 'public.ops_heartbeat()', 'execute'),
    'auth_event', has_function_privilege('authenticated', 'public.record_alert_email_event(text, text, timestamptz)', 'execute'),
    'auth_note', has_function_privilege('authenticated', 'public.note_alert_email(bigint, boolean, text, text)', 'execute'),
    'auth_maint', has_function_privilege('authenticated', 'private.set_job_maintenance(text, integer, text)', 'execute'),
    'auth_alive', has_function_privilege('authenticated', 'private.check_watchdog_alive()', 'execute'),
    'auth_log', has_table_privilege('authenticated', 'private.job_maintenance_log', 'select'),
    'service_event', has_function_privilege('service_role', 'public.record_alert_email_event(text, text, timestamptz)', 'execute'),
    'service_heartbeat', has_function_privilege('service_role', 'public.ops_heartbeat()', 'execute'))));
`);
    s = stepMap(log);
  }, 120000);

  test('a switched-off watchdog is caught by the email worker: one incident, one push, one email, repeats silent', () => {
    expect(s.wd_off.data.returned).toBe(1);
    expect(s.wd_off.data.open).toBe(1);
    expect(s.wd_off.data.alerts.pushes).toEqual(['open']);
    expect(s.wd_off.data.alerts.emails).toEqual(['[Nearby alert] The job watchdog is failing']);
  });

  test('when the watchdog runs to the end again it closes its own incident with one recovery', () => {
    expect(s.wd_back.data.open).toBe(0);
    expect(s.wd_back.data.alerts.pushes).toEqual(['open', 'recovered']);
    expect(s.wd_back.data.alerts.emails).toEqual(['[Nearby alert] The job watchdog is failing', '[Nearby alert] The job watchdog is working again']);
  });

  test('two failed watchdog runs in a row open it as failed', () => {
    expect(s.wd_failing.data).toEqual({ open: 1, kind: 'job_failed' });
  });

  test('the infrastructure jobs are monitored and the email worker checks the watchdog', () => {
    expect(s.monitored.data.jobs).toEqual(['check-moderation-jobs=00:15:00', 'check-push-receipts=00:05:00',
      'retry-push-outbox=00:05:00', 'send-alert-emails=00:01:00']);
    expect(s.monitored.data.worker_checks_watchdog).toBe(true);
  });

  test('after a gap in the watchdog itself, stale jobs are not flagged for one run; a paused job still is', () => {
    expect(s.grace.data).toEqual({ stale: 0, paused: 1 });
    expect(s.after_grace.data.stale).toBe(1);
  });

  test('a run still in progress never hides the last finished one: a recovered job closes, a failing job opens', () => {
    expect(s.in_progress.data).toEqual({ recovered_open: 0, failed_open: 1, kind: 'job_failed' });
  });

  test('a run stuck in progress is still caught as missed; a normal run in progress is not', () => {
    expect(s.stuck.data).toEqual({ stuck_open: 1, stuck_kind: 'job_missed', busy_open: 0 });
  });

  test('maintenance windows are bounded, reasoned and only for monitored jobs', () => {
    expect(s.maint_bounds.data.too_long).toBe('refused');
    expect(s.maint_no_reason.data).toBe('refused');
    expect(s.maint_unknown.data).toBe('refused');
  });

  test('in maintenance a paused job is quiet but a failed run still alerts; the window is logged', () => {
    expect(s.maint.data).toEqual({ paused_in_window: 0, failed_in_window: 1, kind: 'job_failed', logged: 1 });
  });

  test('when the window expires a still-paused job alerts by itself; ending a window clears it and closes the log', () => {
    expect(s.maint_expiry.data).toEqual({ in_window: 0, after: 1 });
    expect(s.maint_end.data).toEqual({ until: null, log_closed: 1 });
  });

  test('accepted vs delivered: the provider id is kept, a bounce sticks and marks the recipient, unknown ids change nothing', () => {
    expect(s.events.data).toEqual({ stored_id: 're_journey_1', delivered: true, after_delivered: 'delivered', bounced: true,
      late_delivered: false, final: 'bounced', recipient_bounce: true, unknown_id: false, bad_event: false });
  });

  test('the heartbeat reports ages and counts only', () => {
    expect(s.heartbeat.data.keys).toEqual(['alert_email_worker_last_ok_min', 'alert_emails_bounced_7d', 'alert_emails_failed_7d',
      'checked_at', 'incidents_nobody_told', 'oldest_due_alert_email_min', 'open_incidents', 'watchdog_last_ok_min']);
    expect(s.heartbeat.data.bounced).toBe(1);
  });

  test('clients can call none of it; the service role can', () => {
    expect(s.client.data).toEqual({ anon_heartbeat: false, auth_heartbeat: false, auth_event: false, auth_note: false,
      auth_maint: false, auth_alive: false, auth_log: false, service_event: true, service_heartbeat: true });
  });
});
