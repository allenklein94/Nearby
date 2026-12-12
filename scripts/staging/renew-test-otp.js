#!/usr/bin/env node
// Renew the STAGING test sign-in code's expiry, and nothing else (owner, 2026-12-02).
//
//   node scripts/staging/renew-test-otp.js status                 read-only: shows how many test numbers exist + their expiry
//   node scripts/staging/renew-test-otp.js renew --until=YYYY-MM-DD   dry run: shows what would change
//   node scripts/staging/renew-test-otp.js renew --until=YYYY-MM-DD --apply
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
  if (!['status', 'renew'].includes(cmd)) throw new Error('usage: status | renew --until=YYYY-MM-DD [--apply]');
  const { ref } = stagingRef({ env });
  const token = readToken(env);
  const prod = await assertProductionDenied(token, fetchImpl);
  console.log(`production refused this token (${prod}): ok`);

  const before = await call(token, ref, 'GET', null, fetchImpl);
  if (before.status !== 200 || !before.json) throw new Error(`staging auth config read failed (${before.status})`);
  console.log(`staging now: ${summary(before.json)}`);
  if (cmd === 'status') return;

  const until = (argv.find((a) => a.startsWith('--until=')) || '').slice(8);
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

if (require.main === module) {
  main().catch((e) => { console.error(`refused: ${e.message}`); process.exit(1); });
}

module.exports = { buildRenewalPatch, changedKeys, countNumbers, readToken, assertProductionDenied, main, MAX_DAYS };
