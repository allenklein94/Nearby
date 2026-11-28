-- B3 (owner, 2026-11-28; MANDATORY PRE-LAUNCH RELIABILITY FIX): one Publish = at most one gathering, also across retries.
-- Production has same-title, same-minute pairs from August test builds: two taps (or a retry after a dropped connection)
-- each inserted a row. The app now takes a synchronous lock before any async check and sends a creation-request id it
-- generated for this draft (kept with the draft, so a retry after a restart sends the same id). The database makes the id
-- decisive:
--   * gatherings.creation_request_id (uuid, nullable): unique per host. NULL = an older app or another path, never deduped.
--   * a0_gathering_creation_request (BEFORE INSERT, named to fire FIRST, before the rate limits, screening, suspension and
--     phone checks): a row for the same host + id already exists -> refuse with 23505 and hint
--     `creation_request_exists:<gathering id>`. The app then opens that gathering instead of reporting an error, so a retry
--     never shows "limit reached" / "screening required" for a gathering that already exists.
--   * the unique constraint is the race backstop: two inserts with the same id at the same instant both pass the trigger;
--     one commits, the other fails on the index (23505, no hint) and the app retries once to get the hint.
--   * the id is fixed after insert (a client UPDATE can't move or reuse it).
--   * only for the signed-in host's own insert (host_id = auth.uid()): a forged host_id gets no hint and is refused by RLS.
-- Never matched on host/title/time: two legitimate gatherings may share those (similar + recurring stay creatable). Hosts
-- learn only their OWN gathering's id. Builds <= 88 don't send the column: unchanged behaviour (the client lock only).
-- Rollback: scripts/rollback/20270436_gathering_creation_idempotency.rollback.sql (drops the column: ids are lost, rows kept).

alter table public.gatherings add column if not exists creation_request_id uuid;
alter table public.gatherings add constraint gatherings_host_creation_request_key unique (host_id, creation_request_id);
-- Insert only. No SELECT grant: the id never leaves the database except to its own host, in the refusal hint.
grant insert (creation_request_id) on public.gatherings to authenticated;

create or replace function private._gathering_creation_request_dedupe()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing uuid;
begin
  -- Only the signed-in host's own insert is deduplicated here. Anything else (a forged host_id, a server-side insert) passes
  -- on to the row-level rules, which refuse a forged host; the trigger never reveals another person's gathering id.
  if new.creation_request_id is null or new.host_id is distinct from auth.uid() then
    return new;
  end if;
  select id into v_existing from gatherings
   where host_id = new.host_id and creation_request_id = new.creation_request_id;
  if v_existing is not null then
    raise exception 'This gathering was already created.'
      using errcode = '23505', hint = 'creation_request_exists:' || v_existing::text;
  end if;
  return new;
end;
$$;
revoke all on function private._gathering_creation_request_dedupe() from public, anon, authenticated;

drop trigger if exists a0_gathering_creation_request on public.gatherings;
create trigger a0_gathering_creation_request before insert on public.gatherings
  for each row execute function private._gathering_creation_request_dedupe();

create or replace function private._gathering_creation_request_fixed()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.creation_request_id is distinct from old.creation_request_id then
    new.creation_request_id := old.creation_request_id;
  end if;
  return new;
end;
$$;
revoke all on function private._gathering_creation_request_fixed() from public, anon, authenticated;

drop trigger if exists a0_gathering_creation_request_fixed on public.gatherings;
create trigger a0_gathering_creation_request_fixed before update of creation_request_id on public.gatherings
  for each row execute function private._gathering_creation_request_fixed();
