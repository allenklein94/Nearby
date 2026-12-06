-- Rollback of 20270453: the trigger and its function go; ended shares again keep their last position from then on.
-- Coordinates already cleared are NOT restored (none were copied anywhere).
drop trigger if exists live_tracking_clear_ended on public.live_tracking_sessions;
drop function if exists private._live_tracking_clear_ended();
