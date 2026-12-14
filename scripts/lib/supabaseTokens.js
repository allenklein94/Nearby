// ONE place that picks a Supabase Management API token by ROLE (owner, 2026-12-14: replaces the old all-projects token in
// .claude/mcp.json). Each role = its own gitignored, mode-600 file; nothing falls back to another role or to mcp.json.
//   staging     .claude/staging-access-token   nearby-staging only (Database, Edge Functions, Secrets)
//   prod-read   .claude/prod-readonly-token    production, read permissions only (status, logs, digests)
//   prod-write  .claude/prod-window-token      production, created by the owner for ONE approved deploy/backup window,
//                                              short expiry; absent the rest of the time
// The staging AUTH token (.claude/staging-auth-token) is deliberately NOT a role here: only renew-test-otp.js reads it.
// CLI (shell scripts): node scripts/lib/supabaseTokens.js <role>  -> the token on stdout; refuses a terminal so it is
// never shown on screen (redirect it into a RAM-only file, as the backup scripts do).
const fs = require('fs');
const path = require('path');

const PROD_REF = 'enmosvippabmuqslzrox';
const STAGING_REF = 'hxsioiiulubavhogzipo';
const ROLE_FILES = Object.freeze({
  staging: 'staging-access-token',
  'prod-read': 'prod-readonly-token',
  'prod-write': 'prod-window-token',
});
const SETUP_DOC = 'PRODUCT_AUDIT/CREDENTIAL_SETUP_WALKTHROUGH_2026-12-14.md';

function roleForRef(ref, { write = false } = {}) {
  if (ref === PROD_REF) return write ? 'prod-write' : 'prod-read';
  if (ref === STAGING_REF) return 'staging';
  throw new Error(`REFUSED: unknown Supabase project ${ref}`);
}

function tokenFile(role, roots = [path.resolve(__dirname, '..', '..'), '/workspaces/Nearby']) {
  const name = ROLE_FILES[role];
  if (!name) throw new Error(`unknown token role "${role}" (known: ${Object.keys(ROLE_FILES).join(', ')})`);
  for (const r of roots) { const f = path.join(r, '.claude', name); if (fs.existsSync(f)) return f; }
  throw new Error(`missing .claude/${name} (${role} token): the owner creates it, see ${SETUP_DOC}`);
}

function readToken(role, opts = {}) {
  const f = opts.file || tokenFile(role, opts.roots);
  const mode = fs.statSync(f).mode & 0o777;
  if (mode !== 0o600) throw new Error(`${f} must be mode 600 (is ${mode.toString(8)}): not used`);
  const t = fs.readFileSync(f, 'utf8').replace(/\s+/g, '');
  if (!/^sbp_[A-Za-z0-9_]+$/.test(t)) throw new Error(`${f} does not hold a Supabase access token: not used`);
  return t;
}

const tokenForRef = (ref, opts = {}) => readToken(roleForRef(ref, opts), opts);

module.exports = { PROD_REF, STAGING_REF, ROLE_FILES, roleForRef, tokenFile, readToken, tokenForRef };

if (require.main === module) {
  try {
    if (process.stdout.isTTY) throw new Error('refusing to print a token to a terminal: redirect stdout to a file');
    process.stdout.write(readToken(process.argv[2]));
  } catch (e) { process.stderr.write(`${e.message}\n`); process.exit(1); }
}
