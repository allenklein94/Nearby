#!/usr/bin/env node
// Run ONE command with ONE scoped Supabase token (owner, 2026-12-14). The ~80 scripts that read SUPABASE_ACCESS_TOKEN from
// the environment keep working, but the token now comes from a role file (scripts/lib/supabaseTokens.js) for that single
// command only; it is never exported into a shell or a profile again (the old all-projects token lived in ~/.bashrc).
//   node scripts/lib/with-token.js <staging|prod-read|prod-write> [--as=VAR] -- <command> [args...]
// --as picks the variable (default SUPABASE_ACCESS_TOKEN; e.g. --as=NEARBY_STAGING_ACCESS_TOKEN for deploy.js --target=staging).
// Every inherited Supabase token variable is REMOVED from the child first, so a stale token can never ride along.
// The token is never printed; the child's exit code is passed through.
const { spawnSync } = require('child_process');
const { readToken } = require('./supabaseTokens');

const TOKEN_VARS = ['SUPABASE_ACCESS_TOKEN', 'NEARBY_STAGING_ACCESS_TOKEN'];
const ALLOWED_AS = new Set(TOKEN_VARS);

function childEnv(base, role, as, read = readToken) {
  if (!ALLOWED_AS.has(as)) throw new Error(`--as must be one of ${[...ALLOWED_AS].join(', ')}`);
  if (role !== 'staging' && as === 'NEARBY_STAGING_ACCESS_TOKEN') throw new Error('NEARBY_STAGING_ACCESS_TOKEN only carries the staging token');
  const env = { ...base };
  for (const v of TOKEN_VARS) delete env[v];
  env[as] = read(role);
  return env;
}

function parse(argv) {
  const sep = argv.indexOf('--');
  if (sep < 1 || sep === argv.length - 1) throw new Error('usage: with-token.js <staging|prod-read|prod-write> [--as=VAR] -- <command> [args...]');
  const head = argv.slice(0, sep);
  const role = head[0];
  const asArg = head.find((a) => a.startsWith('--as='));
  return { role, as: asArg ? asArg.slice(5) : 'SUPABASE_ACCESS_TOKEN', cmd: argv[sep + 1], args: argv.slice(sep + 2) };
}

module.exports = { childEnv, parse, TOKEN_VARS };

if (require.main === module) {
  try {
    const { role, as, cmd, args } = parse(process.argv.slice(2));
    const r = spawnSync(cmd, args, { stdio: 'inherit', env: childEnv(process.env, role, as) });
    if (r.error) throw r.error;
    process.exit(r.status === null ? 1 : r.status);
  } catch (e) { process.stderr.write(`with-token: ${e.message}\n`); process.exit(1); }
}
