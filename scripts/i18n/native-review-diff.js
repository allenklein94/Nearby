#!/usr/bin/env node
// Lists every non-English UI string added or changed between two revisions (default: the build-87 tag and HEAD), i.e. what
// a native speaker must review before a release. Reads src/i18n/ui/<ns>.js at both revisions (generated object literals).
// Usage: node scripts/i18n/native-review-diff.js [fromRev] [toRev] [--markdown]
const { execFileSync } = require('child_process');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const md = process.argv.includes('--markdown');
const from = args[0] || 'build-87-ios';
const to = args[1] || 'HEAD';
const git = (a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
const load = (rev, file) => {
  let src;
  try { src = git(['show', `${rev}:${file}`]); } catch { return {}; }
  // a namespace module: no imports; `export default` becomes the return value, other exports plain declarations
  if (/^\s*import\s/m.test(src) || !/^\s*export default\s/m.test(src)) return null;
  const body = src.replace(/^(\s*)export default\s+/m, '$1return ').replace(/^(\s*)export\s+(const|let|var|function)\b/gm, '$1$2');
  try { return Function(`"use strict";\n${body}`)(); } catch { return null; }
};
const flat = (o, p = '', out = {}) => {
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === 'object') flat(v, `${p}${k}.`, out); else out[`${p}${k}`] = String(v);
  }
  return out;
};
const files = git(['ls-tree', '--name-only', to, 'src/i18n/ui/']).split('\n').filter((f) => /\.js$/.test(f) && !/test|index/.test(f));
const rows = [];
const unread = [];
for (const f of files) {
  const a = load(from, f); const b = load(to, f);
  if (!b) { unread.push(f); continue; }
  const ns = f.replace(/^.*\/|\.js$/g, '');
  for (const lang of Object.keys(b)) {
    if (lang === 'en') continue;
    const A = flat(a && a[lang]); const B = flat(b[lang]); const E = flat(b.en);
    for (const [k, v] of Object.entries(B)) if (A[k] !== v) rows.push({ ns, key: k, lang, en: E[k] ?? '', text: v, change: k in A ? 'changed' : 'new' });
  }
}
if (unread.length) console.error(`not read (not a plain namespace, review by hand): ${unread.join(', ')}`);
if (md) {
  const keys = [...new Set(rows.map((r) => `${r.ns}.${r.key}`))];
  console.log(`Native review: ${keys.length} keys / ${rows.length} strings changed ${from}..${to}\n`);
  console.log('| Key | English | Languages | Change |\n|---|---|---|---|');
  for (const k of keys) {
    const rs = rows.filter((r) => `${r.ns}.${r.key}` === k);
    console.log(`| \`ui.${k}\` | ${(rs[0].en || '').replace(/\|/g, '\\|').slice(0, 90)} | ${rs.map((r) => r.lang).join(' ')} | ${rs[0].change} |`);
  }
} else console.log(JSON.stringify({ from, to, keys: new Set(rows.map((r) => `${r.ns}.${r.key}`)).size, strings: rows.length, rows }, null, 1));
