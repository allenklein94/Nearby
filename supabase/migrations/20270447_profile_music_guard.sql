-- Profile music + shared playlist: no unscreened text or outside images through a direct API write (owner, 2026-11-29:
-- "audit all remaining user-generated text, images and media surfaces for equivalent moderation bypasses").
-- Staged after 20270446; own deploy approval, number order. Needs 20270373 (its screening functions + held items).
-- release-gate: needs-build 89
--
-- The gap (found by the 2026-11-29 surface audit, PRODUCT_AUDIT/UGC_SURFACE_BYPASS_AUDIT_2026-11-29.md):
--   profiles.favorite_tracks is a client-written jsonb list shown on other people's profiles (ViewProfile: track.name,
--   track.artist, and track.albumArt loaded as an IMAGE). The app fills it from Spotify, but a direct API write could put
--   any text there (20270373 screens bio, prompts, basics, never this column) and any outside image address (an
--   unscreened picture, and a tracking request from every viewer's phone). shared_playlist_items.album_art / preview_url
--   (a dating match's shared playlist) had the same outside-address hole, and so did messages.gif_url (a 1:1 chat GIF is
--   stored as a raw address and loaded as an image by the other person: any outside picture, and their IP to its host).
-- Now:
--   1. A shape guard on both tables, for every client writer (all builds): favorite_tracks = null or a list of at most 5
--      objects with only id / name / artist / albumArt / previewUrl; id a Spotify track id; name 1-200 characters, artist
--      <= 200; albumArt only https://i.scdn.co/image/..., previewUrl only https://p.scdn.co/mp3-preview/... (Spotify's own
--      hosts, what the app stores). shared_playlist_items: the same rules for its media columns + track id.
--      Refused with hint 'music_invalid'. Existing rows are not touched (production: 0 accounts ever connected Spotify).
--   2. favorite_tracks text goes through 20270373's gate exactly like a prompt answer: each new track name / artist needs
--      a screening record for its author (screen-user-content, kind profile_detail); unscreened = refused
--      ('screening_required'), held = the published list stays and the new one waits for a person (admin approve applies
--      it); new-row insert with held text = refused ('content_held'). Server writes + the review decision are exempt.
--   3. messages.gif_url: only GIPHY's own media hosts (what the app's GIF picker sends). The conversation itself is NOT
--      screened (owner decision 2026-10-31: conversations between people stay report-based); this only checks the field is
--      what it claims to be. Existing messages are not touched. Builds 87/88 keep working (they send GIPHY addresses).
--   Not changed: shared playlist song titles (a private tool between two matched people: report-based, like 1:1 chat;
--   owner decision 2026-10-31 keeps conversations between people reports-based).
-- Builds <= 88 save favourite tracks without screening, so after this they get "couldn't save" (needs build 89).

-- ---- the one shape rule (server copy of src/utils/favoriteTracks.js) ----
create or replace function private.spotify_media_url_ok(p_url text, p_kind text)
returns boolean
language sql
immutable
set search_path to 'private', 'public'
as $function$
  select p_url is null
      or (p_kind = 'image' and p_url ~ '^https://i\.scdn\.co/image/[A-Za-z0-9]{1,80}$')
      or (p_kind = 'preview' and p_url ~ '^https://p\.scdn\.co/mp3-preview/[A-Za-z0-9]{1,80}(\?cid=[A-Za-z0-9]{1,80})?$');
$function$;

create or replace function private.favorite_tracks_ok(p jsonb)
returns boolean
language sql
immutable
set search_path to 'private', 'public'
as $function$
  select p is null or jsonb_typeof(p) = 'null' or (
    jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 5
    and not exists (
      select 1 from jsonb_array_elements(p) e
       where not (
         jsonb_typeof(e) = 'object'
         and not exists (select 1 from jsonb_object_keys(e) k where k not in ('id', 'name', 'artist', 'albumArt', 'previewUrl'))
         and jsonb_typeof(e -> 'id') = 'string' and (e ->> 'id') ~ '^[A-Za-z0-9]{22}$'
         and jsonb_typeof(e -> 'name') = 'string' and length(btrim(e ->> 'name')) between 1 and 200
         and coalesce(jsonb_typeof(e -> 'artist'), 'null') in ('string', 'null') and coalesce(length(e ->> 'artist'), 0) <= 200
         and coalesce(jsonb_typeof(e -> 'albumArt'), 'null') in ('string', 'null')
         and coalesce(jsonb_typeof(e -> 'previewUrl'), 'null') in ('string', 'null')
         and private.spotify_media_url_ok(e ->> 'albumArt', 'image')
         and private.spotify_media_url_ok(e ->> 'previewUrl', 'preview'))));
$function$;

-- The texts other people read from a track list (the screening unit).
create or replace function private.ugc_track_texts(p jsonb)
returns setof text
language sql
immutable
set search_path to 'private', 'public'
as $function$
  select v from (
    select e ->> 'name' v from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
    union all
    select e ->> 'artist' from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) e
  ) x where v is not null and btrim(v) <> '';
$function$;

revoke all on function private.spotify_media_url_ok(text, text), private.favorite_tracks_ok(jsonb),
  private.ugc_track_texts(jsonb) from public, anon, authenticated;

