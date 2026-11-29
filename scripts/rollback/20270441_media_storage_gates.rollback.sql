-- Rollback of 20270441 (media storage gates). REOPENS the exposures it closed (offer media readable signed out, voice intros
-- readable by any signed-in account, community cover URLs client-writable): roll back only with the owner's approval.
-- Refuses while the private business-logo-uploads bucket holds any file (pending or held logos would be stranded) unless
-- nearby.logo_uploads_rollback_approved = 'true' is set in this transaction after the files are exported.
do $$
begin
  if exists (select 1 from storage.objects where bucket_id = 'business-logo-uploads')
     and coalesce(current_setting('nearby.logo_uploads_rollback_approved', true), '') <> 'true' then
    raise exception 'business-logo-uploads still holds files: export them and set nearby.logo_uploads_rollback_approved first'
      using hint = 'logo_uploads_present';
  end if;
end $$;

update storage.buckets set file_size_limit = null, allowed_mime_types = null
 where id in ('profile-photos', 'profile-audio', 'chat-media', 'business-offer-media');

drop function if exists public.approved_logo_for_screening(uuid);
drop policy if exists "Pending logos visible to their business and admins" on storage.objects;
drop policy if exists "Business owners can upload a logo for screening" on storage.objects;
-- the bucket row stays when it still has (approved-to-strand) files; an empty one is removed
delete from storage.buckets b where b.id = 'business-logo-uploads'
  and not exists (select 1 from storage.objects o where o.bucket_id = b.id);

drop trigger if exists community_cover_url_guard on public.communities;
drop function if exists private._community_cover_url_guard();

drop policy if exists "Voice intros visible to their owner until screening exists" on storage.objects;
drop policy if exists "Users can view own or verified voice intros" on storage.objects;
create policy "Users can view own or verified voice intros"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'profile-audio'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.profiles p
        where p.id::text = (storage.foldername(objects.name))[1]
        and p.photo_verified = true
      )
    )
  );

drop policy if exists "Business offer media follows its offer" on storage.objects;
drop policy if exists "Anyone can view business offer media" on storage.objects;
create policy "Anyone can view business offer media"
  on storage.objects for select
  to public
  using (bucket_id = 'business-offer-media');
