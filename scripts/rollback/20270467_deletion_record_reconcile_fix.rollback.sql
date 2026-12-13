-- Rollback of 20270467: restores 20270466's body (whose settings UPDATE has no WHERE, so reconciliation fails again under
-- pg-safeupdate). Nothing else changes.
create or replace function public.requeue_deletion_records(p_users uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into private.deletion_record_outbox (user_id)
    select u from unnest(p_users) u where exists (select 1 from private.deleted_accounts d where d.user_id = u)
  on conflict (user_id) do update set sent_at = null, attempts = 0, last_error = 'missing from the outside record', last_tried_at = null;
  get diagnostics n = row_count;
  update private.deletion_record_settings set last_reconciled_at = now(), updated_at = now();
  return n;
end;
$$;
revoke all on function public.requeue_deletion_records(uuid[]) from public, anon, authenticated;
grant execute on function public.requeue_deletion_records(uuid[]) to service_role;
