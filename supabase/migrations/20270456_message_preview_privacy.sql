-- Message previews are off unless the person turns them on (owner, 2026-12-06, Round 6: "Show message previews" in the
-- existing notification settings; new accounts generic; enforced before the payload reaches the push provider).
-- Found (replay through 20270455): exactly two push builders put message content or the sender into a notification:
--   * notify_new_message (1:1 chat): title = sender's name, body = first 100 characters (or "Sent a photo" etc.);
--   * notify_plan_message (group-plan chat): title = the plan's title, body = "{sender}: {first 100 characters}".
-- Every other chat push is already generic (business conversation: "New message from a customer" / "Open it to read and
-- reply."); gathering and community chats send no push.
-- Disappearing messages (a 1:1 chat with matches.disappearing_mode '24h' or 'instant', or the older
-- disappearing_messages_enabled flag): ALWAYS generic, whatever the preview setting (owner, 2026-12-06), so no copy of a
-- disappearing message's text or sender ever sits in push_outbox or a phone's notification list after the message is gone.
-- Now:
--   * profiles.show_message_previews boolean NOT NULL DEFAULT false: every account, new and existing, starts with previews
--     OFF. Only the owner can read it (not in 20270348's column allowlist; get_my_profile returns it) and change it
--     (column UPDATE grant).
--   * ONE rule private.message_push_text(recipient, title, body, force_generic): previews on and not a disappearing chat =
--     the text the builder made; otherwise (off, no profile, or disappearing) = title 'Nearby', body 'You have a new message.' Both builders call it per recipient, BEFORE _send_push,
--     so with previews off no message text, sender name or plan title is ever written to push_outbox or sent to Expo.
--     The data payload keeps only ids (match_id / plan_id / business_request_id) for the tap to open the right chat.
--   * Builder bodies otherwise copied verbatim from the replay (20270331 / 20270298 + later grant migrations): same
--     recipients, switches, blocks, dedupe keys.
-- Client: Settings > Notifications > Messages shows the switch only when the column exists (builds <= 89 never send it;
-- their notifications simply become generic). Rollback: scripts/rollback/20270456_message_preview_privacy.rollback.sql.

alter table public.profiles add column if not exists show_message_previews boolean not null default false;
comment on column public.profiles.show_message_previews is
  'Owner choice: notifications show the sender and message text. Default false (generic "You have a new message."). 20270456.';
grant update (show_message_previews) on public.profiles to authenticated;

create or replace function private.message_push_text(p_recipient uuid, p_title text, p_body text, p_force_generic boolean,
                                                      out title text, out body text)
language sql stable security definer set search_path = public as $$
  with v as (select not coalesce(p_force_generic, true)
                    and coalesce((select p.show_message_previews from public.profiles p where p.id = p_recipient), false) as show)
  select case when v.show then p_title else 'Nearby' end,
         case when v.show then p_body else 'You have a new message.' end
    from v;
$$;
revoke all on function private.message_push_text(uuid, text, text, boolean) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_new_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  recipient uuid;
  recipient_wants_notif boolean;
  v_disappearing boolean;
  sender_name text;
  notif_body text;
  v_push record;
begin
  select case when m.user_a = new.sender_id then m.user_b else m.user_a end,
         coalesce(m.disappearing_mode, 'off') <> 'off' or coalesce(m.disappearing_messages_enabled, false)
  into recipient, v_disappearing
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
    v_push := private.message_push_text(recipient, coalesce(sender_name, 'New message'), notif_body, coalesce(v_disappearing, true));
    perform public._send_push(recipient, v_push.title, v_push.body, jsonb_build_object('type', 'message', 'match_id', new.match_id));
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
  v_push record;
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
    v_push := private.message_push_text(r.user_id, coalesce(nullif(btrim(v_plan.title), ''), 'Your plan'), v_body, false);
    perform public._send_push(
      r.user_id,
      v_push.title,
      v_push.body,
      jsonb_build_object('type', 'plan_message', 'plan_id', v_plan.id,
        'business_request_id', v_plan.resulting_business_request_id),
      'plan_message:' || v_plan.id || ':' || r.user_id || ':' || floor(extract(epoch from new.created_at) / 120)::bigint
    );
  end loop;
  return new;
end;
$function$;
