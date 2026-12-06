-- Rollback of 20270456: both builders get back the text they sent before (sender name + first 100 characters for every
-- account), the helper and the column go. A choice people made is lost with the column.
CREATE OR REPLACE FUNCTION public.notify_new_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  recipient uuid;
  recipient_wants_notif boolean;
  sender_name text;
  notif_body text;
begin
  select case when m.user_a = new.sender_id then m.user_b else m.user_a end
  into recipient
  from matches m where m.id = new.match_id;
  select notify_dating into recipient_wants_notif from profiles where id = recipient;
  select display_name into sender_name from profiles where id = new.sender_id;

  notif_body := case
    when new.gathering_id is not null then 'Shared a gathering'
    when new.audio_url is not null then 'Sent a voice message'
    when new.media_url is not null then 'Sent a photo'
    when new.gif_url is not null then 'Sent a GIF'
    when new.body is not null and new.body != '' then left(new.body, 100)
    else 'Sent a message'
  end;

  if recipient_wants_notif then
    perform public._send_push(recipient, coalesce(sender_name, 'New message'), notif_body, jsonb_build_object('type', 'message', 'match_id', new.match_id));
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.notify_plan_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_plan record;
  v_sender_name text;
  v_body text;
  r record;
begin
  select id, title, resulting_business_request_id into v_plan from plans where id = new.plan_id;
  if v_plan.id is null then
    return new;
  end if;
  select display_name into v_sender_name from profiles where id = new.sender_id;
  v_body := coalesce(v_sender_name, 'Someone') || ': ' ||
    case when new.body is not null and btrim(new.body) <> '' then left(new.body, 100) else 'Sent a message' end;

  for r in select p.user_id from public._plan_participant_rows(new.plan_id) p where p.user_id <> new.sender_id loop
    if public.is_blocked(new.sender_id, r.user_id) then
      continue;
    end if;
    perform public._send_push(
      r.user_id,
      coalesce(nullif(btrim(v_plan.title), ''), 'Your plan'),
      v_body,
      jsonb_build_object('type', 'plan_message', 'plan_id', v_plan.id,
        'business_request_id', v_plan.resulting_business_request_id),
      'plan_message:' || v_plan.id || ':' || r.user_id || ':' || floor(extract(epoch from new.created_at) / 120)::bigint
    );
  end loop;
  return new;
end;
$function$;

drop function if exists private.message_push_text(uuid, text, text, boolean);
drop function if exists private.message_push_text(uuid, text, text);
revoke update (show_message_previews) on public.profiles from authenticated;
alter table public.profiles drop column if exists show_message_previews;
