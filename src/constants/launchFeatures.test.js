// Owner F10 (2026-12-19): Spotify is hidden at launch. Every way in reads the one switch.
import fs from 'fs';
import path from 'path';
import { LAUNCH_FEATURES } from './launchFeatures';

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('off for launch', () => expect(LAUNCH_FEATURES).toEqual({ spotify: false }));

test('every entry to Music Mode, the shared playlist and profile music is behind the switch', () => {
  const SRC = path.join(__dirname, '..');
  const entries = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.js$/.test(f.name) && !/\.test\.js$/.test(f.name) && /navigate\('(MusicMode|SharedPlaylist)'/.test(fs.readFileSync(p, 'utf8'))) entries.push(path.relative(SRC, p)); } }(SRC));
  expect(entries.sort()).toEqual(['screens/ChatScreen.js', 'screens/SettingsScreen.js']);
  expect(read('screens/SettingsScreen.js')).toMatch(/LAUNCH_FEATURES\.spotify && <TouchableOpacity[^>]*onPress=\{\(\) => navigation\.navigate\('MusicMode'\)\}/);
  expect(read('screens/ChatScreen.js')).toMatch(/key: 'playlist', hidden: !LAUNCH_FEATURES\.spotify/);
  expect(read('screens/ChatScreen.js')).toMatch(/filter\(\(opt\) => !opt\.hidden/);
  expect(read('screens/ViewProfileScreen.js')).toMatch(/LAUNCH_FEATURES\.spotify && profile\.favorite_tracks/);
});
