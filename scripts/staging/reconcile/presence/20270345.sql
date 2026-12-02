-- Presence check for 20270345 (migration ledger) on staging: raises unless every object the file creates is there as the
-- file creates it. Read-only. Used by reconcile.js --record-applied (the migration itself is never re-run).
do $presence$
declare missing text[] := '{}';
begin
  if to_regclass('private.migration_ledger') is null then missing := array_append(missing, 'table'); end if;
  if (select count(*) from information_schema.columns where table_schema = 'private' and table_name = 'migration_ledger') <> 9 then
    missing := array_append(missing, 'columns'); end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('private.migration_ledger')) <> 9 then
    missing := array_append(missing, 'constraints'); end if;
  if (select prosrc from pg_proc where oid = to_regprocedure('private.migration_ledger_append_only()'))
     is distinct from E'\nbegin\n  raise exception ''private.migration_ledger is append-only (% refused)'', tg_op;\nend;\n' then
    missing := array_append(missing, 'function'); end if;
  if not exists (select 1 from pg_trigger where tgrelid = to_regclass('private.migration_ledger') and tgname = 'migration_ledger_append_only' and not tgisinternal)
    then missing := array_append(missing, 'update_delete_trigger'); end if;
  if not exists (select 1 from pg_trigger where tgrelid = to_regclass('private.migration_ledger') and tgname = 'migration_ledger_no_truncate' and not tgisinternal)
    then missing := array_append(missing, 'truncate_trigger'); end if;
  if has_table_privilege('anon', 'private.migration_ledger', 'select') or has_table_privilege('authenticated', 'private.migration_ledger', 'select')
    then missing := array_append(missing, 'client_grant_present'); end if;
  if not exists (select 1 from private.migration_ledger where version = 'pre-ledger' and record_kind = 'baseline') then missing := array_append(missing, 'baseline_row'); end if;
  if not exists (select 1 from private.migration_ledger where version = '20270344' and record_kind = 'historical'
                 and file_sha256 = '5bb1fa44355219d41b2311f67a8f52283c6df6ec093e5184491b1dabdc9d148f') then missing := array_append(missing, 'row_20270344'); end if;
  if cardinality(missing) > 0 then raise exception 'NOT PRESENT: %', array_to_string(missing, ', '); end if;
end $presence$;
