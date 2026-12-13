// Infrastructure alerts by email (migration 20270468; staged, run with the stack as JOURNEY_PRELUDE_FILE until live).
// Proves: an incident alert is ALSO emailed to every enabled recipient (never only as a fallback), deduped per incident + phase
// + address (repeats silent, one reminder per 24 h, one recovery), disabled addresses get nothing; recipients have no admin
// rights; with no admin and no recipient the incident records that nobody was told; delivery claims each due row once, backs
// off 1 / 5 min, marks sent, gives up after 24 h; dispatch is off until a function URL is set and only accepts a Supabase
// send-push URL; clients can neither read, claim nor record; the job is scheduled.
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;

const emails = (filter) => `(select coalesce(jsonb_agg(jsonb_build_object('to', email, 'subject', subject, 'body', body, 'status', status)
    order by id), '[]'::jsonb) from private.alert_email_outbox where true ${filter})`;

d('journey: infrastructure alert email channel (20270468)', () => {
  let s;
  beforeAll(async () => {
    const log = await runJourney(`${actorDeclares(['v_a1'])} v_n integer; v_id bigint; v_r record; v_refused text;`, `
  ${actorsSql({ people: ['v_a1'] })}
  update profiles set is_admin = false where is_admin is true;
  delete from private.alert_email_recipients;
  delete from private.alert_email_outbox;
  delete from private.screening_outages;
  delete from private.screening_service_failures;

  -- 1. nobody to tell: no admin, no recipient -> the incident records it
  perform record_screening_service_result('photo', false, 'credentials', 403);
  log := log || jsonb_build_array(jsonb_build_object('step', 'nobody', 'ok', true, 'data', jsonb_build_object(
    'unnotified', (select unnotified_alerts from private.screening_outages where provider = 'aws_rekognition' and recovered_at is null),
    'emails', ${emails('')})));
  perform record_screening_service_result('photo', true);
  delete from private.screening_outages; delete from private.screening_service_failures;

  -- 2. one admin + two addresses (one disabled): open = push to the admin AND one email to the enabled address
  update profiles set is_admin = true where id = v_a1;
  insert into private.alert_email_recipients (email, enabled, note) values ('ops@example.com', true, 'journey'), ('off@example.com', false, 'journey');
  perform record_screening_service_result('photo', false, 'credentials', 403);
  perform record_screening_service_result('photo', false, 'credentials', 403);   -- repeat: silent
  log := log || jsonb_build_array(jsonb_build_object('step', 'open', 'ok', true, 'data', jsonb_build_object(
    'pushes', (select count(*) from push_outbox where data->>'type' = 'admin_screening_outage' and recipient_id = v_a1),
    'emails', ${emails('')},
    'unnotified', (select unnotified_alerts from private.screening_outages where provider = 'aws_rekognition' and recovered_at is null),
    'recipient_is_admin', exists (select 1 from profiles p join auth.users u on u.id = p.id where u.email = 'ops@example.com'))));

  -- 3. a day later still failing: one reminder email; then recovery: one recovery email
  update private.screening_outages set last_alert_at = last_alert_at - interval '25 hours' where provider = 'aws_rekognition' and recovered_at is null;
  perform record_screening_service_result('photo', false, 'credentials', 403);
  perform record_screening_service_result('photo', true);
  perform record_screening_service_result('photo', true);
  log := log || jsonb_build_array(jsonb_build_object('step', 'later', 'ok', true, 'data', jsonb_build_object('emails', ${emails('')})));

  -- 4. delivery: claim each due row once; back off; failure keeps it; success marks sent; 24 h old failure gives up
  select count(*) into v_n from public.claim_alert_emails(20);
  log := log || jsonb_build_array(jsonb_build_object('step', 'claim', 'ok', true, 'data', jsonb_build_object(
    'claimed', v_n, 'claimed_again', (select count(*) from public.claim_alert_emails(20)),
    'attempts', (select jsonb_agg(attempts order by id) from private.alert_email_outbox),
    'first_wait_s', (select round(extract(epoch from next_attempt_at - now())) from private.alert_email_outbox order by id limit 1))));
  select id into v_id from private.alert_email_outbox order by id limit 1;
  perform public.note_alert_email(v_id, false, 'provider_error_503');
  update private.alert_email_outbox set next_attempt_at = now() - interval '1 second' where id = v_id;
  perform public.claim_alert_emails(1);
  log := log || jsonb_build_array(jsonb_build_object('step', 'retry', 'ok', true, 'data', (select jsonb_build_object(
    'status', status, 'attempts', attempts, 'last_error', last_error, 'wait_s', round(extract(epoch from next_attempt_at - now())))
    from private.alert_email_outbox where id = v_id)));
  perform public.note_alert_email(v_id, true);
  update private.alert_email_outbox set created_at = now() - interval '25 hours' where id <> v_id;
  for v_r in select id from private.alert_email_outbox where id <> v_id loop perform public.note_alert_email(v_r.id, false, 'email_not_configured'); end loop;
  log := log || jsonb_build_array(jsonb_build_object('step', 'settled', 'ok', true, 'data', jsonb_build_object(
    'statuses', (select jsonb_agg(status order by id) from private.alert_email_outbox),
    'sent_at_set', (select sent_at is not null from private.alert_email_outbox where id = v_id))));

  -- 5. dispatch: off without a URL; only a Supabase send-push URL accepted; dry run reports work when rows are due
  insert into private.alert_email_outbox (email, subject, body, dedupe_key) values ('ops@example.com', 's', 'b', 'journey:due');
  set local app.alert_email_dispatch_dry_run = 'on';
  update private.alert_email_settings set function_url = null where only_row;
  v_n := private.dispatch_alert_emails();
  begin
    update private.alert_email_settings set function_url = 'https://evil.example.com/functions/v1/send-push' where only_row;
    v_refused := 'accepted';
  exception when check_violation then v_refused := 'refused';
  end;
  update private.alert_email_settings set function_url = 'https://hxsioiiulubavhogzipo.supabase.co/functions/v1/send-push' where only_row;
  log := log || jsonb_build_array(jsonb_build_object('step', 'dispatch', 'ok', true, 'data', jsonb_build_object(
    'off', v_n, 'bad_url', v_refused, 'on', private.dispatch_alert_emails())));

  -- 6. clients: nothing
  log := log || jsonb_build_array(jsonb_build_object('step', 'client', 'ok', true, 'data', jsonb_build_object(
    'auth_read', has_table_privilege('authenticated', 'private.alert_email_outbox', 'select'),
    'auth_recipients', has_table_privilege('authenticated', 'private.alert_email_recipients', 'select'),
    'auth_claim', has_function_privilege('authenticated', 'public.claim_alert_emails(integer)', 'execute'),
    'anon_note', (select bool_or(has_function_privilege('anon', p.oid, 'execute')) from pg_proc p where p.proname = 'note_alert_email'),  -- 3 args (0468) or 4 (0470)
    'service_claim', has_function_privilege('service_role', 'public.claim_alert_emails(integer)', 'execute'),
    'scheduled', exists (select 1 from cron.job where jobname = 'send-alert-emails'))));
`);
    s = stepMap(log);
  });

  test('with no admin and no recipient, the incident records that nobody was told', () => {
    expect(s.nobody.data).toEqual({ unnotified: 1, emails: [] });
  });

  test('an incident is pushed to the admin AND emailed to each enabled address, once', () => {
    expect(s.open.data.pushes).toBe(1);
    expect(s.open.data.emails).toHaveLength(1);
    expect(s.open.data.emails[0]).toMatchObject({ to: 'ops@example.com', subject: '[Nearby alert] Photo screening is unavailable', status: 'queued' });
    expect(s.open.data.emails[0].body).toMatch(/^The provider refused the API key\. New photos stay hidden/);
    expect(s.open.data.unnotified).toBe(0);
    expect(s.open.data.recipient_is_admin).toBe(false);
  });

  test('one reminder per day and one recovery email, nothing to the disabled address', () => {
    const subjects = s.later.data.emails.map((e) => e.subject);
    expect(subjects).toEqual(['[Nearby alert] Photo screening is unavailable', '[Nearby alert] Photo screening is still unavailable',
      '[Nearby alert] Photo screening is working again']);
    expect(s.later.data.emails.every((e) => e.to === 'ops@example.com')).toBe(true);
  });

  test('each due row is claimed once and waits 1 minute before a retry', () => {
    expect(s.claim.data.claimed).toBe(3);
    expect(s.claim.data.claimed_again).toBe(0);
    expect(s.claim.data.attempts).toEqual([1, 1, 1]);
    expect(s.claim.data.first_wait_s).toBe(60);
  });

  test('a failed send is retried with a longer wait, keeping the error', () => {
    expect(s.retry.data).toEqual({ status: 'sending', attempts: 2, last_error: 'provider_error_503', wait_s: 300 });
  });

  test('success marks sent; a failure older than 24 h gives up (kept as history)', () => {
    expect(s.settled.data).toEqual({ statuses: ['sent', 'failed', 'failed'], sent_at_set: true });
  });

  test('dispatch is off without a URL, refuses a non-Supabase URL, runs when on', () => {
    expect(s.dispatch.data).toEqual({ off: 0, bad_url: 'refused', on: 1 });
  });

  test('clients can neither read, claim nor record; the job is scheduled', () => {
    expect(s.client.data).toEqual({ auth_read: false, auth_recipients: false, auth_claim: false, anon_note: false,
      service_claim: true, scheduled: true });
  });
});
