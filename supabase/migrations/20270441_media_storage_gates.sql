-- Media storage gates (owner, 2026-11-29: "unscreened media must never be publicly accessible, including through direct
-- storage URLs"). Staged after 20270440; deploy only with its own approval, in number order. Bucket audit:
-- PRODUCT_AUDIT/MEDIA_STORAGE_AUDIT_2026-11-29.md. Production (read-only, 2026-11-29): business-logos 0 files,
-- business-offer-media 1, profile-audio 0, communities with a cover URL 0, so no existing file or row changes visibility
-- except the one offer-media file, which stays readable by its own business and by anyone its offer is visible to.
-- Builds 87 / 88 keep working (section notes below); nothing here needs a new build. 20270442 (needs build 89) then removes
-- the old direct-to-public logo upload.
--
-- 1. business-offer-media was readable by EVERYONE, signed out included ("Anyone can view business offer media", roles
--    public, LIVE on prod): any offer photo, video frame or poster, screened or refused, could be signed or read by path.
--    Now a file is readable only by (a) the business whose folder it is in (its own uploads, previews, creatives library),
--    or (b) someone who can already see a reply or experience that uses that exact file in that business's folder (the
--    reply / experience tables' own row rules decide, read as the caller), or (c) an admin (the content review queue shows
--    held library media). A file nobody published stays private. Signed out: nothing (no signed-out page shows offer media).
--    Server functions (screening, read-offer-creative) use the service role and are unchanged. Builds 87 / 88 sign offer
--    media as the customer who received the reply or as the business: both still pass.
-- 2. profile-audio (voice intros) was readable by any signed-in account whenever the profile's photo was verified, with no
--    screening and no block, hidden or suspension check. No audio screening exists, so, as 20270390 did for gathering
--    covers: a voice intro is readable only by its owner until audio screening exists. Builds 87 / 88 get a refused signed
--    URL for someone else's clip, which they already treat as "no voice intro". Showing clips again = a separate approved
--    migration after audio screening is built.
-- 3. communities.cover_photo_url: a creator could set it to any outside address by a direct API write. No screen shows it
--    and no app writes it. Clients may now only clear it (server writes unchanged), so an unscreened outside image can
--    never be planted for a later screen to show.
-- 4. Business logos (section 4 below): new uploads go to the PRIVATE bucket business-logo-uploads. screen-business-content
--    classifies those exact bytes and, only when they pass (or an admin approves a held logo, publish-business-logo),
--    writes the same bytes, checked by SHA-256, into the public business-logos bucket at the same path. So the public
--    bucket only ever holds approved logos and their public addresses (what builds 87 / 88, the website and
--    get_screened_business_logos use) keep working. The old direct upload into business-logos stays allowed here for builds
--    87 / 88 and is removed by 20270442 once build 89+ is on every business owner's device.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Offer media follows the reply / experience that uses it
-- ---------------------------------------------------------------------------------------------------------------------
drop policy if exists "Anyone can view business offer media" on storage.objects;
drop policy if exists "Business offer media follows its offer" on storage.objects;
create policy "Business offer media follows its offer" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'business-offer-media'
    and (
      coalesce(public.my_managed_partner_id()::text = (storage.foldername(name))[1], false)
      or public.check_is_admin(auth.uid())
      or exists (
        select 1 from public.business_request_offers o
        where (o.media_path = objects.name or o.media_poster_path = objects.name)
          and o.partner_id::text = (storage.foldername(objects.name))[1])
      or exists (
        select 1 from public.business_experiences e
        where e.media_path = objects.name
          and e.partner_id::text = (storage.foldername(objects.name))[1])
    )
  );

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Voice intros: owner only until audio screening exists
-- ---------------------------------------------------------------------------------------------------------------------
drop policy if exists "Users can view own or verified voice intros" on storage.objects;
drop policy if exists "Voice intros visible to their owner until screening exists" on storage.objects;
create policy "Voice intros visible to their owner until screening exists" on storage.objects
  for select to authenticated
  using (bucket_id = 'profile-audio' and (storage.foldername(name))[1] = (auth.uid())::text);

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Community cover addresses: clients may only clear them
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function private._community_cover_url_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if private._is_server_write() then return new; end if;
  if new.cover_photo_url is not null
     and (tg_op = 'INSERT' or new.cover_photo_url is distinct from old.cover_photo_url) then
    raise exception 'Community cover photos aren''t available yet.' using errcode = 'P0001', hint = 'community_cover_unavailable';
  end if;
  return new;
