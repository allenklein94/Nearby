-- Account deletion leaves no notifications addressed to the person and no id in the event log (owner, 2026-12-06: deletion
-- completeness audit, staging run of scripts/replay/account-deletion-completeness-api.js). Found: after a full deletion
-- every row and file was gone EXCEPT
--   * push_outbox rows addressed to the deleted account (no foreign key): undelivered or delivered notifications, each with
--     a title and the first characters of a message someone sent them, kept until the 7-day / 30-day purge, and rows in a
--     status that purge never reaches;
--   * domain_event_notifications rows addressed to them (plain id);
--   * domain_events.actor_id = their id (plain id, the event log has no purge).
-- Now, when the profile row goes (every deletion path: delete-account, the scheduled deletion job, an admin), a trigger
-- removes the first two and clears actor_id on the third (the event itself, an object kind + id, stays for counting).
-- Notifications to OTHER people about this person stay as they are (the other person's own delivery log, purged as before;
-- a delivered notification is already on their phone). Nothing else changes; works with every installed build.
-- One-off: rows left by accounts already deleted are cleaned the same way.
-- Rollback drops the trigger; removed rows are gone for good (they were addressed to accounts that no longer exist).

create or replace function private._account_deleted_clear_notifications()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.push_outbox where recipient_id = old.id;
  delete from public.domain_event_notifications where recipient_id = old.id;
  update public.domain_events set actor_id = null where actor_id = old.id;
  return old;
end;
$$;
revoke all on function private._account_deleted_clear_notifications() from public, anon, authenticated;

drop trigger if exists c_account_deleted_clear_notifications on public.profiles;
create trigger c_account_deleted_clear_notifications after delete on public.profiles
  for each row execute function private._account_deleted_clear_notifications();

-- (an account counts as gone only when neither its profile nor its sign-in exists: never someone mid-sign-up)
delete from public.push_outbox o
 where not exists (select 1 from public.profiles p where p.id = o.recipient_id)
   and not exists (select 1 from auth.users u where u.id = o.recipient_id);
delete from public.domain_event_notifications n
 where not exists (select 1 from public.profiles p where p.id = n.recipient_id)
   and not exists (select 1 from auth.users u where u.id = n.recipient_id);
update public.domain_events e set actor_id = null
 where actor_id is not null
   and not exists (select 1 from public.profiles p where p.id = e.actor_id)
   and not exists (select 1 from auth.users u where u.id = e.actor_id);
