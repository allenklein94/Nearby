-- Guest invitation pages screened before public visibility (owner, 2026-11-29). Staged after 20270448; own deploy approval,
-- in number order. Reuses 20270373's classifier (screen-user-content), outcome rule (ugc_outcome_for, language
-- calibration), held-items queue + admin decision, and 20270443's monitor. Server only: no app build needed.
--
-- The two signed-out pages a host can send by secret link (occasion group plan: docs/occasion-invite.html; shared night:
-- docs/shared-night.html) show text people typed on a Nearby-branded page to someone who may not be on Nearby. Every such
-- text is now returned ONLY when the shared checker approved that exact text (sha256 of the normalised text, the same
-- binding as 0373):
--   occasion plan: title, who-for name, each guest name, the decided option's label
--   shared night:  title, each guest name, every stop's label / title / subtitle
-- (the host's display name is already 0373-screened; dates, statuses and activity keys are not free text).
--
-- Enforced at the anon READ, so no write path (app, direct API, direct table, server function, a later edit) can put
-- unscreened text on a page. An edit changes the text's hash, so the new text is screened again; until it is approved the
-- page keeps showing the last approved text of that field (safe: it was screened), or nothing if there never was one, and
-- says details are being checked. A refused or held text is never shown.
--
-- Screening: a sweep (cron every minute) queues every current page text that has no decision yet and hands batches to
-- screen-user-content (mode 'guest_batch'); low + calibrated = approved, high + calibrated = refused, anything else = held
-- for an admin (Admin content review, kind 'guest_text'). An outage keeps it pending (retried for as long as it takes;
-- never gives up); a backlog of 30 minutes opens ONE admin incident via 20270443 (suppressed while Anthropic is down).
-- Duplicates: one queue row and one decision per (row, field, text hash), batches claimed with SKIP LOCKED.
-- Retention: decisions go with their row (daily purge of rows that no longer exist); a superseded decision 12 months after
-- it was decided; the queue 7 days after it is done.

alter table private.ugc_held_items drop constraint if exists ugc_held_items_kind_check;
alter table private.ugc_held_items add constraint ugc_held_items_kind_check
  check (kind in ('new_row', 'edit', 'chat_hidden', 'chat_review', 'guest_text'));
alter table private.ugc_held_items drop constraint if exists ugc_held_items_target_table_check;
alter table private.ugc_held_items add constraint ugc_held_items_target_table_check check (target_table in ('profiles',
  'gatherings', 'communities', 'gathering_questions', 'photo_comments', 'community_messages', 'gathering_messages',
  'business_requests', 'business_partnership_requests', 'business_messages', 'plan_messages',
  'occasion_group_plans', 'occasion_group_plan_participants', 'occasion_group_plan_options', 'plans', 'plan_shares',
  'plan_stops'));

create table if not exists private.guest_text_decisions (
  id bigserial primary key,
  target_table text not null,
  target_id uuid not null,
  field text not null,
  text_sha256 text not null,
  value text not null,
  status text not null check (status in ('approved', 'refused', 'review')),
  risk_tier text,
  categories text[] not null default '{}',
  source text not null default 'classifier' check (source in ('classifier', 'review')),
  decided_at timestamptz not null default now(),
  unique (target_table, target_id, field, text_sha256)
);
create index if not exists guest_text_decisions_field_idx on private.guest_text_decisions (target_table, target_id, field, decided_at desc)
  where status = 'approved';

create table if not exists private.guest_text_queue (
  id bigserial primary key,
  target_table text not null,
  target_id uuid not null,
  field text not null,
  text_sha256 text not null,
  value text not null,
  is_name boolean not null default false,
  author_id uuid,
  status text not null default 'pending' check (status in ('pending', 'claimed', 'done')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (target_table, target_id, field, text_sha256)
);
create index if not exists guest_text_queue_due_idx on private.guest_text_queue (next_attempt_at) where status in ('pending', 'claimed');
revoke all on table private.guest_text_decisions, private.guest_text_queue from public, anon, authenticated;
revoke all on sequence private.guest_text_decisions_id_seq, private.guest_text_queue_id_seq from public, anon, authenticated;

-- Every text currently on a live guest page (ONE list: the sweep queues from it, the journey checks against it).
create or replace function private.guest_page_texts()
returns table (target_table text, target_id uuid, field text, value text, is_name boolean, author_id uuid)
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  with occ as (
    select p.* from occasion_group_plans p
     where exists (select 1 from occasion_group_plan_participants g where g.group_plan_id = p.id and g.user_id is null)
  ), night as (
    select p.* from plans p
     where p.plan_type = 'experience'
       and exists (select 1 from plan_shares s where s.plan_id = p.id and s.user_id is null
                    and (s.expires_at is null or s.expires_at > now()))
  ), t as (
    select 'occasion_group_plans'::text, o.id, 'title'::text, o.title, false, o.host_id from occ o
    union all select 'occasion_group_plans', o.id, 'who_for_name', o.who_for_name, true, o.host_id from occ o
    union all select 'occasion_group_plan_participants', g.id, 'guest_name', g.guest_name, true, o.host_id
      from occ o join occasion_group_plan_participants g on g.group_plan_id = o.id and g.user_id is null
    union all select 'occasion_group_plan_options', x.id, 'label', x.label, false, x.proposed_by
      from occ o join occasion_group_plan_options x on x.id = o.winning_option_id
    union all select 'plans', n.id, 'title', n.title, false, n.created_by from night n
    union all select 'plan_shares', s.id, 'guest_name', s.guest_name, true, n.created_by
      from night n join plan_shares s on s.plan_id = n.id and s.user_id is null and (s.expires_at is null or s.expires_at > now())
    union all select 'plan_stops', st.id, 'component_label', st.component_label, false, n.created_by
      from night n join plan_stops st on st.plan_id = n.id
    union all select 'plan_stops', st.id, 'title', st.title, false, n.created_by
      from night n join plan_stops st on st.plan_id = n.id and st.stop_type <> 'gathering'
    union all select 'plan_stops', st.id, 'subtitle', st.subtitle, false, n.created_by
      from night n join plan_stops st on st.plan_id = n.id
  )
  select * from t where nullif(btrim(coalesce(t.title, '')), '') is not null;
$function$;
revoke all on function private.guest_page_texts() from public, anon, authenticated;

-- What a guest page may show for one field: the text itself once approved; else the field's last approved text; else null.
create or replace function private.guest_text(p_table text, p_id uuid, p_field text, p_value text)
returns text
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select case
    when nullif(btrim(coalesce(p_value, '')), '') is null then null
    when exists (select 1 from private.guest_text_decisions d where d.target_table = p_table and d.target_id = p_id
                   and d.field = p_field and d.text_sha256 = private.ugc_text_sha(p_value) and d.status = 'approved') then p_value
    else (select d.value from private.guest_text_decisions d where d.target_table = p_table and d.target_id = p_id
             and d.field = p_field and d.status = 'approved' order by d.decided_at desc limit 1)
  end;
$function$;
revoke all on function private.guest_text(text, uuid, text, text) from public, anon, authenticated;

-- true when a field's CURRENT text isn't approved (the page says details are being checked)
create or replace function private.guest_text_pending(p_table text, p_id uuid, p_field text, p_value text)
returns boolean
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select nullif(btrim(coalesce(p_value, '')), '') is not null
     and not exists (select 1 from private.guest_text_decisions d where d.target_table = p_table and d.target_id = p_id
                       and d.field = p_field and d.text_sha256 = private.ugc_text_sha(p_value) and d.status = 'approved');
$function$;
revoke all on function private.guest_text_pending(text, uuid, text, text) from public, anon, authenticated;

-- ---- the two public reads ----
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
    'title', private.guest_text('occasion_group_plans', p.id, 'title', p.title),
    'whoForName', private.guest_text('occasion_group_plans', p.id, 'who_for_name', p.who_for_name),
    'hostDisplayName', h.display_name,
    'whenPreset', p.when_preset,
    'scheduledDate', p.scheduled_date,
    'planStatus', p.status,
    'guestName', private.guest_text('occasion_group_plan_participants', pp.id, 'guest_name', pp.guest_name),
    'guestStatus', pp.status,
    'decidedActivityType', case when p.status in ('decided', 'fulfilled') then o.activity_type else null end,
    'decidedLabel', case when p.status in ('decided', 'fulfilled')
                         then private.guest_text('occasion_group_plan_options', o.id, 'label', o.label) else null end,
    'detailsPending', private.guest_text_pending('occasion_group_plans', p.id, 'title', p.title)
                   or private.guest_text_pending('occasion_group_plans', p.id, 'who_for_name', p.who_for_name)
                   or private.guest_text_pending('occasion_group_plan_participants', pp.id, 'guest_name', pp.guest_name)
                   or (p.status in ('decided', 'fulfilled') and o.id is not null
                       and private.guest_text_pending('occasion_group_plan_options', o.id, 'label', o.label))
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

create or replace function private._guest_night_stops_json(plan_id_param uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select coalesce(jsonb_agg(
           x.v || jsonb_build_object(
             'componentLabel', private.guest_text('plan_stops', st.id, 'component_label', st.component_label),
             -- a gathering stop is named only while that (public) gathering is visible: one hidden by moderation
             -- (20270373 moderation_state) reads 'A gathering' with no subtitle, like a private one
             'title', case when st.stop_type = 'gathering'
                           then case when exists (select 1 from gatherings g where g.id = st.ref_id and g.moderation_state = 'visible')
                                     then x.v->>'title' else 'A gathering' end
                           else private.guest_text('plan_stops', st.id, 'title', st.title) end,
             'subtitle', case when st.stop_type = 'gathering'
                                   and not exists (select 1 from gatherings g where g.id = st.ref_id and g.moderation_state = 'visible')
                              then null
                              else private.guest_text('plan_stops', st.id, 'subtitle', x.v->>'subtitle') end)
           order by st.sort_order), '[]'::jsonb)
    from jsonb_array_elements(public._night_stops_json(plan_id_param)) as x(v)
    join lateral (select * from plan_stops s where s.plan_id = plan_id_param and s.sort_order = (x.v->>'order')::int
                   order by s.created_at limit 1) st on true;
$function$;
revoke all on function private._guest_night_stops_json(uuid) from public, anon, authenticated;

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
    'title', private.guest_text('plans', p.id, 'title', p.title),
    'status', p.status,
    'nightDate', (p.scheduled_at at time zone 'UTC')::date,
    'hostDisplayName', h.display_name,
    'guestName', private.guest_text('plan_shares', s.id, 'guest_name', s.guest_name),
    'expiresAt', s.expires_at,
    'stops', private._guest_night_stops_json(p.id),
    'detailsPending', private.guest_text_pending('plans', p.id, 'title', p.title)
                   or private.guest_text_pending('plan_shares', s.id, 'guest_name', s.guest_name)
                   or exists (select 1 from plan_stops st where st.plan_id = p.id
                               and (private.guest_text_pending('plan_stops', st.id, 'component_label', st.component_label)
                                    or private.guest_text_pending('plan_stops', st.id, 'subtitle', st.subtitle)
                                    or (st.stop_type <> 'gathering'
                                        and private.guest_text_pending('plan_stops', st.id, 'title', st.title)))))
  into v_result
  from plan_shares s
  join plans p on p.id = s.plan_id and p.plan_type = 'experience'
  join profiles h on h.id = p.created_by
  where s.guest_token = token_param and s.user_id is null and (s.expires_at is null or s.expires_at > now());
  return v_result;
end;
$function$;

-- ---- queue, claim, record, fail (service role only) ----
create or replace function private.queue_guest_texts()
returns integer
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_n integer;
begin
  insert into private.guest_text_queue (target_table, target_id, field, text_sha256, value, is_name, author_id)
  select t.target_table, t.target_id, t.field, private.ugc_text_sha(t.value), left(t.value, 2000), t.is_name, t.author_id
    from private.guest_page_texts() t
   where not exists (select 1 from private.guest_text_decisions d where d.target_table = t.target_table
                       and d.target_id = t.target_id and d.field = t.field and d.text_sha256 = private.ugc_text_sha(t.value))
  on conflict (target_table, target_id, field, text_sha256) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;
revoke all on function private.queue_guest_texts() from public, anon, authenticated;

create or replace function public.claim_guest_text_batch(p_limit integer default 20)
returns table (queue_id bigint, body text, is_name boolean)
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  return query
  with due as (
    select q.id from private.guest_text_queue q
     where (q.status = 'pending' and q.next_attempt_at <= now())
        or (q.status = 'claimed' and q.claimed_at < now() - interval '5 minutes')
     order by q.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  )
  update private.guest_text_queue q set status = 'claimed', claimed_at = now()
    from due where q.id = due.id
  returning q.id, q.value, q.is_name;
end;
$function$;

create or replace function public.record_guest_text_screening(p_queue_id bigint, p_risk text, p_categories text[],
  p_languages text[], p_reasoning text, p_model text)
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  q record;
  v_outcome text;
  v_status text;
begin
  select * into q from private.guest_text_queue where id = p_queue_id and status = 'claimed' for update;
  if not found then return 'not_claimed'; end if;
  v_outcome := private.ugc_outcome_for(p_risk, p_languages, q.is_name);
  v_status := case v_outcome when 'publish' then 'approved' when 'refuse' then 'refused' else 'review' end;
  insert into private.guest_text_decisions (target_table, target_id, field, text_sha256, value, status, risk_tier, categories)
  values (q.target_table, q.target_id, q.field, q.text_sha256, q.value, v_status, p_risk, coalesce(p_categories, '{}'))
  on conflict (target_table, target_id, field, text_sha256) do nothing;
  if v_status = 'review' and not exists (
       select 1 from private.ugc_held_items h where h.kind = 'guest_text' and h.status = 'pending'
          and h.target_table = q.target_table and h.target_id = q.target_id and h.field = q.field
          and private.ugc_text_sha(h.held_value #>> '{}') = q.text_sha256) then
    insert into private.ugc_held_items (author_id, target_table, target_id, field, held_value, kind, reason)
    values (q.author_id, q.target_table, q.target_id, q.field, to_jsonb(q.value), 'guest_text',
            coalesce(p_risk, 'uncertain') || ':' || array_to_string(coalesce(p_categories, '{}'), ','));
  end if;
  update private.guest_text_queue set status = 'done', last_error = null where id = p_queue_id;
  return v_status;
end;
$function$;

create or replace function public.fail_guest_text_screening(p_queue_id bigint, p_error text)
returns void
language sql
security definer
set search_path to 'private', 'public'
as $function$
  update private.guest_text_queue
     set attempts = attempts + 1, status = 'pending',
         next_attempt_at = now() + make_interval(mins => least(5 * (attempts + 1), 60)),
         last_error = left(p_error, 300)
   where id = p_queue_id and status = 'claimed';
$function$;

revoke all on function public.claim_guest_text_batch(integer), public.record_guest_text_screening(bigint, text, text[], text[], text, text),
  public.fail_guest_text_screening(bigint, text) from public, anon, authenticated;
grant execute on function public.claim_guest_text_batch(integer), public.record_guest_text_screening(bigint, text, text[], text[], text, text),
  public.fail_guest_text_screening(bigint, text) to service_role;

-- ---- the admin's decision on a held guest text (patched into 0373's one decision function) ----
do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
  v_at text := '    elsif h.kind = ''chat_hidden'' and p_approve then';
  v_ins text := '    elsif h.kind = ''guest_text'' then
      -- 20270449: a held guest-page text is shown only once approved; a rejection keeps it off the page for good
      update private.guest_text_decisions set status = case when p_approve then ''approved'' else ''refused'' end,
             source = ''review'', decided_at = now()
       where target_table = h.target_table and target_id = h.target_id and field = h.field
         and text_sha256 = private.ugc_text_sha(h.held_value #>> ''{}'');
';
begin
  if position('20270449' in v_src) > 0 then return; end if;
  if position(v_at in v_src) = 0 then
    raise exception '20270449: admin_decide_held_user_content has no chat_hidden branch; re-check before applying';
  end if;
  execute replace(v_src, v_at, v_ins || v_at);
end $patch$;

-- ---- cron: sweep + hand batches to the edge function; backlog watchdog ----
create or replace function private.guest_text_kick()
returns text
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_key text;
begin
  perform private.queue_guest_texts();
  if not exists (select 1 from private.guest_text_queue
                  where (status = 'pending' and next_attempt_at <= now())
                     or (status = 'claimed' and claimed_at < now() - interval '5 minutes')) then
    return 'idle';
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'service_role_key';
  if v_key is null then return 'no_key'; end if;
  perform net.http_post(
    url := 'https://enmosvippabmuqslzrox.supabase.co/functions/v1/screen-user-content',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
    body := jsonb_build_object('mode', 'guest_batch'));
  return 'kicked';
end;
$function$;
revoke all on function private.guest_text_kick() from public, anon, authenticated;

create or replace function private.check_guest_text_backlog()
returns boolean
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_late boolean;
begin
  select exists (select 1 from private.guest_text_queue
                  where status in ('pending', 'claimed') and created_at < now() - interval '30 minutes') into v_late;
  if v_late then
    perform private._record_service_result('job:guest-page-screening', 'job:guest-page-screening', false, 'job_failed', null,
      interval '1 hour', true);
  else
    perform private._record_service_result('job:guest-page-screening', 'job:guest-page-screening', true, null, null);
  end if;
  return v_late;
end;
$function$;
revoke all on function private.check_guest_text_backlog() from public, anon, authenticated;

create or replace function private.moderation_job_dependency(job_param text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when job_param in ('resweep-business-content', 'submit-business-content-resweeps', 'apply-business-content-resweeps',
                       'retry-offer-screening', 'screen-group-chat', 'group-chat-screening',
                       'screen-guest-pages', 'guest-page-screening') then 'anthropic'
    end;
$$;
revoke all on function private.moderation_job_dependency(text) from public, anon, authenticated;

create or replace function private.purge_guest_text_moderation()
returns void
language sql
security definer
set search_path to 'private', 'public'
as $function$
  delete from private.guest_text_queue where status = 'done' and created_at < now() - interval '7 days';
  delete from private.guest_text_decisions d where not exists (
    select 1 from (
      select id from occasion_group_plans where d.target_table = 'occasion_group_plans'
      union all select id from occasion_group_plan_participants where d.target_table = 'occasion_group_plan_participants'
      union all select id from occasion_group_plan_options where d.target_table = 'occasion_group_plan_options'
      union all select id from plans where d.target_table = 'plans'
      union all select id from plan_shares where d.target_table = 'plan_shares'
      union all select id from plan_stops where d.target_table = 'plan_stops'
    ) r where r.id = d.target_id);
  -- a decision about text the field no longer holds, 12 months on (the field's latest approved text is always kept)
  delete from private.guest_text_decisions d
   where d.decided_at < now() - interval '12 months'
     and d.id <> coalesce((select a.id from private.guest_text_decisions a where a.target_table = d.target_table
                             and a.target_id = d.target_id and a.field = d.field and a.status = 'approved'
                           order by a.decided_at desc limit 1), -1);
$function$;
revoke all on function private.purge_guest_text_moderation() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('screen-guest-pages', 'check-guest-page-backlog', 'purge-guest-page-moderation');
    perform cron.schedule('screen-guest-pages', '* * * * *', 'select private.guest_text_kick()');
    perform cron.schedule('check-guest-page-backlog', '*/5 * * * *', 'select private.check_guest_text_backlog()');
    perform cron.schedule('purge-guest-page-moderation', '37 4 * * *', 'select private.purge_guest_text_moderation()');
  end if;
end $$;
insert into private.monitored_moderation_jobs (jobname, every) values
  ('screen-guest-pages', interval '1 minute'), ('check-guest-page-backlog', interval '5 minutes')
on conflict (jobname) do update set every = excluded.every;

-- Links already out there: their texts are queued at once (production has 0 guest links today).
select private.queue_guest_texts();
