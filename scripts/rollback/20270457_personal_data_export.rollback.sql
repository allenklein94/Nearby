-- Rollback of 20270457: the export goes back to the edge function's own 15-table read (redeploy export-data from the
-- commit before 20270457 FIRST, or exports fail while the function is missing). Nothing else references these objects.
drop function if exists public.export_personal_data(uuid);
drop function if exists private.personal_data_tables();
drop table if exists private.personal_data_inventory;
