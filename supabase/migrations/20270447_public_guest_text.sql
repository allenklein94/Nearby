-- Signed-out guest-link pages show only screened or template text (owner, 2026-11-29: "audit all remaining user-generated
-- text ... for equivalent moderation bypasses"). Staged after 20270446; own deploy approval, number order; needs 20270373 live
-- (its screening rows and edge function are reused, nothing re-implemented). No needs-build: builds 87 / 88 keep working.
--
-- The gap: two pages anyone with the link can open without signing in, served from Nearby's own site, print text the plan's
-- creator typed with no server screening (a direct API call skipped even the app's check):
--   docs/occasion-invite.html  <- get_public_occasion_group_plan_guest_view: occasion_group_plans.title, the decided
--                                 occasion_group_plan_options.label
--   docs/shared-night.html     <- get_public_shared_night: plans.title (experience plans), plan_stops.component_label
-- A Nearby-branded page with arbitrary text is a phishing / abuse vector even though the creator picks who gets the link.
-- Also found: _night_stops_json printed a gathering stop's title for any public gathering, including one 20270373 holds.
--
-- Now (read-time gate; writes are never refused, so in-app group plans and nights work exactly as before):
--   * a creator-typed text is printed on a guest page only when that exact text passed 20270373's screening for its author
--     ('publish'), recorded at write time in private.public_guest_text (table, row, field, sha256 of the normalised text;
--     a later edit has another hash = not shown until it passes too). Template text the app itself supplies (experience
--     titles, stop labels; generated from src/constants/experienceTemplates.js, guard src/qa/publicGuestText.test.js) is
--     always shown. Anything else = null, and the page shows its neutral line ("You're invited!", "A night out").
--   * the app (build 89+) screens these texts before saving (screenUserContent, kind gathering_title); the result only
--     decides what the guest page prints, never whether the plan saves. Builds <= 88 never screen them, so their custom
--     titles stay off the guest pages (fail closed); in-app recipients are unchanged (friends the creator chose; report-based
--     like chat, idea 21).
--   * gathering stops on a shared night: title only while the gathering is visible (20270373 moderation_state).
-- Not changed: who_for_name / guest_name (returned for compatibility, never printed by either page), the in-app readers
-- (get_shared_night, the group-plan screens), the push texts, plans of other types.

create table if not exists private.public_guest_text (
  target_table text not null check (target_table in ('plans', 'occasion_group_plans', 'occasion_group_plan_options')),
  target_id uuid not null,
  field text not null check (field in ('title', 'label')),
  text_sha256 text not null,
  noted_at timestamptz not null default now(),
  primary key (target_table, target_id, field, text_sha256)
);
revoke all on private.public_guest_text from public, anon, authenticated;

create or replace function private.public_guest_template_titles()
returns text[] language sql immutable set search_path to 'private', 'public' as $function$
  select array['Celebrate the Engagement',
    'Celebrate the Graduation',
    'Celebrate the New Job',
    'Celebrate the Promotion',
    'Celebrate the Win',
    'Family Time',
    'Make It a Birthday',
    'Make It a Send-Off',
    'Make a weekend of it',
    'Make it a beach day',
    'Make it a day out',
    'Make it a family day',
    'Make it a night',
    'Make it a night out',
    'Plan the Trip',
    'Plan the meeting',
    'Time to Celebrate',
    'Your Anniversary Night',
    'Your Date Night',
    'Your First Date',
    'Your Networking Night',
    'Your Self-Care Day']::text[];
$function$;

create or replace function private.public_guest_template_labels()
returns text[] language sql immutable set search_path to 'private', 'public' as $function$
  select array['☕ Slow Down',
    '☕ Somewhere to Talk',
    '🌳 Get Out and Play',
    '🍰 Finish the Night',
    '🍸 Drinks',
    '🍻 Drinks',
    '🍽️ Dinner',
    '🍽️ Eat Out',
    '🍽️ Food',
    '🍽️ Somewhere to Eat',
    '🎂 Sweet Treat',
    '🎉 Something Fun',
    '🎯 Something to Do',
    '🎳 Something to Do',
    '🎵 Entertainment',
    '🎵 Something to Do',
    '🏖️ The Beach',
    '🏨 Stay Over',
    '🏨 Where to Stay',
    '👨‍👩‍👧 Family Fun',
    '💼 Professional',
    '🛍️ Browse Local',
    '🛶 Something to Do',
    '🤝 Meet People',
    '🥗 Refuel',
    '🧘 Treat Yourself',
    '🧭 Things to See']::text[];
$function$;
revoke all on function private.public_guest_template_titles(), private.public_guest_template_labels() from public, anon, authenticated;

-- Records a text that passed screening for the person writing it. Never raises, never refuses the write.
create or replace function private.note_public_guest_text()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  f text := tg_argv[0];
  v_text text := to_jsonb(new) ->> f;
  v_sha text;
begin
  if auth.uid() is null or private.ugc_norm(v_text) = '' then return null; end if;
  v_sha := private.ugc_text_sha(v_text);
  if private.ugc_screening_lookup(auth.uid(), v_sha, false) = 'publish' then
    insert into private.public_guest_text (target_table, target_id, field, text_sha256)
    values (tg_table_name, new.id, f, v_sha) on conflict do nothing;
  end if;
  return null;
exception when others then
  return null;  -- a bookkeeping failure only means the guest page shows its neutral line
end;
$function$;
revoke all on function private.note_public_guest_text() from public, anon, authenticated;

drop trigger if exists zzz_note_public_guest_text on public.plans;
create trigger zzz_note_public_guest_text after insert or update of title on public.plans
  for each row execute function private.note_public_guest_text('title');
drop trigger if exists zzz_note_public_guest_text on public.occasion_group_plans;
create trigger zzz_note_public_guest_text after insert or update of title on public.occasion_group_plans
  for each row execute function private.note_public_guest_text('title');
drop trigger if exists zzz_note_public_guest_text on public.occasion_group_plan_options;
create trigger zzz_note_public_guest_text after insert or update of label on public.occasion_group_plan_options
  for each row execute function private.note_public_guest_text('label');

-- The one rule a guest page reads: the text, or null.
create or replace function private.public_guest_text_or_null(p_table text, p_id uuid, p_field text, p_text text)
returns text
language sql
stable
security definer
set search_path to 'private', 'public'
as $function$
  select case
    when private.ugc_norm(p_text) = '' then null
    when p_field = 'title' and p_table = 'plans' and p_text = any(private.public_guest_template_titles()) then p_text
    when exists (select 1 from private.public_guest_text g
                  where g.target_table = p_table and g.target_id = p_id and g.field = p_field
                    and g.text_sha256 = private.ugc_text_sha(p_text)) then p_text
    else null end;
$function$;
revoke all on function private.public_guest_text_or_null(text, uuid, text, text) from public, anon, authenticated;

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
    'title', private.public_guest_text_or_null('occasion_group_plans', p.id, 'title', p.title),  -- 20270447
    'whoForName', p.who_for_name,
    'hostDisplayName', h.display_name,
    'whenPreset', p.when_preset,
    'scheduledDate', p.scheduled_date,
    'planStatus', p.status,
    'guestName', pp.guest_name,
    'guestStatus', pp.status,
    'decidedActivityType', case when p.status in ('decided', 'fulfilled') then o.activity_type else null end,
    'decidedLabel', case when p.status in ('decided', 'fulfilled')
                         then private.public_guest_text_or_null('occasion_group_plan_options', o.id, 'label', o.label)  -- 20270447
                         else null end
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
    'title', private.public_guest_text_or_null('plans', p.id, 'title', p.title),  -- 20270447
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

-- Stop labels: template labels only; a gathering stop's title only while the gathering is visible (20270373).
create or replace function public._night_stops_json(plan_id_param uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
      'order', s.sort_order,
      'componentLabel', case when s.component_label = any(private.public_guest_template_labels()) then s.component_label end,
      'stopType', s.stop_type,
      'title', case when s.stop_type = 'gathering'
                    then coalesce((select g.title from gatherings g where g.id = s.ref_id and g.is_public is true and g.visibility = 'everyone'
                                     and g.moderation_state = 'visible'), 'A gathering')
                    else coalesce((select ba.title from business_availability ba where ba.id = s.ref_id), s.title) end,
      'subtitle', case when s.stop_type = 'gathering'
                       then (select s.subtitle from gatherings g where g.id = s.ref_id and g.is_public is true and g.visibility = 'everyone'
                               and g.moderation_state = 'visible')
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
$function$;
