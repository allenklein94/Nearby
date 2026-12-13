#!/usr/bin/env node
// Read-only check that the STAGING R2 key can reach ONLY the staging deletion-record bucket (2026-12-13).
// Reads NEARBY_STAGING_DELETION_STORE_* from the environment (set by a hidden prompt, never typed on a command line).
// Prints only pass/fail lines, HTTP statuses and Cloudflare's error code/message with every key-like text redacted:
// never a key, the account id or an object name. Writes nothing.
//   0. each value has the shape Cloudflare issues (named field + length on failure, never the value)
//   1. the staging bucket answers a list (200)                         -> the key works
//   2. other bucket names are refused (403, not 404), incl. production-like names -> bucket-scoped, not account-wide
//   3. the bucket's lifecycle rule, when the key may read it (an object-only key usually gets 403: then the dashboard)
const path = require('path');

// A pasted value can carry the terminal's bracketed-paste markers (ESC[200~ ... ESC[201~), other control characters,
// spaces or quotes. Cloudflare answers HTTP 400 when the Authorization header then holds a malformed access key id.
const clean = (v) => String(v || '').replace(/\x1b\[20[01]~/g, '').replace(/[\x00-\x1f\x7f\s"']/g, '');

(async () => {
  const env = (n) => clean(process.env[`NEARBY_STAGING_${n}`]);
  let endpoint = env('DELETION_STORE_ENDPOINT').replace(/\/+$/, '');
  const bucket = env('DELETION_STORE_BUCKET');
  endpoint = endpoint.replace(new RegExp(`/${bucket}$`), ''); // the dashboard's endpoint may end with the bucket name
  const accessKeyId = env('DELETION_STORE_ACCESS_KEY_ID');
  const secretAccessKey = env('DELETION_STORE_SECRET_ACCESS_KEY');
  const secrets = [accessKeyId, secretAccessKey, (endpoint.match(/[0-9a-f]{32}/) || [])[0]].filter(Boolean);
  const redact = (t) => {
    let s = String(t || '');
    for (const v of secrets) s = s.split(v).join('[redacted]');
    return s.replace(/[A-Za-z0-9+/_-]{16,}/g, '[redacted]');
  };

  const shapes = [
    ['S3 API endpoint', endpoint, /^https:\/\/[0-9a-f]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/,
      'https://<32-character account id>.r2.cloudflarestorage.com'],
    ['bucket', bucket, /^nearby-staging-deletion-records$/, 'nearby-staging-deletion-records'],
    ['Access Key ID', accessKeyId, /^[0-9a-f]{32}$/, '32 characters, 0-9 and a-f'],
    ['Secret Access Key', secretAccessKey, /^[0-9a-f]{64}$/, '64 characters, 0-9 and a-f'],
  ];
  let shapeOk = true;
  for (const [label, v, re, want] of shapes) {
    if (re.test(v)) { console.log(`PASS  ${label}: expected shape`); continue; }
    shapeOk = false;
    const kind = !v ? 'empty' : `${v.length} characters${/^[0-9a-f]+$/.test(v) ? ', all hex' : ', not all hex'}`;
    console.log(`FAIL  ${label}: ${kind}; expected ${want}`);
  }
  if (/\.(eu|fedramp)\.r2\./.test(endpoint)) console.log('INFO  endpoint is a jurisdiction endpoint (eu/fedramp): tell Claude before setting secrets');
  if (!shapeOk) {
    console.log('\nRESULT: a value is not in the shape Cloudflare issues (often the "Token value" entered in place of the');
    console.log('Access Key ID, or the two keys swapped). Nothing was sent to Cloudflare. Check the fields and rerun.');
    process.exit(1);
  }

  const rec = await import(path.resolve(__dirname, '../../supabase/functions/_shared/deletionRecord.js'));
  const client = (b) => rec.storeClient({ endpoint, region: 'auto', bucket: b, accessKeyId, secretAccessKey });
  const detail = async (r) => {
    if (r.ok) return '';
    const xml = await r.text().catch(() => '');
    const code = (xml.match(/<Code>([^<]*)<\/Code>/) || [])[1];
    const msg = (xml.match(/<Message>([^<]*)<\/Message>/) || [])[1];
    return code || msg ? ` [${redact(code || '?')}: ${redact(msg || '').slice(0, 160)}]` : '';
  };
  let ok = true;
  const line = (pass, text) => { if (!pass) ok = false; console.log(`${pass ? 'PASS' : 'FAIL'}  ${text}`); };

  const own = await client(bucket)._request('GET', '', { query: { 'list-type': '2', 'max-keys': '1' } });
  line(own.status === 200, `staging bucket list: HTTP ${own.status} (expect 200)${await detail(own)}`);

  // An account-wide key gets 404 (NoSuchBucket) for a name that doesn't exist; a key scoped to one bucket gets 403.
  for (const other of ['nearby-prod-deletion-records', 'nearby-deletion-records', `nearby-scope-probe-${Date.now()}`]) {
    const r = await client(other)._request('GET', '', { query: { 'list-type': '2', 'max-keys': '1' } });
    line(r.status === 403 || r.status === 401, `other bucket "${other}": HTTP ${r.status} (expect 403)${await detail(r)}`);
  }

  const lc = await client(bucket)._request('GET', '', { query: { lifecycle: '' } });
  if (lc.status === 200) {
    const xml = await lc.text();
    const rules = [...xml.matchAll(/<Rule>([\s\S]*?)<\/Rule>/g)].map((m) => m[1]);
    console.log(`INFO  lifecycle rules readable: ${rules.length}`);
    for (const r of rules) {
      const status = (r.match(/<Status>([^<]*)<\/Status>/) || [])[1];
      const prefix = (r.match(/<Prefix>([^<]*)<\/Prefix>/) || [])[1] || '(whole bucket)';
      const days = (r.match(/<Expiration>[\s\S]*?<Days>(\d+)<\/Days>/) || [])[1];
      const transition = /<Transition>/.test(r);
      console.log(`INFO  rule: ${status}, prefix ${redact(prefix)}, delete after ${days ?? '-'} days${transition ? ', HAS a storage-class transition' : ''}`);
    }
  } else {
    console.log(`INFO  lifecycle rule not readable with this key (HTTP ${lc.status})${await detail(lc)}: dashboard value used`);
  }
  console.log(ok ? '\nRESULT: key works on the staging bucket only.' : '\nRESULT: NOT restricted as expected. Do not continue.');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('FAILED:', String(e && e.message || e).replace(/[A-Za-z0-9+/_-]{16,}/g, '[redacted]')); process.exit(1); });
