-- Rollback of 20270477: signed-in accounts without a profile can read through the API again, and "under 18" answers are forgotten.
drop policy if exists nearby_adult_profile_read on storage.objects;
create or replace function public.nearby_pre_request()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform private._app_version_gate();
  perform private._business_pre_request();
end;
$$;
revoke all on function public.nearby_pre_request() from public;
grant execute on function public.nearby_pre_request() to anon, authenticated, service_role;
drop trigger if exists aa_profile_age_block_guard on public.profiles;
drop function if exists public._profile_age_block_guard();
drop function if exists public.viewer_has_adult_profile();
drop function if exists public.record_my_age_signal(boolean);
drop function if exists private._adult_profile_gate();
drop function if exists private._sign_up_request(text, text);
drop function if exists private.adult_profile(uuid);
delete from private.personal_data_inventory where tbl = 'private.age_blocks';
drop table if exists private.age_blocks;
notify pgrst, 'reload schema';
