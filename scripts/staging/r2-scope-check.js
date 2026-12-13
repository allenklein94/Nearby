#!/usr/bin/env node
// Read-only check that the STAGING R2 key can reach ONLY the staging deletion-record bucket (2026-12-13).
// Reads NEARBY_STAGING_DELETION_STORE_* from the environment (set by a hidden prompt, never typed on a command line).
// Prints only pass/fail lines and HTTP statuses: never a key, never an object name. Writes nothing.
//   1. the staging bucket answers a list (200)                     -> the key works
//   2. other bucket names are refused (403, not 404), incl. production-like names -> bucket-scoped, not account-wide
//   3. the bucket's lifecycle rule, when the key may read it (often 403 for an object-only key: then read it in the dashboard)
const path = require('path');

(async () => {
  const env = (n) => (process.env[`NEARBY_STAGING_${n}`] || '').trim();
  const endpoint = env('DELETION_STORE_ENDPOINT').replace(/\/$/, '');
  const bucket = env('DELETION_STORE_BUCKET');
  const accessKeyId = env('DELETION_STORE_ACCESS_KEY_ID');
  const secretAccessKey = env('DELETION_STORE_SECRET_ACCESS_KEY');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('missing value(s): nothing checked');
  if (!/staging/.test(bucket) || /prod/.test(bucket)) throw new Error('REFUSED: bucket name must be the staging one');
  const rec = await import(path.resolve(__dirname, '../../supabase/functions/_shared/deletionRecord.js'));
  const client = (b) => rec.storeClient({ endpoint, region: 'auto', bucket: b, accessKeyId, secretAccessKey });
  let ok = true;
  const line = (pass, text) => { if (!pass) ok = false; console.log(`${pass ? 'PASS' : 'FAIL'}  ${text}`); };

  const own = await client(bucket)._request('GET', '', { query: { 'list-type': '2', 'max-keys': '1' } });
  line(own.status === 200, `staging bucket list: HTTP ${own.status} (expect 200)`);

  // An account-wide key gets 404 (NoSuchBucket) for a name that doesn't exist; a key scoped to one bucket gets 403.
  for (const other of ['nearby-prod-deletion-records', 'nearby-deletion-records', `nearby-scope-probe-${Date.now()}`]) {
    const r = await client(other)._request('GET', '', { query: { 'list-type': '2', 'max-keys': '1' } });
    line(r.status === 403 || r.status === 401, `other bucket "${other}": HTTP ${r.status} (expect 403)`);
  }

  const lc = await client(bucket)._request('GET', '', { query: { lifecycle: '' } });
  if (lc.status === 200) {
    const xml = await lc.text();
    const rules = [...xml.matchAll(/<Rule>([\s\S]*?)<\/Rule>/g)].map((m) => m[1]);
    console.log(`INFO  lifecycle rules readable: ${rules.length}`);
    for (const r of rules) {
      const id = (r.match(/<ID>([^<]*)<\/ID>/) || [])[1] || '(no id)';
      const status = (r.match(/<Status>([^<]*)<\/Status>/) || [])[1];
      const prefix = (r.match(/<Prefix>([^<]*)<\/Prefix>/) || [])[1] ?? '(whole bucket)';
      const days = (r.match(/<Expiration>[\s\S]*?<Days>(\d+)<\/Days>/) || [])[1];
      const transition = /<Transition>/.test(r);
      console.log(`INFO  rule ${id}: ${status}, prefix ${prefix || '(whole bucket)'}, delete after ${days ?? '-'} days${transition ? ', HAS a storage-class transition' : ''}`);
    }
  } else {
    console.log(`INFO  lifecycle rule not readable with this key (HTTP ${lc.status}): read it in the Cloudflare dashboard`);
  }
  console.log(ok ? '\nRESULT: key works on the staging bucket only.' : '\nRESULT: NOT restricted as expected. Do not continue.');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
