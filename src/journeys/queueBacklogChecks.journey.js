// "Did the work really get done" for four jobs that only hand work on (W2, migration 20270476; staged, run with the stack as
// JOURNEY_PRELUDE_FILE until live). Per job: work in normal progress opens nothing; work far past its time opens ONE
// incident worded as waiting work; repeats are silent; cleared = one recovery. The states used are the ones a dead edge
// function really leaves behind (the claim functions run, nobody settles). While the provider a job needs has an open outage
// its backlog opens no second incident. The two deletion-record jobs keep their own existing check.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const JOBS = ['send-alert-emails', 'retry-offer-screening', 'screen-gathering-memories', 'check-push-receipts'];
const list = JOBS.map((j) => `'${j}'`).join(', ');
const counts = `(select jsonb_object_agg(j, private.job_overdue_count(j)) from unnest(array[${list}]) j)`;
const open = `(select coalesce(jsonb_agg(provider order by provider), '[]'::jsonb) from private.screening_outages
   where recovered_at is null and (provider like 'effect:%' or provider like 'check:%'))`;
const mails = (p) => `(select coalesce(jsonb_agg(subject order by id), '[]'::jsonb) from private.alert_email_outbox where body like '%(${p},%')`;
const add = (step, data) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', ${data}));`;

d('journey: queue backlog checks (20270476)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_j bigint; v_i integer; v_req uuid; v_partner uuid; v_sub uuid; v_story uuid; v_g uuid;`, `
  ${actorsSql({ people: ['v_a1'] })}
  update profiles set is_admin = false where is_admin is true;
  update profiles set is_admin = true where id = v_a1;
  delete from private.alert_email_recipients; delete from private.alert_email_outbox;
  delete from private.screening_outages; delete from private.screening_service_failures;
  delete from private.push_receipt_checks; delete from private.memory_photo_screening; delete from business_offer_submissions;
  insert into private.alert_email_recipients (email, note) values ('ops@example.com', 'journey');
  for v_j in select jobid from cron.job where jobname in (${list}, 'check-moderation-jobs') loop
    perform cron.alter_job(v_j, active := true);
    insert into cron.job_run_details (jobid, runid, status, start_time, end_time)
    values (v_j, 9000000940000 + v_j, 'succeeded', now() - interval '30 seconds', now() - interval '30 seconds');
  end loop;
  ${add('wiring', `jsonb_build_object(
    'checked', (select jsonb_agg(jobname order by jobname) from private.monitored_moderation_jobs where effect_check and jobname in (${list})),
    'deletion_pair', (select count(*) from private.monitored_moderation_jobs where effect_check and jobname in ('send-deletion-records', 'reconcile-deletion-records')))`)}

  set local session_replication_role = replica; -- synthetic queue rows: no triggers or foreign keys from here on (rolled back)
  update private.alert_email_settings set function_url = 'https://abcdefghijklmnopqrst.supabase.co/functions/v1/send-push';
  v_req := gen_random_uuid(); v_partner := gen_random_uuid(); v_sub := gen_random_uuid(); v_story := gen_random_uuid();
  insert into business_requests (id, requester_id, raw_text, latitude, longitude, category, party_size, status, expires_at) values (v_req, v_a1, 'journey', 10, -10, 'Coffee', 2, 'open', now() + interval '1 day');
  insert into business_offer_submissions (id, partner_id, request_id, submitted_by, payload, status, next_retry_at, updated_at)
    values (v_sub, v_partner, v_req, v_a1, '{}'::jsonb, 'unavailable', now(), now());
  insert into private.memory_photo_screening (story_id, media_path, status, created_at, next_attempt_at) values (v_story, 'j/x.jpg', 'pending', now(), now());
  insert into private.push_receipt_checks (ticket_id, recipient_id, token_sha256, created_at) values ('j-t', v_a1, repeat('a', 64), now() - interval '23 hours');
  insert into private.alert_email_outbox (email, subject, body, dedupe_key, next_attempt_at) values ('ops@example.com', 'x', 'x', 'j-mail', now());

  -- 1. everything in normal progress (a receipt Expo hasn't answered for 23 hours is still normal)
  perform private.check_moderation_jobs();
  ${add('normal', `jsonb_build_object('counts', ${counts}, 'open', ${open})`)}

  -- 2. a dead edge function: every claim succeeds, nothing ever settles
  for v_i in 1..3 loop
    update business_offer_submissions set updated_at = now() - interval '4 minutes', next_retry_at = now() where id = v_sub;
    perform claim_due_offer_screening_retries(10);
  end loop;
  for v_i in 1..24 loop
    update private.memory_photo_screening set claimed_at = null, next_attempt_at = now() where story_id = v_story;
    perform claim_due_memory_screenings(10);
  end loop;
  update business_offer_submissions set updated_at = now() - interval '11 minutes' where id = v_sub;
  update private.memory_photo_screening set created_at = now() - interval '5 hours', next_attempt_at = now() - interval '1 minute' where story_id = v_story;
  update private.push_receipt_checks set created_at = now() - interval '26 hours';
  update private.alert_email_outbox set next_attempt_at = now() - interval '11 minutes' where dedupe_key = 'j-mail';
  ${add('claims', `jsonb_build_object('offer', (select jsonb_build_object('s', status, 'n', auto_retries) from business_offer_submissions where id = v_sub),
     'memory_tries', (select auto_attempts from private.memory_photo_screening where story_id = v_story))`)}

  -- 3. Rekognition's outage is already open (and alerted): the photo backlog opens nothing of its own
  insert into private.screening_outages (opened_at, first_kind, last_kind, last_failure_at, failure_count, last_alert_at, provider)
  values (now(), 'credentials', 'credentials', now(), 1, now(), 'aws_rekognition');
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  ${add('overdue', `jsonb_build_object('counts', ${counts}, 'open', ${open},
     'offer_mail', ${mails('effect:retry-offer-screening')},
     'offer_body', (select body from private.alert_email_outbox where body like '%(effect:retry-offer-screening,%' limit 1))`)}

  -- 4. Rekognition is back, the photo is still waiting: now it is its own incident
  update private.screening_outages set recovered_at = now() where provider = 'aws_rekognition';
  perform private.check_moderation_jobs();
  ${add('provider_back', `jsonb_build_object('open', ${open})`)}

  -- 5. the work is done: one recovery each
  update business_offer_submissions set status = 'published' where id = v_sub;
  update private.memory_photo_screening set status = 'approved' where story_id = v_story;
  delete from private.push_receipt_checks;
  update private.alert_email_outbox set status = 'sent', next_attempt_at = now() where dedupe_key = 'j-mail';
  perform private.check_moderation_jobs();
  perform private.check_moderation_jobs();
  ${add('cleared', `jsonb_build_object('open', ${open}, 'offer_mail', ${mails('effect:retry-offer-screening')},
     'memory_mail', ${mails('effect:screen-gathering-memories')})`)}

  -- 6. an offer abandoned for more than a day, a closed request, email alerts switched off: never an alert
  update business_offer_submissions set status = 'reviewing', updated_at = now() - interval '25 hours' where id = v_sub;
  v_i := private.job_overdue_count('retry-offer-screening');
  update business_offer_submissions set updated_at = now() - interval '11 minutes' where id = v_sub;
  update business_requests set status = 'cancelled' where id = v_req;
  update private.alert_email_outbox set status = 'queued', next_attempt_at = now() - interval '2 hours' where dedupe_key = 'j-mail';
  update private.alert_email_settings set function_url = null;
  ${add('quiet', `jsonb_build_object('abandoned', v_i, 'closed', private.job_overdue_count('retry-offer-screening'), 'email_off', private.job_overdue_count('send-alert-emails'))`)}
`);
    s = stepMap(log);
  }, 120000);

  const all = (n) => Object.fromEntries(JOBS.map((j) => [j, n]));
  test('the four jobs are checked; the deletion-record pair keeps its own check', () => {
    expect(s.wiring.data).toEqual({ checked: [...JOBS].sort(), deletion_pair: 0 });
  });
  test('work in normal progress opens nothing', () => {
    expect(s.normal.data).toEqual({ counts: all(0), open: [] });
  });
  test('the claims really run out with nothing settled (the state a dead edge function leaves)', () => {
    expect(s.claims.data).toEqual({ offer: { s: 'reviewing', n: 3 }, memory_tries: 24 });
  });
  test('each backlog is seen and opens one incident, worded as waiting work; a provider outage already open adds none', () => {
    expect(s.overdue.data.counts).toMatchObject({ 'retry-offer-screening': 1, 'screen-gathering-memories': 1, 'check-push-receipts': 1 });
    expect(s.overdue.data.counts['send-alert-emails']).toBeGreaterThanOrEqual(1);
    expect(s.overdue.data.open).toEqual(['effect:check-push-receipts', 'effect:retry-offer-screening', 'effect:send-alert-emails']);
    expect(s.overdue.data.offer_mail).toEqual(['[Nearby alert] The scheduled job "Offer screening retries" is failing']);
    expect(s.overdue.data.offer_body).toMatch(/still waiting long after it should be done/);
    expect(s.overdue.data.offer_body).not.toMatch(/remove or expire/);
  });
  test('once the provider is back, a photo still waiting is its own incident', () => {
    expect(s.provider_back.data.open).toContain('effect:screen-gathering-memories');
  });
  test('done = closed with one recovery each', () => {
    expect(s.cleared.data.open).toEqual([]);
    expect(s.cleared.data.offer_mail).toHaveLength(2);
    expect(s.cleared.data.memory_mail).toHaveLength(2);
    expect(s.cleared.data.offer_mail[1]).toMatch(/is working again$/);
  });
  test('an abandoned offer, a closed request or email alerts switched off never alert', () => {
    expect(s.quiet.data).toEqual({ abandoned: 0, closed: 0, email_off: 0 });
  });
});
