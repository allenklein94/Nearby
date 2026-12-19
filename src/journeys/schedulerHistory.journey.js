// The scheduler's own history (migration 20270478; staged, run with the stack as JOURNEY_PRELUDE_FILE until live): old runs go,
// each job's two newest finished runs stay whatever their age, recent runs stay, a removed job's old runs go; the job is
// monitored; nobody but the database can run it; the watchdog still finds a job's newest run when only old ones are left.
const { runJourney, stepMap, hasToken } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const add = (step, data) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', ${data}));`;
const run = (job, id, status, ago) => `(${job}, ${id}, '${status}', now() - interval '${ago}', now() - interval '${ago}')`;

d('journey: scheduler history (20270478)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney('v_m bigint; v_w bigint; v_n integer;', `
  delete from cron.job_run_details;  -- rolled back; makes the history deterministic
  v_m := cron.schedule('journey-hist-monthly', '0 6 1 * *', 'select 1');
  v_w := (select jobid from cron.job where jobname = 'check-moderation-jobs');
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values
    ${[run('v_m', 9000000950001, 'succeeded', '95 days'), run('v_m', 9000000950002, 'succeeded', '64 days'), run('v_m', 9000000950003, 'succeeded', '33 days'),
    run('v_w', 9000000950004, 'succeeded', '10 days'), run('v_w', 9000000950005, 'succeeded', '9 days'), run('v_w', 9000000950006, 'failed', '8 days'),
    run('-77', 9000000950007, 'succeeded', '8 days'), run('v_w', 9000000950009, 'succeeded', '6 days'), run('v_w', 9000000950010, 'succeeded', '50 minutes'),
    run('-77', 9000000950011, 'succeeded', '1 day')].join(',\n    ')};
  insert into cron.job_run_details (jobid, runid, status) values (v_w, 9000000950008, 'starting');
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values ${run('v_w', 9000000950012, 'succeeded', '7 days 1 minute').replace('9000000950012', '9000000950000')};
  update cron.job_run_details set start_time = now() - interval '7 days 1 minute', end_time = null where runid = 9000000950008;
  insert into cron.job_run_details (jobid, runid, status) values (v_w, 9000000949999, 'starting');
  v_n := private.purge_scheduler_history();
  ${add('purge', `jsonb_build_object('removed', v_n, 'left', (select jsonb_agg(runid - 9000000950000 order by runid) from cron.job_run_details), 'again', private.purge_scheduler_history())`)}
  ${add('heartbeat', `jsonb_build_object('watchdog_min', public.ops_heartbeat()->'watchdog_last_ok_min')`)}
  ${add('wiring', `jsonb_build_object(
    'scheduled', (select schedule from cron.job where jobname = 'purge-scheduler-history'),
    'monitored', (select every = interval '1 day' from private.monitored_moderation_jobs where jobname = 'purge-scheduler-history'),
    'clients', (select bool_or(has_function_privilege(r, 'private.purge_scheduler_history()', 'execute')) from unnest(array['anon', 'authenticated', 'service_role']) r),
    'sorts_by_time', (select coalesce(jsonb_agg(p.proname), '[]'::jsonb) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('private', 'public') and p.prosrc like '%job_run_details%' and (p.prosrc like '%order by start_time%' or p.prosrc like '%max(coalesce(d.end_time%')))`)}
`);
    s = stepMap(log);
  }, 120000);

  test('old runs go; recent runs and each job\'s two newest finished runs stay; a second run finds nothing', () => {
    // kept: the monthly job's newest two (-> 2, 3), everything after the 7-day line (9, 10, 11); 8 of 13 go
    expect(s.purge.data).toEqual({ removed: 8, left: [2, 3, 9, 10, 11], again: 0 });
  });
  test('the outside heartbeat still reads the newest successful watchdog run', () => {
    expect(Number(s.heartbeat.data.watchdog_min)).toBe(50);
  });
  test('scheduled daily, monitored, closed to every client, and no function sorts the whole history by time', () => {
    expect(s.wiring.data).toEqual({ scheduled: '34 5 * * *', monitored: true, clients: false, sorts_by_time: [] });
  });
});
