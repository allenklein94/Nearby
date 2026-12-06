// The ONE renderer for generated ui namespaces (owner 2026-12-06: one authoritative translation source).
// scripts/i18n/strings/<ns>.json is the source; src/i18n/ui/<ns>.js is generated from it and must equal renderUi(store)
// from `export default {` on (guard: src/i18n/translationSources.test.js). Namespaces with no JSON file are hand-authored
// and are their own source.
const LANGS = ['en', 'es', 'de', 'fr', 'pt', 'ht', 'zh', 'vi', 'tl', 'ru', 'ko'];
const isPlural = (v) => v && typeof v === 'object' && typeof v.other === 'string';
const lit = (v) => (typeof v === 'string' ? JSON.stringify(v) : `{ ${Object.entries(v).map(([k, x]) => `${k}: ${JSON.stringify(x)}`).join(', ')} }`);
// dotted keys ("label.height") become nested objects so t('ui.<ns>.label.height') finds them
const nest = (flat) => { const o = {}; for (const [k, v] of Object.entries(flat)) { const parts = k.split('.'); let c = o; parts.slice(0, -1).forEach((p) => { c[p] = c[p] || {}; c = c[p]; }); c[parts[parts.length - 1]] = v; } return o; };
const ident = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
const emit = (obj, ind) => Object.entries(obj).map(([k, v]) => (typeof v === 'string' || isPlural(v) ? `${ind}${ident(k)}: ${lit(v)},` : `${ind}${ident(k)}: {\n${emit(v, `${ind}  `)}\n${ind}},`)).join('\n');

function renderUi(store) {
  const body = LANGS.map((l) => `  ${l}: {\n${emit(nest(Object.fromEntries(Object.keys(store.en).map((k) => [k, store[l][k]]))), '    ')}\n  },`).join('\n');
  return `export default {\n${body}\n};\n`;
}

// Reads a generated/hand-authored ui file's object without a bundler.
function loadUiSource(src) {
  const vm = require('vm');
  const m = { exports: {} };
  vm.runInNewContext(src.replace('export default', 'module.exports ='), { module: m });
  return m.exports;
}

// { en: {...nested} } -> { en: { 'a.b': 'x' } } (plural objects stay whole)
function flattenUi(ui) {
  const flat = (o, pre = '', out = {}) => { for (const [k, v] of Object.entries(o ?? {})) { const key = pre ? `${pre}.${k}` : k; if (typeof v === 'string' || isPlural(v)) out[key] = v; else flat(v, key, out); } return out; };
  return Object.fromEntries(LANGS.map((l) => [l, flat(ui?.[l])]));
}

// Entries (lang.key) present in the current file that a regeneration from `store` would delete.
function entriesRemovedBy(store, currentUi) {
  const cur = flattenUi(currentUi);
  const out = [];
  for (const l of LANGS) for (const k of Object.keys(cur[l])) if (!(k in (store.en ?? {})) || store[l]?.[k] == null) out.push(`${l}.${k}`);
  return out;
}

module.exports = { LANGS, renderUi, loadUiSource, flattenUi, entriesRemovedBy };
