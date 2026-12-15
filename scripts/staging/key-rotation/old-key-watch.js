#!/usr/bin/env node
// STAGING ONLY, read-only: asks REST, Auth admin and Storage with the DELETED key until all refuse it (or --minutes pass).
//   node scripts/staging/key-rotation/old-key-watch.js [--minutes=9]
const fs = require('fs');
const c = JSON.parse(fs.readFileSync('/workspaces/Nearby/.claude/staging.json', 'utf8'));
if (c.ref !== 'hxsioiiulubavhogzipo' || !c.secretKeyOld || c.secretKeyOld === c.secretKeyNext) throw new Error('not in the rehearsal state');
const B = `https://${c.ref}.supabase.co`; const mins = Number((process.argv.find((a) => a.startsWith('--minutes=')) || '=9').split('=')[1]);
const P = { rest: '/rest/v1/brand_partners?select=id&limit=1', auth: '/auth/v1/admin/users?per_page=1', storage: '/storage/v1/bucket' };
(async () => {
  const end = Date.now() + mins * 60e3; let prev = '';
  for (;;) {
    const r = await Promise.all(Object.entries(P).map(async ([n, u]) => {
      const x = await fetch(B + u, { headers: { apikey: c.secretKeyOld, Authorization: `Bearer ${c.secretKeyOld}` }, signal: AbortSignal.timeout(15000) }).catch(() => ({ status: 'timeout', headers: new Headers() }));
      return `${n} ${x.status}${x.headers.get('cf-ray') ? ` (${x.headers.get('cf-ray').split('-')[1]})` : ''}`; }));
    const line = r.join(', ');
    if (line !== prev) { console.log(new Date().toISOString(), line); prev = line; }
    if (r.every((s) => / (400|401|403)/.test(s)) /* Storage refuses a key with 400 */) { console.log('REFUSED everywhere'); return; }
    if (Date.now() > end) { console.log(new Date().toISOString(), 'STILL ACCEPTED somewhere'); process.exit(1); }
    await new Promise((z) => setTimeout(z, 10e3));
  }
})();
