-- Rollback of 20270444 (memory photos shared only once screened). REOPENS the exposure: every memory is readable by the
-- host + approved attendees at once. Refuses while any memory is pending or refused (dropping the policies would show
-- it), unless nearby.memory_screening_rollback_approved = 'true' is set in this transaction; then those unshared memories
-- are DELETED as rows (their files stay in Storage, unreadable: the storage rule needs a story row). Export first.
do $$
begin
  if exists (select 1 from private.memory_photo_screening where status <> 'approved')
     and coalesce(current_setting('nearby.memory_screening_rollback_approved', true), '') <> 'true' then
    raise exception 'Unshared memory photos exist: export them and set nearby.memory_screening_rollback_approved first'
      using hint = 'unshared_memories_present';
  end if;
end $$;
delete from public.stories s using private.memory_photo_screening m where m.story_id = s.id and m.status <> 'approved';
do $$
begin
  if exists (select 1 from cron.job where jobname = 'screen-gathering-memories') then perform cron.unschedule('screen-gathering-memories'); end if;
exception when undefined_table or invalid_schema_name then null;
end $$;
delete from private.monitored_moderation_jobs where jobname = 'screen-gathering-memories';
drop policy if exists "Memories shared only once screened" on public.stories;
drop policy if exists "Memory files shared only once screened" on storage.objects;
drop function if exists public.admin_decide_memory_photo(uuid, boolean);
drop function if exists public.retry_my_memory_screening(uuid);
drop function if exists public.get_my_memory_screening(uuid);
drop function if exists public.dispatch_memory_screenings();
drop function if exists public.claim_due_memory_screenings(integer);
drop function if exists public.fail_memory_screening(uuid, text);
drop function if exists public.record_memory_screening(uuid, uuid, text, boolean);
drop function if exists public.memory_screening_target(uuid);
drop function if exists public.memory_object_shareable(uuid, text, text);
drop function if exists public.memory_story_shareable(uuid, uuid, uuid);
drop trigger if exists zz_memory_screening on public.stories;
drop function if exists private._memory_screening_on_insert();
drop table if exists private.memory_photo_screening;
