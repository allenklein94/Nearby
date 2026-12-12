-- Personal data export works for large accounts + includes the person's own files (owner, 2026-12-12, Round 6: "verify
-- that the export handles large accounts, pagination, media attachments, shared records, access control, expired download
-- links and partial failures").
-- Found (local replay, scripts/replay/export-scale-local.js): 20270457 builds the whole export in ONE statement. A heavy
-- account (25k sent messages + 20k activity rows) took 9 s / 25 MB, 75k + 50k took 34 s / 72 MB; the API role runs every
-- call under an 8 s statement_timeout, so such an account could NEVER export (always "Could not build your data export").
-- Now the export is read in pages, each its own short call:
--   * public.export_personal_data_manifest(p_user): the section list (= the inventory's exported keys), format 3, the
--     "not included" notes, the page size;
--   * public.export_personal_data_page(p_user, p_key, p_offset, p_limit <= 5000): one section's rows in primary-key order,
--     plus `more`. Same rows and columns as 20270457 (one shared projection rule, private.personal_data_select);
--   * public.export_personal_files(p_user): the person's own uploaded files (storage.objects owner = the person), bucket +
--     path + size + time; the edge function adds a signed link to each (7 days). ID-document images are listed without a
--     link (they are deleted after review, 20270400; a copy in an export file that gets shared is the higher risk).
--   * public.export_personal_data(p_user) (20270457) stays for builds/scripts that call it; same projection rule.
-- The edge function (export-data) assembles the pages; any failed page = no export (never a partial one). Pages are read in
-- separate short transactions, so a change made while an export is being built may or may not be included (stated in the
-- export's notes). service_role only, as before.
-- Rollback: scripts/rollback/20270461_personal_data_export_paged.rollback.sql.

create or replace function private.personal_data_select(p_tbl text, p_only text[], p_omit text[]) returns text
language sql stable set search_path = pg_catalog as $$
  select case when p_only is not null
    then format('(select coalesce(jsonb_object_agg(e.key, e.value), ''{}''::jsonb) from jsonb_each(to_jsonb(t)) e where e.key = any(%L::text[]))', p_only)
    else format('(to_jsonb(t) - %L::text[])', p_omit) end;
$$;
revoke all on function private.personal_data_select(text, text[], text[]) from public, anon, authenticated;

-- primary-key order for stable pages (ctid only for a table without one)
create or replace function private.personal_data_order(p_tbl text) returns text
language sql stable security definer set search_path = pg_catalog as $$
  select coalesce((select string_agg(format('t.%I', a.attname), ', ' order by k.ord)
                     from pg_index x cross join unnest(x.indkey) with ordinality k(att, ord)
                     join pg_attribute a on a.attrelid = x.indrelid and a.attnum = k.att
                    where x.indrelid = p_tbl::regclass and x.indisprimary), 't.ctid');
$$;
revoke all on function private.personal_data_order(text) from public, anon, authenticated;

create or replace function public.export_personal_data_manifest(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'No such account' using errcode = 'P0001', hint = 'export_no_account';
  end if;
  return jsonb_build_object(
    'exported_at', now(), 'format', 'nearby-personal-data-export-3', 'page_size', 2000,
    'sections', (select jsonb_agg(export_key order by export_key) from private.personal_data_inventory where decision = 'export'),
    'not_included', jsonb_build_object(
      'sign_in_records', 'Sign-in sessions, tokens and multi-factor records (your email, phone and sign-in times are in "account").',
      'safety_records', 'Records kept to investigate abuse and keep accounts secure (reports about you, review cases, limits reached).',
      'other_people', 'Records that would reveal another person who has not chosen to be visible to you (for example crossings, a business''s own notes).',
      'business_records', 'Data that belongs to a business you manage (ask for that business''s data separately).',
      'id_documents', 'ID document images are listed without a download link. They are deleted after review.',
      'consistency', 'The export is read in parts over a few seconds; something you changed while it was being built may or may not be included.'));
end;
$$;
revoke all on function public.export_personal_data_manifest(uuid) from public, anon, authenticated;
grant execute on function public.export_personal_data_manifest(uuid) to service_role;

create or replace function public.export_personal_data_page(p_user uuid, p_key text, p_offset int, p_limit int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r private.personal_data_inventory;
  v jsonb;
  v_limit int := least(greatest(coalesce(p_limit, 2000), 1), 5000);
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'No such account' using errcode = 'P0001', hint = 'export_no_account';
  end if;
  select * into r from private.personal_data_inventory where decision = 'export' and export_key = p_key;
  if not found then raise exception 'Unknown export section' using errcode = '22023', hint = 'export_unknown_section'; end if;
  execute format('select coalesce(jsonb_agg(x.j order by x.n), ''[]''::jsonb) from (select %s as j, row_number() over () as n from (select * from %s t where %s order by %s offset %s limit %s) t) x',
                 private.personal_data_select(r.tbl, r.only_cols, r.omit_cols), r.tbl, r.where_sql,
                 private.personal_data_order(r.tbl), greatest(coalesce(p_offset, 0), 0), v_limit + 1)
    into v using p_user;
  return jsonb_build_object(
    'rows', case when jsonb_array_length(v) > v_limit then v - v_limit else v end,
    'more', jsonb_array_length(v) > v_limit);
end;
$$;
revoke all on function public.export_personal_data_page(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.export_personal_data_page(uuid, text, int, int) to service_role;

create or replace function public.export_personal_files(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'No such account' using errcode = 'P0001', hint = 'export_no_account';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'bucket', o.bucket_id, 'path', o.name, 'bytes', (o.metadata ->> 'size')::bigint, 'created_at', o.created_at,
      'link', o.bucket_id <> 'id-verification') order by o.bucket_id, o.name)
    from storage.objects o where o.owner_id = p_user::text or o.owner = p_user), '[]'::jsonb);
end;
$$;
revoke all on function public.export_personal_files(uuid) from public, anon, authenticated;
grant execute on function public.export_personal_files(uuid) to service_role;
