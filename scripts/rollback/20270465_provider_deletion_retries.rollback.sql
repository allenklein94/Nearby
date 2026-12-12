-- Rollback of 20270465. List any pending retries first (select * from private.provider_deletion_pending): they are lost and
-- must then be deleted by hand in the RevenueCat dashboard. Redeploy delete-account from 20270464's commit after this.
delete from private.monitored_moderation_jobs where jobname = 'check-provider-deletions';
select cron.unschedule(jobid) from cron.job where jobname = 'check-provider-deletions';
drop function if exists private.check_provider_deletions();
drop function if exists public.provider_deletions_due();
drop function if exists public.note_provider_deletion(uuid, text, boolean, integer);
delete from private.personal_data_inventory where tbl = 'private.provider_deletion_pending';
drop table if exists private.provider_deletion_pending;
