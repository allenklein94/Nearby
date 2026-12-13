-- release-gate: privacy
-- Fix for 20270466 (found 2026-12-13 on staging, the first real reconciliation): requeue_deletion_records ended with an UPDATE
-- of the one-row settings table WITHOUT a WHERE clause. Supabase loads pg-safeupdate for API sessions (authenticator's
-- session_preload_libraries), so the service-role RPC from mirror-deletions was refused ("UPDATE requires a WHERE clause"),
-- the daily reconciliation always failed, last_reconciled_at stayed null and check-deletion-records would alert after 36 h.
-- Sending was unaffected. Local replays don't load safeupdate, so journeys passed. Same body, plus `where singleton`.
create or replace function public.requeue_deletion_records(p_users uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into private.deletion_record_outbox (user_id)
    select u from unnest(p_users) u where exists (select 1 from private.deleted_accounts d where d.user_id = u)
  on conflict (user_id) do update set sent_at = null, attempts = 0, last_error = 'missing from the outside record', last_tried_at = null;
  get diagnostics n = row_count;
  update private.deletion_record_settings set last_reconciled_at = now(), updated_at = now() where singleton;
  return n;
end;
$$;
revoke all on function public.requeue_deletion_records(uuid[]) from public, anon, authenticated;
grant execute on function public.requeue_deletion_records(uuid[]) to service_role;
