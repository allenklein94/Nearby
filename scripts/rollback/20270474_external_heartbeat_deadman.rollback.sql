-- Rollback of 20270474. Restores 20270470's ops_heartbeat() (records nothing) and the alert worker's cron command; drops the
-- outside-heartbeat record and its incident history. Run as ONE transaction. Safe with the Worker still running: its calls
-- keep working (same answer), only the database stops watching for their absence.
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'send-alert-emails') then
    perform cron.unschedule('send-alert-emails');
    perform cron.schedule('send-alert-emails', '* * * * *',
      'select private.check_watchdog_alive(); select private.dispatch_alert_emails()');
  end if;
end;
$cron$;
drop function if exists private.check_external_heartbeat();
create or replace function public.ops_heartbeat()
returns jsonb
language sql security definer set search_path = '' as $$
  select jsonb_build_object(
    'checked_at', now(),
    'watchdog_last_ok_min', (select round(extract(epoch from now() - max(coalesce(d.end_time, d.start_time))) / 60)
       from cron.job_run_details d join cron.job c on c.jobid = d.jobid
      where c.jobname = 'check-moderation-jobs' and d.status = 'succeeded'),
    'alert_email_worker_last_ok_min', (select round(extract(epoch from now() - max(coalesce(d.end_time, d.start_time))) / 60)
       from cron.job_run_details d join cron.job c on c.jobid = d.jobid
      where c.jobname = 'send-alert-emails' and d.status = 'succeeded'),
    'oldest_due_alert_email_min', (select round(extract(epoch from now() - min(created_at)) / 60)
       from private.alert_email_outbox where status in ('queued', 'sending')),
    'alert_emails_failed_7d', (select count(*) from private.alert_email_outbox
      where status = 'failed' and created_at > now() - interval '7 days'),
    'alert_emails_bounced_7d', (select count(*) from private.alert_email_outbox
      where delivery_event in ('bounced', 'complained') and delivery_event_at > now() - interval '7 days'),
    'open_incidents', (select count(*) from private.screening_outages where recovered_at is null),
    'incidents_nobody_told', (select count(*) from private.screening_outages where recovered_at is null and unnotified_alerts > 0));
$$;
revoke all on function public.ops_heartbeat() from public, anon, authenticated;
grant execute on function public.ops_heartbeat() to service_role;
delete from private.screening_service_failures where provider = 'job:external-heartbeat';
delete from private.screening_outages where provider = 'job:external-heartbeat';
delete from private.monitored_moderation_jobs where jobname = 'external-heartbeat';
drop table if exists private.external_heartbeat;
