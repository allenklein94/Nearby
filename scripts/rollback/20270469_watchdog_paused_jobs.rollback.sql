-- Rollback of 20270469: restores 20270443's check_moderation_jobs verbatim (paused jobs ignored again).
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
    select m.jobname, m.every, c.jobid
    from private.monitored_moderation_jobs m
    join cron.job c on c.jobname = m.jobname and c.active
  loop
    select status, coalesce(end_time, start_time) as at into v_last
      from cron.job_run_details where jobid = j.jobid order by start_time desc limit 1;
    select status = 'failed' into v_prev_failed
      from cron.job_run_details where jobid = j.jobid order by start_time desc offset 1 limit 1;
    v_bad := null;
    if v_last.at is null or v_last.at < now() - j.every * 3 then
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
