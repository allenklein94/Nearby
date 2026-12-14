#!/usr/bin/env node
// Controlled GitHub Pages changes (owner, 2026-12-13). The ONLY way Claude changes another repository's Pages settings or
// deletes a repository. Mirrors scripts/infra/cloudflare-dns.js.
//
//   node scripts/infra/github-pages.js status   <owner/repo>
//   node scripts/infra/github-pages.js check-token <owner/repo>              read-only: the task token works, is fine-grained,
//                                                                             expires within 48 h and can read this repo's Pages
//   node scripts/infra/github-pages.js plan     <owner/repo> <spec.json>     backup + change + approval code (changes nothing)
//   NEARBY_GH_APPROVAL=gh:<code> node scripts/infra/github-pages.js apply    <owner/repo> <spec.json>
//   NEARBY_GH_APPROVAL=gh:<code> node scripts/infra/github-pages.js rollback <owner/repo> <backup.json>
//   node scripts/infra/github-pages.js delete-plan <owner/repo>               prints the deletion approval code
//   NEARBY_GH_DELETE_APPROVAL=ghdel:<code> node scripts/infra/github-pages.js delete <owner/repo>
//
// spec.json = the DESIRED Pages state: {"enabled": true, "source": {"branch": "main", "path": "/"},
//   "cname": "rehearsal.thisisnearby.com" | null, "https_enforced": true}     ({"enabled": false} = Pages off)
//
// Safeguards:
//   - production Nearby (owner, 2026-12-14): ONE change only, PRODUCTION_CHANGE (Enforce HTTPS on thisisnearby.com once the
//     cutover merge has set the domain and GitHub approved the certificate), with its own `ghprod:` code in
//     NEARBY_GH_PROD_APPROVAL. Never Pages off, never a source/domain change (the domain comes from docs/CNAME via the
//     approved merge), never rollback, never deletion: all refused in code whatever code or token is given.
//     `verify-cutover` = read-only public checks of the cutover packet's verification steps.
//   - repositories: only ALLOWED_REPOS (today: the rehearsal repo). PROTECTED_REPOS (production Nearby) are refused by name
//     whatever else is configured; adding one is a reviewed code change with its own authorization, never a flag.
//   - reads use the codespace's existing token (or none: these repos are public); the task token is used ONLY for writes.
//   - task token from .claude/github-task-token (mode 600, gitignored, never printed or logged; redacted from errors);
//     refused unless it is a fine-grained token (github_pat_) whose expiry GitHub reports and is within MAX_TOKEN_HOURS.
//   - plan writes a backup of the current Pages state (outside Git, mode 600) and an approval code bound to the repo, the
//     change AND the exact current state: apply refuses on any difference.
//   - Enforce HTTPS only once GitHub reports the certificate approved for that exact domain.
//   - a custom domain is disconnected (cname -> null, or Pages off while one is set) only after public DNS shows that name
//     no longer points at GitHub Pages (owner: remove the DNS record first; a domain left pointing at github.io with no
//     Pages site behind it is a takeover risk).
//   - after apply the state is read back; any difference = the backup state is restored at once and the run fails.
//   - repository deletion: separate command and separate code bound to repo id + last push; only with Pages off and its
//     former domain no longer pointing at GitHub; NOT treated as reversible (no rollback is offered).
//   - append-only audit PRODUCT_AUDIT/evidence/github-changes.md (time, action, repo, change, code, backup, result; never a token).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALLOWED_REPOS = ['allenklein94/nearby-pages-rehearsal'];
const PROTECTED_REPOS = ['allenklein94/nearby'];
const MAX_TOKEN_HOURS = 48;
const API = 'https://api.github.com';
const REPO_ROOT = path.resolve(__dirname, '../..');
const TOKEN_FILES = process.env.NEARBY_GH_TOKEN_FILE ? [process.env.NEARBY_GH_TOKEN_FILE]  // tests only
  : [path.join(REPO_ROOT, '.claude/github-task-token'), '/workspaces/Nearby/.claude/github-task-token'];
