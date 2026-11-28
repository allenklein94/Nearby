-- Rollback of 20270437 (B1). Run as ONE transaction (psql -1). Puts back the auto-link: every gathering / community a
-- business manager creates is linked to their business again, and approval / web claim re-link earlier personal rows
-- from then on. Rows created while 0437 was live keep whatever they were stored with.
create or replace function public.set_hosting_partner_from_host()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  partner_id_val uuid;
begin
  select managed_partner_id into partner_id_val from profiles where id = new.host_id;
  if partner_id_val is not null and private._location_count(new.host_id) >= 2
     and private._request_named_business() is distinct from partner_id_val then
    new.hosting_partner_id := null; -- several locations, none named: the person's own gathering
    return new;
  end if;
  if partner_id_val is not null then
    new.hosting_partner_id := partner_id_val;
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
declare
  partner_id_val uuid;
begin
  select managed_partner_id into partner_id_val from profiles where id = new.creator_id;
  if partner_id_val is not null and private._location_count(new.creator_id) >= 2
     and private._request_named_business() is distinct from partner_id_val then
    new.hosting_partner_id := null;
    return new;
  end if;
  if partner_id_val is not null then
    new.hosting_partner_id := partner_id_val;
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

  update gatherings set hosting_partner_id = new_partner_id where host_id = req.requester_id and hosting_partner_id is null;
  update communities set hosting_partner_id = new_partner_id where creator_id = req.requester_id and hosting_partner_id is null;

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
    update gatherings set hosting_partner_id = req.resulting_partner_id where host_id = profile_id_param and hosting_partner_id is null;
    update communities set hosting_partner_id = req.resulting_partner_id where creator_id = profile_id_param and hosting_partner_id is null;
    update business_partner_requests set claimed_at = now() where id = req.id;
  end loop;
  perform set_config('app.trusted_update', coalesce(v_caller_trusted, 'false'), true); -- 20270359: trust ends here
end;
$function$;

drop function if exists private._hosting_business_allowed(uuid, uuid, uuid);
