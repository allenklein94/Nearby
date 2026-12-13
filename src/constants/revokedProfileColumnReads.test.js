// 20270463 revoked direct SELECT of relationship_intention + connection_goal on profiles. A query that names a revoked
// column fails as a WHOLE (PostgREST: permission denied for table profiles), including when the column sits inside an
// embedded profiles(...) of another table. Found 2026-12-13: Matches + Activity's notices named it in embeds and their
// own-row reads (release-compat scan after 0463). The person's own row comes from readMyProfile; other people's
// values from people_visible_to_me / the Dating view, never a profiles select or embed.
const fs = require('fs');
const path = require('path');
const { REVOKED_PUBLIC_PROFILE_COLUMNS } = require('./publicProfileColumns');

const SRC = path.join(__dirname, '..');
function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['journeys', 'qa', 'node_modules', '__mocks__'].includes(e.name)) files(p, out); }
    else if (/\.js$/.test(e.name) && !/\.test\.js$/.test(e.name)) out.push(p);
  }
  return out;
}
const revoked = Object.keys(REVOKED_PUBLIC_PROFILE_COLUMNS);
const naming = (text) => revoked.filter((c) => new RegExp(`\\b${c}\\b`).test(text));

// Every profiles embed: profiles(...), profiles!fk(...), alias:profiles!fk(...).
function embeds(text) {
  const out = [];
  const re = /\bprofiles(?:![A-Za-z0-9_]+)?\(([^()]*)\)/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  return out;
}
// Every direct .from('profiles').select('...') (string literal argument only).
function directSelects(text) {
  const out = [];
  const re = /from\(\s*['"]profiles['"]\s*\)\s*\.select\(\s*(['"`])([^'"`]*)\1/g;
  let m;
  while ((m = re.exec(text))) out.push(m[2]);
  return out;
}

describe('revoked profiles columns (20270463) are never selected directly or embedded', () => {
  const all = files(SRC);
  it('scans the app source', () => { expect(all.length).toBeGreaterThan(200); });
  it('no profiles embed names a revoked column', () => {
    const bad = [];
    for (const f of all) for (const e of embeds(fs.readFileSync(f, 'utf8'))) if (naming(e).length) bad.push(`${path.relative(SRC, f)}: ${e}`);
    expect(bad).toEqual([]);
  });
  it('no direct profiles select names a revoked column', () => {
    const bad = [];
    for (const f of all) for (const s of directSelects(fs.readFileSync(f, 'utf8'))) if (naming(s).length) bad.push(`${path.relative(SRC, f)}: ${s}`);
    expect(bad).toEqual([]);
  });
  it('the detectors catch the 2026-12-13 shapes (mutation check)', () => {
    expect(naming(embeds("a:profiles!matches_user_a_fkey(id, interests, relationship_intention)")[0])).toEqual(['relationship_intention']);
    expect(naming(directSelects("supabase.from('profiles').select('interests, connection_goal')")[0])).toEqual(['connection_goal']);
  });
});
