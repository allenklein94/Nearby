// Guard: concurrency-people.js sweep knows every throwaway email domain the concurrency scripts use, so an interrupted run
// (2026-11-29: a codespace restart left 27 accounts that broke the next run) can always be cleared before the next one.
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const helper = fs.readFileSync(path.join(dir, 'concurrency-people.js'), 'utf8');
const listed = JSON.parse(helper.match(/LEFTOVER_DOMAINS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));

test('every concurrency script domain is swept', () => {
  const used = new Set();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('-concurrency.js'))) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/@([a-z.-]+\.invalid)/g)) used.add(m[1]);
  }
  expect(used.size).toBeGreaterThan(0);
  for (const d of used) expect(listed).toContain(d);
});

test('sweep refuses non-local databases', () => {
  expect(helper).toMatch(/assertLocal\(url\)/);
  expect(helper).toMatch(/refusing non-local database host/);
});
