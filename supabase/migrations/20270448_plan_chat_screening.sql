-- Group-plan chat screened after delivery (owner, 2026-11-29; revises the 2026-10-31 "report-based" decision for group
-- conversations). Staged after 20270447; own deploy approval, in number order. Reuses 20270373's chat queue, classifier,
-- held-items queue and admin decision (never a second system); 20270443's monitor alerts on it.
--
-- 1. plan_messages joins community_messages + gathering_messages: a message is delivered at once (no pre-delivery wait),
--    an AFTER INSERT/UPDATE-of-body trigger queues it, the existing cron + screen-user-content's chat batch screen it:
--    high = hidden from everyone but its sender and kept for an admin; medium = visible, queued for an admin; low = nothing.
--    The client can't set or change moderation_state (same guard as the other two chats).
-- 2. Ordinary conversation is left alone: for ALL group chats an 'uncertain' verdict is now recorded only (no person reads
--    the message). Admins only see a private group message on a real (medium/high) signal or a report (0355 unchanged).
-- 3. A queued check is never silently dropped: retries no longer give up after 48 tries (they keep going, at most hourly);
--    a backlog watchdog (cron every 5 minutes) opens ONE admin incident when any message has waited 30 minutes, through
--    20270443's rules (once, a reminder per 24 h, one recovery alert; suppressed while the Anthropic outage is open, so one
--    cause = one alert). Duplicates: one queue row per message (unique), batches claimed with SKIP LOCKED, a result only
--    for a claimed row.
-- 4. Not changed: blocks, reports + evidence (0355), the plan chat push (sent at delivery, 20270298), 1:1 messages
--    (report-based), retention (queue 7 days, screening records 30 days, decided items 12 months: 20270373's purge).

alter table public.plan_messages add column if not exists moderation_state text not null default 'visible'
  check (moderation_state in ('visible', 'hidden'));
grant select (moderation_state) on public.plan_messages to authenticated;

create policy "Hidden plan chat only to its sender" on public.plan_messages as restrictive for select to public
  using (moderation_state = 'visible' or sender_id = auth.uid());

alter table private.ugc_chat_queue drop constraint if exists ugc_chat_queue_target_table_check;
alter table private.ugc_chat_queue add constraint ugc_chat_queue_target_table_check
  check (target_table in ('community_messages', 'gathering_messages', 'plan_messages'));
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages',
  'business_requests', 'business_partnership_requests', 'business_messages', 'plan_messages'));

drop trigger if exists zzz_screen_chat_state on public.plan_messages;
create trigger zzz_screen_chat_state before insert or update on public.plan_messages
  for each row execute function private.ugc_chat_state_guard();
drop trigger if exists zzz_screen_chat_after_insert on public.plan_messages;
create trigger zzz_screen_chat_after_insert after insert or update of body on public.plan_messages
  for each row execute function private.ugc_enqueue_chat();

create or replace function public.claim_ugc_chat_batch(p_limit integer default 20)
returns table (queue_id bigint, target_table text, message_id uuid, sender_id uuid, body text)
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  return query
  with due as (
    select q.id from private.ugc_chat_queue q
     where (q.status = 'pending' and q.next_attempt_at <= now())
        or (q.status = 'claimed' and q.claimed_at < now() - interval '5 minutes')
     order by q.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ), claimed as (
    update private.ugc_chat_queue q set status = 'claimed', claimed_at = now()
      from due where q.id = due.id
    returning q.id, q.target_table, q.message_id
  )
  select c.id, c.target_table, c.message_id, m.sender_id, m.body
    from claimed c
    join lateral (
      select cm.sender_id, cm.body from community_messages cm where c.target_table = 'community_messages' and cm.id = c.message_id
      union all
      select gm.sender_id, gm.body from gathering_messages gm where c.target_table = 'gathering_messages' and gm.id = c.message_id
      union all
      select pm.sender_id, pm.body from plan_messages pm where c.target_table = 'plan_messages' and pm.id = c.message_id
    ) m on true;
  -- a queued message that no longer exists (deleted) has nothing to screen
  update private.ugc_chat_queue q set status = 'done', last_error = 'message no longer exists'
   where q.status = 'claimed' and q.claimed_at > now() - interval '1 minute'
     and not exists (select 1 from community_messages where q.target_table = 'community_messages' and id = q.message_id)
     and not exists (select 1 from gathering_messages where q.target_table = 'gathering_messages' and id = q.message_id)
     and not exists (select 1 from plan_messages where q.target_table = 'plan_messages' and id = q.message_id);
end;
$function$;

