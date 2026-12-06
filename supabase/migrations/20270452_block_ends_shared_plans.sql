-- A block is one platform-wide rule for every shared plan, not only gatherings (owner, 2026-12-06: Group Plans, Shared
-- Nights, Group Occasion Plans and every other shared planning surface; mandatory pre-launch safety requirement). Extends
-- 20270451's block trigger; no second blocking system. Review: PRODUCT_AUDIT/BLOCK_SHARED_PLANS_AUDIT_2026-12-06.md.
--
-- The same rule as 20270451, by who ORGANIZES the plan:
--  A. Organized by one of the two (group plan initiator, occasion plan host, business-request plan host, shared-night
--     creator) and not over: the OTHER person's place ends (participant / invitation / co-organizer / share row removed,
--     copied first into private.block_plan_removals). With it go the plan page, its resulting business request and offers,
--     the plan chat, the roster and any location the plan carries. Their undecided votes and date marks go too.
--  B. Organized by someone else (an unrelated third party) where both take part: NOBODY is removed and nothing is
--     cancelled; each one is hidden from the other (rosters, organizer lists, "who confirmed", the chat, who proposed an
--     option). Server-side, in the policies and functions the app reads.
-- Both directions, whoever blocked whom; the AFTER INSERT trigger on blocks runs for block_and_unmatch AND a modified
-- client's direct insert. No push, Activity line or reason to either side; queued pushes to the removed person about that
-- plan are dropped. Unblocking restores nothing (rows are gone; a new invitation is a fresh decision by the organizer, under
-- the normal rules).
-- Money and transaction records: participants never pay for a group plan, occasion plan or shared night (the resulting
-- business request + booking + any payment belong to its REQUESTER, the organizer). A block never touches business
-- requests, offers, bookings or payments. A participant's "I agree to this offer" confirmations are removed only while
-- nothing is booked yet (planning); once an offer on the plan's request is accepted or completed they are kept (the record
-- that everyone agreed) and copied into the removal record.
-- Kept: plans that are over (history), messages already sent (now hidden both ways by sender), every other participant,
-- guests without accounts.
-- Backstop: a participant, co-organizer or share row can never be (re)created for someone blocked either way with the
-- plan's organizer, by any path (triggers), so a modified client or a missed function can't re-add them.

create table if not exists private.block_plan_removals (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('group_plan_participant', 'occasion_plan_participant', 'plan_organizer', 'plan_share')),
  object_id uuid not null,          -- group_plan_proposals.id / occasion_group_plans.id / plans.id
  user_id uuid not null references public.profiles(id) on delete cascade,
  organizer_id uuid not null references public.profiles(id) on delete cascade,
  previous_status text,
  removed_by_block_of uuid not null,  -- the blocker: the organizer or the participant
  detail jsonb not null default '{}'::jsonb,
  removed_at timestamptz not null default now()
);
revoke all on table private.block_plan_removals from public, anon, authenticated;

