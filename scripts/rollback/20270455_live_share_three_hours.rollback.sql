-- Rollback of 20270455: back to 20270453's rule (a new share may last up to 24 hours, longer refused; no extend check).
-- Shares shortened by the one-off update are not lengthened again.
create or replace function private._live_tracking_clear_ended()
returns trigger language plpgsql set search_path = public as $$
begin
  -- expires_at has no client UPDATE grant, so a past-due share can't be extended; only the active flag can flip back
  if tg_op = 'UPDATE' and coalesce(new.active, false) and not coalesce(old.active, false) then
    raise exception 'This location share has ended' using errcode = 'P0001', hint = 'live_share_ended';
  end if;
  if tg_op = 'INSERT' and new.expires_at > now() + interval '24 hours' then
    raise exception 'A location share can last at most 24 hours' using errcode = 'P0001', hint = 'live_share_too_long';
  end if;
  if not coalesce(new.active, false) or new.expires_at <= now() then
    new.current_lat := null;
    new.current_lng := null;
  end if;
  return new;
end;
$$;
revoke all on function private._live_tracking_clear_ended() from public, anon, authenticated;