create or replace function public.record_ugc_chat_screening(p_queue_id bigint, p_risk text, p_categories text[], p_languages text[],
  p_reasoning text, p_model text)
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  q record;
  v_sender uuid;
  v_body text;
  v_result text := 'none';
begin
  select * into q from private.ugc_chat_queue where id = p_queue_id and status = 'claimed' for update;
  if not found then return 'not_claimed'; end if;
  if q.target_table = 'community_messages' then
    select sender_id, body into v_sender, v_body from community_messages where id = q.message_id;
  elsif q.target_table = 'gathering_messages' then
    select sender_id, body into v_sender, v_body from gathering_messages where id = q.message_id;
  else
    select sender_id, body into v_sender, v_body from plan_messages where id = q.message_id;
  end if;
  if v_sender is not null then
    insert into private.ugc_screenings (user_id, text_sha256, is_name, kind, source, risk_tier, categories, languages, outcome,
      model, reasoning, valid_until)
    values (v_sender, private.ugc_text_sha(v_body), false, 'group_chat', 'chat', p_risk, coalesce(p_categories, '{}'),
      coalesce(p_languages, '{}'), private.ugc_outcome_for(p_risk, p_languages, false), left(p_model, 80),
      left(p_reasoning, 600), now());  -- a record only: never usable for a public write
    if p_risk = 'high' then
      execute format('update public.%I set moderation_state = ''hidden'' where id = $1', q.target_table) using q.message_id;
      insert into private.ugc_held_items (author_id, target_table, target_id, field, held_value, kind, reason)
      values (v_sender, q.target_table, q.message_id, 'body', to_jsonb(v_body), 'chat_hidden', 'high:' || array_to_string(coalesce(p_categories, '{}'), ','));
      v_result := 'hidden';
    elsif p_risk = 'medium' then
      -- 20270448: 'uncertain' is no longer queued for a person (a private conversation is read only on a real signal)
      insert into private.ugc_held_items (author_id, target_table, target_id, field, held_value, kind, reason)
      values (v_sender, q.target_table, q.message_id, 'body', to_jsonb(v_body), 'chat_review', p_risk || ':' || array_to_string(coalesce(p_categories, '{}'), ','));
      v_result := 'review';
    end if;
  end if;
  update private.ugc_chat_queue set status = 'done', last_error = null where id = p_queue_id;
  return v_result;
end;
$function$;

-- Never gives up: back off 5, 10, ... minutes, then hourly, for as long as it takes (the backlog watchdog alerts).
create or replace function public.fail_ugc_chat_screening(p_queue_id bigint, p_error text)
returns void
language sql
security definer
set search_path to 'private', 'public'
as $function$
  update private.ugc_chat_queue
     set attempts = attempts + 1,
         status = 'pending',
         next_attempt_at = now() + make_interval(mins => least(5 * (attempts + 1), 60)),
         last_error = left(p_error, 300)
   where id = p_queue_id and status = 'claimed';
$function$;

-- Rows an earlier version gave up on (none on production: 0373 never ran there) go back to the queue.
update private.ugc_chat_queue set status = 'pending', next_attempt_at = now() where status = 'gave_up';

-- The backlog watchdog: one incident while any group-chat message has waited 30 minutes for its check.
create or replace function private.check_ugc_chat_backlog()
returns boolean
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_late boolean;
begin
  select exists (select 1 from private.ugc_chat_queue
                  where status in ('pending', 'claimed') and created_at < now() - interval '30 minutes') into v_late;
  if v_late then
    perform private._record_service_result('job:group-chat-screening', 'job:group-chat-screening', false, 'job_failed', null,
      interval '1 hour', true);
  else
    perform private._record_service_result('job:group-chat-screening', 'job:group-chat-screening', true, null, null);
  end if;
  return v_late;
end;
$function$;
revoke all on function private.check_ugc_chat_backlog() from public, anon, authenticated;

create or replace function private.moderation_job_dependency(job_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when job_param in ('resweep-business-content', 'submit-business-content-resweeps', 'apply-business-content-resweeps',
                       'retry-offer-screening', 'screen-group-chat', 'group-chat-screening') then 'anthropic'
    end;
$$;
revoke all on function private.moderation_job_dependency(text) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'check-group-chat-backlog';
    perform cron.schedule('check-group-chat-backlog', '*/5 * * * *', 'select private.check_ugc_chat_backlog()');
  end if;
end $$;
insert into private.monitored_moderation_jobs (jobname, every) values ('check-group-chat-backlog', interval '5 minutes')
on conflict (jobname) do update set every = excluded.every;
