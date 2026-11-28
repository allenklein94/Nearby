-- Contact matching + people-list privacy (owner, 2026-11-28: CRITICAL mandatory pre-launch privacy fix).
-- Finding: on production (0347) match_contacts_to_users returns name + photo for EVERY account whose phone matches,
-- including people who blocked the caller (or whom the caller blocked), hidden and suspended accounts. 20270382 adds
-- those filters, but 0382 is Phase B (after build 88), so the exposure stays live through Batch 1 unless the owner
-- chooses to carry this body into an earlier migration (see PRODUCT_AUDIT/PEOPLE_FINDING_PRIVACY_AUDIT_2026-11-28.md).
-- Audit of every client-callable function returning another person's name or photo (replay through 0437) found two
-- more people lists missing the rule:
--   * get_mutual_friends: checked a block only against the profile being viewed, never against each mutual friend
--     listed; a direct insert into blocks (allowed by its own policy) leaves the friendship row, so a friend who blocked
--     you still appeared, with name + photo, in someone else's "mutual friends"; hidden + suspended friends appeared too;
--     and it answered for any id, also one the caller may not read.
--   * get_upcoming_occasions: an occasion shared with you showed its owner's name across a block (friendship/match
--     checked, block not) and from a suspended account.
-- After (bodies = the replay's current ones, copied verbatim except the marked lines; signatures, owners, grants unchanged):
--   * match_contacts_to_users: + confirmed phone + person_discoverable (verified phone, not suspended), on top of 0382's
--     block-either-way / hidden / suspended / served-profile cap.
--   * get_mutual_friends: each listed person passes block-either-way + visible + not suspended; nothing unless the caller
--     may read the other profile (viewer_may_read_profile).
--   * get_upcoming_occasions: connected AND not blocked either way (_are_connected), owner not suspended.
-- Builds <= 88: same shapes, fewer rows; never an error.
-- Depends on 20270382 (serve_profiles, current bodies) + 20270352 (person_discoverable). Deploy after 20270437.
-- Rollback: scripts/rollback/20270438_people_finding_privacy.rollback.sql.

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
         -- 20270438: a confirmed number and the discovery rule every other people-finding path uses (verified phone,
         -- not suspended; 20270352)
         and u.phone_confirmed_at is not null
         and public.person_discoverable(p.id)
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
  and not is_blocked(auth.uid(), other_user_id)
  -- 20270438: every listed friend passes the same rule as any other people list: no block either way with the caller,
  -- visible (verified photo, not hidden), not suspended; and only for a profile the caller may read at all
  and not viewer_blocked_either_way(p.id)
  and coalesce(p.photo_verified, false) and not coalesce(p.profile_hidden, false) and p.suspended_at is null
  and viewer_may_read_profile(other_user_id);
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
         -- 20270438: connected AND no block either way (_are_connected), owner not suspended
         and public._are_connected(v_caller, o.user_id)
         and not private.account_suspended(o.user_id)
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
