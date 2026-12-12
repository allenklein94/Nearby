-- Retention runs are auditable + previewable (owner, 2026-12-12, Round 6: "confirm whether its cleanup job has already run and
-- what, if anything, it deleted"; "provide deletion-count previews before production activation").
-- Found on staging (2026-12-12): 0458's job ran daily from 2026-12-07, but pg_cron keeps only "1 row" as the result, so what a
-- run deleted could not be reconstructed afterwards. Now:
--   * private.retention_job_runs: one row per run with its counts (no client grant; kept 400 days, then purged by the same job);
--   * private.preview_event_log_purge(): the counts a run WOULD delete now, read-only (service role / SQL console only);
--   * private.purge_event_logs() unchanged in what it deletes (periods approved by the owner 2026-12-12 as engineering
--     defaults: events 180 d, notification rows 90 d, never-delivered pending pushes 7 d), now also records its counts.
-- Dependencies re-checked 2026-12-12 (replay at 20270459): domain_events is read at insert time and by the service-role
-- analysis views request_journey / intent_funnel (offer sent / accepted / redeemed times); no trust & safety evidence, legal
-- hold, offer evidence (0416), held-account evidence (0402) or review case reads it (they keep their own copies), so the purge
-- never removes evidence. Notification rows are read by nothing after insert. Pending pushes older than a day can't be delivered.
-- Rollback: scripts/rollback/20270460_retention_run_log.rollback.sql (0458's function body restored; the run log dropped).

create table if not exists private.retention_job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  ran_at timestamptz not null default now(),
  deleted jsonb not null
);
create index if not exists retention_job_runs_ran_at_idx on private.retention_job_runs (ran_at);
revoke all on table private.retention_job_runs from public, anon, authenticated;

create or replace function private.preview_event_log_purge() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'domain_event_notifications', (select count(*) from domain_event_notifications where created_at < now() - interval '90 days'),
    'domain_events', (select count(*) from domain_events where created_at < now() - interval '180 days'),
    'notifications_of_purged_events', (select count(*) from domain_event_notifications n join domain_events e on e.id = n.event_id
                                        where e.created_at < now() - interval '180 days' and n.created_at >= now() - interval '90 days'),
    'push_outbox_pending', (select count(*) from push_outbox where status = 'pending' and created_at < now() - interval '7 days'),
    'retention_job_runs', (select count(*) from private.retention_job_runs where ran_at < now() - interval '400 days'),
    'as_of', now());
$$;
revoke all on function private.preview_event_log_purge() from public, anon, authenticated;

create or replace function private.purge_event_logs() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_notifications int := 0;
  v_events int := 0;
  v_pending int := 0;
  v_runs int := 0;
  v_out jsonb;
  n int;
begin
  loop
    delete from domain_event_notifications where id in (
      select id from domain_event_notifications where created_at < now() - interval '90 days' limit 5000);
    get diagnostics n = row_count; v_notifications := v_notifications + n; exit when n < 5000;
  end loop;
  loop
    delete from domain_events where id in (
      select id from domain_events where created_at < now() - interval '180 days' limit 5000);
    get diagnostics n = row_count; v_events := v_events + n; exit when n < 5000;
  end loop;
  delete from push_outbox where status = 'pending' and created_at < now() - interval '7 days';
  get diagnostics v_pending = row_count;
  delete from private.retention_job_runs where ran_at < now() - interval '400 days';
  get diagnostics v_runs = row_count;
  v_out := jsonb_build_object('domain_event_notifications', v_notifications, 'domain_events', v_events,
                              'push_outbox_pending', v_pending, 'retention_job_runs', v_runs);
  insert into private.retention_job_runs (job, deleted) values ('purge-event-logs', v_out);
  return v_out;
end;
$$;
revoke all on function private.purge_event_logs() from public, anon, authenticated;
