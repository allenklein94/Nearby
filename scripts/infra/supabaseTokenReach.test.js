const { judge } = require('./supabase-token-reach');
const S = 'hxsioiiulubavhogzipo', P = 'enmosvippabmuqslzrox';
const obs = (s, p, list = []) => ({ [S]: s, [P]: p, list });

test('staging token: staging allowed, production refused = pass', () => {
  expect(judge('staging', obs({ get: 200, sql: 201 }, { get: 403, sql: 403 }))).toEqual([]);
});
test('staging token that reaches production fails', () => {
  expect(judge('staging', obs({ get: 200, sql: 201 }, { get: 200, sql: 403 }))).toHaveLength(1);
});
test('staging token listing production fails', () => {
  expect(judge('staging', obs({ get: 200, sql: 201 }, { get: 403, sql: 403 }, [S, P]))[0]).toMatch(/other projects/);
});
test('staging token that cannot run SQL on staging fails', () => {
  expect(judge('staging', obs({ get: 200, sql: 403 }, { get: 403, sql: 403 }))).toHaveLength(1);
});
test('prod-read: production allowed, staging refused = pass; staging reach fails', () => {
  expect(judge('prod-read', obs({ get: 403, sql: 403 }, { get: 200, sql: 201 }))).toEqual([]);
  expect(judge('prod-read', obs({ get: 200, sql: 403 }, { get: 200, sql: 201 }))).toHaveLength(1);
});
test('staging token missing a read its scripts need fails', () => {
  const o = obs({ get: 200, sql: 201 }, { get: 403, sql: 403 }); o.needs = { secrets: 403, 'config/auth': 200, functions: 200 };
  expect(judge('staging', o)).toEqual(['staging secrets: HTTP 403, expected allowed']);
});
test('prod-read token that reads secrets or writes through SQL fails', () => {
  const o = obs({ get: 403, sql: 403 }, { get: 200, sql: 201 });
  o.privileged = { secrets: 200, 'api-keys?reveal=true': 403, 'config/auth': 403 };
  o.dbRole = { 'database/query': { status: 201, role: 'postgres', ro: 'off' }, 'database/query/read-only': { status: 201, role: 'supabase_read_only_user', ro: 'on' } };
  expect(judge('prod-read', o)).toHaveLength(2);
});
