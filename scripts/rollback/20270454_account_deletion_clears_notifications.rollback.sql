-- Rollback of 20270454: the trigger and its function go; notifications addressed to a deleted account again stay until the
-- outbox purge, and the event log keeps the actor id. Rows already removed are NOT restored (none were copied).
drop trigger if exists c_account_deleted_clear_notifications on public.profiles;
drop function if exists private._account_deleted_clear_notifications();
