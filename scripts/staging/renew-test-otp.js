#!/usr/bin/env node
// Renew the STAGING test sign-in code's expiry, and nothing else (owner, 2026-12-02).
//
//   node scripts/staging/renew-test-otp.js status                 read-only: shows how many test numbers exist + their expiry
//   node scripts/staging/renew-test-otp.js renew --until=YYYY-MM-DD   dry run: shows what would change
//   node scripts/staging/renew-test-otp.js renew --until=YYYY-MM-DD --apply
//   node scripts/staging/renew-test-otp.js auto [--apply]
//       (owner 2026-12-14) for the scheduled GitHub workflow: renews to today + 13 days ONLY when 6 or fewer days are left,
//       else does nothing. Same safeguards as renew; the code itself never changes and is never printed.
//   node scripts/staging/renew-test-otp.js add-account --user=<staging user id> [--apply]
//       (owner 2026-12-14) gives an EXISTING staging account's own phone number a test code, so that account can sign in
//       without SMS. The account is never changed (id, phone, profile, privileges). Only a reserved fictional number
//       (1 NPA 555-01xx) is accepted; the existing entries and the expiry are kept; the new code is random, written to
//       /workspaces/.nearby-verify/staging-test-otp-<user id prefix>.json (mode 600) and never printed.
//   node scripts/staging/renew-test-otp.js remove-account --user=<staging user id> [--apply]   (rollback of add-account)
//
// Token: a DEDICATED staging-only token with Auth config read + write, read from the gitignored file
// .claude/staging-auth-token (or NEARBY_STAGING_AUTH_TOKEN_FILE). Never the account-wide SUPABASE_ACCESS_TOKEN, never the
// ordinary staging token. Purpose, expiry and revocation: PRODUCT_AUDIT/STAGING_AUTH_TOKEN_2026-12-02.md.
//
// Safeguards, all checked before any write:
//   - the project ref comes only from scripts/lib/stagingTarget.js (production's ref refused in any form);
//   - the token must be REFUSED by production (401/403 on production's auth config) or nothing runs;
//   - the token must differ from SUPABASE_ACCESS_TOKEN and from the ordinary staging token;
//   - only an EXISTING test number list is renewed (never created, never changed): the write sends the unchanged list and
//     the new expiry, nothing else;
//   - the new expiry must be in the future and at most MAX_DAYS ahead;
//   - after the write every other auth setting is re-read and compared to before (by hash, never printed); any difference
//     is reported as a failure;
//   - test numbers and codes are never printed: only how many there are and a short hash.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { stagingRef, PRODUCTION_REF } = require('../lib/stagingTarget');

const API = 'https://api.supabase.com/v1/projects';
const MAX_DAYS = 14;
const LIST = 'sms_test_otp';
const UNTIL = 'sms_test_otp_valid_until';

const sha = (v) => crypto.createHash('sha256').update(JSON.stringify(v === undefined ? null : v)).digest('hex').slice(0, 12);

function readToken(env = process.env) {
  // GitHub Actions (owner 2026-12-14): the token lives ONLY in the repository environment secret, passed as this variable;
  // no file in the codespace holds it.
  if (env.NEARBY_STAGING_AUTH_TOKEN) {
    const t = String(env.NEARBY_STAGING_AUTH_TOKEN).trim();
    if (env.SUPABASE_ACCESS_TOKEN && t === env.SUPABASE_ACCESS_TOKEN.trim()) throw new Error('token is SUPABASE_ACCESS_TOKEN (account-wide): refused');
    return t;
  }
  const file = env.NEARBY_STAGING_AUTH_TOKEN_FILE || path.join(__dirname, '../../.claude/staging-auth-token');
  if (!fs.existsSync(file)) throw new Error(`no staging auth token: create ${file} (one line, mode 600)`);
  const token = fs.readFileSync(file, 'utf8').trim();
  if (!token) throw new Error('staging auth token file is empty');
  if (env.SUPABASE_ACCESS_TOKEN && token === env.SUPABASE_ACCESS_TOKEN.trim()) throw new Error('token is SUPABASE_ACCESS_TOKEN (account-wide): refused');
  const ordinary = path.join(path.dirname(file), 'staging-access-token');
  // One combined temporary token (owner approved 2026-12-12) is allowed only when asked for by name.
  if (env.NEARBY_STAGING_COMBINED_TOKEN !== '1' && fs.existsSync(ordinary) && fs.readFileSync(ordinary, 'utf8').trim() === token) {
    throw new Error('token is the ordinary staging token: use the dedicated auth token (or NEARBY_STAGING_COMBINED_TOKEN=1 for the approved combined token)');
  }
  return token;
}

function countNumbers(list) {
  return String(list || '').split(',').map((s) => s.trim()).filter(Boolean).length;
}

