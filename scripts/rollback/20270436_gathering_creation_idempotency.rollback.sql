-- Rollback of 20270436 (B3). Run as ONE transaction (psql -1). Drops the creation-request id: duplicate protection falls
-- back to the app's own Publish lock. Every gathering row is kept; only the per-row ids are lost.
drop trigger if exists a0_gathering_creation_request on public.gatherings;
drop trigger if exists a0_gathering_creation_request_fixed on public.gatherings;
drop function if exists private._gathering_creation_request_dedupe();
drop function if exists private._gathering_creation_request_fixed();
alter table public.gatherings drop constraint if exists gatherings_host_creation_request_key;
alter table public.gatherings drop column if exists creation_request_id;
