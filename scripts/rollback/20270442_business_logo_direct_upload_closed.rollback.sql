-- Rollback of 20270442: the client upload into the public business-logos bucket again (20270348's definition).
-- Reopens the pre-screening public exposure of new logos: roll back only with the owner's approval.
drop policy if exists "Business owners can upload their own logo" on storage.objects;
create policy "Business owners can upload their own logo"
  on storage.objects for insert to authenticated
  with check (((bucket_id = 'business-logos'::text) AND COALESCE(((my_managed_partner_id())::text = (storage.foldername(objects.name))[1]), false)));
