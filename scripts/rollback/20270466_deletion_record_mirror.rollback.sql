-- Rollback of 20270466. The outbox (which deletions were already copied outside) is lost; the outside bucket is untouched and
-- still usable by a restore (reapply-deletions.js --deletions-store). After this, deletions are no longer copied outside:
-- the gap between backups is open again. Remove the mirror-deletions function afterwards (or leave it: nothing calls it).
-- failure counts of the write-ahead step go with it (90-day admin counters, no personal data beyond the id)
delete from private.account_deletion_failures where step = 'outside_record';
alter table private.account_deletion_failures drop constraint if exists account_deletion_failures_step_check;
alter table private.account_deletion_failures add constraint account_deletion_failures_step_check check (step in ('preserve', 'profile', 'auth'));
delete from private.monitored_moderation_jobs where jobname = 'check-deletion-records';
select cron.unschedule(jobid) from cron.job where jobname in ('send-deletion-records', 'reconcile-deletion-records', 'check-deletion-records');
drop function if exists private.check_deletion_records();
drop function if exists private.dispatch_deletion_records(text);
drop function if exists public.requeue_deletion_records(uuid[]);
drop function if exists public.deletion_record_ids();
drop function if exists public.note_deletion_record(uuid, boolean, text);
drop function if exists public.deletion_records_due(integer);
drop trigger if exists queue_deletion_record on private.deleted_accounts;
drop function if exists private.queue_deletion_record();
delete from private.personal_data_inventory where tbl = 'private.deletion_record_outbox';
drop table if exists private.deletion_record_settings;
drop table if exists private.deletion_record_outbox;
