import { readFailure } from '../utils/loadParts';
import { supabase } from './supabase';
import { spotifyMediaUrl } from '../utils/favoriteTracks';

export async function addPlaylistItem(matchId, track) {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData?.session?.user?.id;

  const { error } = await supabase
    .from('shared_playlist_items')
    .insert({
      match_id: matchId,
      added_by: userId,
      song_title: track.name,
      artist: track.artist || null,
      spotify_track_id: track.id || null,
      album_art: spotifyMediaUrl(track.albumArt, 'image'),  // 20270447: only Spotify's own hosts
      preview_url: spotifyMediaUrl(track.previewUrl, 'preview'),
    });

  if (error) throw error;
}

export async function getPlaylistItems(matchId, opts = {}) {
  const { data, error } = await supabase
    .from('shared_playlist_items')
    .select('*, profiles(display_name)')
    .eq('match_id', matchId)
    .order('created_at', { ascending: true });

  if (error) return readFailure(error, 'getPlaylistItems', opts);
  return data ?? [];
}