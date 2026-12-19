// Moderation monitoring (migration 20270443; staged, run with 0348-0443 as JOURNEY_PRELUDE_FILE until live).
// Proves: each provider (Anthropic, AWS Rekognition, AWS Comprehend) has its own outage, opened and closed only by its own
// results, each alerting admins once (+ once on recovery) with wording naming what is stopped; a scheduled moderation job
// that keeps failing alerts once and closes on its next success; a job whose provider is already down opens nothing of its
// own (one cause, one alert); the pg_cron watchdog flags a failed or stalled job once and clears it when it runs cleanly,
// never a just-installed job with no history; a frequent job needs two failed runs in a row; repeats stay silent; pushes
// carry no content; clients can neither report nor read.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const pushes = (filter) => `(select coalesce(jsonb_agg(jsonb_build_object('to', case recipient_id when v_a1 then 'a1' when v_a2 then 'a2'
    else 'other' end, 'title', title, 'body', body, 'phase', data->>'phase', 'kind', data->>'kind', 'provider', data->>'provider',
    'keys', (select jsonb_agg(k order by k) from jsonb_object_keys(data) k)) order by recipient_id, id), '[]'::jsonb)
  from push_outbox where data->>'type' = 'admin_screening_outage' and recipient_id in (v_a1, v_a2) ${filter})`;
const open = (provider) => `(select count(*) from private.screening_outages where recovered_at is null and provider = '${provider}')`;

d('journey: moderation monitoring (20270443)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1', 'v_a2', 'v_p'])} v_refused text; v_job1 bigint; v_job2 bigint; v_job3 bigint; v_n integer;`, `
  ${actorsSql({ people: ['v_a1', 'v_a2', 'v_p'] })}
  update profiles set is_admin = true where id in (v_a1, v_a2);
  delete from private.screening_outages;
  delete from private.screening_service_failures;
  delete from push_outbox where data->>'type' = 'admin_screening_outage';

  -- 1. photo screening (Rekognition) refuses the key: its own outage opens at once
  perform record_screening_service_result('photo', false, 'credentials', 403);
  log := log || jsonb_build_array(jsonb_build_object('step', 'photo_open', 'ok', true, 'data', jsonb_build_object(
    'photo', ${open('aws_rekognition')}, 'anthropic', ${open('anthropic')}, 'pushes', ${pushes(`and data->>'provider' = 'aws_rekognition'`)})));

  -- 2. Anthropic out of credit at the same time: a second, separate outage; a business-content success closes only Anthropic's
  perform record_screening_service_result('business-content', false, 'credit', 400);
  perform record_screening_service_result('user-content', false, 'credit', 400);
  v_n := ${open('anthropic')};
  perform record_screening_service_result('business-content', true);
  log := log || jsonb_build_array(jsonb_build_object('step', 'separate', 'ok', true, 'data', jsonb_build_object(
    'anthropic_open_before', v_n, 'anthropic_open_after', ${open('anthropic')}, 'photo_still_open', ${open('aws_rekognition')},
    'anthropic_pushes', ${pushes(`and data->>'provider' = 'anthropic'`)})));

  -- 3. a photo success closes the photo outage, alerts once; a second success is silent
  perform record_screening_service_result('photo', true);
  perform record_screening_service_result('photo', true);
  log := log || jsonb_build_array(jsonb_build_object('step', 'photo_recovered', 'ok', true, 'data', jsonb_build_object(
    'photo', ${open('aws_rekognition')}, 'pushes', ${pushes(`and data->>'provider' = 'aws_rekognition' and data->>'phase' = 'recovered'`)})));

  -- 4. the in-app text check (Comprehend): two timeouts no alert, a third within 10 minutes opens it
  perform record_screening_service_result('text', false, 'timeout', null);
  perform record_screening_service_result('text', false, 'timeout', null);
  v_n := ${open('aws_comprehend')};
  perform record_screening_service_result('text', false, 'provider_error', 500);
  log := log || jsonb_build_array(jsonb_build_object('step', 'text', 'ok', true, 'data', jsonb_build_object(
    'after_two', v_n, 'after_three', ${open('aws_comprehend')}, 'pushes', ${pushes(`and data->>'provider' = 'aws_comprehend'`)})));

  -- 4b. still failing a day later: exactly one reminder per 24 h (two failures 25 h on = one; another 1 h on = none)
  update private.screening_outages set last_alert_at = last_alert_at - interval '25 hours' where provider = 'aws_comprehend' and recovered_at is null;
  perform record_screening_service_result('text', false, 'provider_error', 500);
  perform record_screening_service_result('text', false, 'provider_error', 500);
  v_n := jsonb_array_length(${pushes(`and data->>'provider' = 'aws_comprehend' and data->>'phase' like 'reminder%'`)});
  update private.screening_outages set last_alert_at = last_alert_at - interval '1 hour' where provider = 'aws_comprehend' and recovered_at is null;
  perform record_screening_service_result('text', false, 'provider_error', 500);
  log := log || jsonb_build_array(jsonb_build_object('step', 'reminder', 'ok', true, 'data', jsonb_build_object(
    'after_25h', v_n, 'after_another_hour', jsonb_array_length(${pushes(`and data->>'provider' = 'aws_comprehend' and data->>'phase' like 'reminder%'`)}),
    'reminders', (select reminders from private.screening_outages where provider = 'aws_comprehend' and recovered_at is null))));
  perform record_screening_service_result('text', true);

  -- 5. the nightly re-check fails while Anthropic is down: recorded, no incident of its own (one cause, one alert)
  perform record_screening_service_result('business-content', false, 'credit', 400);
  perform record_moderation_job_result('resweep-business-content', false);
  perform record_moderation_job_result('resweep-business-content', false);
  perform record_moderation_job_result('resweep-business-content', false);
  log := log || jsonb_build_array(jsonb_build_object('step', 'job_dedupe', 'ok', true, 'data', jsonb_build_object(
    'job_open', ${open('job:resweep-business-content')},
    'job_failures', (select count(*) from private.screening_service_failures where provider = 'job:resweep-business-content'),
    'job_pushes', ${pushes(`and data->>'provider' = 'job:resweep-business-content'`)})));

  -- 6. Anthropic recovers but the job keeps failing (its own fault): two more = no alert yet... the third opens it once
  perform record_screening_service_result('business-content', true);
  delete from private.screening_service_failures where provider = 'job:resweep-business-content';
  perform record_moderation_job_result('resweep-business-content', false);
  perform record_moderation_job_result('resweep-business-content', false);
  v_n := ${open('job:resweep-business-content')};
  perform record_moderation_job_result('resweep-business-content', false);
  perform record_moderation_job_result('resweep-business-content', false);
  log := log || jsonb_build_array(jsonb_build_object('step', 'job_open', 'ok', true, 'data', jsonb_build_object(
    'after_two', v_n, 'open', ${open('job:resweep-business-content')},
    'pushes', ${pushes(`and data->>'provider' = 'job:resweep-business-content'`)})));

  -- 7. its next success closes it, alerts once
  perform record_moderation_job_result('resweep-business-content', true);
  perform record_moderation_job_result('resweep-business-content', true);
  log := log || jsonb_build_array(jsonb_build_object('step', 'job_recovered', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:resweep-business-content')},
    'pushes', ${pushes(`and data->>'provider' = 'job:resweep-business-content' and data->>'phase' = 'recovered'`)})));

  -- 8. junk job names are ignored
  perform record_moderation_job_result('Robert''); drop table x;--', false);
  log := log || jsonb_build_array(jsonb_build_object('step', 'junk', 'ok', true, 'data',
    (select count(*) from private.screening_service_failures where provider not in
      ('anthropic', 'aws_rekognition', 'aws_comprehend', 'job:resweep-business-content'))));

  -- 9. the pg_cron watchdog, on two never-firing test jobs (hourly + every minute); real jobs are filtered out below
  perform cron.schedule('journey-mod-hourly', '0 0 1 1 *', 'select 1');
  perform cron.schedule('journey-mod-minutely', '0 0 1 1 *', 'select 1');
  select jobid into v_job1 from cron.job where jobname = 'journey-mod-hourly';
  select jobid into v_job2 from cron.job where jobname = 'journey-mod-minutely';
  insert into private.monitored_moderation_jobs (jobname, every) values
    ('journey-mod-hourly', interval '1 hour'), ('journey-mod-minutely', interval '1 minute');

  --   a. no run history yet: nothing
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_new', 'ok', true, 'data',
    ${open('job:journey-mod-hourly')} + ${open('job:journey-mod-minutely')}));

  --   b. the hourly job last ran 4 h ago: missed, opened once; a second check stays silent
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_job1, 9000000900001, 'succeeded', now() - interval '4 hours', now() - interval '4 hours');
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_missed', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:journey-mod-hourly')}, 'kind', (select first_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-mod-hourly'),
    'pushes', ${pushes(`and data->>'provider' = 'job:journey-mod-hourly'`)})));

  --   c. it runs cleanly again: closed, one recovery alert
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values (v_job1, 9000000900002, 'succeeded', now(), now());
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_clean', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:journey-mod-hourly')},
    'recovered', ${pushes(`and data->>'provider' = 'job:journey-mod-hourly' and data->>'phase' = 'recovered'`)})));

  --   d. its latest run failed: an hourly job opens at once (job_failed)
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_job1, 9000000900003, 'failed', now() + interval '1 second', now() + interval '1 second');
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_failed', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:journey-mod-hourly')}, 'kind', (select first_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-mod-hourly'))));

  --   e. a job that runs every minute: one failed run = nothing; two in a row = opened
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_job2, 9000000900011, 'succeeded', now() - interval '20 seconds', now() - interval '20 seconds'),
         (v_job2, 9000000900012, 'failed', now() - interval '10 seconds', now() - interval '10 seconds');
  perform private.check_moderation_jobs();
  v_n := ${open('job:journey-mod-minutely')};
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values (v_job2, 9000000900013, 'failed', now(), now());
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_frequent', 'ok', true, 'data', jsonb_build_object(
    'after_one', v_n, 'after_two', ${open('job:journey-mod-minutely')})));

  --   f. a PAUSED job (20270469; staging M5-7): opens at once as missed even with a clean last run; checks stay silent;
  --      switched back on + a clean run = closed with one recovery alert
  perform cron.schedule('journey-mod-paused', '0 0 1 1 *', 'select 1');
  select jobid into v_job3 from cron.job where jobname = 'journey-mod-paused';
  insert into private.monitored_moderation_jobs (jobname, every) values ('journey-mod-paused', interval '1 minute');
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values (v_job3, 9000000900021, 'succeeded', now(), now());
  perform private.check_moderation_jobs();
  v_n := ${open('job:journey-mod-paused')};
  perform cron.alter_job(v_job3, active := false);
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_paused', 'ok', true, 'data', jsonb_build_object(
    'before', v_n, 'open', ${open('job:journey-mod-paused')},
    'kind', (select first_kind from private.screening_outages where recovered_at is null and provider = 'job:journey-mod-paused'),
    'opened', ${pushes(`and data->>'provider' = 'job:journey-mod-paused' and data->>'phase' = 'open'`)})));
  perform cron.alter_job(v_job3, active := true);
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
  values (v_job3, 9000000900022, 'succeeded', now() + interval '1 second', now() + interval '1 second');
  perform private.check_moderation_jobs();
  log := log || jsonb_build_array(jsonb_build_object('step', 'wd_resumed', 'ok', true, 'data', jsonb_build_object(
    'open', ${open('job:journey-mod-paused')},
    'recovered', ${pushes(`and data->>'provider' = 'job:journey-mod-paused' and data->>'phase' = 'recovered'`)})));

  -- 10. no client can report, run the watchdog or read
  perform set_config('request.jwt.claims', json_build_object('sub', v_p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform record_moderation_job_result('resweep-business-content', false);
    v_refused := 'allowed';
  exception when insufficient_privilege then v_refused := 'refused';
  end;
  reset role;
  log := log || jsonb_build_array(jsonb_build_object('step', 'client', 'ok', true, 'data', jsonb_build_object(
    'authenticated', v_refused,
    'anon_job', has_function_privilege('anon', 'public.record_moderation_job_result(text, boolean)', 'execute'),
    'auth_job', has_function_privilege('authenticated', 'public.record_moderation_job_result(text, boolean)', 'execute'),
    'service_job', has_function_privilege('service_role', 'public.record_moderation_job_result(text, boolean)', 'execute'),
    'auth_watchdog', has_function_privilege('authenticated', 'private.check_moderation_jobs()', 'execute'),
    'auth_read_jobs', has_table_privilege('authenticated', 'private.monitored_moderation_jobs', 'select'),
    'watchdog_scheduled', exists (select 1 from cron.job where jobname = 'check-moderation-jobs' and schedule = '*/15 * * * *'))));`);
    s = stepMap(log);
  }, 120000);

  test('a photo-check (Rekognition) key failure opens its own outage at once, alerting each admin once', () => {
    expect(s.photo_open.data.photo).toBe(1);
    expect(s.photo_open.data.anthropic).toBe(0);
    expect(s.photo_open.data.pushes.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
    for (const p of s.photo_open.data.pushes) {
      expect(p).toMatchObject({ title: 'Photo screening is unavailable', phase: 'open', kind: 'credentials', provider: 'aws_rekognition',
        body: 'The provider refused the API key. New photos stay hidden from others until it works again.' });
      expect(p.keys).toEqual(['kind', 'phase', 'provider', 'type']); // no content, person, photo or key
    }
  });

  test('providers are separate: an Anthropic success never closes a photo outage', () => {
    expect(s.separate.data.anthropic_open_before).toBe(1);   // business + public-text screening = one Anthropic outage
    expect(s.separate.data.anthropic_open_after).toBe(0);
    expect(s.separate.data.photo_still_open).toBe(1);
    const opens = s.separate.data.anthropic_pushes.filter((p) => p.phase === 'open');
    expect(opens.map((p) => p.to).sort()).toEqual(['a1', 'a2']); // two credit reports, one alert each
    expect(opens[0].title).toBe('Content screening is unavailable');
  });

  test('the photo success closes it and alerts once', () => {
    expect(s.photo_recovered.data.photo).toBe(0);
    expect(s.photo_recovered.data.pushes.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
    expect(s.photo_recovered.data.pushes[0].title).toBe('Photo screening is working again');
  });

  test('the in-app text check alerts only on the third transient failure', () => {
    expect(s.text.data.after_two).toBe(0);
    expect(s.text.data.after_three).toBe(1);
    expect(s.text.data.pushes.map((p) => p.title)).toEqual(['The in-app text check is unavailable', 'The in-app text check is unavailable']);
  });

  test('a continuing outage reminds once per 24 h, never more', () => {
    expect(s.reminder.data.after_25h).toBe(2);
    expect(s.reminder.data.after_another_hour).toBe(2);
    expect(s.reminder.data.reminders).toBe(1);
  });

  test('a job failing because its provider is already down raises no second alert', () => {
    expect(s.job_dedupe.data).toEqual({ job_open: 0, job_failures: 3, job_pushes: [] });
  });

  test('a job failing on its own alerts once, on the third failure', () => {
    expect(s.job_open.data.after_two).toBe(0);
    expect(s.job_open.data.open).toBe(1);
    expect(s.job_open.data.pushes.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
    expect(s.job_open.data.pushes[0].title).toBe('The scheduled moderation job "resweep-business-content" is failing');
  });

  test('the job recovers with one alert', () => {
    expect(s.job_recovered.data.open).toBe(0);
    expect(s.job_recovered.data.pushes.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
  });

  test('junk job names record nothing', () => {
    expect(s.junk.data).toBe(0);
  });

  test('watchdog: a just-installed job with no history is never flagged', () => {
    expect(s.wd_new.data).toBe(0);
  });

  test('watchdog: a stalled job opens once; repeated checks stay silent', () => {
    expect(s.wd_missed.data.open).toBe(1);
    expect(s.wd_missed.data.kind).toBe('job_missed');
    expect(s.wd_missed.data.pushes.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
    expect(s.wd_missed.data.pushes[0].body).toBe('It has stopped running on schedule. Work it does (re-checks, retries, chat screening) is waiting.');
  });

  test('watchdog: a clean run closes it with one recovery alert', () => {
    expect(s.wd_clean.data.open).toBe(0);
    expect(s.wd_clean.data.recovered.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
  });

  test('watchdog: a failed run of an hourly job opens at once', () => {
    expect(s.wd_failed.data).toEqual({ open: 1, kind: 'job_failed' });
  });

  test('watchdog: a frequent job needs two failed runs in a row', () => {
    expect(s.wd_frequent.data).toEqual({ after_one: 0, after_two: 1 });
  });

  test('watchdog: a paused job opens at once as missed, once (20270469)', () => {
    expect(s.wd_paused.data.before).toBe(0);
    expect(s.wd_paused.data.open).toBe(1);
    expect(s.wd_paused.data.kind).toBe('job_missed');
    expect(s.wd_paused.data.opened.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
  });

  test('watchdog: switched back on and running cleanly, it closes with one recovery alert', () => {
    expect(s.wd_resumed.data.open).toBe(0);
    expect(s.wd_resumed.data.recovered.map((p) => p.to).sort()).toEqual(['a1', 'a2']);
  });

  test('clients can neither report, run the watchdog nor read; the watchdog is scheduled', () => {
    expect(s.client.data).toEqual({ authenticated: 'refused', anon_job: false, auth_job: false, service_job: true,
      auth_watchdog: false, auth_read_jobs: false, watchdog_scheduled: true });
  });
});