const BACKUP_DIR = process.env.NEARBY_GH_BACKUP_DIR || '/workspaces/.nearby-verify/github-backups';
const AUDIT_FILE = process.env.NEARBY_GH_AUDIT_FILE || path.join(REPO_ROOT, 'PRODUCT_AUDIT/evidence/github-changes.md');

// ---- pure helpers (unit-tested) ----
// The only production command set; everything else (rollback, delete-plan, delete) stays refused by name.
const PRODUCTION_COMMANDS = ['status', 'check-token', 'plan', 'apply', 'verify-cutover'];
const PRODUCTION_DOMAIN = 'thisisnearby.com';
const PRODUCTION_CHANGE = {
  from: { enabled: true, source: { branch: 'main', path: '/docs' }, cname: PRODUCTION_DOMAIN, https_enforced: false },
  to: { enabled: true, source: { branch: 'main', path: '/docs' }, cname: PRODUCTION_DOMAIN, https_enforced: true },
};
const isProduction = (repo) => PROTECTED_REPOS.includes(String(repo || '').toLowerCase());
function checkRepo(repo, cmd = null) {
  const r = String(repo || '').toLowerCase();
  if (PROTECTED_REPOS.includes(r) && cmd && PRODUCTION_COMMANDS.includes(cmd)) return r;
  if (PROTECTED_REPOS.includes(r)) throw new Error(`REFUSED: ${r} is production; it needs its own reviewed entry and separate authorization`);
  if (!ALLOWED_REPOS.includes(r)) throw new Error(`REFUSED: ${r} is not an allowed repository (${ALLOWED_REPOS.join(', ')})`);
  return r;
}
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function validateSpec(spec) {
  if (!spec || typeof spec.enabled !== 'boolean') throw new Error('spec needs {enabled: true|false, ...}');
  if (!spec.enabled) return { enabled: false };
  const src = spec.source || {};
  if (typeof src.branch !== 'string' || !/^[A-Za-z0-9._/-]{1,100}$/.test(src.branch)) throw new Error('spec.source.branch required');
  if (!['/', '/docs'].includes(src.path)) throw new Error('spec.source.path must be "/" or "/docs"');
  const cname = spec.cname == null ? null : String(spec.cname).toLowerCase();
  if (cname !== null && !DOMAIN.test(cname)) throw new Error(`REFUSED: ${cname} is not a domain name`);
  if (cname === null && spec.https_enforced) throw new Error('REFUSED: Enforce HTTPS needs a custom domain in this workflow');
  return { enabled: true, source: { branch: src.branch, path: src.path }, cname, https_enforced: !!spec.https_enforced };
}
// GitHub's Pages object (or null when Pages is off) -> the comparable state
function normPages(p) {
  if (!p) return { enabled: false };
  return { enabled: true, source: { branch: p.source?.branch ?? null, path: p.source?.path ?? null },
    cname: p.cname ? String(p.cname).toLowerCase() : null, https_enforced: !!p.https_enforced };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Ordered API steps from current -> desired. Each step: {method, path, body}.
function planSteps(current, desired) {
  if (same(current, desired)) return [];
  if (!desired.enabled) return [{ method: 'DELETE', path: '/pages' }];
  const steps = [];
  if (!current.enabled) steps.push({ method: 'POST', path: '/pages', body: { source: desired.source } });
  // one PUT sets source, domain and HTTPS together; GitHub needs the domain set before HTTPS can be enforced, so enforcing
  // on a NEW domain is two steps (domain first, HTTPS in a later run once the certificate is approved; see preconditions)
  const now = current.enabled ? current : { ...desired, cname: null, https_enforced: false };
  if (!same(now.source, desired.source) || now.cname !== desired.cname || now.https_enforced !== desired.https_enforced) {
    steps.push({ method: 'PUT', path: '/pages', body: { source: desired.source, cname: desired.cname, https_enforced: desired.https_enforced } });
  }
  return steps;
}
// Reasons the change must not run now. dnsPointsAtGitHub(name) and certFor are facts read before the plan.
function preconditions(current, desired, { certState, certDomains = [], dnsPointsAtGitHub = {} }) {
  const problems = [];
  const losing = current.enabled && current.cname && (!desired.enabled || desired.cname !== current.cname);
  if (losing && dnsPointsAtGitHub[current.cname] !== false) {
    problems.push(`remove the DNS record for ${current.cname} first (public DNS still points it at GitHub Pages, or could not be checked)`);
  }
  if (desired.enabled && desired.https_enforced && !(current.enabled && current.https_enforced && current.cname === desired.cname)) {
    if (!current.enabled || current.cname !== desired.cname) problems.push('set the custom domain first; enforce HTTPS in a later run once its certificate is approved');
    else if (certState !== 'approved' || !certDomains.map((d) => d.toLowerCase()).includes(desired.cname)) {
      problems.push(`certificate for ${desired.cname} is not approved yet (GitHub reports ${certState || 'none'})`);
    }
  }
  return problems;
}
// Production: only PRODUCTION_CHANGE, from exactly its starting state.
function productionProblems(current, desired) {
  const p = [];
  if (!same(desired, PRODUCTION_CHANGE.to)) p.push(`production allows only Enforce HTTPS on ${PRODUCTION_DOMAIN} (main:/docs); this spec asks for something else`);
  if (!same(current, PRODUCTION_CHANGE.from)) p.push(`production must be exactly ${JSON.stringify(PRODUCTION_CHANGE.from)} first (the approved cutover merge sets the domain)`);
  return p;
}
// Read-only public checks = the cutover packet's verification steps 2-5 (step 1 = status; step 6 = cloudflare-readonly-check.js).
const CUTOVER_CHECKS = [
  { name: 'https apex 200', url: 'https://thisisnearby.com/', status: 200 },
  { name: 'http -> https', url: 'http://thisisnearby.com/privacy.html', status: 301, location: 'https://thisisnearby.com/privacy.html' },
  { name: 'www -> apex', url: 'https://www.thisisnearby.com/', status: 301, location: 'https://thisisnearby.com/' },
  { name: 'old privacy link', url: 'https://allenklein94.github.io/Nearby/privacy.html', status: 301, location: 'https://thisisnearby.com/privacy.html' },
  { name: 'old invite link keeps query', url: 'https://allenklein94.github.io/Nearby/invite.html?g=cutover-check', status: 301, location: 'https://thisisnearby.com/invite.html?g=cutover-check' },
  { name: 'old business link keeps query', url: 'https://allenklein94.github.io/Nearby/business/?n=x&r=cutover-check', status: 301, location: 'https://thisisnearby.com/business/?n=x&r=cutover-check' },
  { name: 'business subdomain', url: 'https://business.thisisnearby.com/?n=x&r=cutover-check', status: [301, 302], location: 'https://thisisnearby.com/business/?n=x&r=cutover-check' },
  { name: 'business website 200', url: 'https://thisisnearby.com/business/', status: 200 },
];
async function verifyCutover({ fetchImpl = fetch, log = console.log } = {}) {
  let failed = 0;
  for (const c of CUTOVER_CHECKS) {
    let line;
    try {
      const r = await fetchImpl(c.url, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': 'nearby-infra' } });
      const want = Array.isArray(c.status) ? c.status : [c.status];
      const loc = r.headers.get('location');
      const ok = want.includes(r.status) && (!c.location || loc === c.location);
      line = `${ok ? 'PASS' : 'FAIL'} ${c.name}: ${r.status}${loc ? ' -> ' + loc : ''}${ok ? '' : ` (want ${want.join('/')}${c.location ? ' -> ' + c.location : ''})`}`;
      if (!ok) failed++;
    } catch (e) { failed++; line = `FAIL ${c.name}: ${String(e.cause?.code || e.message)} (certificate or connection)`; }
    log(line);
  }
  log(failed ? `${failed} of ${CUTOVER_CHECKS.length} checks FAILED (old links may be CDN-cached up to 10 min after the merge: re-run)` : `all ${CUTOVER_CHECKS.length} checks PASS`);
  if (failed) throw new Error('cutover verification failed');
}
function approvalCode(repo, current, desired, steps) {
  return crypto.createHash('sha256').update(JSON.stringify({ repo, current, desired, steps })).digest('hex').slice(0, 16);
}
function deletionCode(repo, info) {
  return crypto.createHash('sha256').update(JSON.stringify({ delete: repo, id: info.id, pushed_at: info.pushed_at, full_name: info.full_name })).digest('hex').slice(0, 16);
}
// The token itself is never returned or printed: only whether it may be used, and why not.
function checkTaskToken(token, expirationHeader, nowMs = Date.now()) {
  if (!/^github_pat_[A-Za-z0-9_]{20,}$/.test(token || '')) throw new Error('REFUSED: the task token must be a fine-grained personal access token');
  if (!expirationHeader) throw new Error('REFUSED: GitHub reports no expiry for this token (a task token must expire)');
  const exp = new Date(String(expirationHeader).replace(' UTC', 'Z').replace(' ', 'T'));
  if (Number.isNaN(exp.getTime())) throw new Error('REFUSED: unreadable token expiry');
  const hours = (exp.getTime() - nowMs) / 3600e3;
  if (hours <= 0) throw new Error('REFUSED: the task token has expired');
  if (hours > MAX_TOKEN_HOURS) throw new Error(`REFUSED: token expires in ${Math.round(hours)} h (> ${MAX_TOKEN_HOURS} h)`);
  return exp;
}
const describe = (steps) => steps.map((s) => `${s.method} ${s.path}${s.body ? ' ' + JSON.stringify(s.body) : ''}`).join('; ') || 'no change';

// ---- I/O ----
function readTaskToken() {
  for (const f of TOKEN_FILES) {
    if (!fs.existsSync(f)) continue;
    const mode = (fs.statSync(f).mode & 0o777).toString(8);
    if (mode !== '600') throw new Error(`token file must be mode 600 (is ${mode})`);
    return fs.readFileSync(f, 'utf8').trim();
  }
  throw new Error('no GitHub task token (.claude/github-task-token, mode 600): the owner creates it');
}
function client(token, fetchImpl = fetch) {
  const redact = (s) => (token ? String(s).split(token).join('[token]') : String(s));
  async function call(method, p, body, { allow404 = false } = {}) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'nearby-infra' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = await fetchImpl(API + p, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    if (allow404 && r.status === 404) return { status: 404, json: null, headers: r.headers };
    const text = await r.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
    if (!r.ok) throw new Error(redact(`${method} ${p}: HTTP ${r.status} ${json?.message || ''}`));
    return { status: r.status, json, headers: r.headers };
  }
  return { call };
}
async function dnsPointsAtGitHub(name, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=CNAME`);
    const j = await r.json();
    if (j.Status === 3) return false;                       // NXDOMAIN: gone
    if (j.Status !== 0) return null;                        // can't tell = not safe
    const targets = (j.Answer || []).filter((a) => a.type === 5).map((a) => String(a.data).toLowerCase());
    return targets.some((t) => /\.github\.io\.?$/.test(t));
  } catch { return null; }
}
function writeBackup(repo, state, label) {
  fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  const f = path.join(BACKUP_DIR, `${new Date().toISOString().replace(/[:.]/g, '')}-${repo.replace('/', '__')}-${label}.json`);
  fs.writeFileSync(f, JSON.stringify({ repo, taken_at: new Date().toISOString(), pages: state }, null, 1), { mode: 0o600 });
  return f;
}
function audit(line) {
  if (!fs.existsSync(AUDIT_FILE)) fs.writeFileSync(AUDIT_FILE, '# GitHub changes (scripts/infra/github-pages.js; append-only)\n\n| When (UTC) | Action | Repository | Change | Approval code | Backup | Result |\n|---|---|---|---|---|---|---|\n');
  fs.appendFileSync(AUDIT_FILE, line + '\n');
}
async function readState(reader, repo) {
  const r = await reader.call('GET', `/repos/${repo}/pages`, null, { allow404: true });
  return { pages: r.json, state: normPages(r.json) };
}
async function factsFor(current, raw, fetchImpl) {
  const dns = {};
  if (current.enabled && current.cname) dns[current.cname] = await dnsPointsAtGitHub(current.cname, fetchImpl);
  return { certState: raw?.https_certificate?.state, certDomains: raw?.https_certificate?.domains || [], dnsPointsAtGitHub: dns };
}
async function writerFor(fetchImpl) {
  const token = readTaskToken();
  const w = client(token, fetchImpl);
  const who = await w.call('GET', '/user');               // also proves the token works
  checkTaskToken(token, who.headers.get('github-authentication-token-expiration'));
  return w;
}

async function main(argv, { fetchImpl = fetch, env = process.env, log = console.log } = {}) {
  const [cmd, repoArg, arg] = argv;
  const repo = checkRepo(repoArg, cmd);
  const prod = isProduction(repo);
  if (cmd === 'verify-cutover') { if (!prod) throw new Error('verify-cutover is for production only'); return verifyCutover({ fetchImpl, log }); }
  const reader = client(env.GITHUB_TOKEN || null, fetchImpl);     // existing credential: reads only
  const { pages, state: current } = await readState(reader, repo);
  if (cmd === 'status') {
    log(`${repo}: ${JSON.stringify(current)}; certificate ${pages?.https_certificate?.state || 'none'}`);
    return;
  }
  if (cmd === 'check-token') {
    const writer = await writerFor(fetchImpl);              // GET /user + fine-grained + expiry checks; nothing written
    const who = await writer.call('GET', '/user');
    const exp = checkTaskToken(readTaskToken(), who.headers.get('github-authentication-token-expiration'));
    await writer.call('GET', `/repos/${repo}/pages`, null, { allow404: true });   // the token reaches this repo
    log(`task token OK: fine-grained, account ${who.json?.login}, expires ${exp.toISOString()} (${((exp.getTime() - Date.now()) / 3600e3).toFixed(1)} h), reads ${repo}`);
    return;
  }
  if (cmd === 'plan' || cmd === 'apply') {
    const desired = validateSpec(JSON.parse(fs.readFileSync(arg, 'utf8')));
    const steps = planSteps(current, desired);
    const code = approvalCode(prod ? `production:${repo}` : repo, current, desired, steps);
    const problems = preconditions(current, desired, await factsFor(current, pages, fetchImpl));
    if (prod) problems.unshift(...productionProblems(current, desired));
    const envKey = prod ? 'NEARBY_GH_PROD_APPROVAL' : 'NEARBY_GH_APPROVAL';
    const prefix = prod ? 'ghprod' : 'gh';
    if (cmd === 'plan') {
      const f = writeBackup(repo, current, 'plan');
      log(`${repo} now: ${JSON.stringify(current)} (backup ${f})`);
      log(`change: ${describe(steps)}`);
      if (problems.length) { log(`NOT READY: ${problems.join('; ')}`); return; }
      log(`approval code: ${prefix}:${code}   (${envKey}; valid only while the Pages state is exactly as now)`);
      return;
    }
    if (problems.length) throw new Error(`REFUSED: ${problems.join('; ')}`);
    if (env[envKey] !== `${prefix}:${code}`) throw new Error(`REFUSED: ${envKey} does not match this exact change on the current state (re-run plan)`);
    if (!steps.length) { log('nothing to change'); return; }
    const writer = await writerFor(fetchImpl);
    const f = writeBackup(repo, current, 'apply');
    await applySteps(writer, reader, repo, steps, desired, current, code, 'apply', f);
    log(`APPLIED ${repo}: ${describe(steps)}; read back = desired (backup ${f})`);
    return;
  }
  if (cmd === 'rollback') {
    const backup = JSON.parse(fs.readFileSync(arg, 'utf8'));
    if (String(backup.repo).toLowerCase() !== repo) throw new Error('REFUSED: backup is for another repository');
    const desired = backup.pages.enabled ? validateSpec(backup.pages) : { enabled: false };
    const steps = planSteps(current, desired);
    const code = approvalCode(repo, current, desired, steps);
    const problems = preconditions(current, desired, await factsFor(current, pages, fetchImpl))
      .filter((p) => !/enforce HTTPS|certificate/.test(p));   // restoring a state that existed: only the DNS order still applies
    if (env.NEARBY_GH_APPROVAL !== `gh:${code}`) {
      log(`rollback of ${repo} to ${path.basename(arg)}: ${describe(steps)}`);
      if (problems.length) log(`NOT READY: ${problems.join('; ')}`); else log(`approval code: gh:${code}`);
      if (env.NEARBY_GH_APPROVAL) throw new Error('REFUSED: approval code does not match');
      return;
    }
    if (problems.length) throw new Error(`REFUSED: ${problems.join('; ')}`);
    const writer = await writerFor(fetchImpl);
    const f = writeBackup(repo, current, 'rollback');
    await applySteps(writer, reader, repo, steps, desired, current, code, 'rollback', f);
    log(`ROLLED BACK ${repo}: ${describe(steps)}`);
    return;
  }
  if (cmd === 'delete-plan' || cmd === 'delete') {
    const info = (await reader.call('GET', `/repos/${repo}`)).json;
    const problems = [];
    if (current.enabled) problems.push('turn Pages off first (and remove its DNS record before that)');
    const code = deletionCode(repo, info);
    if (cmd === 'delete-plan') {
      log(`DELETE repository ${repo} (id ${info.id}, last push ${info.pushed_at}). NOT treated as reversible.`);
      if (problems.length) { log(`NOT READY: ${problems.join('; ')}`); return; }
      log(`deletion approval code: ghdel:${code}`);
      return;
    }
    if (problems.length) throw new Error(`REFUSED: ${problems.join('; ')}`);
    if (env.NEARBY_GH_DELETE_APPROVAL !== `ghdel:${code}`) throw new Error('REFUSED: NEARBY_GH_DELETE_APPROVAL does not match this repository as it is now (re-run delete-plan)');
    const writer = await writerFor(fetchImpl);
    await writer.call('DELETE', `/repos/${repo}`);
    const after = await reader.call('GET', `/repos/${repo}`, null, { allow404: true });
    const ok = after.status === 404;
    audit(`| ${new Date().toISOString()} | delete | ${repo} | repository deleted (id ${info.id}) | ghdel:${code} | - | ${ok ? 'OK: repository returns 404' : 'FAILED: still readable'} |`);
    if (!ok) throw new Error('deletion not confirmed: the repository is still readable');
    log(`DELETED ${repo}; GET now returns 404`);
    return;
  }
  throw new Error('usage: status | plan <repo> <spec.json> | apply <repo> <spec.json> | rollback <repo> <backup.json> | delete-plan <repo> | delete <repo>');
}

async function applySteps(writer, reader, repo, steps, desired, before, code, action, backupFile) {
  for (const s of steps) await writer.call(s.method, `/repos/${repo}${s.path}`, s.body);
  const after = (await readState(reader, repo)).state;
  if (!same(after, desired)) {
    let restored = 'restore not attempted';
    try {
      for (const s of planSteps(after, before)) await writer.call(s.method, `/repos/${repo}${s.path}`, s.body);
      restored = same((await readState(reader, repo)).state, before) ? 'previous state restored' : 'RESTORE INCOMPLETE';
    } catch (e) { restored = `RESTORE FAILED (${e.message})`; }
    audit(`| ${new Date().toISOString()} | ${action} | ${repo} | ${describe(steps)} | gh:${code} | ${path.basename(backupFile)} | FAILED: read back ${JSON.stringify(after)}; ${restored} |`);
    throw new Error(`verification FAILED: read back ${JSON.stringify(after)}; ${restored}`);
  }
  audit(`| ${new Date().toISOString()} | ${action} | ${repo} | ${describe(steps)} | gh:${code} | ${path.basename(backupFile)} | OK: read back = desired |`);
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(String(e.message)); process.exit(1); });
module.exports = { PRODUCTION_CHANGE, CUTOVER_CHECKS, verifyCutover, productionProblems, checkRepo, validateSpec, normPages, planSteps, preconditions, approvalCode, deletionCode, checkTaskToken,
  dnsPointsAtGitHub, client, main, ALLOWED_REPOS, PROTECTED_REPOS, MAX_TOKEN_HOURS };
