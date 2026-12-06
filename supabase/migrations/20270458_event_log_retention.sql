-- Retention for the internal event logs (owner, 2026-12-06, Round 6 R6-4: "establish retention rules and automated
-- cleanup"; identify dependencies first). PROPOSED PERIODS, need the owner's approval before deploy (each number below is
-- one line to change).
-- Dependencies found (replay at 20270457):
--   * domain_events: written by _emit_event; read only at insert time (_dispatch_domain_event, _notify_event_recipient,
--     _on_invitation_sent) and by the service-role analysis view intent_funnel (offer sent / accepted / redeemed times,
--     each with a fallback to the offer row's own column except "offer sent"); account deletion clears actor_id (0454).
--     No client, edge function or app screen reads it. idempotency_key only guards retries seconds apart.
--     Kept: 180 days = the typed-ask raw-text window (20270308's purge), so the funnel stays whole for any ask still kept.
--   * domain_event_notifications (which notification an event caused, per recipient): read by nothing after the insert.
--     Kept: 90 days. Rows of a purged event go with it (ON DELETE CASCADE).
--   * push_outbox: retry_push_outbox already deletes handed-off ('queued') rows after 7 days and 'failed' after 30; a
--     'pending' row older than a day can never be delivered (the hand-off is attempted at insert and retried as 'retry'),
--     and was never purged: now deleted after 7 days like 'queued'. 'retry' unchanged (becomes 'failed' after 1 h).
--     The 7-day window also keeps dedupe keys alive for every "at most once" push that uses them (unchanged).
-- One daily job, batched (never a long lock): private.purge_event_logs(). Nothing a person sees changes.
-- Rollback: scripts/rollback/20270458_event_log_retention.rollback.sql (stops the job; deleted rows are not restored).

create index if not exists domain_events_created_at_idx on public.domain_events (created_at);
create index if not exists domain_event_notifications_created_at_idx on public.domain_event_notifications (created_at);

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

select cron.unschedule(jobid) from cron.job where jobname = 'purge-event-logs';
select cron.schedule('purge-event-logs', '29 4 * * *', 'select private.purge_event_logs();');
