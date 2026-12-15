#!/usr/bin/env node
// STAGING ONLY: how long does a deleted secret key keep working? Two throwaway keys: A is in constant use when deleted, B has
// never been used. Both are created and deleted here; keys stay in memory.
const fs = require('fs');
const REF = 'hxsioiiulubavhogzipo'; const B = `https://${REF}.supabase.co`;
const tok = fs.readFileSync('/workspaces/Nearby/.claude/staging-apikeys-token', 'utf8').trim();
const api = async (m, p, b) => { const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/${p}`, { method: m, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: b && JSON.stringify(b) }); if (!r.ok) throw new Error(`${m} HTTP ${r.status}`); return r.json(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const P = { rest: '/rest/v1/brand_partners?select=id&limit=1', auth: '/auth/v1/admin/users?per_page=1', storage: '/storage/v1/bucket' };
const ask = async (k) => Object.fromEntries(await Promise.all(Object.entries(P).map(async ([n, u]) => [n, (await fetch(B + u, { headers: { apikey: k, Authorization: `Bearer ${k}` } })).status])));
(async () => {
  const made = [];
  try {
    for (const name of ['delay_test_a', 'delay_test_b']) made.push(await api('POST', 'api-keys?reveal=true', { type: 'secret', name, description: 'throwaway, deletion delay test' }));
    const [a, b] = made; const t0 = Date.now(); let first;
    do { first = await ask(a.api_key); await sleep(1000); } while (!Object.values(first).every((s) => s === 200) && Date.now() - t0 < 120e3);
    console.log(`A works ${Math.round((Date.now() - t0) / 1000)} s after creation`, JSON.stringify(first));
    for (let i = 0; i < 15; i += 1) { await ask(a.api_key); await sleep(1000); }
    const del = Date.now(); await Promise.all(made.map((k) => api('DELETE', `api-keys/${k.id}`))); made.length = 0;
    console.log(`both deleted ${new Date(del).toISOString()}`);
    const last = {}; const streak = {}; let bDone = false; let prev = '';
    for (;;) {
      const s = (Date.now() - del) / 1000; const r = await ask(a.api_key); const line = JSON.stringify(r);
      if (line !== prev) { console.log(`A at ${s.toFixed(0)} s: ${line}`); prev = line; }
      for (const [n, st] of Object.entries(r)) { if (st === 200) { last[n] = s; streak[n] = 0; } else streak[n] = (streak[n] || 0) + 1; }
      if (!bDone && s > 5) { bDone = true; console.log(`B (never used before) at ${s.toFixed(0)} s: ${JSON.stringify(await ask(b.api_key))}`); }
      if (Object.keys(P).every((n) => streak[n] >= 15)) break;
      if (s > 540) { console.log('still accepted after 9 min'); break; }
      await sleep(2000);
    }
    console.log('A last accepted at (s after deletion):', JSON.stringify(Object.fromEntries(Object.entries(last).map(([k, v]) => [k, Math.round(v)]))));
  } finally { for (const k of made) await api('DELETE', `api-keys/${k.id}`).catch((e) => console.error('CLEANUP FAILED', k.id, e.message)); }
})().catch((e) => { console.error(e.message); process.exit(1); });
