// 20270449: the signed-out guest pages get null for any text not yet screened, plus detailsPending. The pages must never
// print "null" and must tell the guest details are still being checked.
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../../docs', f), 'utf8');

describe('guest pages handle withheld text (20270449)', () => {
  test('occasion invite: no "to null" title, pending line driven by detailsPending', () => {
    const s = read('occasion-invite.html');
    expect(s).toMatch(/preview\.title \? "You're invited to " \+ preview\.title : "You're invited!"/);
    expect(s).toMatch(/id="preview-pending"[^>]*display:none/);
    expect(s).toMatch(/preview\.detailsPending \? 'block' : 'none'/);
  });
  test('shared night: fallback title, pending line driven by detailsPending', () => {
    const s = read('shared-night.html');
    expect(s).toMatch(/n\.title \|\| 'A night out'/);
    expect(s).toMatch(/id="night-pending"[^>]*display:none/);
    expect(s).toMatch(/n\.detailsPending \? 'block' : 'none'/);
  });
  test('both pages render text with textContent only (never innerHTML)', () => {
    for (const f of ['occasion-invite.html', 'shared-night.html']) expect(read(f)).not.toMatch(/innerHTML\s*=/);
  });
});
