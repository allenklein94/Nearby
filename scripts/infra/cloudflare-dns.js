#!/usr/bin/env node
// Controlled DNS changes for thisisnearby.com (owner, 2026-12-13). The ONLY way Claude changes DNS.
//
//   node scripts/infra/cloudflare-dns.js status
//   node scripts/infra/cloudflare-dns.js plan     <spec.json>     backup + proposed change + approval code (changes nothing)
//   NEARBY_DNS_APPROVAL=dns:<code> node scripts/infra/cloudflare-dns.js apply <spec.json>
//   NEARBY_DNS_APPROVAL=dns:<code> node scripts/infra/cloudflare-dns.js rollback <backup.json> <name>
//
// spec.json = the DESIRED records for ONE name: {"name": "rehearsal.thisisnearby.com",
//   "records": [{"type": "CNAME", "content": "allenklein94.github.io", "proxied": false, "ttl": 1}]}   ([] = remove)
//
// Safeguards (the token can edit the whole zone, so these live here):
//   - only names in ALLOWED_NAMES (today: rehearsal.thisisnearby.com); anything else is refused, apex and www included.
//     Adding a name = a reviewed code change, never a flag.
//   - token from .claude/cloudflare-dns-task-token (mode 600, gitignored, never printed); refused unless Cloudflare says it
//     is active AND expires within MAX_TOKEN_HOURS (a short-lived task token, never a standing one).
//   - plan writes a full backup of every record (outside Git, mode 600) and prints the change + an approval code that
//     binds the change AND the current state of the whole zone: apply/rollback refuse if anything changed since the plan.
//   - after apply: every record of every OTHER name must be byte-identical to the backup, and the target must equal the
//     spec; otherwise the target is put back from the backup at once and the run fails.
//   - every apply/rollback appends one line to PRODUCT_AUDIT/evidence/dns-changes.md (who/when/what/code; never the token).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ZONE = 'thisisnearby.com';
const ALLOWED_NAMES = ['rehearsal.thisisnearby.com'];
const ALLOWED_TYPES = ['CNAME', 'A', 'AAAA', 'TXT'];
const MAX_TOKEN_HOURS = 48;
const API = 'https://api.cloudflare.com/client/v4';
const REPO = path.resolve(__dirname, '../..');
const TOKEN_FILES = [path.join(REPO, '.claude/cloudflare-dns-task-token'), '/workspaces/Nearby/.claude/cloudflare-dns-task-token'];
const BACKUP_DIR = process.env.NEARBY_DNS_BACKUP_DIR || '/workspaces/.nearby-verify/dns-backups';
const AUDIT_FILE = path.join(REPO, 'PRODUCT_AUDIT/evidence/dns-changes.md');

