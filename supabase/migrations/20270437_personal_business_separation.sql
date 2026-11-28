-- B1 (owner, 2026-11-28; MANDATORY PRE-LAUNCH BLOCKER, privacy): personal activity stays separate from business activity.
-- Until now a business manager's EVERY gathering and community was linked to their business: at insert
-- (set_hosting_partner_from_host / set_community_hosting_partner_from_creator copied profiles.managed_partner_id) and
-- retroactively when the business was approved or a website application was claimed. The link (hosting_partner_id) is
-- the ONE source every business surface reads: Bookings' hosted gatherings, Most Engaged (+ its Message button),
-- get_business_insights, the business's public profile gatherings, community perks, feedback credit. So a manager's
-- personal dinner party put its attendees in front of the business by name.
-- After this migration:
--   * a gathering / community is business-hosted ONLY when the insert names the business explicitly
--     (hosting_partner_id sent by Business Mode's "Host a Gathering" / "Create a Community"), AND the signed-in person is a
--     member of that business (private.is_business_member, 20270424), AND it's the business's own row, AND for an account
--     with 2+ locations the request names that same location (x-nearby-business, 20270427). Anything else is refused
--     (hint hosting_business_not_allowed), never silently re-pointed.
--   * not named = personal (NULL), whatever businesses the person manages. Builds <= 88 never name one: every gathering
--     they create is personal (accepted: Business Mode's create button has always opened the consumer Create).
--   * server-side inserts with no signed-in person (the recurring-series cron) keep the value they copy from the series,
--     so a business-hosted series stays business-hosted and a personal one stays personal.
--   * approval / web claim no longer re-link earlier personal rows. The business partnership request
--     (respond_to_business_partnership_request) stays: there the person asked a business to host that one object and the
--     business accepted. Updates stay locked (prevent_hosting_partner_self_edit, unchanged).
-- Existing rows are NOT changed (owner: remediation is proposed, never automatic):
-- scripts/b1/personal-business-links-report.sql lists every linked row with its evidence, read-only.
-- Depends on 20270424 (memberships) + 20270427 (_location_count, _request_named_business, latest trigger bodies) +
-- 20270359 / 20270418 (latest approve + claim bodies, copied verbatim except the removed lines). Nothing depends on 0436:
-- 0437 only follows it in number order.
-- Rollback: scripts/rollback/20270437_personal_business_separation.rollback.sql (restores 0427 / 0359 / 0418 bodies).

create or replace function private._hosting_business_allowed(uid uuid, owner_id uuid, partner uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  -- coalesce: an unnamed location (NULL) must read as "not allowed", never as an unknown the IF would skip.
  select coalesce(uid is not null and owner_id = uid and partner is not null
     and private.is_business_member(uid, partner)
     and (private._location_count(uid) < 2 or private._request_named_business() = partner), false);
$$;
revoke all on function private._hosting_business_allowed(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.set_hosting_partner_from_host()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return new; -- server-side insert (recurring series): keeps the series' own value
  end if;
  if new.hosting_partner_id is null then
    return new; -- personal, whatever business the host manages
  end if;
  if not private._hosting_business_allowed(auth.uid(), new.host_id, new.hosting_partner_id) then
    raise exception 'You can''t host this as that business.'
      using errcode = 'P0001', hint = 'hosting_business_not_allowed';
  end if;
  return new;
end;
$$;

create or replace function public.set_community_hosting_partner_from_creator()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.hosting_partner_id is null then
    return new;
  end if;
  if not private._hosting_business_allowed(auth.uid(), new.creator_id, new.hosting_partner_id) then
    raise exception 'You can''t host this as that business.'
      using errcode = 'P0001', hint = 'hosting_business_not_allowed';
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.approve_business_partner_request(request_id_param uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_caller_trusted text := current_setting('app.trusted_update', true); -- 20270359: the caller's value, put back after the trusted write
  req record;
  new_partner_id uuid;
  matched_profile_id uuid;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    raise exception 'Only admins can approve business partner requests';
  end if;

  select * into req from business_partner_requests where id = request_id_param and status = 'pending';
  if req is null then
    raise exception 'Request not found or already reviewed';
  end if;

  insert into brand_partners (name, description, active, category, address, latitude, longitude, attributes, cuisine, priority_occasions, subcategory, categories, location_source, google_place_id)
  values (req.business_name, req.business_description, true, req.category, req.address, req.latitude, req.longitude, req.attributes, req.cuisine, req.priority_occasions, req.subcategory, req.categories,
          case when req.latitude is null then null else req.location_source end, req.google_place_id)
  returning id into new_partner_id;

  perform set_config('app.trusted_update', 'true', true);
  update profiles set managed_partner_id = new_partner_id where id = req.requester_id;

  -- 20270437 (B1): no longer links the applicant's earlier PERSONAL gatherings + communities to the new business.

  update business_partner_requests
  set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid(), resulting_partner_id = new_partner_id
  where id = request_id_param;

  insert into business_acquisition_events (session_id, user_id, event, partner_id)
  values (gen_random_uuid(), req.requester_id, 'apply_approved', new_partner_id);

  insert into business_acquisition_events (session_id, user_id, event, partner_id)
  values (gen_random_uuid(), req.requester_id, 'published', new_partner_id);

  if req.source = 'web' and req.applicant_phone is not null then
    select id into matched_profile_id from auth.users where phone = req.applicant_phone limit 1;
    if matched_profile_id is not null then
      perform public._claim_web_business_requests(matched_profile_id);
    end if;
  end if;

  if true then
    perform public._send_push(req.requester_id, 'You''re approved as a partner! 🎉', '"' || req.business_name || '" is now live on Nearby. Business Mode is unlocked — tap to get started.', jsonb_build_object('type', 'business_partner_approved', 'partner_id', new_partner_id));
  end if;

  perform set_config('app.trusted_update', coalesce(v_caller_trusted, 'false'), true); -- 20270359: trust ends here
  return new_partner_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public._claim_web_business_requests(profile_id_param uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_caller_trusted text := current_setting('app.trusted_update', true); -- 20270359: the caller's value, put back after the trusted write
  profile_phone text;
  req record;
begin
  select phone into profile_phone from auth.users where id = profile_id_param;
  if profile_phone is null then
    return;
  end if;
  -- 20270418: no profile row yet (signed in, profile not finished) = claim nothing and mark nothing claimed; the
  -- profile-created trigger (on_profile_created_claim_web_business) claims it once the profile exists.
  if not exists (select 1 from public.profiles where id = profile_id_param) then
    return;
  end if;

  for req in
    select * from business_partner_requests
    where source = 'web'
      and status = 'approved'
      and claimed_at is null
      and resulting_partner_id is not null
      and applicant_phone = profile_phone
  loop
    perform set_config('app.trusted_update', 'true', true);
    update profiles set managed_partner_id = req.resulting_partner_id where id = profile_id_param;
    -- 20270437 (B1): earlier personal gatherings + communities stay personal.
    update business_partner_requests set claimed_at = now() where id = req.id;
  end loop;
  perform set_config('app.trusted_update', coalesce(v_caller_trusted, 'false'), true); -- 20270359: trust ends here
end;
$function$;
