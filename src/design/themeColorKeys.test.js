// Every `colors.<key>` the app reads exists in BOTH themes (2026-11-28: `colors.text` never existed, so 15 texts incl. the
// mandatory-update screen's title and Dating's "Free tonight" fell back to black: invisible in dark mode).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const themeSrc = fs.readFileSync(path.join(ROOT, 'theme.js'), 'utf8');
function keysOf(name) {
  const s = themeSrc.indexOf(`export const ${name}`);
  const e = themeSrc.indexOf('};', s);
  return new Set([...themeSrc.slice(s, e).matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((m) => m[1]));
}
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? walk(path.join(d, e.name))
  : /\.js$/.test(e.name) && !/\.test\.js$|\.journey\.js$/.test(e.name) ? [path.join(d, e.name)] : []));

test('both themes define the same colour keys', () => {
  expect([...keysOf('lightColors')].sort()).toEqual([...keysOf('darkColors')].sort());
});

test('every colors.<key> read in src exists in the theme', () => {
  const keys = keysOf('darkColors');
  const missing = [];
  for (const f of walk(ROOT)) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/\bcolors\.([A-Za-z0-9_]+)/g)) if (!keys.has(m[1])) missing.push(`${path.relative(ROOT, f)}: colors.${m[1]}`);
  }
  expect(missing).toEqual([]);
});
