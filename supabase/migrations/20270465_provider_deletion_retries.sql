-- Account deletion at outside services, never reported as done when it isn't (owner, 2026-12-12, Round 6).
-- delete-account removes the person's customer record at RevenueCat (in-app subscriptions; its customer id = the Nearby
-- account id). FOUND: a failure there was only logged and the person was told their deletion succeeded, with no retry.
-- Now a failure is recorded here (account id + provider + HTTP status, nothing else), retried by the hourly deletion job
-- (the same delete-account call that runs scheduled deletions, 20270375), removed only when the provider confirms
-- (RevenueCat: a 200 means queued, a later 404 confirms the customer is gone; a 200 stays here with last_status 200), and an admin alert opens through 20270443's job monitor if one is still failing after 48 hours. The app is
-- told 'pending' and says so. Deleting the RevenueCat customer can't cancel an App Store / Google Play subscription (only the
-- person can, in the store); the app tells the person to cancel there before deleting.
-- Rollback: scripts/rollback/20270465_provider_deletion_retries.rollback.sql (pending retries are lost: list them first).

create table if not exists private.provider_deletion_pending (
  user_id uuid not null,
  provider text not null check (provider in ('revenuecat')),
  attempts integer not null default 1,
  last_status integer,
  first_failed_at timestamptz not null default now(),
  last_tried_at timestamptz not null default now(),
  primary key (user_id, provider)
);
revoke all on private.provider_deletion_pending from public, anon, authenticated;
comment on table private.provider_deletion_pending is
  'Deleted accounts whose record at an outside service is not yet confirmed deleted (id + provider + status only). 20270465.';

create or replace function public.note_provider_deletion(p_user uuid, p_provider text, p_ok boolean, p_status integer)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_ok then
    delete from private.provider_deletion_pending where user_id = p_user and provider = p_provider;
  else
    insert into private.provider_deletion_pending (user_id, provider, last_status)
    values (p_user, p_provider, p_status)
    on conflict (user_id, provider) do update
      set attempts = private.provider_deletion_pending.attempts + 1, last_status = excluded.last_status, last_tried_at = now();
  end if;
end;
$$;

create or replace function public.provider_deletions_due()
returns table (user_id uuid, provider text) language sql stable security definer set search_path to '' as $$
  select p.user_id, p.provider from private.provider_deletion_pending p
   where p.last_tried_at < now() - interval '50 minutes'
   order by p.last_tried_at limit 50;
$$;
revoke all on function public.note_provider_deletion(uuid, text, boolean, integer), public.provider_deletions_due()
  from public, anon, authenticated;
grant execute on function public.note_provider_deletion(uuid, text, boolean, integer), public.provider_deletions_due()
  to service_role;

-- a failure older than 48 hours fails this job; 20270443's monitor turns a failed run into one admin alert
create or replace function private.check_provider_deletions() returns void
language plpgsql security definer set search_path to '' as $$
declare n integer;
begin
  select count(*) into n from private.provider_deletion_pending where first_failed_at < now() - interval '48 hours';
  if n > 0 then
    raise exception '% account deletion(s) at an outside service still failing after 48 hours', n;
  end if;
end;
$$;
revoke all on function private.check_provider_deletions() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'check-provider-deletions';
select cron.schedule('check-provider-deletions', '17 * * * *', 'select private.check_provider_deletions();');
insert into private.monitored_moderation_jobs (jobname, every) values ('check-provider-deletions', interval '1 hour')
  on conflict (jobname) do nothing;

insert into private.personal_data_inventory (tbl, decision, reason) values ('private.provider_deletion_pending', 'exclude', 'auth_internal')
  on conflict (tbl) do nothing;
