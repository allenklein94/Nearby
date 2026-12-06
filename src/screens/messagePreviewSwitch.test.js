// 20270456 (Round 6): the "Show message previews" switch. Off unless turned on, hidden when the database has no column,
// written only through the Privacy allow-list (never a mute group), and the server rule decides the text before the outbox.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const screen = fs.readFileSync(path.join(__dirname, 'SettingsScreen.js'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20270456_message_preview_privacy.sql'), 'utf8');

describe('Show message previews switch', () => {
  test('reads the column as off unless exactly true, hidden (null) when the column is missing', () => {
    expect(screen).toMatch(/setShowMessagePreviews\(data\.show_message_previews === undefined \? null : data\.show_message_previews === true\)/);
    expect(screen).toMatch(/showMessagePreviews !== null/);
  });
  test('saved only through the Privacy column allow-list', () => {
    expect(screen).toMatch(/PRIVACY_SWITCH_COLUMNS = \[[^\]]*'show_message_previews'/);
    expect(screen).toMatch(/toggleNotifPref\('show_message_previews'/);
  });
  test('database default is off for every account and the text is decided before _send_push', () => {
    expect(migration).toMatch(/show_message_previews boolean not null default false/);
    const builders = migration.split(/CREATE OR REPLACE FUNCTION/).slice(1);
    expect(builders.length).toBe(2);
    for (const b of builders) {
      const rule = b.indexOf('private.message_push_text(');
      const send = b.indexOf('public._send_push(');
      expect(rule).toBeGreaterThan(-1);
      expect(send).toBeGreaterThan(rule);
      expect(b).toMatch(/_send_push\(\s*\w+(\.\w+)?,\s*v_push\.title,\s*v_push\.body/);
    }
  });
});
