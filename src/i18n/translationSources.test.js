// Owner 2026-12-06: one authoritative translation source. Every scripts/i18n/strings/<ns>.json must regenerate its
// src/i18n/ui/<ns>.js exactly, so a rebuild can never silently undo a string (16 namespaces had drifted). Native review
// of the machine-authored languages stays outstanding; this only guards that nothing is lost.
const fs = require('fs');
const path = require('path');
const { renderUi, loadUiSource, entriesRemovedBy } = require('../../scripts/i18n/nsRender');

const ROOT = path.join(__dirname, '..', '..');
const STRINGS = path.join(ROOT, 'scripts/i18n/strings');
const namespaces = fs.readdirSync(STRINGS).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

describe('generated ui namespaces match their JSON source', () => {
  test('there are sources to check', () => expect(namespaces.length).toBeGreaterThan(50));
  test.each(namespaces)('%s', (ns) => {
    const store = JSON.parse(fs.readFileSync(path.join(STRINGS, `${ns}.json`), 'utf8'));
    const file = fs.readFileSync(path.join(ROOT, 'src/i18n/ui', `${ns}.js`), 'utf8');
    expect(file.slice(file.indexOf('export default {'))).toBe(renderUi(store));
  });
});

describe('the generator refuses to delete existing strings', () => {
  const current = loadUiSource('export default { en: { a: "A", b: { c: "C" } }, es: { a: "a", b: { c: "c" } } };');
  test('a source missing a key or a translation is caught', () => {
    expect(entriesRemovedBy({ en: { a: 'A' }, es: { a: 'a' } }, current)).toEqual(expect.arrayContaining(['en.b.c', 'es.b.c']));
    expect(entriesRemovedBy({ en: { a: 'A', 'b.c': 'C' }, es: { a: 'a' } }, current)).toEqual(['es.b.c']);
  });
  test('a complete source removes nothing', () => {
    expect(entriesRemovedBy({ en: { a: 'A', 'b.c': 'C' }, es: { a: 'a', 'b.c': 'c' } }, current)).toEqual([]);
  });
  test('build-ns uses the guard and keeps the header', () => {
    const s = fs.readFileSync(path.join(ROOT, 'scripts/i18n/build-ns.js'), 'utf8');
    expect(s).toMatch(/entriesRemovedBy\(store, loadUiSource\(cur\)\)/);
    expect(s).toMatch(/process\.exit\(1\);\n  \}\n  header = cur\.slice/);
  });
});

describe('the two Python-sourced namespaces regenerate exactly and refuse deletions', () => {
  const { execFileSync } = require('child_process');
  test.each([['gatheringForm', 'gen-gathering-form.py'], ['gatheringOptions', 'gen-gathering-options.py']])('%s', (ns, gen) => {
    const out = execFileSync('python3', ['-I', path.join(ROOT, 'scripts/i18n', gen), '--stdout'], { encoding: 'utf8' });
    expect(out).toBe(fs.readFileSync(path.join(ROOT, 'src/i18n/ui', `${ns}.js`), 'utf8'));
  });
  test('both use the shared writer (no hard-coded output path)', () => {
    for (const gen of ['gen-gathering-form.py', 'gen-gathering-options.py']) {
      const s = fs.readFileSync(path.join(ROOT, 'scripts/i18n', gen), 'utf8');
      expect(s).toMatch(/write_ui\('/);
      expect(s).not.toMatch(/open\('\/workspaces/);
    }
    expect(fs.readFileSync(path.join(ROOT, 'scripts/i18n/pygen_write.py'), 'utf8')).toMatch(/refusing to rebuild/);
  });
});
