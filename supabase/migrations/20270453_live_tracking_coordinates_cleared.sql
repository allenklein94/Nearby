-- A live location share keeps no location once it ends (owner, 2026-12-06: privacy audit, no-cost fix). Until now a share
-- stopped by the person or expired after its time kept its last current_lat/current_lng in the row forever (nobody could
-- read it: get_live_tracking_session and the owner's read both require an active, unexpired share, but the coordinates
-- stayed stored). Now:
--   * a BEFORE INSERT/UPDATE trigger empties the coordinates whenever the row is (or becomes) inactive or past its
--     expires_at, so a stop, the 5-minute expiry job, and a late position update from the app all leave no location;
--   * the expiry job's function is unchanged in meaning (it sets active = false; the trigger clears the coordinates);
--   * one-off: every ended share's coordinates are emptied now (no other column changed, no row deleted).
-- Active shares, the public link (track.html -> get_live_tracking_session), the app and its policies are unchanged.
-- No client change; works with every installed build. Rollback drops the trigger; cleared coordinates are gone for good.

create or replace function private._live_tracking_clear_ended()
returns trigger language plpgsql set search_path = public as $$
begin
  if not coalesce(new.active, false) or new.expires_at <= now() then
    new.current_lat := null;
    new.current_lng := null;
  end if;
  return new;
end;
$$;
revoke all on function private._live_tracking_clear_ended() from public, anon, authenticated;

drop trigger if exists live_tracking_clear_ended on public.live_tracking_sessions;
create trigger live_tracking_clear_ended before insert or update on public.live_tracking_sessions
  for each row execute function private._live_tracking_clear_ended();

update public.live_tracking_sessions
   set current_lat = null, current_lng = null
 where (current_lat is not null or current_lng is not null)
   and (not active or expires_at <= now());
