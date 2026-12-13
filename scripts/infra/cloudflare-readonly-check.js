#!/usr/bin/env node
// Read-only Cloudflare configuration check (2026-12-13). Uses ONLY GET requests and the GraphQL analytics read.
// Token: the owner-only file .claude/cloudflare-readonly-token (mode 600, gitignored), a Cloudflare API token
// with READ permissions only (see PRODUCT_AUDIT/INFRA_AUTOMATION_2026-12-13.md section 2). Never prints the token
// or the account id. Checks:
//   - token is active
//   - R2: both deletion-record buckets exist, no public access (r2.dev off, no custom domain), lifecycle rule,
//     no bucket lock, CORS, object count + size (analytics; object names are never read)
//   - DNS: records for thisisnearby.com (names + types only)
//   - Turnstile: the app's widget and its hostnames
// Exit 1 on any expectation failure; a permission the token lacks is reported as SKIPPED with the permission to add.
const fs = require('fs');
const path = require('path');

const TOKEN_FILE = path.resolve(__dirname, '../../.claude/cloudflare-readonly-token');
const ALT_TOKEN_FILE = '/workspaces/Nearby/.claude/cloudflare-readonly-token';
const API = 'https://api.cloudflare.com/client/v4';
const BUCKETS = {
  'nearby-staging-deletion-records': { env: 'staging' },
  'nearby-deletion-records-prod': { env: 'production', lifecycleDays: 400 },
};
const ZONE = 'thisisnearby.com';
const TURNSTILE_SITEKEY = '0x4AAAAAAFsh5P6dQBgjPrup'; // public, in app.json

function readToken() {
  for (const f of [TOKEN_FILE, ALT_TOKEN_FILE]) {
    if (!fs.existsSync(f)) continue;
    const mode = (fs.statSync(f).mode & 0o777).toString(8);
    if (mode !== '600') { console.log(`FAIL  token file must be mode 600 (is ${mode})`); process.exit(1); }
    return fs.readFileSync(f, 'utf8').trim();
  }
  console.log(`FAIL  no token file (${ALT_TOKEN_FILE})`); process.exit(1);
}
const token = readToken();
let accountId = '';
const redact = (s) => String(s || '').split(token).join('[token]').split(accountId || '\u0000').join('[account]');

let failed = 0;
const pass = (m) => console.log(`PASS  ${m}`);
const fail = (m) => { failed++; console.log(`FAIL  ${m}`); };
const info = (m) => console.log(`INFO  ${m}`);
const skip = (m, perm) => console.log(`SKIP  ${m} (token lacks read permission: ${perm})`);

