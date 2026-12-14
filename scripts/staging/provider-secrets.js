#!/usr/bin/env node
// Sets the moderation-provider secrets on the STAGING Supabase project only (2026-11-30).
//   node scripts/staging/provider-secrets.js status            names + whether each is set (never values)
//   node scripts/staging/provider-secrets.js set anthropic     prompts (hidden) for ANTHROPIC_API_KEY
//   node scripts/staging/provider-secrets.js set aws           prompts (hidden) for AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY,
//                                                              AWS_REGION from NEARBY_STAGING_AWS_REGION (default us-east-1)
//   node scripts/staging/provider-secrets.js set heartbeat     HEARTBEAT_TOKEN from .claude/staging-heartbeat-token (mode 600)
//   node scripts/staging/provider-secrets.js set resend-webhook   hidden prompt for RESEND_WEBHOOK_SECRET (whsec_...)
//   node scripts/staging/provider-secrets.js set revenuecat    (owner 2026-12-12 night) the secret key of the SEPARATE RevenueCat
//                                                              staging project; production's key is refused by its digest
//   node scripts/staging/provider-secrets.js rotate-record-key   (2026-12-13) new DELETION_RECORD_KEY only, refused once mirroring is on
//                                                              or any record was sent; shown once. verify-record-key = hidden
//                                                              prompt, compares the Bitwarden copy to staging by digest only.
//   node scripts/staging/provider-secrets.js set deletion-record   (20270466, owner 2026-12-12 evening) prompts for the STAGING R2
//                                                              bucket: endpoint, bucket (must contain "staging"), access key id,
//                                                              secret; GENERATES DELETION_RECORD_KEY and shows it ONCE in this
//                                                              terminal for the password manager; proves the bucket works
//                                                              (write, read, remove one test entry) before saving anything.
// Safeguards:
//   - the project ref comes from the gitignored .claude/staging.json and must be the staging ref below; production's ref is refused;
//   - a value whose sha256 equals production's stored digest for the same secret is REFUSED (never reuse production credentials);
//   - values are read from a hidden prompt (or NEARBY_STAGING_<NAME> env for non-interactive use), never printed, never written to
//     disk or logs; Management API tokens come from scripts/lib/supabaseTokens.js (staging token; production read-only token for the digest check).
// After setting: redeploy nothing (secrets apply to the next function invocation); run the outage plan in
// PRODUCT_AUDIT/STAGING_PROVIDERS_SETUP_2026-11-30.md.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');

const STAGING_REF = 'hxsioiiulubavhogzipo';
const PROD_REF = 'enmosvippabmuqslzrox';
const ROOT = path.resolve(__dirname, '../..');
const GROUPS = {
  anthropic: ['ANTHROPIC_API_KEY'],
  aws: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
  revenuecat: ['REVENUECAT_SECRET_API_KEY'],
  heartbeat: ['HEARTBEAT_TOKEN'],
  'resend-webhook': ['RESEND_WEBHOOK_SECRET'],
  'deletion-record': ['DELETION_STORE_ENDPOINT', 'DELETION_STORE_BUCKET', 'DELETION_STORE_ACCESS_KEY_ID', 'DELETION_STORE_SECRET_ACCESS_KEY'],
};
const SHAPES = {
  ANTHROPIC_API_KEY: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
  AWS_ACCESS_KEY_ID: /^AKIA[A-Z0-9]{16}$/,
  AWS_SECRET_ACCESS_KEY: /^[A-Za-z0-9/+]{40}$/,
  REVENUECAT_SECRET_API_KEY: /^sk_[A-Za-z0-9]{20,}$/,
  HEARTBEAT_TOKEN: /^[0-9a-f]{64}$/,
  RESEND_WEBHOOK_SECRET: /^whsec_[A-Za-z0-9+/=]{20,}$/,
  DELETION_STORE_ENDPOINT: /^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/,
  DELETION_STORE_BUCKET: /^(?=.*staging)(?!.*prod)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
  DELETION_STORE_ACCESS_KEY_ID: /^[0-9a-f]{32}$/,
  DELETION_STORE_SECRET_ACCESS_KEY: /^[0-9a-f]{64}$/,
};

