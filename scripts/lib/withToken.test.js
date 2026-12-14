const { childEnv, parse } = require('./with-token');

describe('with-token', () => {
  const read = (role) => `sbp_${role.replace('-', '')}`;
  test('sets only the chosen variable and drops every inherited token', () => {
    const env = childEnv({ PATH: '/bin', SUPABASE_ACCESS_TOKEN: 'sbp_OLD', NEARBY_STAGING_ACCESS_TOKEN: 'sbp_OLD2' }, 'prod-read', 'SUPABASE_ACCESS_TOKEN', read);
    expect(env).toEqual({ PATH: '/bin', SUPABASE_ACCESS_TOKEN: 'sbp_prodread' });
  });
  test('staging can be passed as NEARBY_STAGING_ACCESS_TOKEN (deploy.js), and then SUPABASE_ACCESS_TOKEN is absent', () => {
    const env = childEnv({ SUPABASE_ACCESS_TOKEN: 'sbp_OLD' }, 'staging', 'NEARBY_STAGING_ACCESS_TOKEN', read);
    expect(env).toEqual({ NEARBY_STAGING_ACCESS_TOKEN: 'sbp_staging' });
  });
  test('a production token can never ride in the staging variable; unknown variables refused', () => {
    expect(() => childEnv({}, 'prod-write', 'NEARBY_STAGING_ACCESS_TOKEN', read)).toThrow(/only carries the staging token/);
    expect(() => childEnv({}, 'staging', 'PATH', read)).toThrow(/--as must be/);
  });
  test('usage parsing', () => {
    expect(parse(['prod-read', '--', 'npm', 'run', 'migration:status'])).toEqual({ role: 'prod-read', as: 'SUPABASE_ACCESS_TOKEN', cmd: 'npm', args: ['run', 'migration:status'] });
    expect(() => parse(['prod-read', 'npm'])).toThrow(/usage/);
    expect(() => parse(['--', 'npm'])).toThrow(/usage/);
  });
});
