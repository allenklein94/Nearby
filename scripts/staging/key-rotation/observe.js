#!/usr/bin/env node
// Observe staging's key state during the rotation rehearsal (2026-12-14). Prints names + 8-hex fingerprints only.
//   node scripts/staging/key-rotation/observe.js
// Calls the staging key-env-probe with each secret key found in .claude/staging.json (secretKey, and secretKeyNext if the
// rehearsal added one), and checks the gateway accepts/refuses each key on a harmless REST read.
const fs = require('fs'); const crypto = require('crypto');
const REF = 'hxsioiiulubavhogzipo';
const cfg = JSON.parse(fs.readFileSync('/workspaces/Nearby/.claude/staging.json', 'utf8'));
if (cfg.ref !== REF) throw new Error('staging.json is not staging: refused');
const fp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
(async () => {
  for (const field of ['secretKey', 'secretKeyNext', 'secretKeyOld']) {
    const k = cfg[field]; if (!k) continue;
    const probe = await fetch(`https://${REF}.supabase.co/functions/v1/key-env-probe`, { headers: { Authorization: `Bearer ${k}` } });
    const rest = await fetch(`https://${REF}.supabase.co/rest/v1/brand_partners?select=id&limit=1`, { headers: { apikey: k, Authorization: `Bearer ${k}` } });
    console.log(JSON.stringify({ field, fp: fp(k), gatewayRest: rest.status, probe: probe.status, seen: probe.ok ? await probe.json() : (await probe.text()).slice(0, 120) }));
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
