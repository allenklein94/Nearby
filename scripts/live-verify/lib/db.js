// 10/10 roadmap Part 8 (see CLAUDE.md's "10/10 roadmap" plan): technical
// validation. Shared helper for the scripts/live-verify/*.js scripts --
// runs real SQL against the real production database via the Supabase
// Management API's "database/query" endpoint, the exact same technique
// this whole file's own history has used by hand, over and over, to
// verify a schema change live. This turns that into a real, repeatable
// script instead of a one-off manual session each time a schema change
// needs re-checking.
//
// Requires SUPABASE_ACCESS_TOKEN in the environment -- never hardcoded
// here or in any script that uses this file, since it's a real
// project-management credential. SUPABASE_PROJECT_REF defaults to this
// app's own project (enmosvippabmuqslzrox, matching src/services/
// supabase.js's own SUPABASE_URL) but can be overridden for a different
// environment.

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'enmosvippabmuqslzrox';

function requireToken() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) {
    throw new Error(
      'SUPABASE_ACCESS_TOKEN is not set. These scripts run real SQL against ' +
      'production and need a real Supabase Management API access token -- ' +
      'export it before running, never hardcode it in a committed file.'
    );
  }
  return token;
}

// Runs one or more semicolon-separated statements in a single round trip
// (matching how psql/the SQL editor batches statements) and returns the
// result of the LAST statement, mirroring this file's own established
// verification pattern of chaining a set_config(...) call ahead of the
// real query in one string.
//
// REAL, EMPIRICALLY-CONFIRMED QUIRK, not documented anywhere upstream --
// found while building the concurrency harness's RLS-proving scripts:
// when the true last statement in a batch returns ZERO rows, this
// endpoint does NOT return an empty array. It silently falls back to
// reporting the last statement THAT HAD a non-empty result, which can be
// an earlier, unrelated statement in the same batch (confirmed directly:
// `select 111 as a; select 222 as b where false; select 333 as c where
// false;` returns `[{"a":111}]`, not `[]`). Any script whose real
// assertion is "this final statement should return zero rows" (e.g. "RLS
// correctly filtered this row out") must NOT rely on an empty array from
// the raw last statement -- wrap it in `select count(*) as c from (...)
// x` instead, which always returns exactly one row regardless, and
// assert on the count.
// NEARBY_LOCAL_DB_URL (optional): run against a LOCAL database instead (the from-scratch replay container,
// scripts/replay/from-scratch-replay.sh), never production. Needs the `pg` client; NEARBY_PG_MODULE may point at a copy
// outside the app's dependencies. One connection per call, like the Management API; returns the last statement's rows.
async function runSqlLocal(query) {
  const { Client } = require(process.env.NEARBY_PG_MODULE || 'pg');
  const client = new Client({ connectionString: process.env.NEARBY_LOCAL_DB_URL });
  await client.connect();
  try {
    const res = await client.query(query);
    const results = Array.isArray(res) ? res : [res];
    const withRows = results.filter((r) => r.rows && r.rows.length);
    return withRows.length ? withRows[withRows.length - 1].rows : [];
  } finally {
    await client.end();
  }
}

async function runSql(query) {
  if (process.env.NEARBY_LOCAL_DB_URL) return runSqlLocal(query);
  return runSqlOnRef(PROJECT_REF, query);
}

// An explicit project (the staging target passes the ref from scripts/lib/stagingTarget.js; never a default).
// The Management API sometimes cannot open its connection to a small hosted database ("Connection terminated due to
// connection timeout": raised while CONNECTING, so the query never ran). Only that error is retried, with backoff; every
// retry is counted on stderr (and appended to NEARBY_SQL_RETRY_LOG when set) so a run reports how many it needed.
const CONNECT_TIMEOUT = /Connection terminated due to connection timeout/;
const CONNECT_RETRY_DELAYS_MS = [2000, 5000, 10000, 20000];

async function runSqlOnRef(ref, query) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await runSqlOnRefOnce(ref, query);
    } catch (e) {
      if (!CONNECT_TIMEOUT.test(String(e?.message || '')) || attempt >= CONNECT_RETRY_DELAYS_MS.length) throw e;
      const note = `[db] connect timeout, retry ${attempt + 1} after ${CONNECT_RETRY_DELAYS_MS[attempt]} ms`;
      process.stderr.write(`${note}\n`);
      if (process.env.NEARBY_SQL_RETRY_LOG) {
        require('fs').appendFileSync(process.env.NEARBY_SQL_RETRY_LOG, `${new Date().toISOString()} ${note}\n`);
      }
      await new Promise((r) => setTimeout(r, CONNECT_RETRY_DELAYS_MS[attempt]));
    }
  }
}

async function runSqlOnRefOnce(ref, query) {
  if (!/^[a-z0-9]{20}$/.test(String(ref || ''))) throw new Error('runSqlOnRef needs a 20-character project ref');
  if (ref !== 'enmosvippabmuqslzrox') require('../../lib/stagingLock').acquireStagingLock(); // one job at a time on staging
  const token = requireToken();
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  const body = await res.json();
  if (!res.ok || (body && body.message && !Array.isArray(body))) {
    const err = new Error(body?.message || `Query failed with status ${res.status}`);
    err.body = body;
    throw err;
  }
  return body;
}

// Runs `query` as if a specific real profile were the authenticated
// caller -- same set_config('request.jwt.claims', ...) technique used
// throughout this codebase's own live-verification history, since the
// Management API itself has no real user session to authenticate as.
async function runSqlAs(userId, query) {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  return runSql(
    `select set_config('request.jwt.claims', '${claims}', true) from (select 1) x; ${query}`
  );
}

// Same idea as runSqlAs, but for genuinely proving RLS itself holds
// (rather than an app-level `auth.uid()` check inside a SECURITY DEFINER
// function body). The Management API's own connection runs as the table
// owner (postgres), which bypasses RLS entirely regardless of what
// request.jwt.claims is set to -- confirmed empirically, and the exact
// "false-negative first pass" gotcha this file's own history already
// documented once (the Aug 16 2026 full RLS resweep). A real RLS check
// needs a genuine `SET ROLE authenticated` in the same session, not just
// the JWT claim -- also confirmed empirically (`current_user` really
// flips from `postgres` to `authenticated`).
async function runSqlAsRls(userId, query) {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  return runSql(
    `select set_config('request.jwt.claims', '${claims}', false) from (select 1) x; set role authenticated; ${query}`
  );
}

let failures = 0;

function assert(condition, message) {
  if (!condition) {
    failures += 1;
    console.error(`  ✗ FAIL: ${message}`);
  } else {
    console.log(`  ✓ ${message}`);
  }
}

function summarize(scriptName) {
  if (failures > 0) {
    console.error(`\n${scriptName}: ${failures} check(s) failed.`);
    process.exitCode = 1;
  } else {
    console.log(`\n${scriptName}: all checks passed.`);
  }
}

module.exports = { runSql, runSqlOnRef, runSqlAs, runSqlAsRls, assert, summarize, PROJECT_REF };
