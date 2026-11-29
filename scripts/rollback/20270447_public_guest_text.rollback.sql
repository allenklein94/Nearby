-- Rollback of 20270447 (public guest text). Restores the three readers exactly as before (20261126 / 20270133 / 20270373
-- era bodies) and drops the record + triggers. Effect: the two signed-out guest pages print creator text unscreened again
-- and a held gathering's title on a shared night: only with the owner's explicit approval.
drop trigger if exists zzz_note_public_guest_text on public.plans;
drop trigger if exists zzz_note_public_guest_text on public.occasion_group_plans;
drop trigger if exists zzz_note_public_guest_text on public.occasion_group_plan_options;
CREATE OR REPLACE FUNCTION public.get_public_occasion_group_plan_guest_view(token_param uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_result jsonb;
begin
  select jsonb_build_object(
    'planId', p.id,
    'occasionType', p.occasion_type,
    'title', p.title,
    'whoForName', p.who_for_name,
    'hostDisplayName', h.display_name,
    'whenPreset', p.when_preset,
    'scheduledDate', p.scheduled_date,
    'planStatus', p.status,
    'guestName', pp.guest_name,
    'guestStatus', pp.status,
    'decidedActivityType', case when p.status in ('decided', 'fulfilled') then o.activity_type else null end,
    'decidedLabel', case when p.status in ('decided', 'fulfilled') then o.label else null end
  )
  into v_result
  from occasion_group_plan_participants pp
  join occasion_group_plans p on p.id = pp.group_plan_id
  join profiles h on h.id = p.host_id
  left join occasion_group_plan_options o on o.id = p.winning_option_id
  where pp.guest_token = token_param and pp.user_id is null;

  return v_result;
end;
$$;

CREATE OR REPLACE FUNCTION public.get_public_shared_night(token_param uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_result jsonb;
begin
  select jsonb_build_object(
    'title', p.title,
    'status', p.status,
    'nightDate', (p.scheduled_at at time zone 'UTC')::date,
    'hostDisplayName', h.display_name,
    'guestName', s.guest_name,
    'expiresAt', s.expires_at,
    'stops', public._night_stops_json(p.id))
  into v_result
  from plan_shares s
  join plans p on p.id = s.plan_id and p.plan_type = 'experience'
  join profiles h on h.id = p.created_by
  where s.guest_token = token_param and s.user_id is null and (s.expires_at is null or s.expires_at > now());
  return v_result;
end;
$$;

CREATE OR REPLACE FUNCTION public._night_stops_json(plan_id_param uuid) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'order', s.sort_order,
      'componentLabel', s.component_label,
      'stopType', s.stop_type,
      'title', case when s.stop_type = 'gathering'
                    then coalesce((select g.title from gatherings g where g.id = s.ref_id and g.is_public is true and g.visibility = 'everyone'), 'A gathering')
                    else coalesce((select ba.title from business_availability ba where ba.id = s.ref_id), s.title) end,
      'subtitle', case when s.stop_type = 'gathering'
                       then (select s.subtitle from gatherings g where g.id = s.ref_id and g.is_public is true and g.visibility = 'everyone')
                       else coalesce((select bp.name from brand_partners bp where bp.id = s.partner_id), s.subtitle) end,
      'state', case
        when s.stop_type = 'gathering' then
          case when exists (select 1 from gathering_interest gi join plans pl on pl.id = s.plan_id
                             where gi.gathering_id = s.ref_id and gi.user_id = pl.created_by and gi.status = 'approved')
               then 'booked' else 'chosen' end
        when s.request_id is null then 'chosen'
        else coalesce((
          select case c.status
                   when 'cancelled' then 'cancelled'
                   when 'completed' then 'done'
                   when 'confirmed' then 'booked'
                   else case when exists (select 1 from business_request_offers o where o.request_id = s.request_id and o.status = 'offered')
                             then 'offer_received' else 'requested' end
                 end
          from plans c where c.parent_plan_id = s.plan_id and c.resulting_business_request_id = s.request_id limit 1
        ), 'requested')
      end) order by s.sort_order), '[]'::jsonb)
  from plan_stops s where s.plan_id = plan_id_param;
$$;

drop function if exists private.public_guest_text_or_null(text, uuid, text, text);
drop function if exists private.note_public_guest_text();
drop function if exists private.public_guest_template_titles();
drop function if exists private.public_guest_template_labels();
drop table if exists private.public_guest_text;
