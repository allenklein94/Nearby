const { judge } = require('./prod-window-check');

const good = { sql: 201, row: { ro: 'off', vault_ok: true }, refuse: { a: 403, b: 403 } };
describe('production window token check', () => {
  it('passes only database read-write access', () => expect(judge(good)).toEqual([]));
  it('fails a read-only or refused token', () => {
    expect(judge({ ...good, row: { ro: 'on', vault_ok: false } })).toHaveLength(1);
    expect(judge({ ...good, sql: 403, row: null })).toHaveLength(1);
  });
  it('fails a token that reaches more', () => expect(judge({ ...good, refuse: { a: 200, b: 403 } })).toHaveLength(1));
  it('revoked means 401 everywhere', () => {
    expect(judge({ sql: 401, refuse: { a: 401 } }, true)).toEqual([]);
    expect(judge(good, true)).toHaveLength(1);
  });
});
