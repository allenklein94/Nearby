// scripts/infra/github-pages.js safeguards (owner, 2026-12-13). Everything runs against an in-memory fake of GitHub's API;
// no network, no real token.
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ghpages-'));
const TOKEN_FILE = path.join(TMP, 'token');
const FAKE_TOKEN = 'github_pat_' + 'A'.repeat(40);
process.env.NEARBY_GH_TOKEN_FILE = TOKEN_FILE;
process.env.NEARBY_GH_AUDIT_FILE = path.join(TMP, 'audit.md');
process.env.NEARBY_GH_BACKUP_DIR = path.join(TMP, 'backups');
const gp = require('./github-pages');

const REPO = 'allenklein94/nearby-pages-rehearsal';
const ON = { enabled: true, source: { branch: 'main', path: '/' }, cname: 'rehearsal.thisisnearby.com', https_enforced: false };

// ---- fake GitHub + DNS ----
function fakeWorld({ pages = { source: { branch: 'main', path: '/' }, cname: 'rehearsal.thisisnearby.com', https_enforced: false,
  https_certificate: { state: 'approved', domains: ['rehearsal.thisisnearby.com'] } }, dns = 'github', expHours = 20,
  token = FAKE_TOKEN, sabotage = null } = {}) {
  const w = { pages, repo: { id: 42, full_name: REPO, pushed_at: '2026-12-13T23:00:00Z' }, calls: [], dns };
  const exp = new Date(Date.now() + expHours * 3600e3).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  const res = (status, json, headers = {}) => ({ ok: status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => (json == null ? '' : JSON.stringify(json)), json: async () => json });
  w.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const auth = opts.headers?.Authorization || null;
    if (url.startsWith('https://dns.google/')) {
      if (w.dns === 'gone') return res(200, { Status: 3 });
      if (w.dns === 'error') return res(200, { Status: 2 });
      return res(200, { Status: 0, Answer: [{ type: 5, data: w.dns === 'github' ? 'allenklein94.github.io.' : 'elsewhere.example.' }] });
    }
    const p = url.replace('https://api.github.com', '');
    w.calls.push({ method, p, auth: auth ? (auth === `Bearer ${token}` ? 'task' : 'other') : 'none', body: opts.body ? JSON.parse(opts.body) : null });
    if (method !== 'GET' && auth !== `Bearer ${token}`) return res(403, { message: 'Resource not accessible by integration' });
    if (p === '/user') return res(200, { login: 'x' }, { 'github-authentication-token-expiration': expHours == null ? undefined : exp });
    if (p === `/repos/${REPO}`) return w.repo ? (method === 'DELETE' ? ((w.repo = null), res(204, null)) : res(200, w.repo)) : res(404, { message: 'Not Found' });
    if (p === `/repos/${REPO}/pages`) {
      if (method === 'GET') return w.pages ? res(200, w.pages) : res(404, { message: 'Not Found' });
      if (method === 'DELETE') { w.pages = null; return res(204, null); }
      const b = JSON.parse(opts.body);
      if (method === 'POST') { w.pages = { source: b.source, cname: null, https_enforced: false }; return res(201, w.pages); }
      if (method === 'PUT') {
        w.pages = { ...w.pages, source: b.source, cname: b.cname, https_enforced: sabotage === 'ignore_https' ? w.pages.https_enforced : b.https_enforced };
        return res(204, null);
      }
    }
    return res(404, { message: 'Not Found' });
  };
  return w;
}
const setToken = (t = FAKE_TOKEN, mode = 0o600) => { fs.writeFileSync(TOKEN_FILE, t); fs.chmodSync(TOKEN_FILE, mode); };
const specFile = (spec) => { const f = path.join(TMP, `spec-${Math.random()}.json`); fs.writeFileSync(f, JSON.stringify(spec)); return f; };
async function run(w, argv, env = {}) {
  const out = [];
  await gp.main(argv, { fetchImpl: w.fetch, env: { GITHUB_TOKEN: 'codespace-token', ...env }, log: (l) => out.push(l) });
  return out.join('\n');
}
const codeFrom = (out, prefix = 'gh') => (out.match(new RegExp(`${prefix}:([0-9a-f]{16})`)) || [])[1];

beforeEach(() => setToken());

describe('github-pages: scope', () => {
  test('only the rehearsal repository; production Nearby refused by name in any spelling', () => {
    expect(gp.checkRepo('AllenKlein94/nearby-pages-rehearsal')).toBe(REPO);
    for (const r of ['allenklein94/Nearby', 'ALLENKLEIN94/NEARBY']) expect(() => gp.checkRepo(r)).toThrow(/production/);
    for (const r of ['someone/else', 'allenklein94/nearby-pages-rehearsal-2', '']) expect(() => gp.checkRepo(r)).toThrow(/not an allowed/);
  });
  test('spec validation: bad domains, HTTPS without a domain, odd paths refused', () => {
    expect(() => gp.validateSpec({ enabled: true, source: { branch: 'main', path: '/' }, cname: 'bad domain' })).toThrow(/domain/);
    expect(() => gp.validateSpec({ enabled: true, source: { branch: 'main', path: '/' }, cname: null, https_enforced: true })).toThrow(/needs a custom domain/);
    expect(() => gp.validateSpec({ enabled: true, source: { branch: 'main', path: '/x' } })).toThrow(/path/);
    expect(gp.validateSpec({ enabled: false, cname: 'ignored' })).toEqual({ enabled: false });
  });
});