-- Blocked either way between two given people. For server code that runs without (or as a third) signed-in caller:
-- public.is_blocked() answers false unless the caller is one of the two.
create or replace function private._is_blocked_pair(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $fn$
  select a is not null and b is not null and a <> b and exists (
    select 1 from public.blocks bl
     where (bl.blocker_id = a and bl.blocked_id = b) or (bl.blocker_id = b and bl.blocked_id = a));
$fn$;
revoke all on function private._is_blocked_pair(uuid, uuid) from public, anon, authenticated;

create or replace function private._block_ends_shared_plans(p_blocker uuid, p_blocked uuid)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  r record;
  v_removed integer := 0;
  v_ids text[] := '{}';
  v_booked boolean;
  v_confirmations jsonb;
begin
  if p_blocker is null or p_blocked is null or p_blocker = p_blocked then return 0; end if;

  -- Group plans (shared business requests) initiated by either one, not over
  for r in
    select gpp.id as part_id, gpp.proposal_id, gpp.user_id, gpp.status, gpp.party_size, gpp.guest_count,
           p.initiator_id, p.status as plan_status, p.resulting_request_id
      from public.group_plan_proposals p
      join public.group_plan_participants gpp on gpp.proposal_id = p.id
     where ((p.initiator_id = p_blocker and gpp.user_id = p_blocked) or (p.initiator_id = p_blocked and gpp.user_id = p_blocker))
       and p.status in ('pending', 'confirmed')
       and (p.date is null or p.date >= ((now() at time zone 'utc') - interval '12 hours')::date)
     for update of p
  loop
    v_booked := r.resulting_request_id is not null and exists (
      select 1 from public.business_request_offers o
       where o.request_id = r.resulting_request_id and o.status in ('accepted', 'completed'));
    select coalesce(jsonb_agg(jsonb_build_object('offer_id', c.offer_id, 'confirmed_at', c.confirmed_at, 'chosen_time', c.chosen_time)), '[]'::jsonb)
      into v_confirmations
      from public.group_plan_offer_confirmations c where c.proposal_id = r.proposal_id and c.user_id = r.user_id;
    insert into private.block_plan_removals (kind, object_id, user_id, organizer_id, previous_status, removed_by_block_of, detail)
    values ('group_plan_participant', r.proposal_id, r.user_id, r.initiator_id, r.status, p_blocker,
            jsonb_build_object('plan_status', r.plan_status, 'party_size', r.party_size, 'guest_count', r.guest_count,
                               'booked', v_booked, 'offer_confirmations', v_confirmations));
    if not v_booked then
      delete from public.group_plan_offer_confirmations where proposal_id = r.proposal_id and user_id = r.user_id;
    end if;
    delete from public.group_plan_participant_dietary where proposal_id = r.proposal_id and user_id = r.user_id;
    delete from public.group_plan_participants where id = r.part_id;
    v_removed := v_removed + 1;
    v_ids := array_append(v_ids, r.proposal_id::text);
    if r.resulting_request_id is not null then v_ids := array_append(v_ids, r.resulting_request_id::text); end if;
  end loop;

  -- Group occasion plans hosted by either one, not over
  for r in
    select pp.id as part_id, pp.group_plan_id, pp.user_id, pp.status, pp.is_organizer, op.host_id, op.status as plan_status
      from public.occasion_group_plans op
      join public.occasion_group_plan_participants pp on pp.group_plan_id = op.id
     where ((op.host_id = p_blocker and pp.user_id = p_blocked) or (op.host_id = p_blocked and pp.user_id = p_blocker))
       and op.status in ('voting', 'voting_business', 'decided')
       and not public._occasion_plan_is_past(op.scheduled_date)
     for update of op
  loop
    insert into private.block_plan_removals (kind, object_id, user_id, organizer_id, previous_status, removed_by_block_of, detail)
    values ('occasion_plan_participant', r.group_plan_id, r.user_id, r.host_id, r.status, p_blocker,
            jsonb_build_object('plan_status', r.plan_status, 'was_organizer', r.is_organizer));
    if r.plan_status in ('voting', 'voting_business') then
      delete from public.occasion_group_plan_votes v
       using public.occasion_group_plan_options o
       where o.id = v.option_id and o.group_plan_id = r.group_plan_id and v.voter_id = r.user_id;
      delete from public.occasion_group_plan_date_availability a
       using public.occasion_group_plan_date_options d
       where d.id = a.date_option_id and d.group_plan_id = r.group_plan_id and a.user_id = r.user_id;
    end if;
    delete from public.occasion_group_plan_participants where id = r.part_id;
    v_removed := v_removed + 1;
    v_ids := array_append(v_ids, r.group_plan_id::text);
  end loop;

  -- Co-organizers of a plan created by either one (business-request plans), and shared nights shared by either one
  for r in
    select 'plan_organizer'::text as kind, po.id as row_id, po.plan_id, po.user_id, pl.created_by, pl.status as plan_status
      from public.plans pl join public.plan_organizers po on po.plan_id = pl.id
     where ((pl.created_by = p_blocker and po.user_id = p_blocked) or (pl.created_by = p_blocked and po.user_id = p_blocker))
       and pl.status in ('draft', 'confirmed')
       and (pl.scheduled_at is null or pl.scheduled_at > now() - interval '12 hours')
    union all
    select 'plan_share', ps.id, ps.plan_id, ps.user_id, pl.created_by, pl.status
      from public.plans pl join public.plan_shares ps on ps.plan_id = pl.id
     where ps.user_id is not null
       and ((pl.created_by = p_blocker and ps.user_id = p_blocked) or (pl.created_by = p_blocked and ps.user_id = p_blocker))
       and pl.status in ('draft', 'confirmed')
       and (pl.scheduled_at is null or pl.scheduled_at > now() - interval '12 hours')
  loop
    insert into private.block_plan_removals (kind, object_id, user_id, organizer_id, previous_status, removed_by_block_of, detail)
    values (r.kind, r.plan_id, r.user_id, r.created_by, r.plan_status, p_blocker, '{}'::jsonb);
    if r.kind = 'plan_organizer' then
      delete from public.plan_organizers where id = r.row_id;
    else
      delete from public.plan_shares where id = r.row_id;
    end if;
    v_removed := v_removed + 1;
    v_ids := array_append(v_ids, r.plan_id::text);
  end loop;

  -- undelivered pushes to either of the two about those plans
  if array_length(v_ids, 1) is not null then
    delete from public.push_outbox po
     where po.status in ('pending', 'retry')
       and po.recipient_id in (p_blocker, p_blocked)
       and (coalesce(po.data ->> 'proposal_id', po.data ->> 'plan_id', po.data ->> 'request_id', po.data ->> 'group_plan_id') = any (v_ids));
  end if;

  return v_removed;
end;
$fn$;
revoke all on function private._block_ends_shared_plans(uuid, uuid) from public, anon, authenticated;

-- 20270451's trigger function, now covering plans too (same trigger, same moment)
create or replace function private._on_block_created()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
begin
  perform private._block_ends_shared_gatherings(new.blocker_id, new.blocked_id);
  perform private._block_ends_shared_plans(new.blocker_id, new.blocked_id);
  return null;
end;
$fn$;
revoke all on function private._on_block_created() from public, anon, authenticated;

-- Backstop: never (re)create a plan place for someone blocked either way with the plan's organizer
create or replace function private._plan_place_block_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_organizer uuid;
begin
  if new.user_id is null then return new; end if;  -- guests without an account
  if tg_table_name = 'group_plan_participants' then
    select initiator_id into v_organizer from public.group_plan_proposals where id = new.proposal_id;
  elsif tg_table_name = 'occasion_group_plan_participants' then
    select host_id into v_organizer from public.occasion_group_plans where id = new.group_plan_id;
  else
    select created_by into v_organizer from public.plans where id = new.plan_id;
  end if;
  if private._is_blocked_pair(v_organizer, new.user_id) then
    raise exception 'This person can''t be added to this plan.' using errcode = 'P0001', hint = 'blocked_pair';
  end if;
  return new;
end;
$fn$;
revoke all on function private._plan_place_block_guard() from public, anon, authenticated;

drop trigger if exists zz_plan_place_block_guard on public.group_plan_participants;
create trigger zz_plan_place_block_guard before insert or update of user_id on public.group_plan_participants
  for each row execute function private._plan_place_block_guard();
drop trigger if exists zz_plan_place_block_guard on public.occasion_group_plan_participants;
create trigger zz_plan_place_block_guard before insert or update of user_id on public.occasion_group_plan_participants
  for each row execute function private._plan_place_block_guard();
drop trigger if exists zz_plan_place_block_guard on public.plan_organizers;
create trigger zz_plan_place_block_guard before insert or update of user_id on public.plan_organizers
  for each row execute function private._plan_place_block_guard();
drop trigger if exists zz_plan_place_block_guard on public.plan_shares;
create trigger zz_plan_place_block_guard before insert or update of user_id on public.plan_shares
  for each row execute function private._plan_place_block_guard();

-- 5. Plan chat, rosters and "who confirmed": rows of someone blocked either way with the viewer are never readable
--    (the same rule gathering + community chat already have)
drop policy if exists "Plan participants can view plan chat" on public.plan_messages;
create policy "Plan participants can view plan chat" on public.plan_messages for select to public
  using (is_plan_participant(plan_id, auth.uid()) and not viewer_blocked_either_way(sender_id));

drop policy if exists "Participants can view their group's own roster" on public.group_plan_participants;
create policy "Participants can view their group's own roster" on public.group_plan_participants for select to public
  using ((user_id = auth.uid())
         or (is_group_plan_participant(proposal_id, auth.uid()) and not viewer_blocked_either_way(user_id)));

drop policy if exists "Participants can view their group's offer confirmations" on public.group_plan_offer_confirmations;
create policy "Participants can view their group's offer confirmations" on public.group_plan_offer_confirmations for select to public
  using (is_group_plan_participant(proposal_id, auth.uid())
         and (user_id = auth.uid() or not viewer_blocked_either_way(user_id)));

-- 6. Third-party plans: each of the pair hidden from the other (nobody removed)

CREATE OR REPLACE FUNCTION public.get_plan_participants(plan_id_param uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_plan record;
  v_participants jsonb;
begin
  select * into v_plan from plans where id = plan_id_param;
  if v_plan.id is null then
    raise exception 'Plan not found.';
  end if;
  if not public.is_plan_participant(plan_id_param, auth.uid()) then
    raise exception 'You do not have access to this plan.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', r.user_id, 'displayName', pr.display_name, 'role', r.role) order by r.prio), '[]'::jsonb)
  into v_participants
  from public._plan_participant_rows(v_plan.id) r
  join profiles pr on pr.id = r.user_id
  -- 20270452: never list someone blocked either way with the viewer
  where r.user_id = auth.uid() or not public.viewer_blocked_either_way(r.user_id);

  return jsonb_build_object('planId', v_plan.id, 'title', v_plan.title, 'participants', v_participants);
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_plan_organizers(business_request_id_param uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_primary_id uuid;
  v_plan record;
  v_host_name text;
  v_organizers jsonb;
begin
  select coalesce(parent_request_id, id) into v_primary_id from business_requests where id = business_request_id_param;
  if v_primary_id is null then
    raise exception 'Request not found.';
  end if;

  select p.* into v_plan from plans p where p.resulting_business_request_id = v_primary_id order by created_at desc limit 1;
  if v_plan.id is null then
    raise exception 'This request has no plan yet.';
  end if;

  if not public.is_plan_organizer(v_plan.id, auth.uid()) then
    raise exception 'You do not have access to this plan.';
  end if;

  select display_name into v_host_name from profiles where id = v_plan.created_by;

  select coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'displayName', pr.display_name, 'addedAt', po.created_at) order by po.created_at), '[]'::jsonb)
  into v_organizers
  from plan_organizers po
  join profiles pr on pr.id = po.user_id
  where po.plan_id = v_plan.id
    and (po.user_id = auth.uid() or not public.viewer_blocked_either_way(po.user_id));  -- 20270452

  return jsonb_build_object(
    'planId', v_plan.id,
    'hostId', v_plan.created_by,
    'hostName', v_host_name,
    'isHost', v_plan.created_by = auth.uid(),
    'organizers', v_organizers
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_occasion_group_plan_detail(plan_id_param uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_plan record;
  v_can_manage boolean;
  v_result jsonb;
begin
  if not is_occasion_group_plan_participant(plan_id_param, auth.uid()) then
    raise exception 'You are not part of this plan.';
  end if;

  select * into v_plan from occasion_group_plans where id = plan_id_param;

  select (v_plan.host_id = auth.uid()) or exists (
    select 1 from occasion_group_plan_participants
    where group_plan_id = plan_id_param and user_id = auth.uid() and status = 'joined' and is_organizer
  ) into v_can_manage;

  select jsonb_build_object(
    'id', v_plan.id,
    'hostId', v_plan.host_id,
    'isHost', v_plan.host_id = auth.uid(),
    'occasionType', v_plan.occasion_type,
    'title', v_plan.title,
    'whoForName', v_plan.who_for_name,
    'whoForFriendId', v_plan.who_for_friend_id,
    'whenPreset', v_plan.when_preset,
    'scheduledDate', v_plan.scheduled_date,
    'status', v_plan.status,
    'winningOptionId', v_plan.winning_option_id,
    'decidedAt', v_plan.decided_at,
    'expiresAt', v_plan.expires_at,
    'createdAt', v_plan.created_at,
    'surpriseMode', v_plan.surprise_mode,
    'budgetMin', v_plan.budget_min,
    'budgetMax', v_plan.budget_max,
    'myStatus', (
      select status from occasion_group_plan_participants
      where group_plan_id = plan_id_param and user_id = auth.uid()
    ),
    'myIsOrganizer', v_can_manage,
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pp.id,
        'userId', pp.user_id,
        'displayName', coalesce(pr.display_name, pp.guest_name),
        'status', pp.status,
        'isOrganizer', pp.is_organizer,
        'isGuest', pp.user_id is null,
        'guestToken', case when v_can_manage and pp.user_id is null then pp.guest_token else null end
      ) order by pp.invited_at)
      from occasion_group_plan_participants pp
      left join profiles pr on pr.id = pp.user_id
      where pp.group_plan_id = plan_id_param
        and (pp.user_id is null or pp.user_id = auth.uid() or not public.viewer_blocked_either_way(pp.user_id))  -- 20270452
    ), '[]'::jsonb),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'activityType', o.activity_type,
        'label', o.label,
        'proposedBy', case when public.viewer_blocked_either_way(o.proposed_by) then null else o.proposed_by end,  -- 20270452
        'voteCount', (select count(*) from occasion_group_plan_votes v where v.option_id = o.id),
        'myVote', exists (select 1 from occasion_group_plan_votes v where v.option_id = o.id and v.voter_id = auth.uid())
      ) order by o.created_at)
      from occasion_group_plan_options o
      where o.group_plan_id = plan_id_param
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$;

