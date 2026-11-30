#!/usr/bin/env node
// Sets the moderation-provider secrets on the STAGING Supabase project only (2026-11-30).
//   node scripts/staging/provider-secrets.js status            names + whether each is set (never values)
//   node scripts/staging/provider-secrets.js set anthropic     prompts (hidden) for ANTHROPIC_API_KEY
//   node scripts/staging/provider-secrets.js set aws           prompts (hidden) for AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY,
//                                                              AWS_REGION from NEARBY_STAGING_AWS_REGION (default us-east-1)
// Safeguards:
//   - the project ref comes from the gitignored .claude/staging.json and must be the staging ref below; production's ref is refused;
//   - a value whose sha256 equals production's stored digest for the same secret is REFUSED (never reuse production credentials);
//   - values are read from a hidden prompt (or NEARBY_STAGING_<NAME> env for non-interactive use), never printed, never written to
//     disk or logs; the Management API token is read from .claude/mcp.json like every other script.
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
};
const SHAPES = {
  ANTHROPIC_API_KEY: /^sk-ant-[A-Za-z0-9_-]{20,}$/,
  AWS_ACCESS_KEY_ID: /^AKIA[A-Z0-9]{16}$/,
  AWS_SECRET_ACCESS_KEY: /^[A-Za-z0-9/+]{40}$/,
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
function token() {
  const m = fs.readFileSync(findRepoFile('.claude/mcp.json'), 'utf8').match(/sbp_[A-Za-z0-9]+/);
  if (!m) throw new Error('no Management API token in .claude/mcp.json');
  return m[0];
}
async function api(method, ref, body) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/secrets`, {
    method, headers: { Authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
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
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

async function main() {
  const [cmd, group] = process.argv.slice(2);
  const ref = stagingRef();
  const staging = await api('GET', ref);
  if (cmd === 'status' || !cmd) {
    for (const n of [...GROUPS.anthropic, ...GROUPS.aws, 'AWS_REGION', 'GOOGLE_WEB_RISK_API_KEY']) {
      const s = staging.find((x) => x.name === n);
      console.log(`${n}: ${s ? `set (updated ${s.updated_at || 'unknown'})` : 'NOT SET'}`);
    }
    return;
  }
  if (cmd !== 'set' || !GROUPS[group]) throw new Error('usage: status | set anthropic | set aws');
  const prod = await api('GET', PROD_REF); // digests only: used to refuse a production credential
  const out = [];
  for (const name of GROUPS[group]) {
    const v = process.env[`NEARBY_STAGING_${name}`] || await hidden(`${name} (staging-only, input hidden): `);
    if (!v) throw new Error(`${name}: empty, nothing changed`);
    if (!SHAPES[name].test(v)) throw new Error(`${name}: does not look like a ${name} (shape check), nothing changed`);
    const p = prod.find((x) => x.name === name);
    if (p && p.value === sha(v)) throw new Error(`REFUSED: ${name} is production's credential (sha256 matches). Create a staging-only one.`);
    out.push({ name, value: v });
  }
  if (group === 'aws') out.push({ name: 'AWS_REGION', value: process.env.NEARBY_STAGING_AWS_REGION || 'us-east-1' });
  await api('POST', ref, out);
  console.log(`staging: set ${out.map((o) => o.name).join(', ')} (values not shown). Next: the outage plan.`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
