// F8: the public website tree holds only web files, no credential, no internal name, and no broken local link.
const { execFileSync } = require('child_process');
const path = require('path');
const { checkTree, publicPage, publicFile } = require('./public-site');

const f = (name, text = '') => ({ name, bytes: Buffer.from(text) });
const PAGES = ['index.html', 'privacy.html', 'terms.html', 'business.html', 'business/index.html', 'invite.html', 'occasion-invite.html', 'shared-night.html', 'track.html'];
const good = () => PAGES.map((p) => f(p, '<a href="/Nearby/privacy.html">x</a>'));

test('a complete tree passes; a missing page, a broken link or an unexpected file stops it', () => {
  expect(checkTree(good())).toEqual([]);
  expect(checkTree(good().filter((x) => x.name !== 'terms.html'))).toEqual(['terms.html is missing']);
  expect(checkTree([...good(), f('x.html', '<a href="gone.html">')])).toEqual(["x.html: links to gone.html, which isn't in the tree"]);
  expect(checkTree([...good(), f('notes.md', 'plan')])[0]).toMatch(/not a kind of file/);
});
test('a credential or an internal name stops it', () => {
  expect(checkTree([...good(), f('x.html', `key sb_secret_${'a'.repeat(20)}`)])[0]).toMatch(/credential/);
  expect(checkTree([...good(), f('x.html', 'see PRODUCT_AUDIT/plan')])[0]).toMatch(/internal/);
});
test('developer comments are removed; addresses, strings and the privacy markers stay', () => {
  const html = '<!-- why --><!-- nearby-processing: 20270445 -->\n<style>\n  /* Item 72 */\n  a { color: red }\n</style><script>\n  // see plan\n  var u = "https://x.y/z"; // note\n  var s = "a // b";\n</script>';
  const out = publicPage(html);
  expect(out).not.toMatch(/why|Item 72|see plan|note/);
  expect(out).toMatch(/nearby-processing: 20270445/);
  expect(out).toContain('"https://x.y/z";'); expect(out).toContain('"a // b";'); expect(out).toContain('color: red');
});
test('docs/ as it is in this checkout can be published as its own site', () => {
  const root = path.join(__dirname, '../..'); const fs = require('fs');
  const files = execFileSync('git', ['ls-files', '-z', 'docs'], { cwd: root }).toString().split('\0').filter(Boolean)
    .map((p) => publicFile({ name: p.slice(5), bytes: fs.readFileSync(path.join(root, p)) }));
  expect(checkTree(files)).toEqual([]);
});
