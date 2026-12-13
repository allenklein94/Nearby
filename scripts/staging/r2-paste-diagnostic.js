#!/usr/bin/env node
// Paste diagnostic for the staging R2 keys (2026-12-13). Reads each value itself, byte by byte, in raw mode with NO echo
// (no shell `read`, no environment variable, nothing written anywhere), then reports ONLY:
//   - how many bytes / characters arrived, and whether the terminal wrapped the paste in bracketed-paste markers;
//   - every character that is NOT a lower-case hex digit: its position and its category (a Unicode code point for
//     invisible or punctuation characters; for letters and upper-case hex only "letter" / "upper-case hex"), never a key digit;
//   - the longest run of lower-case hex and where it starts;
//   - whether two fields received the same value (compared by in-memory hash only).
// Real R2 keys are 0-9 a-f only, so a reported character can never be a character of the key itself.
// Ctrl-C stops at once. Usage: node scripts/staging/r2-paste-diagnostic.js
const crypto = require('crypto');

if (!process.stdin.isTTY) { console.error('Run this in an interactive terminal.'); process.exit(2); }

const FIELDS = [
  ['Access Key ID', 32],
  ['Secret Access Key', 64],
];

function readHidden(prompt) {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const chunks = [];
    let inPaste = false;
    const onData = (buf) => {
      for (const b of buf) {
        if (b === 0x03) { process.stdin.setRawMode(false); process.stdout.write('\nstopped\n'); process.exit(130); }
        chunks.push(b);
        const tail = Buffer.from(chunks.slice(-6)).toString('latin1');
        if (tail === '\x1b[200~') inPaste = true;
        if (tail === '\x1b[201~') inPaste = false;
        if ((b === 0x0d || b === 0x0a) && !inPaste) {
          process.stdin.removeListener('data', onData);
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdout.write('\n');
          resolve(Buffer.from(chunks.slice(0, -1))); // without the Enter that ended it
          return;
        }
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

function category(ch) {
  const cp = ch.codePointAt(0);
  const u = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  if (/[A-F]/.test(ch)) return 'upper-case hex letter';
  if (/[A-Za-z]/.test(ch)) return 'letter (not hex)';
  const names = { 0x20: 'space', 0x09: 'tab', 0x0d: 'carriage return', 0x0a: 'line feed', 0x1b: 'ESC', 0xa0: 'no-break space',
    0x200b: 'zero-width space', 0x200c: 'zero-width non-joiner', 0x200d: 'zero-width joiner', 0xfeff: 'byte-order mark',
    0x2026: 'ellipsis', 0x22: 'double quote', 0x27: 'single quote', 0x60: 'backtick', 0x2d: 'hyphen', 0x5f: 'underscore',
    0x3a: 'colon', 0x2e: 'full stop', 0x2f: 'slash', 0x3d: 'equals', 0x2b: 'plus' };
  return `${u}${names[cp] ? ` ${names[cp]}` : cp < 0x20 || cp === 0x7f ? ' control character' : cp > 0x7e ? ' non-ASCII' : ''}`;
}

function analyse(label, want, raw) {
  const text = raw.toString('utf8');
  const out = [];
  out.push(`${label}: ${raw.length} bytes received, ${[...text].length} characters`);
  const bracketed = text.includes('\x1b[200~') || text.includes('\x1b[201~');
  out.push(`  bracketed-paste markers: ${bracketed ? 'YES (the terminal wrapped the paste)' : 'no'}`);
  const body = text.replace(/\x1b\[20[01]~/g, '');
  const chars = [...body];
  const odd = [];
  chars.forEach((c, i) => { if (!/[0-9a-f]/.test(c)) odd.push([i, category(c)]); });
  let best = 0; let bestAt = -1; let run = 0;
  chars.forEach((c, i) => { run = /[0-9a-f]/.test(c) ? run + 1 : 0; if (run > best) { best = run; bestAt = i - run + 1; } });
  out.push(`  after removing those markers: ${chars.length} characters, ${chars.length - odd.length} are 0-9 a-f`);
  out.push(`  longest 0-9 a-f run: ${best} characters, starting at position ${bestAt} (expected ${want})`);
  if (odd.length === 0) out.push('  no other characters');
  else {
    const shown = odd.slice(0, 12).map(([i, c]) => `position ${i}: ${c}`);
    out.push(`  ${odd.length} other character(s): ${shown.join('; ')}${odd.length > 12 ? `; ... ${odd.length - 12} more` : ''}`);
  }
  const verdict = best === want && chars.length === want ? 'looks right'
    : best === want ? `the ${want}-character key is there, plus ${chars.length - want} extra character(s) listed above`
    : `no ${want}-character key found: likely a different value (e.g. the Token value, or the other field)`;
  out.push(`  verdict: ${verdict}`);
  return { lines: out, hash: crypto.createHash('sha256').update(body).digest('hex'), core: best };
}

(async () => {
  console.log('Paste each value from the Cloudflare page and press Enter. Nothing is shown, stored or sent anywhere.\n');
  const results = [];
  for (const [label, want] of FIELDS) {
    const raw = await readHidden(`${label} (hidden): `);
    results.push(analyse(label, want, raw));
    raw.fill(0);
  }
  console.log('');
  for (const r of results) console.log(r.lines.join('\n'));
  console.log(`\nboth fields received the same value: ${results[0].hash === results[1].hash ? 'YES' : 'no'}`);
  results.forEach((r) => { r.hash = null; });
  process.exit(0);
})();
