-- Rollback of 20270458: stops the daily purge. Rows already deleted are not restored.
select cron.unschedule(jobid) from cron.job where jobname = 'purge-event-logs';
drop function if exists private.purge_event_logs();
drop index if exists public.domain_events_created_at_idx;
drop index if exists public.domain_event_notifications_created_at_idx;
