-- Rollback of 20270438: the three function bodies as after 20270437 (replay pg_get_functiondef). The contact,
-- mutual-friend and occasion leaks described in the migration return.

CREATE OR REPLACE FUNCTION public.match_contacts_to_users(phone_numbers text[])
 RETURNS TABLE(id uuid, display_name text, photo_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_caller_trusted text := current_setting('app.trusted_update', true); -- 20270359: the caller's value, put back after the trusted write
  v_calls_today integer;
  v_call_date date;
begin
  if array_length(phone_numbers, 1) > 3000 then
    raise exception 'Too many contacts submitted at once.';
  end if;

  select p.contacts_matched_calls_today, p.contacts_matched_date
    into v_calls_today, v_call_date
    from profiles p
    where p.id = auth.uid()
    for update;

  if v_call_date is distinct from current_date then
    v_calls_today := 0;
  end if;

  if v_calls_today >= 10 then
    raise exception 'Too many contact-matching requests today -- try again tomorrow.';
  end if;

  perform set_config('app.trusted_update', 'true', true);
  update profiles p
    set contacts_matched_calls_today = v_calls_today + 1,
        contacts_matched_date = current_date
    where p.id = auth.uid();

  perform set_config('app.trusted_update', coalesce(v_caller_trusted, 'false'), true); -- 20270359: trust ends here
  return query
    with page as materialized (
      select p.id as pid, p.display_name as dn, p.photo_url as pu
        from profiles p
        join auth.users u on u.id = p.id
       where u.phone = any(phone_numbers)
         and p.id <> auth.uid()
         and coalesce(p.photo_verified, false) and not coalesce(p.profile_hidden, false) and p.suspended_at is null
         and not is_blocked(auth.uid(), p.id)
       order by p.id),
    allowed as materialized (
      select private.serve_profiles(array(select pg.pid from page pg order by pg.pid), 'contacts') as ids)
    select pg.pid, pg.dn, pg.pu from page pg, allowed a where pg.pid = any(a.ids) order by pg.pid;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_mutual_friends(other_user_id uuid)
 RETURNS TABLE(id uuid, display_name text, photo_url text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with my_friends as (
    select case when f.user_a = auth.uid() then f.user_b else f.user_a end as friend_id
    from friendships f
    where f.status = 'accepted' and (f.user_a = auth.uid() or f.user_b = auth.uid())
  ),
  their_friends as (
    select case when f.user_a = other_user_id then f.user_b else f.user_a end as friend_id
    from friendships f
    where f.status = 'accepted' and (f.user_a = other_user_id or f.user_b = other_user_id)
  )
  select p.id, p.display_name, p.photo_url
  from profiles p
  where p.id in (select friend_id from my_friends)
  and p.id in (select friend_id from their_friends)
  and not is_blocked(auth.uid(), other_user_id);
$function$;

CREATE OR REPLACE FUNCTION public.get_upcoming_occasions(days_ahead_param integer DEFAULT 30)
 RETURNS TABLE(occasion_id uuid, owner_id uuid, owner_display_name text, connected_user_id uuid, occasion_type text, title text, who_for_name text, who_for_friend_id uuid, occasion_date date, date_precision text, days_until integer, resulting_plan_id uuid, last_planned_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_caller uuid := auth.uid();
  r record;
  v_year int;
  v_month int;
  v_day int;
  v_next_date date;
  v_days_until int;
begin
  if v_caller is null then
    return;
  end if;

  for r in
    select o.id, o.user_id, p.display_name as owner_display_name, o.connected_user_id,
           o.occasion_type, o.title, o.who_for_name, o.who_for_friend_id,
           o.occasion_date, o.date_precision, o.recurs_annually, o.resulting_plan_id, o.last_planned_at
    from occasions o
    join profiles p on p.id = o.user_id
    where o.user_id = v_caller
       or (
         o.connected_user_id = v_caller
         and (
           exists (
             select 1 from friendships f
             where f.status = 'accepted'
               and ((f.user_a = v_caller and f.user_b = o.user_id) or (f.user_b = v_caller and f.user_a = o.user_id))
           )
           or exists (
             select 1 from matches m
             where (m.user_a = v_caller and m.user_b = o.user_id) or (m.user_b = v_caller and m.user_a = o.user_id)
           )
         )
       )
  loop
    if r.recurs_annually then
      v_year := extract(year from current_date)::int;
      v_month := extract(month from r.occasion_date)::int;
      v_day := extract(day from r.occasion_date)::int;

      begin
        v_next_date := make_date(v_year, v_month, v_day);
      exception when others then
        v_next_date := make_date(v_year, 2, 28);
      end;

      if v_next_date < current_date then
        begin
          v_next_date := make_date(v_year + 1, v_month, v_day);
        exception when others then
          v_next_date := make_date(v_year + 1, 2, 28);
        end;
      end if;

      v_days_until := v_next_date - current_date;
    else
      v_next_date := r.occasion_date;
      v_days_until := v_next_date - current_date;
      if v_days_until < 0 then
        continue;
      end if;
    end if;

    if v_days_until between 0 and days_ahead_param then
      occasion_id := r.id;
      owner_id := r.user_id;
      owner_display_name := r.owner_display_name;
      connected_user_id := r.connected_user_id;
      occasion_type := r.occasion_type;
      title := r.title;
      who_for_name := r.who_for_name;
      who_for_friend_id := r.who_for_friend_id;
      occasion_date := v_next_date;
      date_precision := r.date_precision;
      days_until := v_days_until;
      resulting_plan_id := r.resulting_plan_id;
      last_planned_at := r.last_planned_at;
      return next;
    end if;
  end loop;

  return;
end;
$function$;
