// Owner rule: a "mocked" browser check must never reach a real project. 2026-12-18: page.route() doesn't cover WebSockets, so
// the mocked dashboard checks had opened 101 anonymous Realtime connections to production. Every script that opens the app
// bundle with a Playwright browser must answer sockets itself AND refuse to resolve outside names.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '../..');
const files = ['scripts/web-check', 'scripts/design/preview'].flatMap((d) => fs.readdirSync(path.join(ROOT, d))
  .filter((f) => f.endsWith('.py')).map((f) => `${d}/${f}`));
const mocked = files.filter((f) => /sb-\{REF\}-auth-token|REF = 'enmosvippabmuqslzrox'/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

test('the app-bundle browser checks are found', () => { expect(mocked.length).toBeGreaterThanOrEqual(5); });
test.each(mocked)('%s answers WebSockets locally and resolves no outside name', (f) => {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const launches = (s.match(/\.launch\(/g) || []).length;
  expect((s.match(/host-resolver-rules=MAP \* ~NOTFOUND/g) || []).length).toBe(launches);
  expect(s).toMatch(/route_web_socket\('\*\*\/\*', lambda ws: None\)/);
});
