-- The moderation-job watchdog also flags a PAUSED job (found 2026-12-13 by staging test M5-7). Staged after 20270468; own
-- deploy approval, in number order.
--
-- 20270443's private.check_moderation_jobs() read only jobs with cron.job.active = true, so a monitored job that was switched
-- off (left paused after maintenance, or turned off by mistake) was skipped entirely and never alerted, however long it stayed
-- off. Staging proof: screen-gathering-memories paused 13:33-13:46 UTC; the 13:45 watchdog run succeeded and opened nothing.
-- Now: a monitored job that exists in pg_cron but is not active counts as missed at once (kind job_missed, "It has stopped
-- running on schedule."), whatever its run history; it closes, with one recovery alert, once it is active and has run cleanly.
-- Unchanged: a job missing from pg_cron is still ignored (not installed on that database); every other rule of 20270443.
create or replace function private.check_moderation_jobs()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  j record;
  v_last record;
  v_prev_failed boolean;
  v_bad text;
  v_flagged integer := 0;
begin
  for j in
    select m.jobname, m.every, c.jobid, c.active
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname
  loop
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid order by start_time desc offset 1 limit 1;
    v_bad := null;
    if not j.active then
      v_bad := 'job_missed';  -- switched off: never runs again until someone turns it back on (20270469)
    elsif v_last.at is null or v_last.at < now() - j.every * 3 then
      -- never ran yet: only count as missed once the job has existed long enough (no run history = just installed)
      if v_last.at is not null then v_bad := 'job_missed'; end if;
    elsif v_last.status = 'failed' and (j.every >= interval '1 hour' or coalesce(v_prev_failed, false)) then
      v_bad := 'job_failed';
    end if;
    if v_bad is null and v_last.status = 'succeeded' then
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, true, null, null);
    elsif v_bad = 'job_missed' then
      -- a definitive kind: opens at once, then at most one reminder a day
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, false, 'job_missed', null);
      v_flagged := v_flagged + 1;
    elsif v_bad = 'job_failed' then
      -- pg_cron already says the run failed (twice in a row for frequent jobs): open at once, then reminders as usual
      perform private._record_service_result('job:' || j.jobname, 'job:' || j.jobname, false, 'job_failed', null,
        interval '1 hour', true);
      v_flagged := v_flagged + 1;
    end if;
  end loop;
  return v_flagged;
end;
$function$;
revoke all on function private.check_moderation_jobs() from public, anon, authenticated;
