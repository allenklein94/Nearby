// A broken "did it really work" check is never silent (W9, migration 20270472; staged, run as JOURNEY_PRELUDE_FILE until live).
// Proves, on a database built from every migration, all inside one rolled-back transaction:
// - a check that errors (here: a schema change renames the column the sightings check reads) records a failure under its own
//   incident "check:<job>" (kind check_broken), distinct from overdue data ("effect:<job>"); one error alone never alerts,
//   three within an hour open it with ONE alert; repeated failures send nothing more;
// - while the check is broken, an already open overdue-data incident for that job is neither closed nor duplicated;
// - isolation: in the very same runs, another clean-up's real overdue data is still detected (positive detection on synthetic
//   rows) and a third check keeps passing;
// - a job marked for checking with no check defined counts as broken too;
// - when the check works again: ONE recovery notice, and the overdue-data incident then follows the real data;
// - nothing stored or sent carries the error text.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const open = (provider) => `(select count(*) from private.screening_outages where recovered_at is null and provider = '${provider}')`;
const subjects = (provider) => `(select coalesce(jsonb_agg(subject order by id), '[]'::jsonb) from private.alert_email_outbox
    where body like '%(${provider},%')`;
const SIGHT = 'check:purge-expired-sightings';

d('journey: a broken clean-up check is never silent (20270472)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_wd bigint; v_j bigint;`, `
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
  values (v_wd, 9000000930001, 'succeeded', now() - interval '2 minutes', now() - interval '2 minutes');
  -- the from-scratch test database keeps every job switched off; switch on the three clean-ups this journey uses
  for v_j in select jobid from cron.job where jobname in ('purge-expired-sightings', 'purge-stale-presence-reports', 'delete-expired-stories') loop
    perform cron.alter_job(v_j, active := true);
    insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
    values (v_j, 9000000930000 + v_j, 'succeeded', now() - interval '1 minute', now() - interval '1 minute');
  end loop;
  delete from sightings;
  delete from presence_reports;
  delete from stories where gathering_id is null;

  -- 0. an overdue-data incident is already open for the sightings clean-up (from before the check broke)
  perform private._record_service_result('effect:purge-expired-sightings', 'effect:purge-expired-sightings', false,
    'job_ineffective', null, interval '1 hour', true);

  -- 1. a later schema change breaks the sightings check; presence has real overdue (synthetic) data
  alter table public.sightings rename column expires_at to expires_at_journey;
  set local session_replication_role = replica;  -- skip the presence pool guard for this one synthetic row (rolled back)
  insert into presence_reports (user_id, area, reported_at) values (v_a1, 'journey-area', now() - interval '3 hours');
  set local session_replication_role = origin;
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'first_failure', 'ok', true, 'data', jsonb_build_object(
    'check_open', ${open(SIGHT)},
    'failures', (select count(*) from private.screening_service_failures where source = '${SIGHT}' and kind = 'check_broken'),
    'emails', ${subjects(SIGHT)},
    'presence_effect_open', ${open('effect:purge-stale-presence-reports')},
    'stories_check_open', ${open('check:delete-expired-stories')})));

  -- 2. it keeps failing: opens on the third failure with one alert; more failures send nothing more
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'repeated', 'ok', true, 'data', jsonb_build_object(
    'check_open', ${open(SIGHT)},
    'kind', (select first_kind from private.screening_outages where recovered_at is null and provider = '${SIGHT}'),
    'emails', ${subjects(SIGHT)},
    'pushes', (select count(*) from push_outbox where dedupe_key like 'screening_outage:%' and data->>'provider' = '${SIGHT}'),
    'effect_still_open', ${open('effect:purge-expired-sightings')},
    'effect_incidents', (select count(*) from private.screening_outages where provider = 'effect:purge-expired-sightings'),
    'presence_effect_open', ${open('effect:purge-stale-presence-reports')},
    'stories_check_open', ${open('check:delete-expired-stories')},
    'stories_effect_open', ${open('effect:delete-expired-stories')},
    'body', (select body from private.alert_email_outbox where body like '%(${SIGHT},%' order by id limit 1),
    'stored_status', (select count(*) from private.screening_service_failures where source = '${SIGHT}' and http_status is not null))));

  -- 3. a job marked for checking that has no check defined is broken too
  perform cron.schedule('journey-nocheck', '*/5 * * * *', 'select 1');
  select jobid into v_j from cron.job where jobname = 'journey-nocheck';
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_j, 9000000930900, 'succeeded', now() - interval '1 minute', now() - interval '1 minute');
  insert into private.monitored_moderation_jobs (jobname, every, criticality, label, effect, effect_check)
  values ('journey-nocheck', interval '5 minutes', 'normal', 'Journey clean-up', null, true);
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'no_check', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('check:journey-nocheck')}, 'emails', ${subjects('check:journey-nocheck')})));

  -- 4. the schema is fixed: the check runs again: one recovery; the overdue-data incident now follows the real data (none)
  alter table public.sightings rename column expires_at_journey to expires_at;
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'recovered', 'ok', true, 'data', jsonb_build_object(
    'check_open', ${open(SIGHT)},
    'emails', ${subjects(SIGHT)},
    'effect_open', ${open('effect:purge-expired-sightings')},
    'effect_emails', ${subjects('effect:purge-expired-sightings')})));
`);
    s = stepMap(log);
  });

  test('one failure records but does not alert; the other clean-ups are still checked in the same run', () => {
    expect(s.first_failure.data).toEqual({ check_open: 0, failures: 1, emails: [],
      presence_effect_open: 1, stories_check_open: 0 });
  });

  test('repeated failures open ONE distinct "check" incident with one email and one push; nothing more after', () => {
    expect(s.repeated.data.check_open).toBe(1);
    expect(s.repeated.data.kind).toBe('check_broken');
    expect(s.repeated.data.emails).toEqual(['[Nearby alert] The privacy check for the clean-up "Crossed-paths expiry" is failing']);
    expect(s.repeated.data.pushes).toBe(1);
  });

  test('a broken check never closes or duplicates the overdue-data incident, and never touches other jobs', () => {
    expect(s.repeated.data.effect_still_open).toBe(1);
    expect(s.repeated.data.effect_incidents).toBe(1);
    expect(s.repeated.data.presence_effect_open).toBe(1);
    expect(s.repeated.data.stories_check_open).toBe(0);
    expect(s.repeated.data.stories_effect_open).toBe(0);
  });

  test('the alert says it is a monitoring problem, not overdue data, and carries no error text', () => {
    const body = s.repeated.data.body;
    expect(body).toMatch(/problem with the monitoring, not overdue data/);
    expect(body).not.toMatch(/expires_at|column|does not exist|relation/i);
    expect(s.repeated.data.stored_status).toBe(0);
  });

  test('a job marked for checking with no check defined counts as a broken check', () => {
    expect(s.no_check.data).toEqual({ open: 1,
      emails: ['[Nearby alert] The privacy check for the clean-up "Journey clean-up" is failing'] });
  });

  test('when the check works again: one recovery notice, and the overdue-data incident follows the real data', () => {
    expect(s.recovered.data.check_open).toBe(0);
    expect(s.recovered.data.emails).toEqual([
      '[Nearby alert] The privacy check for the clean-up "Crossed-paths expiry" is failing',
      '[Nearby alert] The privacy check for the clean-up "Crossed-paths expiry" is working again']);
    expect(s.recovered.data.effect_open).toBe(0);
  });
});
