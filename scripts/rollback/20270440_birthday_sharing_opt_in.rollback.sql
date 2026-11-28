-- Rollback of 20270440: the three functions as after 20270437, then drop the helper + the column (choices are lost).
CREATE OR REPLACE FUNCTION public.get_upcoming_connected_birthdays(days_ahead_param integer DEFAULT 14)
 RETURNS TABLE(connection_id uuid, display_name text, days_until integer)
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
  v_next_bday date;
begin
  if v_caller is null then
    return;
  end if;

  for r in
    select p.id, p.display_name, p.birthdate
    from profiles p
    where p.birthdate is not null
      and p.id <> v_caller
      and (
        exists (
          select 1 from friendships f
          where f.status = 'accepted'
            and ((f.user_a = v_caller and f.user_b = p.id) or (f.user_b = v_caller and f.user_a = p.id))
        )
        or exists (
          select 1 from matches m
          where (m.user_a = v_caller and m.user_b = p.id) or (m.user_b = v_caller and m.user_a = p.id)
        )
      )
  loop
    v_year := extract(year from current_date)::int;
    v_month := extract(month from r.birthdate)::int;
    v_day := extract(day from r.birthdate)::int;

    begin
      v_next_bday := make_date(v_year, v_month, v_day);
    exception when others then
      -- A Feb 29 birthdate in a non-leap current year -- fall back to
      -- Feb 28, the same honest approximation most calendars use rather
      -- than erroring out and silently dropping this person's signal.
      v_next_bday := make_date(v_year, 2, 28);
    end;

    if v_next_bday < current_date then
      begin
        v_next_bday := make_date(v_year + 1, v_month, v_day);
      exception when others then
        v_next_bday := make_date(v_year + 1, 2, 28);
      end;
    end if;

    if (v_next_bday - current_date) between 0 and days_ahead_param then
      connection_id := r.id;
      display_name := r.display_name;
      days_until := v_next_bday - current_date;
      return next;
    end if;
  end loop;

  return;
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_birthday_reminders()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  birthday_person record;
  connection record;
  v_today_in_their_tz date;
begin

  for birthday_person in
    select id, display_name, birthdate, coalesce(timezone, 'UTC') as timezone from profiles
    where birthdate is not null
  loop
    -- Each person's "today" is computed in their own timezone, not
    -- the server's — otherwise this cron could fire a day early or
    -- late depending on how far someone's local time differs from
    -- wherever the database server actually runs.
    begin
      v_today_in_their_tz := (now() at time zone birthday_person.timezone)::date;
    exception when others then
      v_today_in_their_tz := current_date;
    end;

    if extract(month from birthday_person.birthdate) = extract(month from v_today_in_their_tz)
    and extract(day from birthday_person.birthdate) = extract(day from v_today_in_their_tz) then

      for connection in
        select case when m.user_a = birthday_person.id then m.user_b else m.user_a end as connection_id
        from matches m
        where m.user_a = birthday_person.id or m.user_b = birthday_person.id
        union
        select case when f.user_a = birthday_person.id then f.user_b else f.user_a end as connection_id
        from friendships f
        where f.status = 'accepted' and (f.user_a = birthday_person.id or f.user_b = birthday_person.id)
      loop
        if coalesce((select notify_social from profiles where id = connection.connection_id), true) then
          perform public._send_push(connection.connection_id, '🎂 Birthday Today', 'It''s ' || coalesce(birthday_person.display_name, 'a connection') || '''s birthday today!', jsonb_build_object('type', 'birthday', 'birthday_user_id', birthday_person.id));
        end if;
      end loop;
    end if;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.send_birthday_planning_nudges()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_lead_days constant int := 7;
  birthday_person record;
  connection record;
  v_today_in_their_tz date;
  v_next_bday date;
  v_year int;
  v_month int;
  v_day int;
begin

  -- Source 1 only: a connected friend/match's real profiles.birthdate.
  -- Self-logged birthday occasions (a non-Nearby person, or a manual
  -- entry) are now covered by send_occasion_planning_nudges() below.
  for birthday_person in
    select id, display_name, birthdate, coalesce(timezone, 'UTC') as timezone from profiles
    where birthdate is not null
  loop
    begin
      v_today_in_their_tz := (now() at time zone birthday_person.timezone)::date;
    exception when others then
      v_today_in_their_tz := current_date;
    end;

    v_year := extract(year from v_today_in_their_tz)::int;
    v_month := extract(month from birthday_person.birthdate)::int;
    v_day := extract(day from birthday_person.birthdate)::int;

    begin
      v_next_bday := make_date(v_year, v_month, v_day);
    exception when others then
      v_next_bday := make_date(v_year, 2, 28);
    end;
    if v_next_bday < v_today_in_their_tz then
      begin
        v_next_bday := make_date(v_year + 1, v_month, v_day);
      exception when others then
        v_next_bday := make_date(v_year + 1, 2, 28);
      end;
    end if;

    if (v_next_bday - v_today_in_their_tz) = v_lead_days then
      for connection in
        select case when m.user_a = birthday_person.id then m.user_b else m.user_a end as connection_id
        from matches m
        where m.user_a = birthday_person.id or m.user_b = birthday_person.id
        union
        select case when f.user_a = birthday_person.id then f.user_b else f.user_a end as connection_id
        from friendships f
        where f.status = 'accepted' and (f.user_a = birthday_person.id or f.user_b = birthday_person.id)
      loop
        if coalesce((select notify_social from profiles where id = connection.connection_id), true) then
          perform public._send_push(connection.connection_id, '🎂 Upcoming Birthday', coalesce(birthday_person.display_name, 'A connection') || '''s birthday is in ' || v_lead_days || ' days. Plan something?', jsonb_build_object(
                'type', 'birthday_upcoming',
                'birthday_user_id', birthday_person.id,
                'display_name', birthday_person.display_name
              ));
        end if;
      end loop;
    end if;
  end loop;
end;
$function$;

drop function if exists private._blocked_pair(uuid, uuid);
alter table public.profiles drop column if exists share_birthday_with_connections;
