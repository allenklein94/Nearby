#!/usr/bin/env node
// Read-only Supabase log reader (supported endpoint since logs.all was removed, HTTP 410):
//   GET /v1/projects/{ref}/analytics/endpoints/logs  ?sql=<ClickHouse SQL on table `logs`>&iso_timestamp_start&iso_timestamp_end
// Sources are rows of ONE table, filtered by `source` (function_edge_logs = edge function requests, function_logs = their console
// output, edge_logs, postgres_logs, auth_logs, storage_logs, ...); fields live in the `log_attributes` map (strings).
// Limits: max 24 h per query (longer windows are split here), retention 1 day on the Free plan.
// NEVER reports "no rows" for a failure: a non-200 answer, an `error` in the body, a missing `result` array, or a window
// older than retention each exit non-zero with the reason.
// usage:
//   node scripts/live-verify/supabase-logs.js function --name=moderate-photo --since=2026-11-29T01:19:00Z [--until=...]
//   node scripts/live-verify/supabase-logs.js sql "<sql>" --since=... [--until=...]
// The Management token comes from .claude/mcp.json and is never printed.
const path = require('path');

const REF = process.env.NEARBY_PROJECT_REF || 'enmosvippabmuqslzrox';
const RETENTION_H = Number(process.env.NEARBY_LOG_RETENTION_HOURS || 24);

function token() {
  const s = JSON.stringify(require(path.join(__dirname, '..', '..', '.claude/mcp.json')));
  const m = s.match(/sbp_[A-Za-z0-9]+/);
  if (!m) throw new Error('no Management token in .claude/mcp.json');
  return m[0];
}

async function queryWindow(sql, start, end) {
  const u = new URL(`https://api.supabase.com/v1/projects/${REF}/analytics/endpoints/logs`);
  u.searchParams.set('sql', sql);
  u.searchParams.set('iso_timestamp_start', start.toISOString());
  u.searchParams.set('iso_timestamp_end', end.toISOString());
  const r = await fetch(u, { headers: { Authorization: `Bearer ${token()}` } });
  const text = await r.text();
  if (r.status !== 200) throw new Error(`logs API HTTP ${r.status}: ${text.slice(0, 300)}`);
  let body;
  try { body = JSON.parse(text); } catch { throw new Error(`logs API returned non-JSON: ${text.slice(0, 200)}`); }
  if (body.error) throw new Error(`logs API error: ${JSON.stringify(body.error).slice(0, 300)}`);
  if (!Array.isArray(body.result)) throw new Error(`logs API answer has no result array: ${text.slice(0, 200)}`);
  return body.result;
}

async function query(sql, since, until) {
  const now = new Date();
  if (now - since > RETENTION_H * 3600e3) {
    throw new Error(`window starts ${((now - since) / 3600e3).toFixed(1)} h ago; logs are kept ${RETENTION_H} h: older events are gone, not absent`);
  }
  const rows = [];
  for (let s = new Date(since); s < until; s = new Date(s.getTime() + 24 * 3600e3)) {
    const e = new Date(Math.min(until.getTime(), s.getTime() + 24 * 3600e3));
    rows.push(...(await queryWindow(sql, s, e)));
  }
  return rows;
}

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const flags = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split(/=(.*)/s).slice(0, 2)));
  const positional = rest.filter((a) => !a.startsWith('--'));
  if (!flags.since) throw new Error('--since=<ISO time> is required (no default window: an empty default would read as "nothing")');
  const since = new Date(flags.since);
  const until = flags.until ? new Date(flags.until) : new Date();
  if (Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || since >= until) throw new Error('bad --since/--until');

  if (mode === 'sql') {
    const rows = await query(positional[0], since, until);
    console.log(JSON.stringify(rows, null, 1));
    return;
  }
  if (mode !== 'function' || !flags.name) throw new Error('usage: function --name=<slug> --since=... | sql "<sql>" --since=...');
  const p = `/functions/v1/${flags.name}`;
  const reqs = await query(`select timestamp, log_attributes['response.status_code'] status, log_attributes['version'] version,
      log_attributes['execution_time_ms'] ms, log_attributes['function_id'] fid from logs
      where source = 'function_edge_logs' and log_attributes['request.pathname'] = ${lit(p)} order by timestamp`, since, until);
  const ids = [...new Set(reqs.map((r) => r.fid).filter(Boolean))];
  let out = [];
  if (ids.length) {
    out = await query(`select timestamp, log_attributes['level'] level, log_attributes['event_type'] event, event_message from logs
        where source = 'function_logs' and log_attributes['function_id'] in (${ids.map(lit).join(',')}) order by timestamp`, since, until);
  }
  const byStatus = {};
  for (const r of reqs) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
  const errors = out.filter((r) => r.level === 'error' || /error|uncaught|exception|failed/i.test(r.event_message || ''));
  const server = reqs.filter((r) => Number(r.status) >= 500);
  console.log(`function ${flags.name}, ${since.toISOString()} .. ${until.toISOString()}`);
  console.log(`requests: ${reqs.length}  by status: ${JSON.stringify(byStatus)}  versions: ${[...new Set(reqs.map((r) => r.version))].join(',') || '-'}`);
  console.log(`console lines: ${out.length}  boots: ${out.filter((r) => r.event === 'Boot').length}  error lines: ${errors.length}  5xx: ${server.length}`);
  for (const e of errors) console.log(`  ERROR ${e.timestamp} ${String(e.event_message).slice(0, 300)}`);
  if (reqs.length === 0 && ids.length === 0) {
    console.log('note: no request rows in this window. That is a real empty answer from the API (not an error), but only proves nothing was logged.');
  }
  process.exitCode = errors.length || server.length ? 1 : 0;
}

main().catch((e) => { console.error('FAILED:', e.message); process.exitCode = 2; });
