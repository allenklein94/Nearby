-- Rollback of 20270461: the paged export functions go (export-data must be redeployed from 20270457's version first).
drop function if exists public.export_personal_files(uuid);
drop function if exists public.export_personal_data_page(uuid, text, int, int);
drop function if exists public.export_personal_data_manifest(uuid);
drop function if exists private.personal_data_order(text);
drop function if exists private.personal_data_select(text, text[], text[]);
