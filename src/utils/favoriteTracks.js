// Profile music (migration 20270447): the app's copy of the server's shape rule (private.favorite_tracks_ok). A list
// other people see on a profile holds at most 5 Spotify tracks: id, name, artist, and only Spotify's own image + preview
// addresses (any other address is dropped here and refused by the server). Track names + artists go through the same
// content check as a prompt answer (screen-user-content, kind profile_detail) before the save.
import { UGC_KINDS } from './ugcText';

export const MAX_FAVORITE_TRACKS = 5;
const TRACK_ID = /^[A-Za-z0-9]{22}$/;
const IMAGE = /^https:\/\/i\.scdn\.co\/image\/[A-Za-z0-9]{1,80}$/;
const PREVIEW = /^https:\/\/p\.scdn\.co\/mp3-preview\/[A-Za-z0-9]{1,80}(\?cid=[A-Za-z0-9]{1,80})?$/;

const text = (v) => (typeof v === 'string' ? v.slice(0, 200) : null);

export function favoriteTracksForSave(tracks) {
  return (tracks || [])
    .filter((t) => t && TRACK_ID.test(String(t.id)) && typeof t.name === 'string' && t.name.trim())
    .slice(0, MAX_FAVORITE_TRACKS)
    .map((t) => ({
      id: t.id,
      name: text(t.name),
      artist: text(t.artist),
      albumArt: IMAGE.test(String(t.albumArt)) ? t.albumArt : null,
      previewUrl: PREVIEW.test(String(t.previewUrl)) ? t.previewUrl : null,
    }));
}

export function spotifyMediaUrl(url, kind) {
  return (kind === 'preview' ? PREVIEW : IMAGE).test(String(url)) ? url : null;
}

// The texts the content check reads (names + artists).
export function trackScreeningItems(tracks) {
  return (tracks || []).flatMap((t) => [t?.name, t?.artist]).filter((v) => typeof v === 'string' && v.trim())
    .map((v) => ({ text: v, kind: UGC_KINDS.profileDetail }));
}