// Pure: what to send. Throws on anything outside the one allowed change.
function buildRenewalPatch(current, untilDate, now = new Date()) {
  const list = current && current[LIST];
  if (!list || !countNumbers(list)) throw new Error('no test phone number is configured on staging: nothing to renew (never created here)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(untilDate || ''))) throw new Error('--until must be YYYY-MM-DD');
  const until = new Date(`${untilDate}T23:59:59Z`);
  if (Number.isNaN(until.getTime())) throw new Error('--until is not a real date');
  if (until <= now) throw new Error('--until is not in the future');
  if (until.getTime() - now.getTime() > MAX_DAYS * 86400000) throw new Error(`--until is more than ${MAX_DAYS} days ahead: refused`);
  return { [LIST]: list, [UNTIL]: until.toISOString() };
}

const AUTO_RENEW_WHEN_DAYS = 6;
// Pure: the date `auto` renews to, or null when enough time is left. today + 13 stays inside MAX_DAYS (14).
function autoRenewUntil(current, now = new Date()) {
  const raw = current && current[UNTIL];
  if (!raw) throw new Error('no test code expiry on staging: nothing to renew automatically');
  const left = (new Date(raw).getTime() - now.getTime()) / 86400000;
  if (left > AUTO_RENEW_WHEN_DAYS) return null;
  return new Date(now.getTime() + 13 * 86400000).toISOString().slice(0, 10);
}

const FICTIONAL = /^1\d{3}55501\d{2}$/; // reserved 555-0100..0199

function parseList(list) {
  return String(list || '').split(',').map((e) => e.trim()).filter(Boolean).map((e) => e.split('='));
}

// Pure: add ONE existing account's number; everything else in the list and the expiry unchanged.
function buildAddNumberPatch(current, phone, code) {
  const num = String(phone || '').replace(/^\+/, '');
  if (!FICTIONAL.test(num)) throw new Error('only a reserved fictional 555-01xx number can get a test code: refused');
  if (!/^\d{6}$/.test(String(code))) throw new Error('code must be 6 digits');
  const entries = parseList(current && current[LIST]);
  if (entries.some(([n]) => n === num)) throw new Error('this number already has a test code: nothing to add');
  if (!current || !current[UNTIL] || new Date(current[UNTIL]) <= new Date()) throw new Error('the test list has no future expiry: renew first');
  return { [LIST]: [...entries.map((e) => e.join('=')), `${num}=${code}`].join(','), [UNTIL]: current[UNTIL] };
}

// Pure: remove ONE number; the rest and the expiry unchanged. Refuses to empty the list.
function buildRemoveNumberPatch(current, phone) {
  const num = String(phone || '').replace(/^\+/, '');
  const entries = parseList(current && current[LIST]);
  if (!entries.some(([n]) => n === num)) throw new Error('this number has no test code: nothing to remove');
  const rest = entries.filter(([n]) => n !== num);
  if (!rest.length) throw new Error('removing it would empty the list: refused (use the dashboard)');
  return { [LIST]: rest.map((e) => e.join('=')).join(','), [UNTIL]: current[UNTIL] };
}

async function accountPhone(userId, env, fetchImpl) {
  if (!/^[0-9a-f-]{36}$/.test(String(userId || ''))) throw new Error('--user must be a staging user id');
  const cfgFile = env.NEARBY_STAGING_JSON || path.join(__dirname, '../../.claude/staging.json');
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  if (!String(cfg.url || '').includes(stagingRef({ env }).ref)) throw new Error('staging.json url is not the staging project: refused');
  const res = await fetchImpl(`${cfg.url}/auth/v1/admin/users/${userId}`, { method: 'GET', headers: { apikey: cfg.secretKey, Authorization: `Bearer ${cfg.secretKey}` } });
  const text = await res.text();
  let u = null; try { u = JSON.parse(text); } catch { /* not JSON */ }
  if (res.status !== 200 || !u || !u.phone) throw new Error(`staging account not found or has no phone (${res.status})`);
  if (!u.phone_confirmed_at) throw new Error('the account phone is not confirmed: refused');
  return u.phone;
}

// Pure: every key other than the expiry must be identical before and after.
function changedKeys(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  return [...keys].filter((k) => k !== UNTIL && sha(before[k]) !== sha(after[k])).sort();
}

async function call(token, ref, method = 'GET', body, fetchImpl = fetch) {
  const res = await fetchImpl(`${API}/${ref}/config/auth`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json };
}

async function assertProductionDenied(token, fetchImpl) {
  const { status } = await call(token, PRODUCTION_REF, 'GET', null, fetchImpl);
  if (status !== 401 && status !== 403) throw new Error(`production answered ${status} to this token: it must be refused (401/403). Nothing done.`);
  return status;
}

function summary(cfg) {
  return `${countNumbers(cfg[LIST])} test number(s) [list ${sha(cfg[LIST])}], expiry ${cfg[UNTIL] || 'none'}`;
}

async function main(argv = process.argv.slice(2), env = process.env, fetchImpl = fetch) {
  const cmd = argv[0];
  if (!['status', 'renew', 'auto', 'add-account', 'remove-account'].includes(cmd)) throw new Error('usage: status | auto [--apply] | renew --until=YYYY-MM-DD [--apply] | add-account --user=<id> [--apply] | remove-account --user=<id> [--apply]');
  const { ref } = stagingRef({ env });
  const token = readToken(env);
  const prod = await assertProductionDenied(token, fetchImpl);
  console.log(`production refused this token (${prod}): ok`);

  const before = await call(token, ref, 'GET', null, fetchImpl);
  if (before.status !== 200 || !before.json) throw new Error(`staging auth config read failed (${before.status})`);
  console.log(`staging now: ${summary(before.json)}`);
  if (cmd === 'status') return;
  if (cmd === 'add-account' || cmd === 'remove-account') return listChange(cmd, argv, env, fetchImpl, token, ref, before.json);

  let until = (argv.find((a) => a.startsWith('--until=')) || '').slice(8);
  if (cmd === 'auto') {
    until = autoRenewUntil(before.json);
    if (!until) { console.log(`more than ${AUTO_RENEW_WHEN_DAYS} days left: nothing to do`); return; }
  }
  const patch = buildRenewalPatch(before.json, until);
  console.log(`would set expiry to ${patch[UNTIL]}; test numbers and codes unchanged; no other setting sent`);
  if (!argv.includes('--apply')) { console.log('dry run: add --apply to write'); return; }

  const w = await call(token, ref, 'PATCH', patch, fetchImpl);
  if (w.status < 200 || w.status >= 300) throw new Error(`write refused (${w.status}: ${String((w.json && (w.json.message || w.json.error)) || "").slice(0, 300)}); nothing changed by this script`);
  const after = await call(token, ref, 'GET', null, fetchImpl);
  if (after.status !== 200 || !after.json) throw new Error(`read-back failed (${after.status}): check the dashboard`);
  console.log(`staging after: ${summary(after.json)}`);
  const changed = changedKeys(before.json, after.json);
  if (changed.length) throw new Error(`OTHER settings changed: ${changed.join(', ')} (names only). Check the dashboard now.`);
  if (sha(after.json[LIST]) !== sha(before.json[LIST])) throw new Error('test number list changed: check the dashboard now');
  if (new Date(after.json[UNTIL]).getTime() !== new Date(patch[UNTIL]).getTime()) throw new Error('expiry did not take the new value');
  console.log('renewed: only the expiry changed');
}

async function listChange(cmd, argv, env, fetchImpl, token, ref, beforeCfg) {
  const userId = (argv.find((a) => a.startsWith('--user=')) || '').slice(7);
  const phone = await accountPhone(userId, env, fetchImpl);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const patch = cmd === 'add-account' ? buildAddNumberPatch(beforeCfg, phone, code) : buildRemoveNumberPatch(beforeCfg, phone);
  console.log(`would ${cmd === 'add-account' ? 'add' : 'remove'} that account's number: list goes to ${countNumbers(patch[LIST])} number(s); expiry unchanged; no other setting sent`);
  if (!argv.includes('--apply')) { console.log('dry run: add --apply to write'); return; }
  const out = path.join(env.NEARBY_OTP_OUT_DIR || '/workspaces/.nearby-verify', `staging-test-otp-${userId.slice(0, 8)}.json`);
  if (cmd === 'add-account') { // code saved BEFORE the write, so a successful write is never left without its code
    fs.writeFileSync(out, JSON.stringify({ user: userId, code, until: patch[UNTIL] }), { mode: 0o600 });
    fs.chmodSync(out, 0o600);
  }
  const w = await call(token, ref, 'PATCH', patch, fetchImpl);
  if (w.status < 200 || w.status >= 300) throw new Error(`write refused (${w.status}); nothing changed by this script`);
  const after = await call(token, ref, 'GET', null, fetchImpl);
  if (after.status !== 200 || !after.json) throw new Error(`read-back failed (${after.status}): check the dashboard`);
  const changed = changedKeys(beforeCfg, after.json).filter((k) => k !== LIST);
  if (changed.length) throw new Error(`OTHER settings changed: ${changed.join(', ')} (names only). Check the dashboard now.`);
  if (sha(after.json[LIST]) !== sha(patch[LIST])) throw new Error('test list did not take the intended value: check the dashboard now');
  if (cmd === 'remove-account' && fs.existsSync(out)) fs.unlinkSync(out);
  console.log(`done: ${summary(after.json)}${cmd === 'add-account' ? `; code saved in ${out} (mode 600, not printed)` : ''}`);
}

if (require.main === module) {
  main().catch((e) => { console.error(`refused: ${e.message}`); process.exit(1); });
}

module.exports = { autoRenewUntil, AUTO_RENEW_WHEN_DAYS, buildAddNumberPatch, buildRemoveNumberPatch, buildRenewalPatch, changedKeys, countNumbers, readToken, assertProductionDenied, main, MAX_DAYS };
