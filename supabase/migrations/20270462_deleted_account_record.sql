-- release-gate: privacy
-- Deletions survive a backup restore (owner, 2026-12-12, Round 6 R6-7: "backup retention, encryption, access and restoration
-- safeguards"; R6-5 deletion re-audit).
-- Found (code reading, 20270375 + delete-account): a SCHEDULED deletion keeps private.account_deletion_requests (user id, 12
-- months), but an IMMEDIATE deletion (the usual case) leaves no trace of which account was deleted. Restoring a backup taken
-- before such a deletion would bring the account back with nothing to say it must be deleted again.
-- Now: private.deleted_accounts = ONE row per deleted sign-in account: its id and when (nothing else: no name, phone, email),
-- written by a trigger on auth.users DELETE, so every path counts (the app's delete, the scheduled purge, an admin). Kept 13
-- months (= the longest backup kept, 12 months at most, + 1 month margin; owner to confirm with the backup schedule), purged
-- daily. private.deletions_since(p_restored_backup_at) lists the ids to delete again after a restore
-- (scripts/backup/reapply-deletions.js: dry run lists, apply calls the normal deletion). No client access.
-- Rollback: scripts/rollback/20270462_deleted_account_record.rollback.sql (the record is lost).

create table if not exists private.deleted_accounts (
  user_id uuid primary key,             -- no foreign key: the account is gone
  deleted_at timestamptz not null default now()
);
create index if not exists deleted_accounts_deleted_at_idx on private.deleted_accounts (deleted_at);
revoke all on private.deleted_accounts from public, anon, authenticated;
comment on table private.deleted_accounts is 'Ids of deleted sign-in accounts + time, only so a backup restore can delete them again. 13 months. 20270462.';

create or replace function private.record_deleted_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into private.deleted_accounts (user_id, deleted_at) values (old.id, now())
    on conflict (user_id) do update set deleted_at = excluded.deleted_at;
  return old;
end;
$$;
revoke all on function private.record_deleted_account() from public, anon, authenticated;
drop trigger if exists zz_record_deleted_account on auth.users;
create trigger zz_record_deleted_account after delete on auth.users
  for each row execute function private.record_deleted_account();

create or replace function private.deletions_since(p_restored_backup_at timestamptz) returns setof uuid
language sql stable security definer set search_path = public as $$
  select d.user_id from private.deleted_accounts d
   where d.deleted_at >= p_restored_backup_at
     and exists (select 1 from auth.users u where u.id = d.user_id)   -- back after the restore
   order by d.deleted_at;
$$;
revoke all on function private.deletions_since(timestamptz) from public, anon, authenticated;

create or replace function private.purge_deleted_account_records() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from private.deleted_accounts where deleted_at < now() - interval '13 months';
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function private.purge_deleted_account_records() from public, anon, authenticated;
select cron.unschedule(jobid) from cron.job where jobname = 'purge-deleted-account-records';
select cron.schedule('purge-deleted-account-records', '41 4 * * *', 'select private.purge_deleted_account_records();');

-- the personal data export's inventory: a deleted account can't ask for an export; the row holds only the id
insert into private.personal_data_inventory (tbl, decision, reason) values ('private.deleted_accounts', 'exclude', 'auth_internal')
  on conflict (tbl) do nothing;