function findRepoFile(rel) {
  for (const base of [ROOT, '/workspaces/Nearby']) { const f = path.join(base, rel); if (fs.existsSync(f)) return f; }
  throw new Error(`missing ${rel}`);
}
function stagingRef() {
  const ref = JSON.parse(fs.readFileSync(findRepoFile('.claude/staging.json'), 'utf8')).ref;
  if (ref === PROD_REF) throw new Error('REFUSED: .claude/staging.json names the PRODUCTION project');
  if (ref !== STAGING_REF) throw new Error(`REFUSED: staging ref ${ref} is not the known staging project`);
  return ref;
}
// Per project (scripts/lib/supabaseTokens.js): staging token for staging; production is only READ (secret digests, to
// refuse a production credential), with the read-only token. Never the old all-projects token.
const token = (ref) => require('../lib/supabaseTokens').tokenForRef(ref);
async function api(method, ref, body) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/secrets`, {
    method, headers: { Authorization: `Bearer ${token(ref)}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} secrets on ${ref === PROD_REF ? 'production' : 'staging'}: HTTP ${res.status}`);
  return method === 'GET' ? res.json() : null;
}
function hidden(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(prompt)) process.stdout.write(s); };
    rl.question(prompt, (v) => { rl.close(); process.stdout.write('\n'); resolve(v.trim()); });
  });
}
function readTokenFile(rel) {
  const f = findRepoFile(rel);
  const mode = fs.statSync(f).mode & 0o777;
  if (mode !== 0o600) throw new Error(`${rel} must be mode 600 (is ${mode.toString(8)}), nothing changed`);
  return fs.readFileSync(f, 'utf8').trim();
}
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

async function main() {
  const [cmd, group] = process.argv.slice(2);
  const ref = stagingRef();
  const staging = await api('GET', ref);
  if (cmd === 'status' || !cmd) {
    for (const n of [...GROUPS.anthropic, ...GROUPS.aws, 'AWS_REGION', 'GOOGLE_WEB_RISK_API_KEY', ...GROUPS['deletion-record'],
      'DELETION_STORE_REGION', 'DELETION_RECORD_KEY', ...GROUPS.revenuecat, ...GROUPS.heartbeat, ...GROUPS['resend-webhook']]) {
      const s = staging.find((x) => x.name === n);
      console.log(`${n}: ${s ? `set (updated ${s.updated_at || 'unknown'})` : 'NOT SET'}`);
    }
    return;
  }
  if (cmd === 'rotate-record-key' || cmd === 'verify-record-key') {
    // (2026-12-13) The staging DELETION_RECORD_KEY was exposed in a screenshot before any record used it. Rotation is
    // refused once anything may depend on the current key: mirroring switched on, or any outbox row already sent.
    // Supabase returns each secret as the sha256 of its value, so both commands compare digests, never values.
    const current = staging.find((x) => x.name === 'DELETION_RECORD_KEY');
    if (!current) throw new Error('DELETION_RECORD_KEY is not set on staging: run "set deletion-record" first');
    if (cmd === 'verify-record-key') {
      const v = String(await hidden('Staging deletion record key from Bitwarden (input hidden): ')).replace(/[\x00-\x1f\x7f\s"']/g, '');
      console.log(sha(v) === current.value ? 'MATCH: the Bitwarden copy is the key staging uses.' : 'NO MATCH: the Bitwarden copy differs from the key staging uses.');
      return;
    }
    for (const n of GROUPS['deletion-record']) if (!staging.find((x) => x.name === n)) throw new Error(`${n} is not set on staging: nothing changed`);
    const q = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${token(ref)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'select (select function_url from private.deletion_record_settings) as url, (select count(*) from private.deletion_record_outbox where sent_at is not null)::int as sent' }),
    });
    if (!q.ok) throw new Error(`staging state check: HTTP ${q.status}, nothing changed`);
    const [st] = await q.json();
    if (st.url) throw new Error('REFUSED: mirroring is switched on, so records may depend on the current key. Nothing changed.');
    if (st.sent > 0) throw new Error(`REFUSED: ${st.sent} record(s) were already sent with the current key. Nothing changed.`);
    const key = crypto.randomBytes(32).toString('base64');
    if (sha(key) === current.value) throw new Error('generated the same key (impossible in practice): nothing changed');
    await api('POST', ref, [{ name: 'DELETION_RECORD_KEY', value: key }]);
    const after = (await api('GET', ref)).find((x) => x.name === 'DELETION_RECORD_KEY');
    const confirmed = after && after.value === sha(key);
    console.log(`staging: mirroring off, 0 records sent; DELETION_RECORD_KEY replaced (${confirmed ? 'confirmed by digest' : 'NOT confirmed: tell Claude'}).`);
    console.log('No other secret changed. The previous (exposed) key no longer decrypts or names anything staging will write.');
    console.log('\nNEW staging deletion record key (shown once). Replace the Bitwarden note "Nearby STAGING deletion record key" with it.');
    console.log('Do not screenshot, copy into chat or paste anywhere else:\n');
    console.log(`  ${key}\n`);
    return;
  }
  if (cmd !== 'set' || !GROUPS[group]) throw new Error('usage: status | set anthropic | set aws | set revenuecat | set heartbeat | set resend-webhook | set deletion-record');
  const prod = await api('GET', PROD_REF); // digests only: used to refuse a production credential
  const out = [];
  for (const name of GROUPS[group]) {
    // strip bracketed-paste markers, control characters, spaces and quotes a paste can carry (2026-12-13)
    // HEARTBEAT_TOKEN (2026-12-13): generated by Claude into the gitignored, mode-600 .claude/staging-heartbeat-token; read
    // from there, never typed or printed. The same value goes to the outside scheduler's secret when the owner turns it on.
    const fromFile = name === 'HEARTBEAT_TOKEN' ? readTokenFile('.claude/staging-heartbeat-token') : '';
    const v = String(fromFile || process.env[`NEARBY_STAGING_${name}`] || await hidden(`${name} (staging-only, input hidden): `))
      .replace(/\x1b\[20[01]~/g, '').replace(/[\x00-\x1f\x7f\s"']/g, '')
      .replace(name === 'DELETION_STORE_ENDPOINT' ? /\/(nearby-staging-deletion-records)?\/*$/ : /$^/, '');
    if (!v) throw new Error(`${name}: empty, nothing changed`);
    if (!SHAPES[name].test(v)) throw new Error(`${name}: does not look like a ${name} (shape check), nothing changed`);
    const p = prod.find((x) => x.name === name);
    if (p && p.value === sha(v)) throw new Error(`REFUSED: ${name} is production's credential (sha256 matches). Create a staging-only one.`);
    out.push({ name, value: v });
  }
  if (group === 'aws') out.push({ name: 'AWS_REGION', value: process.env.NEARBY_STAGING_AWS_REGION || 'us-east-1' });
  if (group === 'deletion-record') {
    const v = Object.fromEntries(out.map((o) => [o.name, o.value]));
    const key = crypto.randomBytes(32).toString('base64');
    const rec = await import(path.join(ROOT, 'supabase/functions/_shared/deletionRecord.js'));
    const config = { endpoint: v.DELETION_STORE_ENDPOINT, region: 'auto', bucket: v.DELETION_STORE_BUCKET,
      accessKeyId: v.DELETION_STORE_ACCESS_KEY_ID, secretAccessKey: v.DELETION_STORE_SECRET_ACCESS_KEY, key };
    const probe = await rec.writeAhead({ config, userId: crypto.randomUUID() }); // write + read back
    await probe.undo();                                                            // remove: the bucket keeps no test entry
    console.log('bucket check passed: wrote, read back and removed one test entry.');
    out.push({ name: 'DELETION_STORE_REGION', value: 'auto' }, { name: 'DELETION_RECORD_KEY', value: key });
    await api('POST', ref, out);
    console.log(`staging: set ${out.map((o) => o.name).join(', ')} (values not shown).`);
    console.log('\nSTAGING deletion record key (shown once; save it in your password manager as "Nearby STAGING deletion record key";');
    console.log('a restore after losing everything needs it; production gets its own, different key):\n');
    console.log(`  ${key}\n`);
    return;
  }
  await api('POST', ref, out);
  console.log(`staging: set ${out.map((o) => o.name).join(', ')} (values not shown). Next: the outage plan.`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
