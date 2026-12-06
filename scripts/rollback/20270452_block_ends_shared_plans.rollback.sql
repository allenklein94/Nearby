-- Rollback of 20270452_block_ends_shared_plans. Restores 20270451's block trigger function, the five functions and three
-- read policies as they were, and drops the plan-place guard triggers. DROPS private.block_plan_removals (the record of
-- plan places a block removed): export it first and roll back only with the owner's approval. Removed places are NOT
-- restored (they never are on unblock).
drop trigger if exists zz_plan_place_block_guard on public.group_plan_participants;
drop trigger if exists zz_plan_place_block_guard on public.occasion_group_plan_participants;
drop trigger if exists zz_plan_place_block_guard on public.plan_organizers;
drop trigger if exists zz_plan_place_block_guard on public.plan_shares;
drop function if exists private._plan_place_block_guard();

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
drop function if exists private._block_ends_shared_plans(uuid, uuid);
drop table if exists private.block_plan_removals;

drop policy if exists "Plan participants can view plan chat" on public.plan_messages;
create policy "Plan participants can view plan chat" on public.plan_messages for select to public
  using (is_plan_participant(plan_id, auth.uid()));
drop policy if exists "Participants can view their group's own roster" on public.group_plan_participants;
create policy "Participants can view their group's own roster" on public.group_plan_participants for select to public
  using ((user_id = auth.uid()) or is_group_plan_participant(proposal_id, auth.uid()));
drop policy if exists "Participants can view their group's offer confirmations" on public.group_plan_offer_confirmations;
create policy "Participants can view their group's offer confirmations" on public.group_plan_offer_confirmations for select to public
  using (is_group_plan_participant(proposal_id, auth.uid()));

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
  join profiles pr on pr.id = r.user_id;

  return jsonb_build_object('planId', v_plan.id, 'title', v_plan.title, 'participants', v_participants);
end;
$function$
;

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
  where po.plan_id = v_plan.id;

  return jsonb_build_object(
    'planId', v_plan.id,
    'hostId', v_plan.created_by,
    'hostName', v_host_name,
    'isHost', v_plan.created_by = auth.uid(),
    'organizers', v_organizers
  );
end;
$function$
;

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
    ), '[]'::jsonb),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'activityType', o.activity_type,
        'label', o.label,
        'proposedBy', o.proposed_by,
        'voteCount', (select count(*) from occasion_group_plan_votes v where v.option_id = o.id),
        'myVote', exists (select 1 from occasion_group_plan_votes v where v.option_id = o.id and v.voter_id = auth.uid())
      ) order by o.created_at)
      from occasion_group_plan_options o
      where o.group_plan_id = plan_id_param
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$function$
;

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
$function$
;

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

  if v_plan.who_for_friend_id is not null then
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
$function$
;

drop function if exists private._is_blocked_pair(uuid, uuid);
