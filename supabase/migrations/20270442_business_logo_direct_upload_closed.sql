-- Close the old direct upload into the public business-logos bucket (owner, 2026-11-29; second half of 20270441 section 4).
-- release-gate: needs-build 89
-- Staged after 20270441; own deploy approval. Deploy only once a build carrying the private-bucket logo upload (89+) is the
-- only build on every business owner's device AND the business website has been re-exported and published from that source.
--
-- Before: a business owner's client could write any image straight into the PUBLIC bucket, where it was reachable by its
-- address before or without screening (a refused logo stayed reachable). 20270441 moved new uploads to the private
-- business-logo-uploads bucket and made the screening function publish only approved bytes into business-logos.
-- Now: no client can write to business-logos at all; only the service role (screen-business-content, publish-business-logo)
-- does. Reads are unchanged (public bucket), so every approved logo already shown keeps its address.
-- Builds 87 / 88 after this: changing a logo fails with the upload error they already show ("try again"); every existing
-- logo still shows. Nothing else changes.
-- Pre-deploy check (scripts/live-verify/business-logo-orphans.sql): every file in business-logos must be an approved logo.
-- Production held 0 files on 2026-11-29.

drop policy if exists "Business owners can upload their own logo" on storage.objects;
