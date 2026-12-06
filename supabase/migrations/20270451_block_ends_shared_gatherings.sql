-- A block ends the other person's place at the blocker's / blocked person's upcoming gatherings (owner, 2026-12-06: R1,
-- mandatory pre-launch safety requirement; review: PRODUCT_AUDIT/BLOCKED_APPROVED_ATTENDEE_SAFETY_REVIEW_2026-12-06.md).
--
-- Before: an ALREADY-APPROVED attendee kept the gathering, its exact meet-up point (possibly the host's home) and check-in
-- after either person blocked the other, and after 20270411 the host could no longer even see or remove them.
--
-- Now, the moment a block row exists (block_and_unmatch OR a direct API insert into blocks: an AFTER INSERT trigger, so a
-- modified client can't skip it), for every gathering HOSTED by either person that has NOT ENDED (upcoming or under way,
-- recurring occurrences included: each occurrence is its own row):
--  1. the other person's attendance row goes, whatever its status (approved, pending, waitlisted): the meet-up point
--     (get_gathering_meetup_point needs approved), the gathering chat (needs attendance), check-in (needs approved) and the
--     gathering row itself (item 147: no longer a member, and blocked hosts' gatherings are hidden) all end with it;
--  2. their private Interested mark there goes; pending invitations between the two, and pending invitations to the other
--     person for those gatherings, become 'expired' (never 'declined': nobody declined anything);
--  3. undelivered pushes to the removed person about those gatherings are dropped (a queued reminder would repeat the time
--     and place), and the freed seat goes to the next waitlisted person who isn't blocked (_promote_from_waitlist).
-- No push, Activity line or reason reaches the removed person or the blocker (the block is never announced; the removed
-- person sees the gathering gone, the same as any host removal). Unblocking restores NOTHING (the row is gone; rejoining
-- is a fresh request under the normal rules).
-- Kept: ended gatherings (history), gatherings of a third host where both are ordinary attendees (neither one's private
-- point is the other's), messages already sent (hidden both ways by sender), every other attendee. The removed row is
-- copied first into private.block_attendance_removals (status, check-in time, which side blocked; no client grant, deleted
-- with either account) so the record of a gathering under way isn't lost.
-- Money: no per-attendee payment exists (business reservations and payments belong to the request's REQUESTER, i.e. the
-- host's own booking, and are untouched); co-hosts don't exist. Recurring: the next occurrence's "It's happening again"
-- push skips anyone blocked either way with the host.

create table if not exists private.block_attendance_removals (
  id bigint generated always as identity primary key,
  gathering_id uuid not null references public.gatherings(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  host_id uuid not null references public.profiles(id) on delete cascade,
  previous_status text not null,
  checked_in_at timestamptz,
  removed_by_block_of uuid not null,  -- the blocker: the host or the attendee
  gathering_was_under_way boolean not null,
  removed_at timestamptz not null default now()
);
revoke all on table private.block_attendance_removals from public, anon, authenticated;

create or replace function private._block_ends_shared_gatherings(p_blocker uuid, p_blocked uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  r record;
  v_removed integer := 0;
  v_affected uuid[] := '{}';
begin
  if p_blocker is null or p_blocked is null or p_blocker = p_blocked then return 0; end if;

  for r in
    select gi.id as interest_id, gi.gathering_id, gi.user_id, gi.status, gi.checked_in_at, g.host_id,
           (g.scheduled_at <= now()) as under_way
      from public.gatherings g
      join public.gathering_interest gi on gi.gathering_id = g.id
     where ((g.host_id = p_blocker and gi.user_id = p_blocked) or (g.host_id = p_blocked and gi.user_id = p_blocker))
       and public._gathering_ends_at(g.scheduled_at, g.duration_minutes) > now()
     for update of g
  loop
    insert into private.block_attendance_removals
      (gathering_id, user_id, host_id, previous_status, checked_in_at, removed_by_block_of, gathering_was_under_way)
    values (r.gathering_id, r.user_id, r.host_id, r.status, r.checked_in_at, p_blocker, r.under_way);
    delete from public.gathering_interest where id = r.interest_id;
    v_removed := v_removed + 1;
    v_affected := array_append(v_affected, r.gathering_id);
    if r.status in ('approved', 'pending') then
      perform public._promote_from_waitlist(r.gathering_id);
    end if;
  end loop;

  -- private Interested marks on either person's not-yet-ended hosted gatherings
  delete from public.gathering_interested gx
   using public.gatherings g
   where g.id = gx.gathering_id
     and public._gathering_ends_at(g.scheduled_at, g.duration_minutes) > now()
     and ((g.host_id = p_blocker and gx.user_id = p_blocked) or (g.host_id = p_blocked and gx.user_id = p_blocker));

  -- pending invitations between the two, and pending gathering invitations to either one for the other's gatherings
  update public.social_invites si
     set status = 'expired', responded_at = now()
   where si.status = 'pending'
     and ((si.inviter_id = p_blocker and si.invitee_id = p_blocked) or (si.inviter_id = p_blocked and si.invitee_id = p_blocker)
          or (si.invite_type = 'gathering' and exists (
                select 1 from public.gatherings g where g.id = si.target_id
                   and ((g.host_id = p_blocker and si.invitee_id = p_blocked) or (g.host_id = p_blocked and si.invitee_id = p_blocker)))));

  -- undelivered pushes to the removed person about those gatherings
  if array_length(v_affected, 1) is not null then
    delete from public.push_outbox po
     where po.status in ('pending', 'retry')
       and po.recipient_id in (p_blocker, p_blocked)
       and (po.data ->> 'gathering_id') = any (select unnest(v_affected)::text);
  end if;

  return v_removed;
end;
$fn$;
revoke all on function private._block_ends_shared_gatherings(uuid, uuid) from public, anon, authenticated;

create or replace function private._on_block_created()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  perform private._block_ends_shared_gatherings(new.blocker_id, new.blocked_id);
  return null;
end;
$fn$;
revoke all on function private._on_block_created() from public, anon, authenticated;

drop trigger if exists zz_block_ends_shared_gatherings on public.blocks;
create trigger zz_block_ends_shared_gatherings
  after insert on public.blocks
  for each row execute function private._on_block_created();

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
        -- 20270451: never invite back someone blocked either way with the host (is_blocked() answers false without a
        -- signed-in caller, so this cron path reads blocks directly)
        and not exists (select 1 from blocks b
                         where (b.blocker_id = past_recurring.host_id and b.blocked_id = gi.user_id)
                            or (b.blocker_id = gi.user_id and b.blocked_id = past_recurring.host_id))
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