// ---- pure helpers (unit-tested) ----
const KEEP = ['type', 'name', 'content', 'proxied', 'ttl', 'priority'];
function normRecord(r) {
  const o = {};
  for (const k of KEEP) if (r[k] !== undefined && r[k] !== null) o[k] = r[k];
  if (o.type !== 'A' && o.type !== 'AAAA' && o.type !== 'CNAME') delete o.proxied; // TXT/MX/etc. are never proxied
  if (o.content && (o.type === 'CNAME')) o.content = String(o.content).replace(/\.$/, '').toLowerCase();
  if (o.name) o.name = String(o.name).toLowerCase();
  return o;
}
function stableList(records) {
  return records.map(normRecord).map((r) => JSON.stringify(r, KEEP)).sort();
}
function zoneHash(records) {
  return crypto.createHash('sha256').update(JSON.stringify(stableList(records))).digest('hex');
}
function validateSpec(spec) {
  if (!spec || typeof spec.name !== 'string' || !Array.isArray(spec.records)) throw new Error('spec needs {name, records[]}');
  const name = spec.name.toLowerCase();
  if (!ALLOWED_NAMES.includes(name)) throw new Error(`REFUSED: ${name} is not an allowed name (${ALLOWED_NAMES.join(', ')})`);
  for (const r of spec.records) {
    if (!ALLOWED_TYPES.includes(r.type)) throw new Error(`REFUSED: record type ${r.type}`);
    if (typeof r.content !== 'string' || !r.content) throw new Error('REFUSED: record needs content');
  }
  if (spec.records.filter((r) => r.type === 'CNAME').length > 1 || (spec.records.some((r) => r.type === 'CNAME') && spec.records.length > 1)) {
    throw new Error('REFUSED: a CNAME must be the only record for its name');
  }
  return { name, records: spec.records.map((r) => normRecord({ ...r, name, ttl: r.ttl || 1, proxied: r.type === 'TXT' ? undefined : !!r.proxied })) };
}
// What to do so that `name` ends up exactly with spec.records. Records of other names are never touched.
function planChange(current, spec) {
  const mine = current.filter((r) => r.name.toLowerCase() === spec.name);
  const want = spec.records.map((r) => JSON.stringify(r, KEEP));
  const have = mine.map((r) => ({ id: r.id, key: JSON.stringify(normRecord(r), KEEP), rec: normRecord(r) }));
  const del = have.filter((h) => !want.includes(h.key));
  const keepKeys = have.filter((h) => want.includes(h.key)).map((h) => h.key);
  const create = spec.records.filter((r) => !keepKeys.includes(JSON.stringify(r, KEEP)));
  return { name: spec.name, create, delete: del.map((d) => ({ id: d.id, ...d.rec })), unchanged: keepKeys.length };
}
function approvalCode(plan, currentRecords) {
  const body = JSON.stringify({ zone: ZONE, plan: { name: plan.name, create: plan.create, delete: plan.delete.map((d) => d.id) }, zone_state: zoneHash(currentRecords) });
  return crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);
}
// Everything except `name` must be identical; `name` must equal `expected` (list of normalized records).
function verifyAfter(before, after, name, expected) {
  const others = (list) => stableList(list.filter((r) => r.name.toLowerCase() !== name));
  const problems = [];
  if (JSON.stringify(others(before)) !== JSON.stringify(others(after))) problems.push('records of OTHER names changed');
  const got = stableList(after.filter((r) => r.name.toLowerCase() === name));
  const want = expected.map((r) => JSON.stringify(normRecord(r), KEEP)).sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name} is not as expected`);
  return problems;
}

// ---- Cloudflare I/O ----
function readToken() {
  for (const f of TOKEN_FILES) {
    if (!fs.existsSync(f)) continue;
    const mode = (fs.statSync(f).mode & 0o777).toString(8);
    if (mode !== '600') throw new Error(`token file must be mode 600 (is ${mode})`);
    return fs.readFileSync(f, 'utf8').trim();
  }
  throw new Error('no DNS task token (.claude/cloudflare-dns-task-token, mode 600): the owner creates it');
}
function client(token, fetchImpl = fetch) {
  const redact = (s) => String(s).split(token).join('[token]');
  async function call(method, p, body) {
    const r = await fetchImpl(API + p, { method, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error(redact(`${method} ${p.replace(/\/zones\/[0-9a-f]+/, '/zones/[zone]')}: HTTP ${r.status} ${(j.errors || []).map((e) => `${e.code} ${e.message}`).join('; ')}`));
    return j;
  }
  return {
    async verifyToken() {
      const j = await call('GET', '/user/tokens/verify');
      const exp = j.result && j.result.expires_on ? new Date(j.result.expires_on) : null;
      if (!j.result || j.result.status !== 'active') throw new Error('token is not active');
      if (!exp) throw new Error(`REFUSED: token has no expiry (a task token must expire within ${MAX_TOKEN_HOURS} h)`);
      const hours = (exp - Date.now()) / 3600e3;
      if (hours > MAX_TOKEN_HOURS) throw new Error(`REFUSED: token expires in ${Math.round(hours)} h (> ${MAX_TOKEN_HOURS} h)`);
      return exp;
    },
    async zoneId() {
      const j = await call('GET', `/zones?name=${ZONE}`);
      if (!j.result || j.result.length !== 1) throw new Error(`zone ${ZONE} not visible to this token`);
      return j.result[0].id;
    },
    async records(zone) {
      const out = [];
      for (let page = 1; page < 50; page++) {
        const j = await call('GET', `/zones/${zone}/dns_records?per_page=100&page=${page}`);
        out.push(...j.result);
        if (page >= (j.result_info?.total_pages || 1)) break;
      }
      return out;
    },
    create: (zone, r) => call('POST', `/zones/${zone}/dns_records`, r),
    remove: (zone, id) => call('DELETE', `/zones/${zone}/dns_records/${id}`),
  };
}

function writeBackup(records, label) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const f = path.join(BACKUP_DIR, `${new Date().toISOString().replace(/[:.]/g, '')}-${label}.json`);
  fs.writeFileSync(f, JSON.stringify({ zone: ZONE, taken_at: new Date().toISOString(), records: records.map((r) => ({ id: r.id, ...normRecord(r) })) }, null, 1), { mode: 0o600 });
  return f;
}
function audit(line) {
  if (!fs.existsSync(AUDIT_FILE)) fs.writeFileSync(AUDIT_FILE, '# DNS changes (scripts/infra/cloudflare-dns.js; append-only)\n\n| When (UTC) | Action | Name | Change | Approval code | Backup | Result |\n|---|---|---|---|---|---|---|\n');
  fs.appendFileSync(AUDIT_FILE, line + '\n');
}
const describe = (p) => [...p.create.map((r) => `+ ${r.type} ${r.content}${r.proxied ? ' (proxied)' : ''}`), ...p.delete.map((r) => `- ${r.type} ${r.content}`)].join('; ') || 'no change';

async function applyPlan(cf, zone, before, plan, expected, code, action, backupFile) {
  for (const r of plan.create) await cf.create(zone, { type: r.type, name: r.name, content: r.content, ttl: r.ttl, proxied: r.proxied });
  for (const r of plan.delete) await cf.remove(zone, r.id);
  const after = await cf.records(zone);
  const problems = verifyAfter(before, after, plan.name, expected);
  if (problems.length) {
    // put the target back to its pre-change state (only the target; other names are never written)
    const back = planChange(after, { name: plan.name, records: before.filter((r) => r.name.toLowerCase() === plan.name).map(normRecord) });
    for (const r of back.create) await cf.create(zone, { type: r.type, name: r.name, content: r.content, ttl: r.ttl, proxied: r.proxied });
    for (const r of back.delete) await cf.remove(zone, r.id);
    audit(`| ${new Date().toISOString()} | ${action} | ${plan.name} | ${describe(plan)} | ${code} | ${path.basename(backupFile)} | FAILED (${problems.join('; ')}); target restored |`);
    throw new Error(`verification FAILED: ${problems.join('; ')}; ${plan.name} restored from the backup`);
  }
  audit(`| ${new Date().toISOString()} | ${action} | ${plan.name} | ${describe(plan)} | ${code} | ${path.basename(backupFile)} | OK: other records identical |`);
}

async function main(argv) {
  const [cmd, arg, arg2] = argv;
  const cf = client(readToken());
  const exp = await cf.verifyToken();
  const zone = await cf.zoneId();
  const current = await cf.records(zone);
  if (cmd === 'status') {
    console.log(`token active, expires ${exp.toISOString()}; zone ${ZONE}: ${current.length} records`);
    for (const n of ALLOWED_NAMES) console.log(`${n}: ${current.filter((r) => r.name === n).map((r) => `${r.type} ${r.content}${r.proxied ? ' (proxied)' : ''}`).join('; ') || 'none'}`);
    return;
  }
  if (cmd === 'plan' || cmd === 'apply') {
    const spec = validateSpec(JSON.parse(fs.readFileSync(arg, 'utf8')));
    const plan = planChange(current, spec);
    const code = approvalCode(plan, current);
    if (cmd === 'plan') {
      const f = writeBackup(current, 'plan');
      console.log(`zone ${ZONE}: ${current.length} records (backup ${f})`);
      console.log(`${plan.name}: ${describe(plan)}${plan.unchanged ? ` (${plan.unchanged} unchanged)` : ''}`);
      console.log(`approval code: dns:${code}   (valid only while the zone is exactly as now)`);
      return;
    }
    if (process.env.NEARBY_DNS_APPROVAL !== `dns:${code}`) throw new Error(`REFUSED: NEARBY_DNS_APPROVAL must be dns:${code} for this exact change on the current zone (re-run plan)`);
    if (!plan.create.length && !plan.delete.length) { console.log('nothing to change'); return; }
    const f = writeBackup(current, 'apply');
    await applyPlan(cf, zone, current, plan, spec.records, code, 'apply', f);
    console.log(`APPLIED ${plan.name}: ${describe(plan)}; every other record identical (backup ${f})`);
    return;
  }
  if (cmd === 'rollback') {
    const name = String(arg2 || '').toLowerCase();
    if (!ALLOWED_NAMES.includes(name)) throw new Error(`REFUSED: ${name} is not an allowed name`);
    const backup = JSON.parse(fs.readFileSync(arg, 'utf8'));
    const spec = { name, records: backup.records.filter((r) => r.name === name).map(normRecord) };
    const plan = planChange(current, spec);
    const code = approvalCode(plan, current);
    if (process.env.NEARBY_DNS_APPROVAL !== `dns:${code}`) {
      console.log(`rollback of ${name} to ${path.basename(arg)}: ${describe(plan)}\napproval code: dns:${code}`);
      if (process.env.NEARBY_DNS_APPROVAL) throw new Error('REFUSED: approval code does not match');
      return;
    }
    const f = writeBackup(current, 'rollback');
    await applyPlan(cf, zone, current, plan, spec.records, code, 'rollback', f);
    console.log(`ROLLED BACK ${name}: ${describe(plan)}`);
    return;
  }
  throw new Error('usage: status | plan <spec.json> | apply <spec.json> | rollback <backup.json> <name>');
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(String(e.message)); process.exit(1); });
module.exports = { validateSpec, planChange, approvalCode, verifyAfter, zoneHash, client, ALLOWED_NAMES, MAX_TOKEN_HOURS };
