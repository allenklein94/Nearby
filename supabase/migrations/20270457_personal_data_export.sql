-- Personal data export covers every table that holds data about the person (owner, 2026-12-06, Round 6 R6-3:
-- "expand the existing personal-data export beyond the current 15 tables; include all appropriate user-owned data while
-- protecting other users' private information").
-- Before: export-data (edge function) read 15 public tables with the service key and turned any failed read into an empty
-- list (a partial export looked complete); it could not read the private schema at all.
-- Now:
--   * private.personal_data_inventory = ONE list of every table that names a person (discovered by
--     private.personal_data_tables(): a foreign key to profiles / auth.users, or a uuid column whose name says it is a
--     person). Each is either 'export' (with the rows that are about the person: what they wrote, chose, joined, were
--     sent; columns that are secrets or name staff removed) or 'exclude' with a reason: auth_internal (sign-in machinery;
--     the account's email, phone and sign-in times ARE exported), trust_safety (abuse / security / review records),
--     secret (tokens, contact-number hashes), other_person (records that would reveal another person who has not
--     chosen to be visible: a business's own notes, crossings), business_record (belongs to the business, separate
--     request), staff_action (who on staff did something).
--   * Other people's private data is never exported: only rows the person wrote or rows of a shared object they are a
--     side of (matches, friendships, invitations, the person's own requests and the replies to them); never someone
--     else's blocks, swipes, notices or messages.
--   * public.export_personal_data(p_user) builds the whole export in one statement; executable by service_role only
--     (the edge function, after checking the caller's own session). Any error = no export (never a partial one).
-- Journey personalDataExport proves: every discovered table is classified; the person's rows appear; another person's
-- private rows never do; secret columns never do; clients cannot call it.
-- Excluded categories are open counsel questions (R6-11), not final answers. Files in Storage (photos, media) are listed
-- by path inside the rows; the files themselves are not bundled.
-- Rollback: scripts/rollback/20270457_personal_data_export.rollback.sql.

create table if not exists private.personal_data_inventory (
  tbl text primary key,
  decision text not null check (decision in ('export', 'exclude')),
  export_key text unique,
  where_sql text,
  omit_cols text[] not null default '{}',
  only_cols text[],
  reason text check (reason in ('auth_internal', 'trust_safety', 'secret', 'other_person', 'business_record', 'staff_action')),
  check ((decision = 'export' and export_key is not null and where_sql is not null and reason is null)
      or (decision = 'exclude' and export_key is null and where_sql is null and reason is not null))
);
revoke all on private.personal_data_inventory from public, anon, authenticated;
comment on table private.personal_data_inventory is
  'Every table that names a person: exported (rows about the person) or excluded with a reason. 20270457. A new table that names a person must be added here (journey personalDataExport fails otherwise).';

create or replace function private.personal_data_tables() returns setof text
language sql stable security definer set search_path = pg_catalog as $$
  select distinct c.conrelid::regclass::text
    from pg_constraint c
   where c.contype = 'f' and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
     and c.conrelid::regclass::text not like '%item168_backup%'
  union
  select distinct n.nspname || '.' || r.relname
    from pg_attribute a join pg_class r on r.oid = a.attrelid join pg_namespace n on n.oid = r.relnamespace
   where n.nspname in ('public', 'private') and r.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped
     and a.atttypid = 'uuid'::regtype
     and a.attname ~ '(user|_by$|sender|host_id|requester|reporter|blocker|blocked|^from_|^to_|owner|member|author|viewer|recipient|invit|creator|actor|person|participant|voter|asker|commenter|payer|subject)'
     and a.attname not in ('hosting_partner_id', 'photo_object_id', 'superseded_by_group_plan_id')
     and r.relname not like '%item168_backup%';
$$;
revoke all on function private.personal_data_tables() from public, anon, authenticated;

insert into private.personal_data_inventory (tbl, decision, export_key, where_sql, omit_cols, only_cols, reason) values
  ('auth.users', 'export', 'account', 'id = $1', '{}', array['id','email','phone','created_at','last_sign_in_at','email_confirmed_at','phone_confirmed_at'], null),
  ('public.profiles', 'export', 'profile', 'id = $1', array['expo_push_token','spotify_access_token','spotify_refresh_token'], null, null),
  ('public.profile_photos', 'export', 'profile_photos', 'user_id = $1', '{}', null, null),
  ('public.behavior_events', 'export', 'activity_nearby_noticed', 'user_id = $1', '{}', null, null),
  ('public.blocks', 'export', 'people_you_blocked', 'blocker_id = $1', '{}', null, null),
  ('public.business_email_settings', 'export', 'business_email_settings', 'user_id = $1', '{}', null, null),
  ('public.business_followers', 'export', 'businesses_followed', 'user_id = $1', '{}', null, null),
  ('public.business_partnership_requests', 'export', 'business_partnership_requests', 'requester_id = $1', '{}', null, null),
  ('public.business_payments', 'export', 'payments', 'payer_id = $1', '{}', null, null),
  ('public.business_requests', 'export', 'business_requests', 'requester_id = $1', '{}', null, null),
  ('public.business_profile_views', 'export', 'business_profiles_viewed', 'viewer_id = $1', '{}', null, null),
  ('public.cancellation_events', 'export', 'cancellations', 'cancelled_by = $1', '{}', null, null),
  ('public.chemistry_diary_entries', 'export', 'chemistry_diary_entries', 'user_id = $1', '{}', null, null),
  ('public.communities', 'export', 'communities_created', 'creator_id = $1', '{}', null, null),
  ('public.community_members', 'export', 'community_memberships', 'user_id = $1', '{}', null, null),
  ('public.community_messages', 'export', 'community_messages_sent', 'sender_id = $1', '{}', null, null),
  ('public.constitution_entries', 'export', 'relationship_constitution_entries', 'added_by = $1', '{}', null, null),
  ('public.date_checkins', 'export', 'date_safety_checkins', 'user_id = $1', '{}', null, null),
  ('public.date_proposals', 'export', 'date_proposals', 'proposed_by = $1', '{}', null, null),
  ('public.discover_sessions', 'export', 'discover_sessions', 'user_id = $1', '{}', null, null),
  ('public.emergency_contacts', 'export', 'emergency_contacts', 'user_id = $1', '{}', null, null),
  ('public.free_tonight', 'export', 'free_tonight', 'user_id = $1', '{}', null, null),
  ('public.friend_circles', 'export', 'friend_circles', 'user_id = $1', '{}', null, null),
  ('public.friend_discovery_swipes', 'export', 'friend_discovery_choices', 'from_user = $1', '{}', null, null),
  ('public.friend_nearby_fixes', 'export', 'friend_nearby_location_fixes', 'user_id = $1', '{}', null, null),
  ('public.friend_nearby_reads', 'export', 'friend_nearby_checks', 'user_id = $1', '{}', null, null),
  ('public.friend_nearby_sharing', 'export', 'friend_nearby_sharing', 'user_id = $1', '{}', null, null),
  ('public.gathering_dismissals', 'export', 'gatherings_not_interested', 'user_id = $1', '{}', null, null),
  ('public.gathering_feedback', 'export', 'gathering_feedback', 'reviewer_id = $1', '{}', null, null),
  ('public.gathering_intents', 'export', 'gathering_intents', 'user_id = $1', '{}', null, null),
  ('public.gathering_interest', 'export', 'gatherings_joined', 'user_id = $1', '{}', null, null),
  ('public.gathering_interested', 'export', 'gatherings_marked_interested', 'user_id = $1', '{}', null, null),
  ('public.gathering_interested_friend_pushes', 'export', 'interested_friend_notifications', 'user_id = $1', '{}', null, null),
  ('public.gathering_interested_joins', 'export', 'interested_to_attending', 'user_id = $1', '{}', null, null),
  ('public.gathering_messages', 'export', 'gathering_messages_sent', 'sender_id = $1', '{}', null, null),
  ('public.gathering_questions', 'export', 'gathering_questions_asked', 'asker_id = $1', '{}', null, null),
  ('public.gathering_waitlist_promotions', 'export', 'waitlist_promotions', 'user_id = $1', '{}', null, null),
  ('public.gatherings', 'export', 'gatherings_hosted', 'host_id = $1', '{}', null, null),
  ('public.goodbye_archive_entries', 'export', 'goodbye_archive_entries', 'user_id = $1', '{}', null, null),
  ('public.group_plan_offer_confirmations', 'export', 'group_plan_confirmations', 'user_id = $1', '{}', null, null),
  ('public.group_plan_participant_dietary', 'export', 'group_plan_dietary_needs', 'user_id = $1', '{}', null, null),
  ('public.group_plan_participants', 'export', 'group_plan_participation', 'user_id = $1', '{}', null, null),
  ('public.group_plan_proposals', 'export', 'group_plan_proposals', 'initiator_id = $1', '{}', null, null),
  ('public.home_nudge_events', 'export', 'home_nudges', 'user_id = $1', '{}', null, null),
  ('public.intent_outcomes', 'export', 'ask_outcomes', 'user_id = $1', '{}', null, null),
  ('public.intent_submissions', 'export', 'asks', 'user_id = $1', '{}', null, null),
  ('public.intention_history', 'export', 'relationship_intention_history', 'user_id = $1', '{}', null, null),
  ('public.live_tracking_sessions', 'export', 'live_location_shares', 'user_id = $1', '{}', null, null),
  ('public.memory_vault_items', 'export', 'memory_vault_items', 'added_by = $1', '{}', null, null),
  ('public.message_reactions', 'export', 'message_reactions_given', 'user_id = $1', '{}', null, null),
  ('public.messages', 'export', 'messages_sent', 'sender_id = $1', '{}', null, null),
  ('public.notices', 'export', 'notices_sent', 'from_user = $1', '{}', null, null),
  ('public.notification_areas', 'export', 'notification_areas', 'user_id = $1', '{}', null, null),
  ('public.occasion_group_plan_date_availability', 'export', 'occasion_plan_date_availability', 'user_id = $1', '{}', null, null),
  ('public.occasion_group_plan_date_options', 'export', 'occasion_plan_dates_proposed', 'proposed_by = $1', '{}', null, null),
  ('public.occasion_group_plan_options', 'export', 'occasion_plan_options_proposed', 'proposed_by = $1', '{}', null, null),
  ('public.occasion_group_plan_participants', 'export', 'occasion_plan_participation', 'user_id = $1', '{}', null, null),
  ('public.occasion_group_plan_votes', 'export', 'occasion_plan_votes', 'voter_id = $1', '{}', null, null),
  ('public.occasion_group_plans', 'export', 'occasion_plans_hosted', 'host_id = $1', '{}', null, null),
  ('public.occasions', 'export', 'occasions', 'user_id = $1', '{}', null, null),
  ('public.plan_messages', 'export', 'plan_messages_sent', 'sender_id = $1', '{}', null, null),
  ('public.plan_organizers', 'export', 'plan_organizer_roles', 'user_id = $1', '{}', null, null),
  ('public.plan_shares', 'export', 'plans_shared_with_you', 'user_id = $1', '{}', null, null),
  ('public.plans', 'export', 'plans_created', 'created_by = $1', '{}', null, null),
  ('public.preference_polls', 'export', 'preference_polls_asked', 'asker_id = $1', '{}', null, null),
  ('public.presence_reports', 'export', 'presence_reports', 'user_id = $1', '{}', null, null),
  ('public.recommendation_push_log', 'export', 'recommendation_notifications', 'user_id = $1', '{}', null, null),
  ('public.relationship_legacy_entries', 'export', 'relationship_legacy_entries', 'submitted_by = $1', '{}', null, null),
  ('public.reports', 'export', 'reports_filed', 'reporter_id = $1', '{}', null, null),
  ('public.routing_usage_user_days', 'export', 'ask_usage_days', 'user_id = $1', '{}', null, null),
  ('public.shared_decisions', 'export', 'shared_decision_notes_added', 'added_by = $1', '{}', null, null),
  ('public.shared_playlist_items', 'export', 'shared_playlist_songs_added', 'added_by = $1', '{}', null, null),
  ('public.social_offers', 'export', 'social_offers_made', 'offerer_id = $1', '{}', null, null),
  ('public.sponsored_hidden', 'export', 'sponsored_hidden', 'user_id = $1', '{}', null, null),
  ('public.sponsored_seen', 'export', 'sponsored_seen', 'user_id = $1', '{}', null, null),
  ('public.sponsored_terms_acceptances', 'export', 'sponsored_terms_acceptances', 'user_id = $1', '{}', null, null),
  ('public.stories', 'export', 'stories_posted', 'user_id = $1', '{}', null, null),
  ('public.story_views', 'export', 'stories_viewed', 'viewer_id = $1', '{}', null, null),
  ('public.stress_test_notes', 'export', 'stress_test_notes_added', 'added_by = $1', '{}', null, null),
  ('public.timeline_notes', 'export', 'timeline_notes_added', 'added_by = $1', '{}', null, null),
  ('public.trip_ideas', 'export', 'trip_planning_ideas_added', 'added_by = $1', '{}', null, null),
  ('public.typed_ask_snapshots', 'export', 'typed_ask_snapshots', 'user_id = $1', '{}', null, null),
  ('public.weather_requests', 'export', 'weather_requests', 'user_id = $1', '{}', null, null),
  ('public.domain_event_notifications', 'export', 'notification_decisions', 'recipient_id = $1', '{}', null, null),
  ('public.business_acquisition_events', 'export', 'business_signup_steps', 'user_id = $1', '{}', null, null),
  ('public.business_messages', 'export', 'business_conversations', 'sender_id = $1 or conversation_with_id = $1', '{}', null, null),
  ('public.business_partner_requests', 'export', 'business_applications', 'requester_id = $1', array['reviewed_by'], null, null),
  ('public.business_request_offers', 'export', 'replies_to_your_requests', 'request_id in (select r.id from public.business_requests r where r.requester_id = $1)', '{}', null, null),
  ('public.friend_circle_members', 'export', 'friend_circle_members', 'circle_id in (select c.id from public.friend_circles c where c.user_id = $1)', '{}', null, null),
  ('public.friendships', 'export', 'friendships', 'user_a = $1 or user_b = $1', '{}', null, null),
  ('public.matches', 'export', 'matches', 'user_a = $1 or user_b = $1', '{}', null, null),
  ('public.id_verification_submissions', 'export', 'id_verification', 'user_id = $1', array['reviewed_by'], null, null),
  ('public.offer_redemptions', 'export', 'perk_redemptions', 'user_id = $1', array['confirmed_by'], null, null),
  ('public.photo_comments', 'export', 'photo_comments', 'commenter_id = $1 or photo_owner_id = $1', '{}', null, null),
  ('public.referral_redemptions', 'export', 'referrals', 'referrer_id = $1 or referred_id = $1', '{}', null, null),
  ('public.social_invites', 'export', 'invitations', 'inviter_id = $1 or invitee_id = $1', '{}', null, null),
  ('public.spotify_connections', 'export', 'spotify_connection', 'user_id = $1', array['access_token','refresh_token'], null, null),
  ('public.push_outbox', 'export', 'notifications_sent_to_you', 'recipient_id = $1', array['net_request_id','last_error','attempts','dedupe_key','next_attempt_at'], null, null),
  ('public.domain_events', 'export', 'actions_recorded', 'actor_id = $1', '{}', array['type','object_kind','object_id','source','created_at'], null),
  ('private.crossed_paths_consent', 'export', 'crossed_paths_consent', 'user_id = $1', '{}', null, null),
  ('private.crossed_paths_consent_log', 'export', 'crossed_paths_consent_changes', 'user_id = $1', '{}', null, null),
  ('private.interest_demand_consent', 'export', 'interest_sharing_consent_changes', 'user_id = $1', '{}', null, null),
  ('private.ugc_held_items', 'export', 'text_held_for_review', 'author_id = $1', array['decided_by','decision_note'], null, null),
  ('private.guest_text_queue', 'export', 'guest_page_text_waiting', 'author_id = $1', '{}', array['target_table','field','value','status','created_at'], null),
  ('private.account_deletion_requests', 'export', 'account_deletion_requests', 'user_id = $1', array['resolved_by'], null, null),
  ('private.business_memberships', 'export', 'business_roles', 'user_id = $1', '{}', null, null),
  ('auth.identities', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.mfa_factors', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.mfa_recovery_code_sets', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.oauth_authorizations', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.oauth_consents', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.one_time_tokens', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.scim_users', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.sessions', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.webauthn_challenges', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('auth.webauthn_credentials', 'exclude', null, null, '{}', null, 'auth_internal'),
  ('public.account_moderation_actions', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_restrictions', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_review_case_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_review_case_members', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_review_case_photos', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_review_case_reports', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_review_cases', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.behavior_case_waiting', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.behavior_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.behavior_signals', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.block_attendance_removals', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.block_plan_removals', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.device_sightings', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.gathering_cancel_log', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.gathering_size_marks', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.limited_action_log', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.link_sightings', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.photo_fingerprints', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.photo_perceptual_hashes', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.profile_discovery_limit_days', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.profile_served', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.report_reporter_status', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.text_sightings', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.ugc_screenings', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.story_media_removals', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.content_removals', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_restriction_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_security_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_step_ups', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_recovery_admins', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_recovery_audit', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_recovery_holds', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.account_recovery_incidents', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.legal_holds', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.crossed_paths_probe', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.link_check_usage', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.unresolved_account_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.payment_exception_events', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.memory_photo_screening', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.business_message_alert_windows', 'exclude', null, null, '{}', null, 'trust_safety'),
  ('private.push_tokens', 'exclude', null, null, '{}', null, 'secret'),
  ('private.phone_match_queue', 'exclude', null, null, '{}', null, 'secret'),
  ('private.push_receipt_checks', 'exclude', null, null, '{}', null, 'secret'),
  ('private.location_aware_sessions', 'exclude', null, null, '{}', null, 'secret'),
  ('public.business_customer_notes', 'exclude', null, null, '{}', null, 'other_person'),
  ('public.sightings', 'exclude', null, null, '{}', null, 'other_person'),
  ('private.crossed_paths_encounters', 'exclude', null, null, '{}', null, 'other_person'),
  ('public.business_visit_no_shows', 'exclude', null, null, '{}', null, 'other_person'),
  ('public.business_content_screening_results', 'exclude', null, null, '{}', null, 'business_record'),
  ('public.business_offer_submissions', 'exclude', null, null, '{}', null, 'business_record'),
  ('public.business_opportunity_digest_state', 'exclude', null, null, '{}', null, 'business_record'),
  ('private.business_contact_details', 'exclude', null, null, '{}', null, 'business_record'),
  ('private.business_verification_events', 'exclude', null, null, '{}', null, 'business_record'),
  ('private.business_duplicate_dismissals', 'exclude', null, null, '{}', null, 'business_record'),
  ('public.business_offer_outcomes', 'exclude', null, null, '{}', null, 'business_record'),
  ('public.report_actions', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.sponsored_admin_actions', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.sponsored_finance_approvers', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.sponsored_placements', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.category_aliases', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.category_suggestion_dismissals', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.category_tag_groups', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.category_code_followups', 'exclude', null, null, '{}', null, 'staff_action'),
  ('public.category_taxonomy_changes', 'exclude', null, null, '{}', null, 'staff_action'),
  ('private.id_document_cleanup_log', 'exclude', null, null, '{}', null, 'staff_action'),
  ('private.story_file_cleanup_log', 'exclude', null, null, '{}', null, 'staff_action'),
  ('storage.buckets', 'exclude', null, null, '{}', null, 'staff_action')
on conflict (tbl) do nothing;

create or replace function public.export_personal_data(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r record;
  v jsonb;
  v_out jsonb;
  v_projection text;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'No such account' using errcode = 'P0001', hint = 'export_no_account';
  end if;
  v_out := jsonb_build_object('exported_at', now(), 'format', 'nearby-personal-data-export-2');
  for r in select * from private.personal_data_inventory where decision = 'export' order by export_key loop
    v_projection := case when r.only_cols is not null
      then format('(select coalesce(jsonb_object_agg(e.key, e.value), ''{}''::jsonb) from jsonb_each(to_jsonb(t)) e where e.key = any(%L::text[]))', r.only_cols)
      else format('(to_jsonb(t) - %L::text[])', r.omit_cols) end;
    execute format('select coalesce(jsonb_agg(%s), ''[]''::jsonb) from %s t where %s', v_projection, r.tbl, r.where_sql)
      into v using p_user;
    v_out := v_out || jsonb_build_object(r.export_key, v);
  end loop;
  v_out := v_out || jsonb_build_object('not_included', jsonb_build_object(
    'sign_in_records', 'Sign-in sessions, tokens and multi-factor records (your email, phone and sign-in times are in "account").',
    'safety_records', 'Records kept to investigate abuse and keep accounts secure (reports about you, review cases, limits reached).',
    'other_people', 'Records that would reveal another person who has not chosen to be visible to you (for example crossings, a business''s own notes).',
    'business_records', 'Data that belongs to a business you manage (ask for that business''s data separately).',
    'files', 'Photos and media are listed by their storage path; the files themselves are not included.'));
  return v_out;
end;
$$;
revoke all on function public.export_personal_data(uuid) from public, anon, authenticated;
grant execute on function public.export_personal_data(uuid) to service_role;