-- 7. Invitations: an organizer can't bring in someone blocked with the host; a blocked honoree is never revealed to

CREATE OR REPLACE FUNCTION public.invite_more_to_occasion_group_plan(plan_id_param uuid, invitee_ids_param uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_part_id uuid;
  v_plan record;
  v_can_invite boolean;
  v_invitee_id uuid;
  v_invited_count integer := 0;
  v_host_name text;
  v_wants_notif boolean;
begin
  select * into v_plan from occasion_group_plans where id = plan_id_param;
  if v_plan is null then
    raise exception 'This plan does not exist.';
  end if;
  if v_plan.status <> 'voting' then
    raise exception 'This plan is no longer open for new invites.';
  end if;

  select (v_plan.host_id = auth.uid()) or exists (
    select 1 from occasion_group_plan_participants
    where group_plan_id = plan_id_param and user_id = auth.uid() and status = 'joined' and is_organizer
  ) into v_can_invite;
  if not v_can_invite then
    raise exception 'Only the host or an organizer can invite more people.';
  end if;

  if invitee_ids_param is not null and array_length(invitee_ids_param, 1) > 0 then
    select display_name into v_host_name from profiles where id = auth.uid();

    foreach v_invitee_id in array invitee_ids_param loop
      continue when v_invitee_id = v_plan.host_id;
      continue when is_blocked(auth.uid(), v_invitee_id);
      -- 20270452: an organizer never brings in someone blocked either way with the HOST
      continue when private._is_blocked_pair(v_plan.host_id, v_invitee_id);
      continue when v_plan.surprise_mode and v_plan.who_for_friend_id is not null and v_invitee_id = v_plan.who_for_friend_id;

      if not (
        exists (
          select 1 from friendships f
          where f.status = 'accepted'
          and ((f.user_a = auth.uid() and f.user_b = v_invitee_id) or (f.user_a = v_invitee_id and f.user_b = auth.uid()))
        )
        or exists (
          select 1 from matches m
          where (m.user_a = auth.uid() and m.user_b = v_invitee_id) or (m.user_a = v_invitee_id and m.user_b = auth.uid())
        )
      ) then
        continue;
      end if;

      begin
        insert into occasion_group_plan_participants (group_plan_id, user_id, status)
        values (plan_id_param, v_invitee_id, 'invited')
        returning id into v_part_id;
        v_invited_count := v_invited_count + 1;
        -- Item 125: recorded as INVITATION_SENT (this flow's own push below is unchanged)
        perform public._emit_event('INVITATION_SENT', 'occasion_group_plan_participant', v_part_id, auth.uid(), 'invite_more_to_occasion_group_plan',
      jsonb_build_object('participant_id', v_part_id, 'plan_id', plan_id_param, 'invitee_id', v_invitee_id), 'INVITATION_SENT:' || v_part_id);
      exception when unique_violation then
        continue;
      end;

      select coalesce(notify_planning, true) into v_wants_notif from profiles where id = v_invitee_id;
      if v_wants_notif then
        perform public._send_push(v_invitee_id, '🗳️ You''re invited to plan together', coalesce(v_host_name, 'Someone you know') || ' wants your vote on ' || v_plan.title || '.', jsonb_build_object('type', 'occasion_group_plan_invite', 'plan_id', plan_id_param));
      end if;
    end loop;
  end if;

  return jsonb_build_object('invitedCount', v_invited_count);
end;
$function$;

CREATE OR REPLACE FUNCTION public.reveal_occasion_group_plan(plan_id_param uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_plan record;
  v_host_name text;
  v_wants_notif boolean;
  v_notified boolean := false;
begin
  select * into v_plan from occasion_group_plans where id = plan_id_param and host_id = auth.uid() for update;
  if v_plan is null then
    raise exception 'You are not the host of this plan.';
  end if;
  if not v_plan.surprise_mode then
    raise exception 'This plan isn''t a surprise.';
  end if;

  update occasion_group_plans set surprise_mode = false where id = plan_id_param;

  if v_plan.resulting_plan_id is not null then
    perform public._clear_surprise_on_resulting_business_requests(v_plan.resulting_plan_id);
  end if;

  -- 20270452: a blocked honoree is never added or told
  if v_plan.who_for_friend_id is not null and not private._is_blocked_pair(v_plan.host_id, v_plan.who_for_friend_id) then
    insert into occasion_group_plan_participants (group_plan_id, user_id, status)
    values (plan_id_param, v_plan.who_for_friend_id, 'invited')
    on conflict (group_plan_id, user_id) do nothing;

    select display_name into v_host_name from profiles where id = auth.uid();
    select coalesce(notify_planning, true) into v_wants_notif from profiles where id = v_plan.who_for_friend_id;
    if v_wants_notif then
      perform public._send_push(v_plan.who_for_friend_id, '🎉 Surprise!', coalesce(v_host_name, 'Someone you know') || ' let you in on the surprise -- check out ' || v_plan.title || '.', jsonb_build_object('type', 'occasion_group_plan_invite', 'plan_id', plan_id_param));
      v_notified := true;
    end if;
  end if;

  return jsonb_build_object('revealed', true, 'notified', v_notified);
end;
$function$;

-- end of 20270452
