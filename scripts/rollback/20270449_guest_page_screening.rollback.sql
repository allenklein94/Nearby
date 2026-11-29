-- Rollback of 20270449 (guest invitation pages). REOPENS the gap: the two signed-out guest pages show any host-typed text
-- again, including text the checker refused or an admin kept off the page. Refuses while any text currently on a live guest
-- page is not approved (it would become public at once), unless the owner set nearby.guest_text_rollback_approved = 'on' in
-- this transaction after reviewing those texts.
do $guard$
begin
  if coalesce(current_setting('nearby.guest_text_rollback_approved', true), '') <> 'on' and exists (
       select 1 from private.guest_page_texts() t
        where not exists (select 1 from private.guest_text_decisions d where d.target_table = t.target_table
                            and d.target_id = t.target_id and d.field = t.field
                            and d.text_sha256 = private.ugc_text_sha(t.value) and d.status = 'approved')) then
    raise exception '20270449 rollback: unscreened, refused or held text is on a live guest page; rolling back would publish it'
      using hint = 'unscreened_guest_text';
  end if;
end $guard$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('screen-guest-pages', 'check-guest-page-backlog', 'purge-guest-page-moderation');
  end if;
end $$;
delete from private.monitored_moderation_jobs where jobname in ('screen-guest-pages', 'check-guest-page-backlog');
update private.screening_outages set recovered_at = now() where provider in ('job:guest-page-screening', 'job:screen-guest-pages', 'job:check-guest-page-backlog') and recovered_at is null;

do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
  v_i integer := position('    elsif h.kind = ''guest_text'' then' in v_src);
  v_j integer := position('    elsif h.kind = ''chat_hidden'' and p_approve then' in v_src);
begin
  if v_i > 0 and v_j > v_i then
    execute substr(v_src, 1, v_i - 1) || substr(v_src, v_j);
  end if;
end $patch$;

update private.ugc_held_items set status = 'superseded' where kind = 'guest_text' and status = 'pending';
delete from private.ugc_held_items where kind = 'guest_text';

-- the 20261126 / 20270133 bodies
create or replace function public.get_public_occasion_group_plan_guest_view(token_param uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
$function$;

create or replace function public.get_public_shared_night(token_param uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
$function$;

drop function if exists private._guest_night_stops_json(uuid);
drop function if exists public.claim_guest_text_batch(integer);
drop function if exists public.record_guest_text_screening(bigint, text, text[], text[], text, text);
drop function if exists public.fail_guest_text_screening(bigint, text);
drop function if exists private.guest_text_kick();
drop function if exists private.check_guest_text_backlog();
drop function if exists private.purge_guest_text_moderation();
drop function if exists private.queue_guest_texts();
drop function if exists private.guest_text_pending(text, uuid, text, text);
drop function if exists private.guest_text(text, uuid, text, text);
drop function if exists private.guest_page_texts();
drop table if exists private.guest_text_queue;
drop table if exists private.guest_text_decisions;

-- 20270448's body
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

alter table private.ugc_held_items drop constraint if exists ugc_held_items_kind_check;
alter table private.ugc_held_items add constraint ugc_held_items_kind_check
  check (kind in ('new_row', 'edit', 'chat_hidden', 'chat_review'));
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages',
  'business_requests', 'business_partnership_requests', 'business_messages', 'plan_messages'));
