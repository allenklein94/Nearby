-- STAGING-ONLY reconciliation (owner approved 2026-11-30). NEVER run on production (production applies 20270353 itself, in order).
-- Why: staging applied the ORIGINAL 20270353 (commit 3c020d844). The release candidate's 20270353 later gained section 4,
-- the Option B presence minimisation (commit 7eb71b607). Staging's ledger row keeps the old file's sha256, so deploy.js can't
-- re-apply it. This file = section 4 of the candidate's 20270353, VERBATIM (checked by scripts/staging/reconcile.test.js);
-- no later migration (0354-0450) defines any of these objects, so applying it after 0432 regresses nothing.
-- Recorded in private.staging_reconciliation (staging-only table, created below, no client grant).
create table if not exists private.staging_reconciliation (
  id text primary key, applied_at timestamptz not null default now(), reason text not null, file_sha256 text not null);
revoke all on private.staging_reconciliation from public, anon, authenticated;

-- 4. Presence minimisation (Option B).
create or replace function private.presence_allowed(p uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select p is not null and public.person_discoverable(p) and exists (
    select 1 from profiles r where r.id = p
      and (is_dating_discoverable(r.onboarding_motivations) or coalesce(r.open_to_friend_discovery, false))
  );
$function$;
revoke all on function private.presence_allowed(uuid) from public, anon, authenticated;

create or replace function private.presence_pool_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not private.presence_allowed(new.user_id) then
    return null;
  end if;
  return new;
end;
$function$;
revoke all on function private.presence_pool_guard() from public, anon, authenticated;
drop trigger if exists aa_presence_pool_guard on public.presence_reports;
create trigger aa_presence_pool_guard before insert or update on public.presence_reports
  for each row execute function private.presence_pool_guard();

create or replace function public.purge_stale_presence_reports()
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  delete from presence_reports where reported_at < now() - interval '1 hour' or not private.presence_allowed(user_id);
$function$;
revoke execute on function public.purge_stale_presence_reports() from public, anon, authenticated;

select public.purge_stale_presence_reports();
