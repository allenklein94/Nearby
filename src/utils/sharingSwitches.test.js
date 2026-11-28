import fs from 'fs';
import path from 'path';
import { sharingSwitchValue, SHARING_SWITCH_COLUMNS } from './sharingSwitches';
import { PUBLIC_PROFILE_COLUMNS } from '../constants/publicProfileColumns';

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

describe('orientation + birthday sharing switches (20270439 / 20270440)', () => {
  test('no column yet = no switch; present = its value; anything but true = off', () => {
    expect(sharingSwitchValue({ id: 'x' }, 'sexual_orientation_visible')).toBeNull();
    expect(sharingSwitchValue(null, 'sexual_orientation_visible')).toBeNull();
    expect(sharingSwitchValue({ sexual_orientation_visible: true }, 'sexual_orientation_visible')).toBe(true);
    expect(sharingSwitchValue({ sexual_orientation_visible: false }, 'sexual_orientation_visible')).toBe(false);
    expect(sharingSwitchValue({ share_birthday_with_connections: null }, 'share_birthday_with_connections')).toBe(false);
  });

  test('neither switch is ever a public column (only the person reads their own choice)', () => {
    SHARING_SWITCH_COLUMNS.forEach((c) => expect(PUBLIC_PROFILE_COLUMNS).not.toContain(c));
  });

  test('private by default in the database, and Profile wires both switches through the shared helper', () => {
    expect(read('supabase/migrations/20270439_orientation_visibility.sql')).toMatch(/sexual_orientation_visible boolean not null default false/);
    expect(read('supabase/migrations/20270440_birthday_sharing_opt_in.sql')).toMatch(/share_birthday_with_connections boolean not null default false/);
    const screen = read('src/screens/ProfileScreen.js');
    SHARING_SWITCH_COLUMNS.forEach((c) => {
      expect(screen).toContain(`sharingSwitchValue(data, '${c}')`);
      expect(screen).toContain(`toggleHiddenPref('${c}'`);
    });
  });
});
