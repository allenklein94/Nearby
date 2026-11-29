// 20270447 (surface audit 2026-11-29): profile music carries only Spotify's own media addresses and screened text.
const fs = require('fs');
const path = require('path');
import { favoriteTracksForSave, trackScreeningItems, spotifyMediaUrl, MAX_FAVORITE_TRACKS } from './favoriteTracks';

const ID = 'abcdefghijklmnopqrstuv';
const ART = 'https://i.scdn.co/image/ab67616d00001e02ff';
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

describe('favoriteTracksForSave', () => {
  test('keeps id/name/artist and only Spotify image + preview hosts', () => {
    const [t] = favoriteTracksForSave([{ id: ID, name: 'Song', artist: 'Band', albumArt: ART, previewUrl: 'https://p.scdn.co/mp3-preview/abc?cid=1', popularity: 9 }]);
    expect(t).toEqual({ id: ID, name: 'Song', artist: 'Band', albumArt: ART, previewUrl: 'https://p.scdn.co/mp3-preview/abc?cid=1' });
  });
  test('an outside image or audio address is dropped, never stored', () => {
    const [t] = favoriteTracksForSave([{ id: ID, name: 'Song', albumArt: 'https://evil.example/x.jpg', previewUrl: 'http://p.scdn.co/mp3-preview/a' }]);
    expect(t.albumArt).toBeNull();
    expect(t.previewUrl).toBeNull();
    expect(spotifyMediaUrl('https://i.scdn.co.evil.example/image/a', 'image')).toBeNull();
  });
  test('non-Spotify ids and nameless tracks are left out; at most 5; text capped at 200', () => {
    const many = Array.from({ length: 8 }, () => ({ id: ID, name: 'x'.repeat(300) }));
    const out = favoriteTracksForSave([{ id: 'nope', name: 'a' }, { id: ID, name: '  ' }, ...many]);
    expect(out).toHaveLength(MAX_FAVORITE_TRACKS);
    expect(out[0].name).toHaveLength(200);
  });
  test('screening reads every name and artist as a profile detail', () => {
    expect(trackScreeningItems([{ name: 'Song', artist: 'Band' }, { name: 'Two', artist: null }]))
      .toEqual([{ text: 'Song', kind: 'profile_detail' }, { text: 'Band', kind: 'profile_detail' }, { text: 'Two', kind: 'profile_detail' }]);
  });
});

describe('client and server rules agree (one rule, two copies)', () => {
  const sql = read('supabase/migrations/20270447_profile_music_guard.sql');
  const client = read('src/utils/favoriteTracks.js');
  test('the same hosts and id shape on both sides', () => {
    expect(sql).toContain("'^https://i\\.scdn\\.co/image/[A-Za-z0-9]{1,80}$'");
    expect(client).toContain('/^https:\\/\\/i\\.scdn\\.co\\/image\\/[A-Za-z0-9]{1,80}$/');
    expect(sql).toContain('[A-Za-z0-9]{22}');
    expect(client).toContain('/^[A-Za-z0-9]{22}$/');
    expect(sql).toMatch(/jsonb_array_length\(p\) <= 5/);
  });
  test('Music Mode screens before saving and keeps the server\'s refusal words', () => {
    const screen = read('src/screens/MusicModeScreen.js');
    expect(screen).toMatch(/screenUserContent\(trackScreeningItems\(selectedTracks\)\)/);
    expect(screen).toMatch(/favoriteTracksForSave\(/);
    expect(screen).toMatch(/handledScreeningRefusal\(/);
    expect(screen.indexOf('screenUserContent(')).toBeLessThan(screen.indexOf(".update({ favorite_tracks"));
  });
  test('the shared playlist sends only Spotify addresses', () => {
    const svc = read('src/services/sharedPlaylist.js');
    expect(svc).toMatch(/album_art: spotifyMediaUrl\(track\.albumArt, 'image'\)/);
    expect(svc).toMatch(/preview_url: spotifyMediaUrl\(track\.previewUrl, 'preview'\)/);
  });
});

describe('chat GIF addresses (20270447 section 3)', () => {
  const sql = read('supabase/migrations/20270447_profile_music_guard.sql');
  const m = sql.match(/p_url ~ '(\^https:\/\/\(media[^']+)'/);
  const re = new RegExp(m[1]);
  test('the GIF picker sends a GIPHY address the server accepts', () => {
    expect(read('src/components/GifPickerModal.js')).toMatch(/onSelect\(gif\.images\.original\.url\)/);
    for (const ok of ['https://media.giphy.com/media/3o7aD2saalBwwftBIY/giphy.gif',
      'https://media2.giphy.com/media/v1.Y2lkPTc5/3o7aD2saalBwwftBIY/giphy.gif?cid=79&rid=giphy.gif&ct=g',
      'https://i.giphy.com/media/abc/200w.gif']) expect(re.test(ok)).toBe(true);
  });
  test('outside and look-alike hosts are refused', () => {
    for (const bad of ['https://evil.example/t.gif', 'https://media.giphy.com.evil.example/media/x/giphy.gif',
      'http://media.giphy.com/media/x/giphy.gif', 'https://giphy.com/gifs/x', 'https://media.giphy.com/media/x/y.gif#"><']) expect(re.test(bad)).toBe(false);
  });
});
