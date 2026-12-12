-- Rollback of 20270464: a phone can again stay registered to several accounts; the per-account "already seen" markers are
-- lost (once-only moments may replay once after signing back in).
drop trigger if exists zz_one_account_per_device on private.push_tokens;
drop function if exists private.one_account_per_device();
drop function if exists public.save_my_seen_markers(jsonb);
drop function if exists public.get_my_seen_markers();
delete from private.personal_data_inventory where tbl = 'private.account_seen_markers';
drop table if exists private.account_seen_markers;
