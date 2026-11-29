-- Rollback of 20270448 (group-plan chat screened after delivery). REOPENS: plan chat is report-based again, an
-- 'uncertain' group-chat verdict is queued for a person again, a chat check gives up after 48 tries, no backlog alert.
-- Refuses while a plan message is hidden (dropping the column would show it to everyone again); decide those first.
do $guard$
begin
  if exists (select 1 from public.plan_messages where moderation_state = 'hidden') then
    raise exception '20270448 rollback: hidden plan chat messages exist; decide them in Admin content review first'
      using hint = 'hidden_plan_messages';
  end if;
end $guard$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'check-group-chat-backlog';
  end if;
end $$;
delete from private.monitored_moderation_jobs where jobname = 'check-group-chat-backlog';
update private.screening_outages set recovered_at = now() where provider = 'job:group-chat-screening' and recovered_at is null;
drop function if exists private.check_ugc_chat_backlog();

delete from private.ugc_chat_queue where target_table = 'plan_messages';
update private.ugc_held_items set status = 'superseded' where target_table = 'plan_messages' and status = 'pending';
delete from private.ugc_held_items where target_table = 'plan_messages';

drop trigger if exists zzz_screen_chat_state on public.plan_messages;
drop trigger if exists zzz_screen_chat_after_insert on public.plan_messages;
drop policy if exists "Hidden plan chat only to its sender" on public.plan_messages;
alter table public.plan_messages drop column if exists moderation_state;

-- 20270373's bodies
-- Group chat: claim a batch (a claim older than 5 minutes is taken again).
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
    ) m on true;
  -- a queued message that no longer exists (deleted) has nothing to screen
  update private.ugc_chat_queue q set status = 'done', last_error = 'message no longer exists'
   where q.status = 'claimed' and q.claimed_at > now() - interval '1 minute'
     and not exists (select 1 from community_messages where q.target_table = 'community_messages' and id = q.message_id)
     and not exists (select 1 from gathering_messages where q.target_table = 'gathering_messages' and id = q.message_id);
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
  else
    select sender_id, body into v_sender, v_body from gathering_messages where id = q.message_id;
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
    elsif p_risk in ('medium', 'uncertain') then
      insert into private.ugc_held_items (author_id, target_table, target_id, field, held_value, kind, reason)
      values (v_sender, q.target_table, q.message_id, 'body', to_jsonb(v_body), 'chat_review', p_risk || ':' || array_to_string(coalesce(p_categories, '{}'), ','));
      v_result := 'review';
    end if;
  end if;
  update private.ugc_chat_queue set status = 'done', last_error = null where id = p_queue_id;
  return v_result;
end;
$function$;

create or replace function public.fail_ugc_chat_screening(p_queue_id bigint, p_error text)
returns void
language sql
security definer
set search_path to 'private', 'public'
as $function$
  update private.ugc_chat_queue
     set attempts = attempts + 1,
         status = case when attempts + 1 >= 48 then 'gave_up' else 'pending' end,
         next_attempt_at = now() + make_interval(mins => least(5 * (attempts + 1), 60)),
         last_error = left(p_error, 300)
   where id = p_queue_id and status = 'claimed';
$function$;

-- 20270443's body
create or replace function private.moderation_job_dependency(job_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when job_param in ('resweep-business-content', 'submit-business-content-resweeps', 'apply-business-content-resweeps',
                       'retry-offer-screening', 'screen-group-chat') then 'anthropic'
    end;
$$;
revoke all on function private.moderation_job_dependency(text) from public, anon, authenticated;

alter table private.ugc_chat_queue drop constraint if exists ugc_chat_queue_target_table_check;
alter table private.ugc_chat_queue add constraint ugc_chat_queue_target_table_check
  check (target_table in ('community_messages', 'gathering_messages'));
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages',
  'business_requests', 'business_partnership_requests', 'business_messages'));