-- ---- 1 + 2: profiles ----
create or replace function private.profile_music_guard()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_o text;
begin
  if tg_op = 'UPDATE' and new.favorite_tracks is not distinct from old.favorite_tracks then return new; end if;
  if private._is_server_write() then return new; end if;
  if not private.favorite_tracks_ok(new.favorite_tracks) then
    raise exception 'Those tracks couldn''t be saved.' using errcode = '22023', hint = 'music_invalid';
  end if;
  if private.ugc_writes_exempt() then return new; end if;  -- the review decision applying an approved list
  if tg_op = 'INSERT' then
    if private.ugc_require_all(array(select private.ugc_track_texts(new.favorite_tracks))) = 'hold' then
      raise exception 'We need a moment to check this before it can be shown. Please try something different for now.'
        using errcode = '42501', hint = 'content_held';
    end if;
    return new;
  end if;
  v_o := private.ugc_require_all(array(select private.ugc_track_texts(new.favorite_tracks)
                                        except select private.ugc_track_texts(old.favorite_tracks)));
  if v_o = 'hold' then
    perform private.ugc_hold('profiles', new.id, 'favorite_tracks', new.favorite_tracks, 'edit', 'held');
    new.favorite_tracks := old.favorite_tracks;
  else
    perform private.ugc_supersede('profiles', new.id, 'favorite_tracks');
  end if;
  return new;
end;
$function$;
revoke all on function private.profile_music_guard() from public, anon, authenticated;

drop trigger if exists zzz_screen_profile_music on public.profiles;
create trigger zzz_screen_profile_music before insert or update of favorite_tracks on public.profiles
  for each row execute function private.profile_music_guard();

-- ---- 1: shared playlist media addresses ----
create or replace function private.playlist_media_guard()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if private._is_server_write() then return new; end if;
  if not (private.spotify_media_url_ok(new.album_art, 'image') and private.spotify_media_url_ok(new.preview_url, 'preview')
          and (new.spotify_track_id is null or new.spotify_track_id ~ '^[A-Za-z0-9]{22}$')
          and length(coalesce(new.song_title, '')) <= 200 and length(coalesce(new.artist, '')) <= 200) then
    raise exception 'That track couldn''t be added.' using errcode = '22023', hint = 'music_invalid';
  end if;
  return new;
end;
$function$;
revoke all on function private.playlist_media_guard() from public, anon, authenticated;

drop trigger if exists zz_playlist_media_guard on public.shared_playlist_items;
create trigger zz_playlist_media_guard before insert or update on public.shared_playlist_items
  for each row execute function private.playlist_media_guard();

-- ---- 3: chat GIF addresses ----
create or replace function private.giphy_url_ok(p_url text)
returns boolean
language sql
immutable
set search_path to 'private', 'public'
as $function$
  select p_url is null
      or p_url ~ '^https://(media[0-9]?|i)\.giphy\.com/media/[A-Za-z0-9._/-]{1,255}(\?[A-Za-z0-9=&._%-]{0,255})?$';
$function$;
revoke all on function private.giphy_url_ok(text) from public, anon, authenticated;

create or replace function private.chat_gif_guard()
returns trigger
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if private._is_server_write() then return new; end if;
  if tg_op = 'UPDATE' and new.gif_url is not distinct from old.gif_url then return new; end if;
  if not private.giphy_url_ok(new.gif_url) then
    raise exception 'That GIF couldn''t be sent.' using errcode = '22023', hint = 'gif_invalid';
  end if;
  return new;
end;
$function$;
revoke all on function private.chat_gif_guard() from public, anon, authenticated;

drop trigger if exists zz_chat_gif_guard on public.messages;
create trigger zz_chat_gif_guard before insert or update of gif_url on public.messages
  for each row execute function private.chat_gif_guard();

-- ---- the review decision: approving a held track list applies it and records its texts (20270373's two functions) ----
do $patch$
declare
  v_src text := pg_get_functiondef('public.admin_decide_held_user_content(uuid, boolean, text)'::regprocedure);
  v_anchor text := '      if h.target_table = ''profiles'' and h.field in (''basics'', ''prompts'') then';
begin
  if position('favorite_tracks' in v_src) > 0 then return; end if;
  if position(v_anchor in v_src) = 0 then
    raise exception '20270447: admin_decide_held_user_content is not the 20270373 body; re-check before applying';
  end if;
  execute replace(v_src, v_anchor,
    '      if h.target_table = ''profiles'' and h.field in (''basics'', ''prompts'', ''favorite_tracks'') then');
end $patch$;

do $patch$
declare
  v_src text := pg_get_functiondef('private.ugc_record_approval(uuid, text, text, jsonb)'::regprocedure);
  v_anchor text := '    union all select p_value #>> ''{}'' where jsonb_typeof(p_value) = ''string''';
begin
  if position('ugc_track_texts' in v_src) > 0 then return; end if;
  if position(v_anchor in v_src) = 0 then
    raise exception '20270447: ugc_record_approval is not the 20270373 body; re-check before applying';
  end if;
  execute replace(v_src, v_anchor,
    '    union all select x from private.ugc_track_texts(p_value) x where p_field = ''favorite_tracks''
' || v_anchor);
end $patch$;
