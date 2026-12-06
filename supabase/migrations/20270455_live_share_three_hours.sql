-- A live location share lasts at most 3 hours, everywhere (owner, 2026-12-06, Round 6: "a maximum of three hours at both
-- the app and database levels; enforce it across every API route, including attempts to extend an existing share").
-- The app has only ever asked for 3 hours (startLiveTracking(3), its one caller DateCheckInModal). Until now the database
-- allowed up to 24 hours on a direct API insert (20270453). Now, in the same trigger 20270453 added:
--   * INSERT: expires_at is capped at now() + 3 hours (a longer request gets 3 hours; never refused, so a phone whose clock
--     runs a little fast still starts its share). The app reads the stored row back, so it shows the real end time.
--   * UPDATE: expires_at can never move later than it was (hint live_share_fixed_end). Clients have no UPDATE grant on it
--     (20270144) and no function sets it; this closes the path for any role, service role included. Earlier is allowed.
--   * the existing 20270453 rules are unchanged: an ended share can't be switched back on (live_share_ended), an inactive or
--     past-due share keeps no coordinates.
--   * one-off: an active share whose end is more than 3 hours from now is shortened to now() + 3 hours (the post-deploy plan
--     counts such rows first; none is assumed).
-- No client change; works with every installed build. Rollback restores 20270453's function (24-hour refusal).

create or replace function private._live_tracking_clear_ended()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and coalesce(new.active, false) and not coalesce(old.active, false) then
    raise exception 'This location share has ended' using errcode = 'P0001', hint = 'live_share_ended';
  end if;
  if tg_op = 'UPDATE' and new.expires_at > old.expires_at then
    raise exception 'A location share''s end time can''t be extended' using errcode = 'P0001', hint = 'live_share_fixed_end';
  end if;
  if tg_op = 'INSERT' and new.expires_at > now() + interval '3 hours' then
    new.expires_at := now() + interval '3 hours';
  end if;
  if not coalesce(new.active, false) or new.expires_at <= now() then
    new.current_lat := null;
    new.current_lng := null;
  end if;
  return new;
end;
$$;
revoke all on function private._live_tracking_clear_ended() from public, anon, authenticated;

update public.live_tracking_sessions
   set expires_at = now() + interval '3 hours'
 where active and expires_at > now() + interval '3 hours';
