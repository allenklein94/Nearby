-- B1 (owner, 2026-11-28): READ-ONLY report of existing business links on gatherings + communities, for the owner to
-- decide remediation. Changes nothing (one SELECT per section). Run with the Management API query endpoint or psql.
-- The database never recorded HOW a row got its link, so each row carries the evidence that exists:
--   approved_partnership_request = the business accepted a request to host exactly this object (explicit: keep)
--   host_is_member_now           = the host/creator still manages that business (profiles.managed_partner_id: works at
--                                  0347 and after 0424) of that business (the old auto-link condition)
--   created_before_business      = the row is older than the business (only the approval re-link could have set it)
--   attendees / members          = how many other people's attendance/membership the business sees through the link
-- Proposed handling (owner decides, never automatic): rows with an approved partnership request stay; for the rest the
-- owner (or that business's owner, asked) chooses keep or unlink, one id at a time, in a reviewed migration.

select 'gathering' as kind, g.id, g.title, g.scheduled_at, g.created_at, g.host_id, g.hosting_partner_id as partner_id,
       b.name as business, b.created_at as business_created_at,
       exists (select 1 from business_partnership_requests r
                where r.target_type = 'gathering' and r.target_id = g.id and r.partner_id = g.hosting_partner_id
                  and r.status = 'approved') as approved_partnership_request,
       exists (select 1 from profiles p where p.id = g.host_id and p.managed_partner_id = g.hosting_partner_id) as host_is_member_now,
       g.created_at < b.created_at as created_before_business,
       (select count(*) from gathering_interest gi where gi.gathering_id = g.id and gi.user_id <> g.host_id) as attendees,
       g.recurring_series_id
  from gatherings g join brand_partners b on b.id = g.hosting_partner_id
 where g.hosting_partner_id is not null
union all
select 'community', c.id, c.name, null, c.created_at, c.creator_id, c.hosting_partner_id, b.name, b.created_at,
       exists (select 1 from business_partnership_requests r
                where r.target_type = 'community' and r.target_id = c.id and r.partner_id = c.hosting_partner_id
                  and r.status = 'approved'),
       exists (select 1 from profiles p where p.id = c.creator_id and p.managed_partner_id = c.hosting_partner_id),
       c.created_at < b.created_at,
       (select count(*) from community_members m where m.community_id = c.id and m.user_id <> c.creator_id),
       null
  from communities c join brand_partners b on b.id = c.hosting_partner_id
 where c.hosting_partner_id is not null
 order by 1, 5;
