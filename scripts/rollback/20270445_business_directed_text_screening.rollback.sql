-- Rollback of 20270445 (business-directed text screened before delivery). REOPENS the gap: notes, partnership messages and
-- customer messages reach a business with only the app's check. Refuses while any customer message is held or hidden
-- (dropping the column would deliver it) or any note / message still waits for review, unless
-- nearby.business_text_rollback_approved = 'true' is set in this transaction; then those never-delivered messages are
-- DELETED (export them first: scripts/live-verify has no copy) and the waiting notes stay undelivered (their held items are
-- marked superseded).
do $$
begin
  if (exists (select 1 from public.business_messages where moderation_state <> 'visible')
      or exists (select 1 from private.ugc_held_items where status = 'pending'
                  and target_table in ('business_requests', 'business_partnership_requests', 'business_messages')))
     and coalesce(current_setting('nearby.business_text_rollback_approved', true), '') <> 'true' then
    raise exception 'Held business-directed text exists: export it and set nearby.business_text_rollback_approved first'
      using hint = 'held_business_text_present';
  end if;
end $$;
delete from public.business_messages where moderation_state <> 'visible';
update private.ugc_held_items set status = 'superseded'
 where status = 'pending' and target_table in ('business_requests', 'business_partnership_requests', 'business_messages');

-- the review function: back to the 20270373 body (the two inserted lines removed)
do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
  v_ins text := '      elsif h.target_table in (''business_requests'', ''business_partnership_requests'') then
        perform private.ugc_apply_business_text(h.target_table, h.field, h.target_id, h.held_value);
';
begin
  if position(v_ins in v_src) > 0 then execute replace(v_src, v_ins, ''); end if;
end $patch$;
drop function if exists private.ugc_apply_business_text(text, text, uuid, jsonb);

do $$
begin
  if to_regprocedure('private._alert_business_message()') is not null then
    drop trigger if exists zz_alert_business_message_approved on public.business_messages;
    drop trigger if exists zz_alert_business_message on public.business_messages;
    create trigger zz_alert_business_message after insert on public.business_messages
      for each row when (new.from_business = false) execute function private._alert_business_message();
  end if;
end $$;

create or replace function public.get_business_conversations_summary(partner_id_param uuid)
returns table (conversation_with_id uuid, display_name text, last_message text, last_at timestamptz, last_from_business boolean)
language plpgsql
stable security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from profiles
    where id = auth.uid() and managed_partner_id = partner_id_param
  ) then
    return;
  end if;

  return query
  select distinct on (m.conversation_with_id)
    m.conversation_with_id,
    p.display_name,
    m.body,
    m.created_at,
    m.from_business
  from business_messages m
  join profiles p on p.id = m.conversation_with_id
  where m.partner_id = partner_id_param
  order by m.conversation_with_id, m.created_at desc
  limit 500;
end;
$$;
revoke all on function public.get_business_conversations_summary(uuid) from public, anon;
grant execute on function public.get_business_conversations_summary(uuid) to authenticated;

drop policy if exists "Held customer messages stay with their sender" on public.business_messages;
drop trigger if exists zzz_screen_business_message on public.business_messages;
drop function if exists private.ugc_screen_business_message();
alter table public.business_messages drop constraint if exists business_messages_moderation_state_check;
alter table public.business_messages drop column if exists moderation_state;
drop trigger if exists zzz_screen_business_text on public.business_requests;
drop trigger if exists zzz_screen_business_text on public.business_partnership_requests;
drop function if exists private.ugc_screen_business_text();
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
delete from private.ugc_held_items where target_table in ('business_requests', 'business_partnership_requests', 'business_messages');
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages'));
