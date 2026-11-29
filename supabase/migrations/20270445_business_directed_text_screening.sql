-- Business-directed text is screened BEFORE a business can read it (owner, 2026-11-29, M8: mandatory pre-launch; never
-- reports alone, never only the app's check). Staged after 20270444; own deploy approval, number order; needs 20270373 live
-- (its screening rows, review queue and edge function are reused, nothing re-implemented).
-- release-gate: needs-build 89
--
-- Before: three texts a customer writes reach a business with only the app's moderate-text check in front of them, so a
-- direct API call delivered anything:
--   business_requests.note_for_business          (a request to ONE business, item 29; shown in its Opportunity)
--   business_partnership_requests.message        (a host asking a business to partner on a gathering / community)
--   business_messages.body, from_business = false (a customer writing to a business they follow)
-- Now each goes through 20270373's gate, enforced by the database on every write path (app, RPC, direct API):
--   * no screening row for THIS author + THIS exact text (screen-user-content, sha256 of the trimmed text) = refused, hint
--     'screening_required', nothing written; refused by the classifier = hint 'content_not_allowed'.
--   * publish = delivered as today.
--   * hold (medium / uncertain risk, or any language not yet calibrated: until calibration that is EVERY text) = never
--     reaches the business until a person approves it:
--       a note / message on a request = the request (or partnership request) goes through WITHOUT the text; the text waits
--         in private.ugc_held_items and is applied to that row when an admin approves (20270373's review screen + function);
--       a message = stored with moderation_state 'held': only its sender (and admins) can read it; no business alert; an
--         approval makes it visible and sends the alert then; a rejection keeps it hidden from the business for good.
-- The screening service down = the app can't get a row = the write is refused (fail closed); the app keeps what was typed
-- and offers Try again (screenUserContent 'unavailable'). Server writes (service role, cron, the review apply) are exempt
-- exactly as in 20270373.
-- Not changed: business -> customer messages (business-authored; 20270415 owner decision), the closed lists
-- (requested_items, dietary), structured fields, who can message whom, the 5-minute alert window, blocks.
-- Builds <= 88 screen these with moderate-text only, so after this migration their note / partnership message / customer
-- message writes are refused with their existing error: deploy only once every device runs build 89+ (M9).

-- ---- the held-items queue learns the three targets ----
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages',
  'business_requests', 'business_partnership_requests', 'business_messages'));

-- ---- notes on a request / a partnership request ----
-- tg_argv[0] = the text column. Insert: a held text is removed from the row (the row is written without it) and parked.
-- Update: a changed text is screened the same way; a held change keeps the earlier text.
create or replace function private.ugc_screen_business_text()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  f text := tg_argv[0];
  v_new jsonb := to_jsonb(new);
  v_text text := v_new ->> f;
begin
  if private.ugc_writes_exempt() then return new; end if;
  if tg_op = 'UPDATE' and (v_new -> f) is not distinct from (to_jsonb(old) -> f) then return new; end if;
  if private.ugc_require(v_text, false) = 'hold' then
    perform private.ugc_hold(tg_table_name, new.id, f, to_jsonb(v_text), 'edit', 'held');
    new := jsonb_populate_record(new, jsonb_build_object(f, case when tg_op = 'UPDATE' then to_jsonb(old) -> f else 'null'::jsonb end));
  elsif tg_op = 'UPDATE' then
    perform private.ugc_supersede(tg_table_name, new.id, f);
  end if;
  return new;
end;
$function$;
revoke all on function private.ugc_screen_business_text() from public, anon, authenticated;

drop trigger if exists zzz_screen_business_text on public.business_requests;
create trigger zzz_screen_business_text before insert or update of note_for_business on public.business_requests
  for each row execute function private.ugc_screen_business_text('note_for_business');
drop trigger if exists zzz_screen_business_text on public.business_partnership_requests;
create trigger zzz_screen_business_text before insert or update of message on public.business_partnership_requests
  for each row execute function private.ugc_screen_business_text('message');

-- ---- customer -> business messages ----
alter table public.business_messages add column if not exists moderation_state text not null default 'visible';
alter table public.business_messages drop constraint if exists business_messages_moderation_state_check;
alter table public.business_messages add constraint business_messages_moderation_state_check
  check (moderation_state in ('visible', 'held', 'hidden'));

