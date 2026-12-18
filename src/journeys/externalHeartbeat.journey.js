// Outside heartbeat watched in return (migration 20270474; staged, run with the stack as JOURNEY_PRELUDE_FILE until live).
// Proves: silent while no outside check has ever arrived; every ops_heartbeat() call is recorded (answer unchanged); after
// 20 minutes without one, the every-minute alert worker opens ONE incident (one push, one email, repeats silent) worded as
// the outside check; the next check closes it with one recovery; a maintenance window keeps it quiet; the worker's cron
// command runs the check; clients can read or call none of it.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const P = 'job:external-heartbeat';
const open = `(select count(*) from private.screening_outages where recovered_at is null and provider = '${P}')`;
const alerts = `(select jsonb_build_object(
    'pushes', (select coalesce(jsonb_agg(data->>'phase' order by id), '[]'::jsonb) from push_outbox
                where data->>'type' = 'admin_screening_outage' and data->>'provider' = '${P}' and recipient_id = v_a1),
    'emails', (select coalesce(jsonb_agg(subject order by id), '[]'::jsonb) from private.alert_email_outbox
                where body like '%(${P},%')))`;

d('journey: outside heartbeat watched in return (20270474)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_n integer; v_hb jsonb; v_first timestamptz;`, `
  ${actorsSql({ people: ['v_a1'] })}
  update profiles set is_admin = false where is_admin is true;
  update profiles set is_admin = true where id = v_a1;
  delete from private.alert_email_recipients;
  delete from private.alert_email_outbox;
  delete from private.screening_outages;
  delete from private.screening_service_failures;
  delete from private.external_heartbeat;
  insert into private.alert_email_recipients (email, note) values ('ops@example.com', 'journey');

  -- 1. never configured: no outside check ever arrived -> nothing to miss
  v_n := private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'unconfigured', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open})));

  -- 2. a call is recorded; the answer keeps its keys
  v_hb := public.ops_heartbeat();
  select first_seen_at into v_first from private.external_heartbeat;
  log := log || jsonb_build_array(jsonb_build_object('step', 'recorded', 'ok', true, 'data', jsonb_build_object(
    'rows', (select count(*) from private.external_heartbeat),
    'fresh', (select last_seen_at > now() - interval '1 minute' from private.external_heartbeat),
    'keys', (select jsonb_agg(k order by k) from jsonb_object_keys(v_hb) k),
    'healthy_check', private.check_external_heartbeat(), 'open', ${open})));

  -- 3. 19 minutes quiet: still fine (a late run never alerts); 21 minutes: one incident, repeats silent
  update private.external_heartbeat set last_seen_at = now() - interval '19 minutes';
  v_n := private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'late', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open})));
  update private.external_heartbeat set last_seen_at = now() - interval '21 minutes';
  v_n := private.check_external_heartbeat();
  perform private.check_external_heartbeat();
  perform private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'silent', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open}, 'alerts', ${alerts},
    'kind', (select last_kind from private.screening_outages where recovered_at is null and provider = '${P}'),
    'body_says', (select body like '%Nothing outside the database is checking it%' from private.alert_email_outbox
                   where body like '%(${P},%' order by id limit 1))));

  -- 4. an outside check arrives again: closed, one recovery; first_seen kept
  perform public.ops_heartbeat();
  v_n := private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'back', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open}, 'alerts', ${alerts},
    'first_kept', (select first_seen_at = v_first from private.external_heartbeat))));

  -- 5. planned maintenance: quiet while it lasts, alerts again once it ends
  perform private.set_job_maintenance('external-heartbeat', 60, 'journey: Cloudflare change');
  update private.external_heartbeat set last_seen_at = now() - interval '2 hours';
  v_n := private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open})));
  update private.monitored_moderation_jobs set maintenance_until = now() - interval '1 second' where jobname = 'external-heartbeat';
  v_n := private.check_external_heartbeat();
  log := log || jsonb_build_array(jsonb_build_object('step', 'maint_over', 'ok', true, 'data', jsonb_build_object(
    'returned', v_n, 'open', ${open})));

  -- 6. wiring + access
  log := log || jsonb_build_array(jsonb_build_object('step', 'wiring', 'ok', true, 'data', jsonb_build_object(
    'worker_checks', exists (select 1 from cron.job where jobname = 'send-alert-emails'
       and command like '%check_watchdog_alive%' and command like '%check_external_heartbeat%' and command like '%dispatch_alert_emails%'),
    'not_a_cron_job', not exists (select 1 from cron.job where jobname = 'external-heartbeat'),
    'auth_table', has_table_privilege('authenticated', 'private.external_heartbeat', 'select'),
    'anon_table', has_table_privilege('anon', 'private.external_heartbeat', 'select'),
    'auth_check', has_function_privilege('authenticated', 'private.check_external_heartbeat()', 'execute'),
    'auth_hb', has_function_privilege('authenticated', 'public.ops_heartbeat()', 'execute'),
    'anon_hb', has_function_privilege('anon', 'public.ops_heartbeat()', 'execute'),
    'service_hb', has_function_privilege('service_role', 'public.ops_heartbeat()', 'execute'))));
`);
    s = stepMap(log);
  }, 120000);

  test('silent while no outside check has ever arrived', () => {
    expect(s.unconfigured.data).toEqual({ returned: 0, open: 0 });
  });

  test('a call is recorded and the heartbeat answer keeps its keys', () => {
    expect(s.recorded.data.rows).toBe(1);
    expect(s.recorded.data.fresh).toBe(true);
    expect(s.recorded.data.keys).toEqual(['alert_email_worker_last_ok_min', 'alert_emails_bounced_7d', 'alert_emails_failed_7d',
      'checked_at', 'incidents_nobody_told', 'oldest_due_alert_email_min', 'open_incidents', 'watchdog_last_ok_min']);
    expect(s.recorded.data.healthy_check).toBe(0);
    expect(s.recorded.data.open).toBe(0);
  });

  test('19 minutes quiet is not an alert', () => {
    expect(s.late.data).toEqual({ returned: 0, open: 0 });
  });

  test('past 20 minutes: one incident, one push, one email worded as the outside check; repeats silent', () => {
    expect(s.silent.data.returned).toBe(1);
    expect(s.silent.data.open).toBe(1);
    expect(s.silent.data.kind).toBe('job_missed');
    expect(s.silent.data.alerts.pushes).toEqual(['open']);
    expect(s.silent.data.alerts.emails).toEqual(['[Nearby alert] The scheduled job "Outside heartbeat check (Cloudflare)" is failing']);
    expect(s.silent.data.body_says).toBe(true);
  });

  test('the next outside check closes it with one recovery', () => {
    expect(s.back.data.open).toBe(0);
    expect(s.back.data.alerts.pushes).toEqual(['open', 'recovered']);
    expect(s.back.data.alerts.emails).toHaveLength(2);
    expect(s.back.data.first_kept).toBe(true);
  });

  test('a maintenance window keeps it quiet; it alerts again when the window ends', () => {
    expect(s.maint.data).toEqual({ returned: 0, open: 0 });
    expect(s.maint_over.data).toEqual({ returned: 1, open: 1 });
  });

  test('the alert worker runs the check every minute; clients can read or call none of it', () => {
    expect(s.wiring.data).toEqual({ worker_checks: true, not_a_cron_job: true, auth_table: false, anon_table: false,
      auth_check: false, auth_hb: false, anon_hb: false, service_hb: true });
  });
});
