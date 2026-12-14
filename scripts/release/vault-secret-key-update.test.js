const { updateStatement } = require('./vault-secret-key-update');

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
