// Logo lifecycle audit (owner, 2026-11-29; migration 20270446): a client upload into the PUBLIC business-logos bucket (a
// build <= 88, or a direct API call that never asks for screening) is queued for removal the moment it is stored; the
// server's own publish is never queued; the worker acts only on the exact object still there; the sweep catches anything
// the trigger missed. The byte move itself = src/utils/logoStaging.test.js (quarantinePublicLogo).
const { runJourney, stepMap, hasToken, actorDeclares, actorsSql } = require('./journeyHarness');

const d = hasToken ? describe : describe.skip;
const rec = (step, value) => `log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', to_jsonb(${value})));`;
function as(step, sub, stmt) {
  return `
  perform set_config('request.jwt.claims', json_build_object('sub', ${sub}, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin ${stmt}; v_out := to_jsonb('ok'::text);
  exception when others then v_out := jsonb_build_object('error', sqlerrm, 'code', sqlstate);
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  log := log || jsonb_build_array(jsonb_build_object('step', '${step}', 'ok', true, 'data', v_out));`;
}

d('journey: a public logo upload is quarantined whether or not the app screens it (0446)', () => {
  let s;
  beforeAll(async () => {
    s = stepMap(await runJourney(`
      ${actorDeclares(['v_o', 'v_p'])}
      v_fixed boolean; v_trigger boolean; v_out jsonb; v_client uuid; v_server uuid; v_late uuid;`, `
  ${actorsSql({ people: ['v_o'], business: { owner: 'v_o', partner: 'v_p' } })}
  v_fixed := to_regclass('private.logo_quarantine') is not null;
  ${rec('fixed', 'v_fixed')}
  if v_fixed then
    perform set_config('app.logo_quarantine_dispatch_dry_run', 'on', true);
    v_trigger := exists (select 1 from pg_trigger where tgname = 'zz_queue_logo_quarantine');
    ${rec('trigger', 'v_trigger')}
    -- a client upload (has an owner) and the server's own publish (no owner)
    insert into storage.objects (bucket_id, name, owner, owner_id) values ('business-logos', v_p || '/logo-1.png', v_o, v_o::text) returning id into v_client;
    insert into storage.objects (bucket_id, name) values ('business-logos', v_p || '/logo-approved.png') returning id into v_server;
    ${rec('queued_client', `(select status from private.logo_quarantine where object_id = v_client)`)}
    ${rec('queued_server', `(select count(*) from private.logo_quarantine where object_id = v_server)`)}
    ${rec('target', `(select path from public.logo_quarantine_target(v_client))`)}
    ${as('client_target', 'v_o', `perform public.logo_quarantine_target(v_client)`)}
    ${as('client_finish', 'v_o', `perform public.finish_logo_quarantine(v_client, true, null)`)}
    ${as('client_table', 'v_o', `perform 1 from private.logo_quarantine`)}
    -- a storage outage: retried with backoff, still pending
    ${rec('fail', `public.finish_logo_quarantine(v_client, false, 'storage_error')`)}
    ${rec('after_fail', `(select jsonb_build_object('status', status, 'later', next_attempt_at > now()) from private.logo_quarantine where object_id = v_client)`)}
    -- failing moves are never given up silently: 3 within an hour alert the admins once; a later move closes it
    delete from private.screening_outages where provider = 'job:logo-quarantine-moves';
    delete from private.screening_service_failures where provider = 'job:logo-quarantine-moves';
    update private.logo_quarantine set attempts = 40 where object_id = v_client;
    perform public.finish_logo_quarantine(v_client, false, 'storage_error');
    ${rec('after_many', `(select status from private.logo_quarantine where object_id = v_client)`)}
    perform public.finish_logo_quarantine(v_client, false, 'storage_error');
    ${rec('alert_after_two', `(select count(*) from private.screening_outages where provider = 'job:logo-quarantine-moves' and recovered_at is null)`)}
    perform public.finish_logo_quarantine(v_client, false, 'storage_error');
    ${rec('alert_open', `(select count(*) from private.screening_outages where provider = 'job:logo-quarantine-moves' and recovered_at is null)`)}
    insert into storage.objects (bucket_id, name, owner, owner_id) values ('business-logos', v_p || '/logo-3.png', v_o, v_o::text) returning id into v_late;
    perform public.finish_logo_quarantine(v_late, true, null);
    ${rec('alert_closed', `(select count(*) from private.screening_outages where provider = 'job:logo-quarantine-moves' and recovered_at is null)`)}
    delete from storage.objects where id = v_late; v_late := null;
    -- the worker moved it: the object is gone from the public bucket
    delete from storage.objects where id = v_client;
    ${rec('target_gone', `(select count(*) from public.logo_quarantine_target(v_client))`)}
    ${rec('finish_gone', `public.finish_logo_quarantine(v_client, false, 'not_current')`)}
    -- the trigger missed one (e.g. no trigger on hosted): the sweep queues it
    delete from private.logo_quarantine;
    insert into storage.objects (bucket_id, name, owner, owner_id) values ('business-logos', v_p || '/logo-2.png', v_o, v_o::text) returning id into v_late;
    delete from private.logo_quarantine where object_id = v_late;
    ${rec('swept', 'public.sweep_logo_quarantine()')}
    ${rec('queued_late', `(select status from private.logo_quarantine where object_id = v_late)`)}
    ${rec('server_never_swept', `(select count(*) from private.logo_quarantine where object_id = v_server)`)}
    ${rec('monitored', `(select count(*) from private.monitored_moderation_jobs where jobname = 'quarantine-public-logos')`)}
  end if;
    `));
  });

  test('a client upload is queued at once; the server publish never is', () => {
    if (!s.fixed.data) return;
    expect(s.trigger.data).toBe(true);
    expect(s.queued_client.data).toBe('pending');
    expect(s.queued_server.data).toBe(0);
    expect(s.target.data).toMatch(/logo-1\.png$/);
  });
  test('clients can call none of it', () => {
    if (!s.fixed.data) return;
    expect([s.client_target.data.code, s.client_finish.data.code, s.client_table.data.code]).toEqual(['42501', '42501', '42501']);
  });
  test('outage = retried; a moved object = gone, never acted on again', () => {
    if (!s.fixed.data) return;
    expect(s.fail.data).toBe('pending');
    expect(s.after_fail.data).toEqual({ status: 'pending', later: true });
    expect(s.after_many.data).toBe('pending');  // never 'gave_up' while the file is still public
    expect(s.alert_after_two.data).toBe(0);     // one or two failed moves: no alert
    expect(s.alert_open.data).toBe(1);          // the 3rd failed move within the hour alerts
    expect(s.alert_closed.data).toBe(0);        // a successful move closes it
    expect(s.target_gone.data).toBe(0);
    expect(s.finish_gone.data).toBe('gone');
  });
  test('the sweep catches a missed client upload, never the server publish; the job is monitored', () => {
    if (!s.fixed.data) return;
    expect(s.swept.data).toBe(1);
    expect(s.queued_late.data).toBe('pending');
    expect(s.server_never_swept.data).toBe(0);
    expect(s.monitored.data).toBe(1);
  });
});
