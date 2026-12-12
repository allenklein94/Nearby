-- Rollback of 20270462: the deletion record goes (a restore after this can no longer tell which accounts to delete again).
select cron.unschedule(jobid) from cron.job where jobname = 'purge-deleted-account-records';
drop trigger if exists zz_record_deleted_account on auth.users;
drop function if exists private.purge_deleted_account_records();
drop function if exists private.deletions_since(timestamptz);
drop function if exists private.record_deleted_account();
delete from private.personal_data_inventory where tbl = 'private.deleted_accounts';
drop table if exists private.deleted_accounts;