async function get(p) {
  const r = await fetch(API + p, { headers: { Authorization: `Bearer ${token}` } });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok && body.success !== false, body };
}
const errText = (res) => redact((res.body.errors || []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`);

(async () => {
  // Token
  let v = await get('/user/tokens/verify');
  if (!v.ok) {
    const acc = await get('/accounts');
    if (!acc.ok) { fail(`token not accepted (${errText(v)})`); process.exit(1); }
  } else pass(`token active (status ${v.body.result && v.body.result.status})`);

  const accounts = await get('/accounts');
  if (!accounts.ok || !accounts.body.result.length) { fail(`cannot list accounts (${errText(accounts)})`); process.exit(1); }
  if (accounts.body.result.length > 1) info(`${accounts.body.result.length} accounts visible; checking the first`);
  accountId = accounts.body.result[0].id;
  const A = `/accounts/${accountId}`;

  // R2
  const list = await get(`${A}/r2/buckets`);
  if (!list.ok) skip('R2 buckets', 'Account > Workers R2 Storage: Read');
  else {
    const names = (list.body.result.buckets || []).map((b) => b.name);
    info(`R2 buckets in account: ${names.join(', ') || '(none)'}`);
    for (const [name, want] of Object.entries(BUCKETS)) {
      if (!names.includes(name)) { fail(`${want.env}: bucket ${name} missing`); continue; }
      pass(`${want.env}: bucket ${name} exists`);
      const B = `${A}/r2/buckets/${name}`;
      const managed = await get(`${B}/domains/managed`);
      if (managed.ok) managed.body.result.enabled ? fail(`${name}: public r2.dev URL is ENABLED`) : pass(`${name}: r2.dev public URL off`);
      else fail(`${name}: r2.dev status unreadable (${errText(managed)})`);
      const custom = await get(`${B}/domains/custom`);
      if (custom.ok) {
        const d = custom.body.result.domains || [];
        d.length ? fail(`${name}: custom domain(s) attached: ${d.map((x) => x.domain).join(', ')}`) : pass(`${name}: no custom domain`);
      } else fail(`${name}: custom domains unreadable (${errText(custom)})`);
      const lc = await get(`${B}/lifecycle`);
      if (lc.ok) {
        const rules = lc.body.result.rules || [];
        const summary = rules.map((r) => `${r.id || '?'}:${r.enabled ? 'on' : 'off'}:prefix=${(r.conditions && r.conditions.prefix) || '(all)'}:delete=${JSON.stringify(r.deleteObjectsTransition && r.deleteObjectsTransition.condition)}`);
        info(`${name}: lifecycle rules: ${summary.join(' | ') || '(none)'}`);
        if (want.lifecycleDays) {
          const secs = want.lifecycleDays * 86400;
          const ok = rules.some((r) => r.enabled && !(r.conditions && r.conditions.prefix) && r.deleteObjectsTransition
            && r.deleteObjectsTransition.condition && r.deleteObjectsTransition.condition.type === 'Age'
            && r.deleteObjectsTransition.condition.maxAge === secs);
          ok ? pass(`${name}: whole-bucket delete after ${want.lifecycleDays} days`) : fail(`${name}: no enabled whole-bucket ${want.lifecycleDays}-day delete rule`);
        }
      } else fail(`${name}: lifecycle unreadable (${errText(lc)})`);
      const lock = await get(`${B}/lock`);
      if (lock.ok) {
        const rules = (lock.body.result && lock.body.result.rules) || [];
        rules.length ? fail(`${name}: bucket lock rules present (${rules.length}); runbook says none`) : pass(`${name}: no bucket lock`);
      } else info(`${name}: bucket lock unreadable (${errText(lock)})`);
      const cors = await get(`${B}/cors`);
      if (cors.ok) {
        const rules = (cors.body.result && cors.body.result.rules) || [];
        rules.length ? fail(`${name}: CORS rules present (${rules.length}); a server-only bucket needs none`) : pass(`${name}: no CORS rules`);
      } else if (cors.status === 404) pass(`${name}: no CORS configuration`);
      else info(`${name}: CORS unreadable (${errText(cors)})`);
    }
    // Object counts via analytics (never object names)
    const q = `query($a:String!,$d:Date!){viewer{accounts(filter:{accountTag:$a}){r2StorageAdaptiveGroups(limit:100,filter:{date_geq:$d},orderBy:[date_DESC]){max{objectCount payloadSize} dimensions{bucketName date}}}}}`;
    const since = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
    const r = await fetch(`${API}/graphql`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q, variables: { a: accountId, d: since } }) });
    const g = await r.json().catch(() => ({}));
    const groups = g && g.data && g.data.viewer && g.data.viewer.accounts[0] && g.data.viewer.accounts[0].r2StorageAdaptiveGroups;
    if (!groups) skip('R2 object counts', 'Account > Account Analytics: Read');
    else for (const name of Object.keys(BUCKETS)) {
      const latest = groups.find((x) => x.dimensions.bucketName === name);
      info(`${name}: ${latest ? `${latest.max.objectCount} objects, ${latest.max.payloadSize} bytes (as of ${latest.dimensions.date})` : 'no storage data in the last 3 days (empty or new)'}`);
    }
  }

  // DNS
  const zones = await get(`/zones?name=${ZONE}`);
  if (!zones.ok || !zones.body.result.length) skip(`zone ${ZONE}`, 'Zone > Zone: Read + DNS: Read');
  else {
    const z = zones.body.result[0];
    pass(`zone ${ZONE}: status ${z.status}`);
    const recs = await get(`/zones/${z.id}/dns_records?per_page=200`);
    if (!recs.ok) skip('DNS records', 'Zone > DNS: Read');
    else for (const rec of recs.body.result) info(`DNS ${rec.type.padEnd(5)} ${rec.name}${rec.proxied ? ' (proxied)' : ''}`);
  }

  // Turnstile
  const widgets = await get(`${A}/challenges/widgets`);
  if (!widgets.ok) skip('Turnstile widgets', 'Account > Turnstile: Read');
  else {
    const w = (widgets.body.result || []).find((x) => x.sitekey === TURNSTILE_SITEKEY);
    w ? pass(`Turnstile widget "${w.name}" (mode ${w.mode}) hostnames: ${(w.domains || []).join(', ')}`) : fail('Turnstile widget for the app site key not found');
  }

  // Scope probe: GET-only reads of areas the token was NOT given. Refused = expected. Nothing is ever written.
  // Two reads are known and explained (2026-12-13, docs read the same day):
  //   - account Members: "Account Settings Read" is a documented accepted permission of List Members (it covers
  //     "account membership"); only removable by dropping that permission (Turnstile also accepts Turnstile Read).
  //   - Workers script LIST (old + current endpoint): none of our six permissions is documented for it, yet it answers;
  //     only the list (subdomain, KV refused). Accepted while it returns 0 items; any Worker appearing = FAIL.
  const outOfScope = [
    ['/user/tokens', 'API Tokens: Read'],
    [`${A}/workers/scripts`, 'Workers Scripts list', 'empty'],
    [`${A}/workers/workers`, 'Workers list (current API)', 'empty'],
    [`${A}/workers/subdomain`, 'Workers subdomain'],
    [`${A}/storage/kv/namespaces`, 'Workers KV'],
    [`${A}/d1/database`, 'D1'],
    [`${A}/members`, 'Memberships', 'account-settings-read'],
    [`${A}/billing/profile`, 'Billing'],
    [`${A}/access/apps`, 'Access: Apps'],
    [`${A}/pages/projects`, 'Cloudflare Pages'],
  ];
  for (const [p, label, known] of outOfScope) {
    const res = await get(p);
    const n = Array.isArray(res.body.result) ? res.body.result.length : null;
    if (!res.ok) pass(`scope: ${label} refused (HTTP ${res.status})`);
    else if (known === 'empty' && n === 0) console.log(`WARN  scope: ${label} readable but empty (known, undocumented; FAIL if a Worker appears)`);
    else if (known === 'account-settings-read') console.log(`WARN  scope: ${label} readable (${n} item(s)): granted by Account Settings: Read (documented)`);
    else fail(`scope: token can read ${label} (HTTP ${res.status}, ${n === null ? typeof res.body.result : n + ' item(s)'})`);
  }

  console.log(failed ? `\nRESULT: ${failed} check(s) failed` : '\nRESULT: all checks passed (read-only; nothing was changed)');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log(`FAIL  ${redact(e.message)}`); process.exit(1); });