create or replace function private.ugc_screen_business_message()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if private.ugc_writes_exempt() then return new; end if;
  if tg_op = 'INSERT' then
    new.moderation_state := 'visible';  -- never the client's own value
    if new.from_business then return new; end if;
    if private.ugc_require(new.body, false) = 'hold' then
      perform private.ugc_hold('business_messages', new.id, 'body', to_jsonb(new.body), 'chat_hidden', 'held');
      new.moderation_state := 'held';
    end if;
    return new;
  end if;
  -- no client path edits a message; if one ever does, it can't change the state or the text
  new.moderation_state := old.moderation_state;
  if new.body is distinct from old.body then
    raise exception 'A message can''t be changed after it''s sent.' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function private.ugc_screen_business_message() from public, anon, authenticated;

drop trigger if exists zzz_screen_business_message on public.business_messages;
create trigger zzz_screen_business_message before insert or update on public.business_messages
  for each row execute function private.ugc_screen_business_message();

-- Only visible messages reach the business side; the sender always sees their own (restrictive: every existing rule,
-- incl. blocks and who is in the conversation, still applies).
drop policy if exists "Held customer messages stay with their sender" on public.business_messages;
create policy "Held customer messages stay with their sender" on public.business_messages
  as restrictive for select to authenticated
  using (moderation_state = 'visible' or sender_id = auth.uid() or public.check_is_admin(auth.uid()));

-- The one definer reader of the inbox: business side, so only visible messages.
create or replace function public.get_business_conversations_summary(partner_id_param uuid)
returns table (
  conversation_with_id uuid,
  display_name text,
  last_message text,
  last_at timestamptz,
  last_from_business boolean
)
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
  where m.partner_id = partner_id_param and m.moderation_state = 'visible'
  order by m.conversation_with_id, m.created_at desc
  limit 500;
end;
$$;
revoke all on function public.get_business_conversations_summary(uuid) from public, anon;
grant execute on function public.get_business_conversations_summary(uuid) to authenticated;

-- The 20270428 alert: only for a visible message; a held one alerts when it is approved (the update below).
do $$
begin
  if to_regprocedure('private._alert_business_message()') is not null then
    drop trigger if exists zz_alert_business_message on public.business_messages;
    create trigger zz_alert_business_message after insert on public.business_messages
      for each row when (new.from_business = false and new.moderation_state = 'visible')
      execute function private._alert_business_message();
    drop trigger if exists zz_alert_business_message_approved on public.business_messages;
    create trigger zz_alert_business_message_approved after update of moderation_state on public.business_messages
      for each row when (new.from_business = false and old.moderation_state = 'held' and new.moderation_state = 'visible')
      execute function private._alert_business_message();
  end if;
end $$;

-- ---- the review decision applies an approved note / message (20270373's function; only these branches are new) ----
create or replace function private.ugc_apply_business_text(p_table text, p_field text, p_id uuid, p_value jsonb)
returns void
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if (p_table, p_field) = ('business_requests', 'note_for_business') then
    update public.business_requests set note_for_business = p_value #>> '{}' where id = p_id;
  elsif (p_table, p_field) = ('business_partnership_requests', 'message') then
    update public.business_partnership_requests set message = p_value #>> '{}' where id = p_id;
  end if;
end;
$function$;
revoke all on function private.ugc_apply_business_text(text, text, uuid, jsonb) from public, anon, authenticated;

do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
  v_anchor text := '      end if;
      perform private.ugc_record_approval(h.author_id, h.target_table, h.field, h.held_value);
    elsif h.kind = ''new_row'' then';
begin
  if position('ugc_apply_business_text' in v_src) > 0 then return; end if;
  if position(v_anchor in v_src) = 0 then
    raise exception '20270445: admin_decide_held_user_content is not the 20270373 body; re-check before applying';
  end if;
  execute replace(v_src, v_anchor, '      elsif h.target_table in (''business_requests'', ''business_partnership_requests'') then
        perform private.ugc_apply_business_text(h.target_table, h.field, h.target_id, h.held_value);
' || v_anchor);
end $patch$;
