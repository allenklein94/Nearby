-- Rollback of 20270446 (logo quarantine). REOPENS the gap: a build <= 88 public logo upload the app never screens stays
-- public again. Nothing is moved back: files already quarantined stay in the private upload bucket.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'quarantine-public-logos') then perform cron.unschedule('quarantine-public-logos'); end if;
exception when undefined_table or invalid_schema_name then null;
end $$;
delete from private.monitored_moderation_jobs where jobname = 'quarantine-public-logos';
drop trigger if exists zz_queue_logo_quarantine on storage.objects;
drop function if exists public.sweep_logo_quarantine();
drop function if exists public.finish_logo_quarantine(uuid, boolean, text);
drop function if exists public.logo_quarantine_target(uuid);
drop function if exists private._queue_logo_quarantine();
drop function if exists private.kick_logo_quarantine(uuid);
drop table if exists private.logo_quarantine_settings;
drop table if exists private.logo_quarantine;
