-- Restore gate (owner, 2026-12-12): a restored database stays CLOSED until its deletions are reconciled with the outside
-- deletion record. Installed by scripts/backup/restore-gate.js into the restored copy right after pg_restore, as a superuser
-- (works on a backup of any age: it brings its own tables and functions). Idempotent.
--
-- Closed means:
--   * the API roles (anon, authenticated, and PUBLIC) lose USAGE on the schemas the API serves (public, storage,
--     graphql_public): every data API, Storage and GraphQL request is refused, whatever the app or website sends;
--   * every sign-in account is banned (Auth refuses sign-in and token refresh), with each account's own previous ban saved.
-- It opens only through private.restore_release(): after reapply-deletions.js recorded a reconciliation against an OUTSIDE
-- record that is complete up to now (the outside store or the live database; a ledger file alone is not enough, it misses
-- deletions after it was written) (private.restore_note_reconciled) and every account that record matched is really gone from auth.users. Then the
-- saved privileges and bans are put back exactly. An interrupted restore leaves it closed. A second "close" never
-- overwrites the saved state (so it can't save the closed state as the "previous" one).

create schema if not exists private;
create table if not exists private.restore_gate (
  singleton boolean primary key default true check (singleton),
  closed_at timestamptz not null default now(),
  reconciled_at timestamptz,
  record_source text,
  matched uuid[] not null default '{}',
  released_at timestamptz,
  release_note text
);
create table if not exists private.restore_saved_privileges (
  schema_name text not null, grantee text not null, privilege text not null, grantable boolean not null,
  primary key (schema_name, grantee, privilege)
);
create table if not exists private.restore_saved_bans (user_id uuid primary key, banned_until timestamptz);
revoke all on private.restore_gate, private.restore_saved_privileges, private.restore_saved_bans from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on private.restore_gate, private.restore_saved_privileges, private.restore_saved_bans from anon, authenticated';
  end if;
end $$;

create or replace function private.restore_close() returns text
language plpgsql set search_path = '' as $$
declare g record; s text; a record; n_priv integer := 0; n_ban integer := 0;
begin
  select * into g from private.restore_gate;
  if found and g.released_at is null then return 'already closed (saved state kept)'; end if;
  delete from private.restore_gate; delete from private.restore_saved_privileges; delete from private.restore_saved_bans;
  insert into private.restore_gate (closed_at) values (now());
  foreach s in array array['public', 'storage', 'graphql_public'] loop
    continue when not exists (select 1 from pg_namespace where nspname = s);
    for a in select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end as who, x.privilege_type, x.is_grantable
               from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) x
              where n.nspname = s and (x.grantee = 0 or pg_get_userbyid(x.grantee) in ('anon', 'authenticated')) loop
      insert into private.restore_saved_privileges values (s, a.who, a.privilege_type, a.is_grantable);
      execute format('revoke %s on schema %I from %s', a.privilege_type, s, case when a.who = 'PUBLIC' then 'public' else quote_ident(a.who) end);
      n_priv := n_priv + 1;
    end loop;
  end loop;
  if exists (select 1 from pg_tables where schemaname = 'auth' and tablename = 'users') then
    insert into private.restore_saved_bans select id, banned_until from auth.users;
    update auth.users set banned_until = timestamptz '2999-01-01';
    get diagnostics n_ban = row_count;
  end if;
  return format('closed: %s schema privilege(s) removed from the API roles, %s account(s) blocked from signing in', n_priv, n_ban);
end;
$$;

-- reapply-deletions.js calls this after reading the outside record in full and queueing every match
create or replace function private.restore_note_reconciled(p_source text, p_matched uuid[]) returns void
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from private.restore_gate where released_at is null) then raise exception 'restore gate is not closed'; end if;
  if coalesce(p_source, '') = '' then raise exception 'a reconciliation needs an outside record'; end if;
  update private.restore_gate set reconciled_at = now(), record_source = p_source, matched = coalesce(p_matched, '{}');
end;
$$;

create or replace function private.restore_status() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce((select jsonb_build_object('closed', released_at is null, 'closed_at', closed_at, 'reconciled_at', reconciled_at,
           'record_source', record_source, 'matched', cardinality(matched),
           'matched_still_present', (select count(*) from auth.users u where u.id = any(g.matched)),
           'released_at', released_at, 'release_note', release_note)
    from private.restore_gate g), jsonb_build_object('closed', false, 'installed', false));
$$;

-- p_without_record: ONLY when the outside record is truly lost; the exact sentence names the risk and is kept as the note
create or replace function private.restore_release(p_without_record text default null) returns text
language plpgsql set search_path = '' as $$
declare g record; left_ integer; p record; n_ban integer;
begin
  select * into g from private.restore_gate where released_at is null;
  if not found then raise exception 'restore gate is not closed'; end if;
  if g.reconciled_at is null then
    if p_without_record is null or p_without_record !~ '^I accept that deleted accounts may come back: .{10,}' then
      raise exception 'not reconciled with the outside deletion record: refusing to open (see reapply-deletions.js)';
    end if;
  elsif g.record_source !~ '(outside store|live database)' then
    -- a ledger file covers deletions only up to the moment it was written: the gap this gate exists to close
    if p_without_record is null or p_without_record !~ '^I accept that deleted accounts may come back: .{10,}' then
      raise exception 'reconciled only with a ledger file, which misses deletions made after it was written: reconcile with --deletions-store (or the live database) to open';
    end if;
  end if;
  select count(*) into left_ from auth.users u where u.id = any(g.matched);
  if left_ > 0 then raise exception '% account(s) matched by the deletion record still exist: run the deletion job first', left_; end if;
  for p in select * from private.restore_saved_privileges loop
    execute format('grant %s on schema %I to %s%s', p.privilege, p.schema_name,
      case when p.grantee = 'PUBLIC' then 'public' else quote_ident(p.grantee) end, case when p.grantable then ' with grant option' else '' end);
  end loop;
  update auth.users u set banned_until = b.banned_until from private.restore_saved_bans b where b.user_id = u.id;
  get diagnostics n_ban = row_count;
  update private.restore_gate set released_at = now(), release_note = p_without_record;
  delete from private.restore_saved_privileges; delete from private.restore_saved_bans;
  return format('open: privileges restored, %s account(s) back to their own ban state', n_ban);
end;
$$;
revoke all on function private.restore_close(), private.restore_note_reconciled(text, uuid[]), private.restore_status(),
  private.restore_release(text) from public;
