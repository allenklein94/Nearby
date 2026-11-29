-- Rollback of 20270447 (profile music + shared playlist guard). REOPENS the gap: a direct API write can again store any
-- track text and any outside image / audio address on a profile, a shared playlist or a chat GIF. Pending held track lists are marked
-- superseded (the published list stays; nothing held becomes visible).
update private.ugc_held_items set status = 'superseded'
 where status = 'pending' and target_table = 'profiles' and field = 'favorite_tracks';

do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
begin
  if position('''basics'', ''prompts'', ''favorite_tracks''' in v_src) > 0 then
    execute replace(v_src, '''basics'', ''prompts'', ''favorite_tracks''', '''basics'', ''prompts''');
  end if;
end $patch$;

do $patch$
declare
  v_src text := pg_get_functiondef('private.ugc_record_approval(uuid, text, text, jsonb)'::regprocedure);
  v_ins text := '    union all select x from private.ugc_track_texts(p_value) x where p_field = ''favorite_tracks''
';
begin
  if position(v_ins in v_src) > 0 then execute replace(v_src, v_ins, ''); end if;
end $patch$;

drop trigger if exists zz_chat_gif_guard on public.messages;
drop function if exists private.chat_gif_guard();
drop function if exists private.giphy_url_ok(text);
drop trigger if exists zz_playlist_media_guard on public.shared_playlist_items;
drop trigger if exists zzz_screen_profile_music on public.profiles;
drop function if exists private.playlist_media_guard();
drop function if exists private.profile_music_guard();
drop function if exists private.ugc_track_texts(jsonb);
drop function if exists private.favorite_tracks_ok(jsonb);
drop function if exists private.spotify_media_url_ok(text, text);