end;
$$;
revoke all on function private._community_cover_url_guard() from public, anon, authenticated;

drop trigger if exists community_cover_url_guard on public.communities;
create trigger community_cover_url_guard
  before insert or update of cover_photo_url on public.communities
  for each row execute function private._community_cover_url_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Logo uploads land in a private bucket; only approved bytes reach the public one
-- ---------------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('business-logo-uploads', 'business-logo-uploads', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Write-once, own business's folder (same rule as the public bucket's upload policy). No UPDATE or DELETE: the screened
-- bytes can't change after classification.
drop policy if exists "Business owners can upload a logo for screening" on storage.objects;
create policy "Business owners can upload a logo for screening" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'business-logo-uploads'
    and coalesce(public.my_managed_partner_id()::text = (storage.foldername(name))[1], false)
  );

-- The business sees its own pending logo; an admin sees one held for review. Nobody else, signed out never.
drop policy if exists "Pending logos visible to their business and admins" on storage.objects;
create policy "Pending logos visible to their business and admins" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'business-logo-uploads'
    and (
      coalesce(public.my_managed_partner_id()::text = (storage.foldername(name))[1], false)
      or public.check_is_admin(auth.uid())
    )
  );

-- Which public logo address a screening result approved, for publish-business-logo (service role only). Returns the path
-- inside the bucket and the SHA-256 the classifier saw (20270414's fingerprint), only for a business_profile screening that
-- classified the logo and is approved: low risk from the classifier, or an admin's approval of a held result.
create or replace function public.approved_logo_for_screening(screening_id_param uuid)
returns table (partner_id uuid, logo_path text, sha256 text)
language sql
stable
security definer
set search_path = public
as $$
  select s.partner_id,
         substr(s.content_snapshot->>'logoUrl',
                strpos(s.content_snapshot->>'logoUrl', '/storage/v1/object/public/business-logos/')
                  + length('/storage/v1/object/public/business-logos/')) as logo_path,
         (select f.sha256 from private.business_media_fingerprints f
           where f.partner_id = s.partner_id and f.kind = 'logo' and f.ref = s.content_snapshot->>'logoUrl'
           order by f.recorded_at desc limit 1)
  from public.business_content_screening_results s
  where s.id = screening_id_param
    and s.target_type = 'business_profile'
    and s.content_snapshot->>'logoScreened' = 'true'
    and strpos(coalesce(s.content_snapshot->>'logoUrl', ''), '/storage/v1/object/public/business-logos/' || s.partner_id::text || '/') > 0
    and s.source = 'submission'
    and ((s.risk_tier = 'low' and s.review_outcome is null) or s.review_outcome = 'approved');
$$;
revoke all on function public.approved_logo_for_screening(uuid) from public, anon, authenticated;
grant execute on function public.approved_logo_for_screening(uuid) to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Every user-media bucket declares the file types and size it takes
-- ---------------------------------------------------------------------------------------------------------------------
-- Four buckets accepted ANY type and size (LIVE on prod), so a client could store e.g. HTML, SVG or a script and hand out a
-- signed link to it. Each now takes only what the app uploads there (checked against every client upload call, builds 87 /
-- 88 / the website, 2026-11-29), so no current build is refused. Applies to new uploads only; existing files are unchanged
-- (prod: chat-media 7 files: jpeg, png, quicktime; profile-photos 17: jpeg + 2 legacy m4a; offer media 1 jpeg).
--   profile-photos        photos (jpeg, png, webp), 10 MB
--   profile-audio         voice intros (m4a), 10 MB
--   chat-media            chat photos (jpeg, png), videos (quicktime), voice notes (m4a), 50 MB (the project's own maximum)
--   business-offer-media  offer photos + videos (the website sends the browser's own type), 50 MB; screening still caps a
--                         video at 25 MB with its own message
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id = 'profile-photos';
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['audio/m4a', 'audio/x-m4a', 'audio/mp4']
 where id = 'profile-audio';
update storage.buckets set file_size_limit = 52428800,
       allowed_mime_types = array['image/jpeg', 'image/png', 'video/quicktime', 'audio/m4a', 'audio/x-m4a', 'audio/mp4']
 where id = 'chat-media';
update storage.buckets set file_size_limit = 52428800,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/quicktime', 'video/mp4', 'video/webm']
 where id = 'business-offer-media';
