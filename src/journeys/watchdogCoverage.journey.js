// Watchdog covers every scheduled job (migration 20270471; staged, run with the stack as JOURNEY_PRELUDE_FILE until live).
// Proves, on a database built from every migration: every scheduled job has a monitoring decision (no coverage incident);
// a new job without one opens ONE coverage incident (one push, one email) that closes once the job is listed with a reason;
// a clean-up job that runs but leaves data past its deadline opens its own "effect" incident, worded with the job's plain
// label, which the job's ordinary successful runs never close and which closes (one recovery) once the overdue rows are gone;
// a daily job is "missed" only after 26 hours, not after one interval; a monitored job's alert uses its plain label; clients
// can call none of it.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const open = (provider) => `(select count(*) from private.screening_outages where recovered_at is null and provider = '${provider}')`;
const subjects = (provider) => `(select coalesce(jsonb_agg(subject order by id), '[]'::jsonb) from private.alert_email_outbox
    where body like '%(${provider},%')`;

d('journey: watchdog covers every scheduled job (20270471)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_wd bigint; v_j bigint; v_n integer; v_refused text;`, `
  ${actorsSql({ people: ['v_a1'] })}
  update profiles set is_admin = false where is_admin is true;
  update profiles set is_admin = true where id = v_a1;
  delete from private.alert_email_recipients;
  delete from private.alert_email_outbox;
  delete from private.screening_outages;
  delete from private.screening_service_failures;
  insert into private.alert_email_recipients (email, note) values ('ops@example.com', 'journey');
  select jobid into v_wd from cron.job where jobname = 'check-moderation-jobs';
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_wd, 9000000920001, 'succeeded', now() - interval '2 minutes', now() - interval '2 minutes');

  -- 1. a fresh database: every scheduled job has a decision
  log := log || jsonb_build_array(jsonb_build_object('step', 'baseline', 'ok', true, 'data', jsonb_build_object(
    'undecided', (select coalesce(jsonb_agg(c.jobname), '[]'::jsonb) from cron.job c
                   where not exists (select 1 from private.monitored_moderation_jobs m where m.jobname = c.jobname)
                     and not exists (select 1 from private.unmonitored_jobs u where u.jobname = c.jobname)),
    'monitored', (select count(*) from private.monitored_moderation_jobs m join cron.job c using (jobname)),
    'unlabelled', (select count(*) from private.monitored_moderation_jobs m join cron.job c using (jobname)
                    where m.label is null and m.jobname not like 'journey-%'))));
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'baseline_check', 'ok', true, 'data', ${open('coverage:cron')}));

  -- 2. a new scheduled job with no decision: one coverage incident; repeats silent; listing it closes with one recovery
  perform cron.schedule('journey-undecided', '0 0 1 1 *', 'select 1');
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'undecided', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('coverage:cron')}, 'emails', ${subjects('coverage:cron')})));
  insert into private.unmonitored_jobs (jobname, reason) values ('journey-undecided', 'journey: deliberately not watched');
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'decided', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('coverage:cron')}, 'emails', ${subjects('coverage:cron')})));

  -- 3. the presence clean-up runs fine but a report is 3 hours old: its own effect incident; its runs don't close it
  select jobid into v_j from cron.job where jobname = 'purge-stale-presence-reports';
  delete from presence_reports;
  perform cron.alter_job(v_j, active := true);   -- the from-scratch test database keeps every job switched off
  set local session_replication_role = replica;  -- skip the presence pool guard for this one test row (rolled back)
  insert into presence_reports (user_id, area, reported_at) values (v_a1, 'journey-area', now() - interval '3 hours');
  set local session_replication_role = origin;
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_j, 9000000920010, 'succeeded', now() - interval '1 minute', now() - interval '1 minute');
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'ineffective', 'ok', true, 'data', jsonb_build_object(
    'effect_open', ${open('effect:purge-stale-presence-reports')},
    'job_open', ${open('job:purge-stale-presence-reports')},
    'kind', (select first_kind from private.screening_outages where recovered_at is null and provider = 'effect:purge-stale-presence-reports'),
    'emails', ${subjects('effect:purge-stale-presence-reports')})));
  delete from presence_reports where area = 'journey-area';
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'cleared', 'ok', true, 'data', jsonb_build_object(
    'effect_open', ${open('effect:purge-stale-presence-reports')},
    'emails', ${subjects('effect:purge-stale-presence-reports')})));

  -- 4. schedule-aware limit: a daily job last ran 25 h ago = fine; 27 h ago = missed, worded with its label
  select jobid into v_j from cron.job where jobname = 'purge-event-logs';
  perform cron.alter_job(v_j, active := true);
  delete from cron.job_run_details where jobid = v_j;
  -- the test database keeps every job switched off, so the earlier checks in this journey already (correctly) opened an
  -- incident for this inactive job; start this case from a clean slate for it
  delete from private.alert_email_outbox where body like '%(job:purge-event-logs,%';
  delete from private.screening_service_failures where source = 'job:purge-event-logs';
  delete from private.screening_outages where provider = 'job:purge-event-logs';
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_j, 9000000920020, 'succeeded', now() - interval '25 hours', now() - interval '25 hours');
  perform private.check_moderation_jobs();
  v_n := ${open('job:purge-event-logs')};
  update cron.job_run_details set start_time = now() - interval '27 hours', end_time = now() - interval '27 hours' where runid = 9000000920020;
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'daily', 'ok', true, 'data', jsonb_build_object(
    'at_25h', v_n, 'at_27h', ${open('job:purge-event-logs')}, 'emails', ${subjects('job:purge-event-logs')})));

  -- 5. clients can neither read the decisions nor run the overdue check
  perform set_config('request.jwt.claims', json_build_object('sub', v_a1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform private.job_overdue_count('purge-stale-presence-reports');
    v_refused := 'allowed';
  exception when insufficient_privilege then v_refused := 'refused';
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'client', 'ok', true, 'data', jsonb_build_object(
    'overdue_check', v_refused,
    'read_unmonitored', has_table_privilege('authenticated', 'private.unmonitored_jobs', 'select'))));
