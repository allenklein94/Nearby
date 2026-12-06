-- Rollback of 20270451_block_ends_shared_gatherings. Removes the block trigger and its functions and restores the recurring
-- generator as 20270248 left it. DROPS private.block_attendance_removals (the record of attendance a block removed):
-- export it first and roll back only with the owner's approval. Removed attendance is NOT restored (it never is on unblock).
drop trigger if exists zz_block_ends_shared_gatherings on public.blocks;
drop function if exists private._on_block_created();
drop function if exists private._block_ends_shared_gatherings(uuid, uuid);
drop table if exists private.block_attendance_removals;
CREATE OR REPLACE FUNCTION public.generate_next_recurring_gathering()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  past_recurring record;
  next_scheduled_at timestamptz;
  interval_step interval;
  new_gathering_id uuid;
  past_attendee record;
begin

  for past_recurring in
    select g.*
    from gatherings g
    where g.recurring_series_id is not null
    and g.scheduled_at < now()
    and g.series_stopped = false
    and not exists (
      select 1 from gatherings g2
      where g2.recurring_series_id = g.recurring_series_id
      and g2.scheduled_at >= now()
    )
    and not exists (
      select 1 from gatherings g4
      where g4.recurring_series_id = g.recurring_series_id
      and g4.series_stopped = true
    )
    and g.id = (
      select g3.id from gatherings g3
      where g3.recurring_series_id = g.recurring_series_id
      order by g3.scheduled_at desc
      limit 1
    )
  loop
    interval_step := case past_recurring.recurrence_rule
      when 'weekly' then interval '7 days'
      when 'biweekly' then interval '14 days'
      when 'monthly' then interval '1 month'
      else null
    end;

    if interval_step is not null then
      -- Keep advancing by the interval until we land on a genuinely
      -- future date — if an instance was cancelled and this cron
      -- didn't run for a while, blindly adding one interval to the
      -- last known date could still land in the past.
      next_scheduled_at := past_recurring.scheduled_at + interval_step;
      while next_scheduled_at <= now() loop
        next_scheduled_at := next_scheduled_at + interval_step;
      end loop;

      insert into gatherings (
        host_id, title, description, interest_tag, area, scheduled_at, wide_area,
        is_public, show_on_map, women_only, community_id, hosting_partner_id,
        recurrence_rule, recurring_series_id
      )
      values (
        past_recurring.host_id, past_recurring.title, past_recurring.description, past_recurring.interest_tag,
        past_recurring.area, next_scheduled_at, past_recurring.wide_area,
        past_recurring.is_public, past_recurring.show_on_map, past_recurring.women_only,
        past_recurring.community_id, past_recurring.hosting_partner_id,
        past_recurring.recurrence_rule, past_recurring.recurring_series_id
      )
      returning id into new_gathering_id;

      for past_attendee in
        select distinct gi.user_id
        from gathering_interest gi
        where gi.gathering_id = past_recurring.id
        and gi.status = 'approved'
      loop
        if coalesce((select notify_planning from profiles where id = past_attendee.user_id), true) then
          perform public._send_push(past_attendee.user_id, '🔁 ' || past_recurring.title, 'It''s happening again — tap to rejoin.', jsonb_build_object('type', 'recurring_gathering', 'gathering_id', new_gathering_id));
        end if;
      end loop;
    end if;
  end loop;
end;
$function$;

revoke all on function public.generate_next_recurring_gathering() from public, anon, authenticated, service_role;
grant execute on function public.generate_next_recurring_gathering() to service_role;