describe('github-pages: task token', () => {
  test('only a fine-grained token with a short expiry', () => {
    const soon = new Date(Date.now() + 20 * 3600e3).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
    expect(gp.checkTaskToken(FAKE_TOKEN, soon)).toBeInstanceOf(Date);
    expect(() => gp.checkTaskToken('ghp_' + 'A'.repeat(36), soon)).toThrow(/fine-grained/);
    expect(() => gp.checkTaskToken(FAKE_TOKEN, null)).toThrow(/no expiry/);
    const far = new Date(Date.now() + 30 * 86400e3).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
    expect(() => gp.checkTaskToken(FAKE_TOKEN, far)).toThrow(/> 48 h/);
    const past = new Date(Date.now() - 3600e3).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
    expect(() => gp.checkTaskToken(FAKE_TOKEN, past)).toThrow(/expired/);
  });
  test('reads never use the task token; status/plan work with no token file at all', async () => {
    fs.rmSync(TOKEN_FILE);
    const w = fakeWorld();
    await run(w, ['status', REPO]);
    await run(w, ['plan', REPO, specFile({ ...ON, https_enforced: true })]);
    expect(w.calls.every((c) => c.method === 'GET' && c.auth !== 'task')).toBe(true);
  });
  test('a token file readable by others is refused before any write', async () => {
    setToken(FAKE_TOKEN, 0o644);
    const w = fakeWorld();
    const f = specFile({ ...ON, https_enforced: true });
    const code = codeFrom(await run(w, ['plan', REPO, f]));
    await expect(run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` })).rejects.toThrow(/mode 600/);
    expect(w.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
  test('a long-lived token is refused before any write; the token never appears in errors', async () => {
    const w = fakeWorld({ expHours: 24 * 30 });
    const f = specFile({ ...ON, https_enforced: true });
    const code = codeFrom(await run(w, ['plan', REPO, f]));
    const e = await run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` }).catch((x) => x);
    expect(e.message).toMatch(/> 48 h/);
    expect(e.message).not.toContain(FAKE_TOKEN);
    expect(w.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });
  test('check-token: read-only, reports expiry, refuses a long-lived or classic token, never prints it', async () => {
    const w = fakeWorld();
    const out = await run(w, ['check-token', REPO]);
    expect(out).toMatch(/task token OK: fine-grained/);
    expect(out).not.toContain(FAKE_TOKEN);
    expect(w.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    await expect(run(fakeWorld({ expHours: 24 * 30 }), ['check-token', REPO])).rejects.toThrow(/> 48 h/);
    setToken('ghp_' + 'B'.repeat(36));
    await expect(run(fakeWorld({ token: 'ghp_' + 'B'.repeat(36) }), ['check-token', REPO])).rejects.toThrow(/fine-grained/);
    await expect(run(fakeWorld(), ['check-token', 'allenklein94/Nearby'])).rejects.toThrow(/production/);
  });
  test('client errors redact the token', async () => {
    const c = gp.client(FAKE_TOKEN, async () => ({ ok: false, status: 401, headers: { get: () => null }, text: async () => JSON.stringify({ message: `bad ${FAKE_TOKEN}` }) }));
    const e = await c.call('GET', '/user').catch((x) => x);
    expect(e.message).toContain('[token]');
    expect(e.message).not.toContain(FAKE_TOKEN);
  });
});

describe('github-pages: plan / apply', () => {
  test('Enforce HTTPS: plan prints one PUT + a code; apply without or with a wrong code changes nothing', async () => {
    const w = fakeWorld();
    const f = specFile({ ...ON, https_enforced: true });
    const out = await run(w, ['plan', REPO, f]);
    expect(out).toMatch(/PUT \/pages .*"https_enforced":true/);
    const code = codeFrom(out);
    expect(code).toBeTruthy();
    await expect(run(w, ['apply', REPO, f])).rejects.toThrow(/does not match/);
    await expect(run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: 'gh:0000000000000000' })).rejects.toThrow(/does not match/);
    expect(w.pages.https_enforced).toBe(false);
    expect(await run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` })).toMatch(/APPLIED/);
    expect(w.pages.https_enforced).toBe(true);
    expect(w.calls.filter((c) => c.method !== 'GET').every((c) => c.auth === 'task')).toBe(true);
    expect(fs.readFileSync(process.env.NEARBY_GH_AUDIT_FILE, 'utf8')).toMatch(new RegExp(`apply \\| ${REPO} .*gh:${code} .*OK: read back = desired`));
  });
  test('the code is bound to the state: a change on GitHub after the plan invalidates it', async () => {
    const w = fakeWorld();
    const f = specFile({ ...ON, https_enforced: true });
    const code = codeFrom(await run(w, ['plan', REPO, f]));
    w.pages = { ...w.pages, source: { branch: 'gh-pages', path: '/' } };
    await expect(run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` })).rejects.toThrow(/does not match/);
  });
  test('HTTPS is not enforced before the certificate for that domain is approved', async () => {
    const w = fakeWorld({ pages: { source: { branch: 'main', path: '/' }, cname: 'rehearsal.thisisnearby.com', https_enforced: false,
      https_certificate: { state: 'new', domains: [] } } });
    const out = await run(w, ['plan', REPO, specFile({ ...ON, https_enforced: true })]);
    expect(out).toMatch(/NOT READY: certificate .* not approved/);
    expect(codeFrom(out)).toBeUndefined();
  });
  test('a write GitHub silently ignores is caught by the read-back and the previous state restored', async () => {
    const w = fakeWorld({ sabotage: 'ignore_https' });
    const f = specFile({ ...ON, https_enforced: true });
    const code = codeFrom(await run(w, ['plan', REPO, f]));
    await expect(run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` })).rejects.toThrow(/verification FAILED.*previous state restored/);
    expect(fs.readFileSync(process.env.NEARBY_GH_AUDIT_FILE, 'utf8')).toMatch(/FAILED: read back/);
  });
  test('enabling Pages from off = POST then PUT for the domain', () => {
    expect(gp.planSteps({ enabled: false }, ON).map((s) => s.method)).toEqual(['POST', 'PUT']);
    expect(gp.planSteps(gp.normPages({ source: { branch: 'main', path: '/' }, cname: null, https_enforced: false }),
      { ...ON, cname: null })).toEqual([]);
  });
});

describe('github-pages: DNS first, then the domain', () => {
  for (const [label, spec] of [['disconnect the domain', { ...ON, cname: null }], ['turn Pages off', { enabled: false }]]) {
    test(`${label}: refused while public DNS still points the name at GitHub, or can't be checked`, async () => {
      for (const dns of ['github', 'error']) {
        const out = await run(fakeWorld({ dns }), ['plan', REPO, specFile(spec)]);
        expect(out).toMatch(/NOT READY: remove the DNS record for rehearsal\.thisisnearby\.com first/);
        expect(codeFrom(out)).toBeUndefined();
      }
      const w = fakeWorld({ dns: 'gone' });
      const f = specFile(spec);
      const code = codeFrom(await run(w, ['plan', REPO, f]));
      expect(code).toBeTruthy();
      expect(await run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${code}` })).toMatch(/APPLIED/);
    });
  }
});

describe('github-pages: rollback', () => {
  test('restores a plan backup with its own code', async () => {
    const w = fakeWorld();
    const f = specFile({ ...ON, https_enforced: true });
    const planOut = await run(w, ['plan', REPO, f]);
    const backup = planOut.match(/backup (\S+)\)/)[1];
    await run(w, ['apply', REPO, f], { NEARBY_GH_APPROVAL: `gh:${codeFrom(planOut)}` });
    const rb = await run(w, ['rollback', REPO, backup]);
    expect(rb).toMatch(/"https_enforced":false/);
    await run(w, ['rollback', REPO, backup], { NEARBY_GH_APPROVAL: `gh:${codeFrom(rb)}` });
    expect(w.pages.https_enforced).toBe(false);
  });
  test('a backup of another repository is refused', async () => {
    const f = path.join(TMP, 'other.json');
    fs.writeFileSync(f, JSON.stringify({ repo: 'allenklein94/other', pages: { enabled: false } }));
    await expect(run(fakeWorld(), ['rollback', REPO, f])).rejects.toThrow(/another repository/);
  });
});

describe('github-pages: repository deletion', () => {
  test('refused while Pages is on; then its own code, bound to the repo as it is; confirmed by a 404', async () => {
    const w = fakeWorld({ dns: 'gone' });
    expect(await run(w, ['delete-plan', REPO])).toMatch(/NOT READY: turn Pages off first/);
    w.pages = null;
    const out = await run(w, ['delete-plan', REPO]);
    expect(out).toMatch(/NOT treated as reversible/);
    const code = codeFrom(out, 'ghdel');
    // an ordinary change code never deletes
    await expect(run(w, ['delete', REPO], { NEARBY_GH_APPROVAL: `gh:${code}` })).rejects.toThrow(/DELETE_APPROVAL/);
    // a push after the plan invalidates it
    w.repo = { ...w.repo, pushed_at: '2026-12-14T00:00:00Z' };
    await expect(run(w, ['delete', REPO], { NEARBY_GH_DELETE_APPROVAL: `ghdel:${code}` })).rejects.toThrow(/does not match/);
    const fresh = codeFrom(await run(w, ['delete-plan', REPO]), 'ghdel');
    expect(await run(w, ['delete', REPO], { NEARBY_GH_DELETE_APPROVAL: `ghdel:${fresh}` })).toMatch(/DELETED .* 404/);
    expect(w.repo).toBeNull();
  });
  test('production can never be deleted, whatever code is given', async () => {
    await expect(run(fakeWorld(), ['delete', 'allenklein94/Nearby'], { NEARBY_GH_DELETE_APPROVAL: 'ghdel:x' })).rejects.toThrow(/production/);
  });
});