`);
    s = stepMap(log);
  });

  test('on a database built from every migration, every scheduled job has a decision and a plain label', () => {
    expect(s.baseline.data.undecided).toEqual([]);
    expect(s.baseline.data.monitored).toBeGreaterThanOrEqual(60);
    expect(s.baseline.data.unlabelled).toBe(0);
    expect(s.baseline_check.data).toBe(0);
  });

  test('a new job with no decision opens one coverage incident; listing it with a reason closes it once', () => {
    expect(s.undecided.data).toEqual({ open: 1, emails: ['[Nearby alert] Job monitoring coverage is failing'] });
    expect(s.decided.data).toEqual({ open: 0, emails: ['[Nearby alert] Job monitoring coverage is failing',
      '[Nearby alert] Job monitoring coverage is working again'] });
  });

  test('a clean-up that runs but leaves overdue data opens its own incident, which its successful runs never close', () => {
    expect(s.ineffective.data).toEqual({ effect_open: 1, job_open: 0, kind: 'job_ineffective',
      emails: ['[Nearby alert] The scheduled clean-up "Presence clean-up" is failing'] });
    expect(s.cleared.data).toEqual({ effect_open: 0, emails: [
      '[Nearby alert] The scheduled clean-up "Presence clean-up" is failing',
      '[Nearby alert] The scheduled clean-up "Presence clean-up" is working again'] });
  });

  test('a daily job is missed only after 26 hours, and its alert uses its plain label', () => {
    expect(s.daily.data).toEqual({ at_25h: 0, at_27h: 1, emails: ['[Nearby alert] The scheduled job "Event log clean-up" is failing'] });
  });

  test('clients can neither run the overdue check nor read the decisions', () => {
    expect(s.client.data).toEqual({ overdue_check: 'refused', read_unmonitored: false });
  });
});
