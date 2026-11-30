#!/usr/bin/env node
// Automated pre-check of machine-authored UI strings BEFORE native-speaker review (2026-11-30).
// Reads native-review-diff.js's JSON (every non-English string added/changed between two revisions) and flags only what a
// program can decide: placeholder mismatches ({name} sets differ), text left identical to English, empty text, the wrong
// script for the language, leftover developer/English punctuation, and keys missing a language entirely. It never judges
// wording or tone: that stays the native speaker's job. Usage:
//   node scripts/i18n/machine-translation-lint.js [fromRev] [toRev] [--markdown]
// Exit 1 when any defect (not a warning) is found.
const { execFileSync } = require('child_process');
const path = require('path');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const md = process.argv.includes('--markdown');
const out = execFileSync('node', [path.join(__dirname, 'native-review-diff.js'), ...args], {
  encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'],
});
const data = JSON.parse(out.slice(out.indexOf('{')));

// Scripts each language is written in (Latin languages need no check beyond "not identical to English").
const SCRIPT = {
  ja: /[぀-ヿ一-鿿]/, zh: /[一-鿿]/, ko: /[가-힯]/, ru: /[Ѐ-ӿ]/,
  ar: /[؀-ۿ]/, hi: /[ऀ-ॿ]/, he: /[֐-׿]/, th: /[฀-๿]/, uk: /[Ѐ-ӿ]/,
};
const placeholders = (s) => [...String(s).matchAll(/\{\s*([a-zA-Z_][\w.]*)\s*\}/g)].map((m) => m[1]).sort();
const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// Short or symbol-only English strings may legitimately be identical (brand names, "OK", emoji, numbers, "Wi-Fi").
const letters = (s) => String(s).replace(/\{[^}]*\}|[^\p{L}]/gu, '');
// Loanwords in everyday use in that language (checked 2026-11-30): still listed for the native reviewer as a warning.
const LOANWORDS = { de: /^(Tattoos|Piercings|Website|Online|Team|Feedback)$/, fr: /^(Piercings|Tattoos|Website)$/, pt: /^(Piercings|Website)$/,
  es: /^(Piercings|Website)$/, tl: /^(Website|Online|Email)$/ };
const identicalAllowed = (en, lang) => letters(en).length <= 4 || /^(Nearby|Google Maps|Stripe|Spotify|GIPHY|TestFlight|Wi-?Fi|OK|ID)\b/i.test(en)
  || (LOANWORDS[lang] && LOANWORDS[lang].test(en));
// CLDR plural categories differ per language (ru has few/many, zh/ko/vi have only other): a plural key is never "missing".
const PLURAL = /\.(zero|one|two|few|many|other)$/;

const defects = [];
const warnings = [];
const byKey = new Map();
for (const r of data.rows) {
  const id = `${r.ns}.${r.key}`;
  if (!byKey.has(id)) byKey.set(id, { en: r.en, langs: new Set() });
  byKey.get(id).langs.add(r.lang);
  const t = String(r.text ?? '');
  const where = `${id} [${r.lang}]`;
  if (!t.trim()) { defects.push({ where, kind: 'empty', en: r.en, text: t }); continue; }
  // A plural form English lacks (ru few/many) is compared with the English "other" form's placeholders.
  const enRef = r.en || (PLURAL.test(r.key) ? (data.rows.find((x) => x.ns === r.ns && x.key === r.key.replace(PLURAL, '.other'))?.en
    || data.rows.find((x) => x.ns === r.ns && x.key === r.key.replace(PLURAL, '.one'))?.en || '') : '');
  const pe = placeholders(enRef); const pt = placeholders(t);
  if (!sameSet(pe, pt)) defects.push({ where, kind: 'placeholder mismatch', en: enRef, text: t, detail: `en {${pe.join(',')}} vs {${pt.join(',')}}` });
  if (t === r.en && identicalAllowed(r.en, r.lang) && letters(r.en).length > 4) warnings.push({ where, kind: 'loanword identical to English', en: r.en, text: t });
  if (t === r.en && !identicalAllowed(r.en, r.lang)) defects.push({ where, kind: 'identical to English (untranslated)', en: r.en, text: t });
  if (SCRIPT[r.lang] && !SCRIPT[r.lang].test(t) && letters(t).length > 4) defects.push({ where, kind: `no ${r.lang} script`, en: r.en, text: t });
  if (/\s--\s|TODO|FIXME|XXX/.test(t) && !/\s--\s/.test(r.en)) warnings.push({ where, kind: 'developer punctuation / marker', en: r.en, text: t });
  // An English word of 6+ letters left inside a non-Latin translation (product names excepted) is usually a missed term.
  if (SCRIPT[r.lang]) {
    const stray = (t.replace(/\{[^}]*\}/g, '').replace(/\b[\w-]+\.(com|net|org)\b/g, '').match(/\b[A-Za-z]{6,}\b/g) || []).filter((w) => !/^(Nearby|Google|Stripe|Spotify|GIPHY|TestFlight|Settings|Instagram|WhatsApp|iPhone|Android|PayPal|Venmo|Apple)$/i.test(w));
    if (stray.length) warnings.push({ where, kind: 'English word in non-Latin text', en: r.en, text: t, detail: stray.join(', ') });
  }
  const ratio = t.length / Math.max(1, String(r.en).length);
  const lo = /^(zh|ja|ko)$/.test(r.lang) ? 0.15 : 0.25;
  if (String(r.en).length >= 20 && (ratio < lo || ratio > 3.5)) warnings.push({ where, kind: 'length far from English', en: r.en, text: t, detail: ratio.toFixed(2) });
}
const allLangs = new Set(data.rows.map((r) => r.lang));
for (const [id, v] of byKey) {
  const missing = [...allLangs].filter((l) => !v.langs.has(l));
  // A changed key reviewed in fewer languages than a new key is expected (only those changed); flag only new keys.
  const isNew = data.rows.some((r) => `${r.ns}.${r.key}` === id && r.change === 'new');
  if (missing.length && isNew && !PLURAL.test(id)) defects.push({ where: id, kind: 'new key missing languages', en: v.en, text: '', detail: missing.join(',') });
}

const report = { from: data.from, to: data.to, keys: data.keys, strings: data.strings, languages: [...allLangs].sort(), defects, warnings };
if (md) {
  const row = (x) => `| ${x.where} | ${x.kind}${x.detail ? ` (${x.detail})` : ''} | ${String(x.en).replace(/\|/g, '\\|').slice(0, 90)} | ${String(x.text).replace(/\|/g, '\\|').slice(0, 90)} |`;
  console.log(`# Machine-translation lint ${data.from} -> ${data.to}\n\n${data.keys} keys, ${data.strings} strings, languages ${report.languages.join(', ')}.\n`);
  console.log(`## Defects (${defects.length})\n\n| Key | Problem | English | Text |\n|---|---|---|---|\n${defects.map(row).join('\n')}\n`);
  console.log(`## Warnings (${warnings.length}, judgement needed)\n\n| Key | Problem | English | Text |\n|---|---|---|---|\n${warnings.map(row).join('\n')}`);
} else {
  console.log(JSON.stringify(report, null, 1));
}
process.exit(defects.length ? 1 : 0);
