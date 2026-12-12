-- release-gate: privacy
-- Sign-out privacy on a shared phone (owner, 2026-12-12, Round 6 "ordinary sign-out"). Two server pieces; the app clears
-- everything account-specific from the phone at every sign-out (services/deviceAccountData.js).
-- 1. One account per phone for pushes. FOUND: private.push_tokens is one row per ACCOUNT, and signing out never removed it,
--    so after A signs out and B signs in on the same phone, both rows hold the phone's token and the phone keeps getting
--    A's notifications (message alerts, Dating, plans). Now: registering a token for one account removes that same token
--    from every other account (trigger zz_one_account_per_device); the app also removes its own token before signing out
--    (expo_push_token = null, the existing path). 20270376's shared-device signal is unaffected: it records its own
--    sighting when the token is written, before nothing else changes.
-- 2. "Already seen" markers kept by account, not by phone. The once-only moments (Completed, a match celebration, a
--    business card's progress glow, ...) remember what was shown in the phone's storage; clearing the phone at sign-out
--    would replay them. private.account_seen_markers holds the person's own markers (keys + the ids already shown, no
--    content); get_my_seen_markers / save_my_seen_markers read and write only the caller's own row; deleted with the
--    account; exported with the person's data. Processing note for the Privacy Policy: release-gate privacy.
-- Rollback: scripts/rollback/20270464_account_device_handoff.rollback.sql (the markers are lost).

create or replace function private.one_account_per_device() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  delete from private.push_tokens t where t.expo_push_token = new.expo_push_token and t.user_id <> new.user_id;
  return null;
end;
$$;
revoke all on function private.one_account_per_device() from public, anon, authenticated;
drop trigger if exists zz_one_account_per_device on private.push_tokens;
create trigger zz_one_account_per_device after insert or update of expo_push_token on private.push_tokens
  for each row execute function private.one_account_per_device();

-- one-off: a phone already registered to several accounts keeps only the most recently registered one
delete from private.push_tokens t
 where exists (select 1 from private.push_tokens o
                where o.expo_push_token = t.expo_push_token and o.user_id <> t.user_id
                  and (o.updated_at, o.user_id) > (t.updated_at, t.user_id));

create table if not exists private.account_seen_markers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  markers jsonb not null default '{}'::jsonb check (jsonb_typeof(markers) = 'object' and pg_column_size(markers) <= 262144),
  updated_at timestamptz not null default now()
);
revoke all on private.account_seen_markers from public, anon, authenticated;
comment on table private.account_seen_markers is
  'The person''s own "already shown" markers (key -> stored value: ids or a flag, never content), so once-only moments don''t replay after signing back in. 20270464.';

create or replace function public.get_my_seen_markers() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce((select m.markers from private.account_seen_markers m where m.user_id = auth.uid()), '{}'::jsonb);
$$;

create or replace function public.save_my_seen_markers(p_markers jsonb) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if p_markers is null or jsonb_typeof(p_markers) <> 'object' or pg_column_size(p_markers) > 262144
     or exists (select 1 from jsonb_each(p_markers) e
                 where e.key !~ '^[A-Za-z0-9._:-]{1,160}$' or jsonb_typeof(e.value) <> 'string') then
    raise exception 'Not a valid set of markers.' using errcode = '22023', hint = 'markers_invalid';
  end if;
  insert into private.account_seen_markers (user_id, markers, updated_at) values (auth.uid(), p_markers, now())
  on conflict (user_id) do update set markers = excluded.markers, updated_at = now();
end;
$$;
revoke all on function public.get_my_seen_markers(), public.save_my_seen_markers(jsonb) from public, anon;
grant execute on function public.get_my_seen_markers(), public.save_my_seen_markers(jsonb) to authenticated;

insert into private.personal_data_inventory (tbl, decision, export_key, where_sql, omit_cols, only_cols, reason)
values ('private.account_seen_markers', 'export', 'seen_markers', 'user_id = $1', '{}', null, null)
  on conflict (tbl) do nothing;
