#!/usr/bin/env node
// Credential expiry check (owner, 2026-12-14). Reads ONLY scripts/infra/credential-expiry.json (dates, no values).
//   node scripts/infra/credential-expiry-check.js            all lines; exit 1 if anything is expired or within warn_days
//   node scripts/infra/credential-expiry-check.js --brief    only lines that need attention (session-start hook); exit 0
// Unknown expiry (null) = a warning line, never a failure (it can't be checked).
const fs = require('fs');
const path = require('path');

const DAY = 86400000;
function evaluate(reg, now = new Date()) {
  return reg.credentials.map((c) => {
    const warn = Number(c.warn_days || reg.warn_days || 30); // per-entry override (short-lived items)
    if (c.expires === 'never') return { c, level: 'ok', text: 'no expiry' };
    if (c.expires === 'revoked') return { c, level: 'ok', text: `revoked${c.pending ? ` (${c.pending})` : ''}` };
    if (!c.expires) return { c, level: 'unknown', text: `expiry not recorded${c.pending ? ` (${c.pending})` : ''}` };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.expires)) throw new Error(`${c.id}: expires must be YYYY-MM-DD, null, "never" or "revoked"`);
    const end = new Date(`${c.expires}T23:59:59Z`);
    const days = Math.floor((end - now) / DAY);
    if (days < 0) return { c, level: 'expired', days, text: `EXPIRED ${c.expires}` };
    if (days <= warn) return { c, level: 'soon', days, text: `expires ${c.expires} (in ${days} day${days === 1 ? '' : 's'})` };
    return { c, level: 'ok', days, text: `expires ${c.expires} (${days} days)` };
  });
}

module.exports = { evaluate };

if (require.main === module) {
  const reg = JSON.parse(fs.readFileSync(path.join(__dirname, 'credential-expiry.json'), 'utf8'));
  const brief = process.argv.includes('--brief');
  const rows = evaluate(reg);
  const tag = { ok: 'OK     ', unknown: 'UNKNOWN', soon: 'SOON   ', expired: 'EXPIRED' };
  const shown = brief ? rows.filter((r) => r.level !== 'ok') : rows;
  if (brief && shown.length) console.log('Credential expiry (scripts/infra/credential-expiry.json):');
  for (const r of shown) console.log(`${tag[r.level]} ${r.c.id}: ${r.text}; ${r.c.rotate}`);
  const bad = rows.filter((r) => r.level === 'expired' || r.level === 'soon');
  if (!brief && bad.length) { console.error(`${bad.length} credential(s) expired or expiring within ${reg.warn_days} days`); process.exit(1); }
}
