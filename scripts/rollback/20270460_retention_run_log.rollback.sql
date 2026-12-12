-- Rollback of 20270460: purge_event_logs back to 0458's body (no run log), preview + run log dropped.
create or replace function private.purge_event_logs() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_notifications int := 0;
  v_events int := 0;
  v_pending int := 0;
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
  return jsonb_build_object('domain_event_notifications', v_notifications, 'domain_events', v_events, 'push_outbox_pending', v_pending);
end;
$$;
revoke all on function private.purge_event_logs() from public, anon, authenticated;
drop function if exists private.preview_event_log_purge();
drop table if exists private.retention_job_runs;
