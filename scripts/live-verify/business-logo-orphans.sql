-- Read-only. Files in the PUBLIC business-logos bucket that no approved logo screening points at (20270441 / 20270442).
-- Must return 0 rows before 20270442 deploys and after any logo incident. A row = a file reachable by its public address
-- that was never approved: remove it through the Storage API (service role), never by deleting storage.objects rows.
select o.name, o.created_at
from storage.objects o
where o.bucket_id = 'business-logos'
  and not exists (
    select 1 from public.business_content_screening_results s
    where s.target_type = 'business_profile'
      and s.source = 'submission'
      and s.content_snapshot->>'logoScreened' = 'true'
      and s.content_snapshot->>'logoUrl' like '%/storage/v1/object/public/business-logos/' || o.name
      and ((s.risk_tier = 'low' and s.review_outcome is null) or s.review_outcome = 'approved'))
order by o.created_at;
