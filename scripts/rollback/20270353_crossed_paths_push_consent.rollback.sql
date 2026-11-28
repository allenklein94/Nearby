-- Rollback for migration 20270353 (crossed-paths push consent): restores the production definitions read 2026-10-27 before it was applied.
-- Run the rollbacks newest first (20270354 -> 20270347); each assumes the later ones were already rolled back.
-- First undo the presence minimisation (Option B, 2026-11-28): restores the purge as 20270323 left it. Presence rows the
-- guard or purge dropped are not restored (they would have expired within 1 h).
drop trigger if exists aa_presence_pool_guard on public.presence_reports;
drop function if exists private.presence_pool_guard();
create or replace function public.purge_stale_presence_reports()
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  delete from presence_reports where reported_at < now() - interval '1 hour';
$function$;
revoke execute on function public.purge_stale_presence_reports() from public, anon, authenticated;
drop function if exists private.presence_allowed(uuid);

-- Then undo the sighting consent moved forward from 20270383 (restores the read policy + purge exactly as after 20270339;
-- rows the purge deleted are not restored: they expire within 48 h anyway).
drop policy if exists "Users can view their own sightings only" on public.sightings;
create policy "Users can view their own sightings only" on public.sightings
  for select
  using (((auth.uid() = user_a) or (auth.uid() = user_b)) and (not is_blocked(user_a, user_b)) and expires_at > now());

create or replace function public.purge_expired_sightings()
 returns void
 language sql
 security definer
 set search_path to 'public'
as $function$
  delete from sightings where expires_at <= now();
$function$;
revoke execute on function public.purge_expired_sightings() from public, anon, authenticated;

drop trigger if exists aa_sighting_consent_guard on public.sightings;
drop function if exists private.sighting_consent_guard();
drop function if exists public.sighting_pair_visible(uuid, uuid);
drop function if exists private.crossed_paths_pair_allowed(uuid, uuid);

-- Then the push rule.
CREATE OR REPLACE FUNCTION public.notify_sighting_crossed_paths()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  name_a text;
  name_b text;
  a_wants_notif boolean;
  b_wants_notif boolean;
begin
  select display_name into name_a from profiles where id = new.user_a;
  select display_name into name_b from profiles where id = new.user_b;

  select coalesce(notify_proximity, true) into a_wants_notif from profiles where id = new.user_a;
  select coalesce(notify_proximity, true) into b_wants_notif from profiles where id = new.user_b;

  if a_wants_notif then
    perform public._send_push(new.user_a, 'You crossed paths! 👋', 'You and ' || coalesce(name_b, 'someone nearby') || ' were near each other just now.', jsonb_build_object('type', 'crossed_paths_sighting', 'other_user_id', new.user_b));
  end if;

  if b_wants_notif then
    perform public._send_push(new.user_b, 'You crossed paths! 👋', 'You and ' || coalesce(name_a, 'someone nearby') || ' were near each other just now.', jsonb_build_object('type', 'crossed_paths_sighting', 'other_user_id', new.user_a));
  end if;

  return new;
end;
$function$;
drop function if exists public._crossed_paths_may_tell(uuid, uuid);
