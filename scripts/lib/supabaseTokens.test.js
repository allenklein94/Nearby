const fs = require('fs');
const os = require('os');
const path = require('path');
const t = require('./supabaseTokens');

function root(files) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-'));
  fs.mkdirSync(path.join(r, '.claude'));
  for (const [n, [v, mode]] of Object.entries(files)) {
    const f = path.join(r, '.claude', n); fs.writeFileSync(f, v); fs.chmodSync(f, mode);
  }
  return r;
}

describe('supabaseTokens', () => {
  test('roles map by project, writes to production need the window token', () => {
    expect(t.roleForRef(t.STAGING_REF)).toBe('staging');
    expect(t.roleForRef(t.STAGING_REF, { write: true })).toBe('staging');
    expect(t.roleForRef(t.PROD_REF)).toBe('prod-read');
    expect(t.roleForRef(t.PROD_REF, { write: true })).toBe('prod-write');
    expect(() => t.roleForRef('abcdefghijklmnopqrst')).toThrow(/unknown Supabase project/);
  });
  test('reads only its own file, mode 600, trimmed', () => {
    const r = root({ 'staging-access-token': ['sbp_abc123\n', 0o600] });
    expect(t.readToken('staging', { roots: [r] })).toBe('sbp_abc123');
    expect(() => t.readToken('prod-read', { roots: [r] })).toThrow(/missing \.claude\/prod-readonly-token/);
  });
  test('never falls back to mcp.json or another role', () => {
    const r = root({ 'mcp.json': ['{"x":"sbp_old"}', 0o600], 'staging-access-token': ['sbp_s', 0o600] });
    expect(() => t.readToken('prod-read', { roots: [r] })).toThrow(/missing/);
    expect(() => t.readToken('prod-write', { roots: [r] })).toThrow(/missing/);
  });
  test('refuses a readable-by-others file and junk', () => {
    const r = root({ 'staging-access-token': ['sbp_abc', 0o644], 'prod-readonly-token': ['hello', 0o600] });
    expect(() => t.readToken('staging', { roots: [r] })).toThrow(/mode 600/);
    expect(() => t.readToken('prod-read', { roots: [r] })).toThrow(/does not hold/);
  });
  test('the auth-config token is not a role', () => {
    expect(Object.values(t.ROLE_FILES)).not.toContain('staging-auth-token');
    expect(() => t.readToken('staging-auth')).toThrow(/unknown token role/);
  });
  test('no script reads the old all-projects token any more', () => {
    const repo = path.resolve(__dirname, '..', '..');
    const files = require('child_process').execSync('git ls-files scripts src supabase', { cwd: repo }).toString().split('\n')
      .filter((f) => /\.(js|sh|ts)$/.test(f) && !f.endsWith('supabaseTokens.test.js'));
    const hits = files.filter((f) => /\.claude\/mcp\.json/.test(fs.readFileSync(path.join(repo, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
