#!/usr/bin/env node
// STAGING ONLY, changes nothing: do requests hang in a warm edge instance, and does refusing them without reading the body matter?
// (stalls seen in the key rotation rehearsal, 2026-12-15). Every request is refused by send-push itself (401 / 400).
const fs = require('fs'); const c = JSON.parse(fs.readFileSync('/workspaces/Nearby/.claude/staging.json', 'utf8'));
if (c.ref !== 'hxsioiiulubavhogzipo') throw new Error('not staging');
const N = Number(process.argv[2] || 1500); const U = `https://${c.ref}.supabase.co/functions/v1/send-push`;
const V = { 'wrong key, with body (body never read)': ['sb_secret_notakey000000000000_00000000', '{}'], 'wrong key, no body': ['sb_secret_notakey000000000000_00000000', undefined], 'right key, empty object (body read)': [c.secretKey, '{}'] };
(async () => {
  for (const [name, [k, body]] of Object.entries(V)) {
    const st = {}; const slow = []; let i = 0; const t0 = Date.now();
    await Promise.all(Array.from({ length: 4 }, async () => { while (i < N) { i += 1; const s = Date.now(); let r; try { const x = await fetch(U, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(12000) }); await x.text(); r = x.status; } catch { r = 'hung'; } st[r] = (st[r] || 0) + 1; if (r === 'hung') slow.push(new Date(s).toISOString()); } }));
    console.log(`${name}: ${JSON.stringify(st)} in ${Math.round((Date.now() - t0) / 1000)} s`, slow.length ? slow.join(' ') : '');
  }
})();
