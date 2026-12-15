const crypto = require('crypto');
const { updateStatement, swapVault } = require('./vault-secret-key-update');

describe('vault secret key update statement', () => {
  const key = `sb_secret_${'A'.repeat(31)}`;
  it('dollar-quotes the key with the given tag and targets only service_role_key', () => {
    expect(updateStatement(key, 'kabc')).toBe(
      `select vault.update_secret(id, $kabc$${key}$kabc$) from vault.secrets where name = 'service_role_key'`);
  });
  it('refuses anything that is not an sb_secret_ key: a JWT, a publishable key, quote characters, empty', () => {
    for (const bad of ['eyJhbGciOi.x.y', `sb_publishable_${'A'.repeat(30)}`, `sb_secret_${'A'.repeat(25)}' or '1'='1`, '']) {
      expect(() => updateStatement(bad, 'k1')).toThrow();
    }
  });
  it('picks a random quote tag by default', () => {
    expect(updateStatement(key)).not.toBe(updateStatement(key));
  });
});

describe('swapVault: the vault changes only once send-push accepts the new key', () => {
  const key = `sb_secret_${'B'.repeat(31)}`;
  const fp = crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
  function setup(statuses, vaultFp = fp) {
    const events = []; const logs = [];
    const http = async () => { const s = statuses.length > 1 ? statuses.shift() : statuses[0]; events.push(s); if (s === 'throw') throw new Error('net'); return { status: s }; };
    const runSql = async (q) => { if (/update_secret/.test(q)) { events.push('WRITE'); return []; } return [{ fp: vaultFp }]; };
    return { events, logs, args: { ref: 'x', key, http, runSql, log: (l) => logs.push(l), every: 0, confirm: 2 } };
  }
  it('waits through refusals and network errors, then writes right after the first acceptance', async () => {
    const t = setup([401, 'throw', 503, 400]);
    expect(await swapVault(t.args)).toBe(true);
    expect(t.events.slice(0, 5)).toEqual([401, 'throw', 503, 400, 'WRITE']);
  });
  it('never writes when the key is never accepted', async () => {
    const t = setup([401]);
    expect(await swapVault({ ...t.args, maxWaitMs: 20 })).toBe(false);
    expect(t.events).not.toContain('WRITE');
  });
  it('reports a mismatch as a failure and never prints the key', async () => {
    const t = setup([400], 'deadbeef');
    expect(await swapVault(t.args)).toBe(false);
    expect(t.logs.join()).toMatch(/MISMATCH/);
    expect(t.logs.join()).not.toContain(key);
  });
  it('refuses a wrong kind of key before any request', async () => {
    const t = setup([400]);
    await expect(swapVault({ ...t.args, key: 'eyJ.x.y' })).rejects.toThrow();
    expect(t.events).toEqual([]);
  });
});
