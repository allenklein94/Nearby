#!/usr/bin/env node
// READ-ONLY health check for the secret API key rotation (owner, 2026-12-14). Run before, during and after each step.
//   node scripts/live-verify/secret-key-rotation-check.js --target=prod|staging --since=<ISO time>
// Reports (no key value is ever read or printed; gateway key hashes are the logs' own truncated hashes):
//   1. gateway: every request made with a SECRET key since --since, grouped by key hash, caller, path, status.
//      After the switch, any request still carrying the OLD hash = a missed dependency (do NOT revoke yet);
//      after revocation, an old-hash 401 names who still holds it (user agent + caller IP prefix).
//   2. database -> functions: pg_net responses since --since by status (a 401 here = a push or sweep the function refused;
//      pg_net is fire-and-forget, so the push outbox marks such a push 'queued' and it is LOST, not retried).
//   3. edge functions: requests per function by status (401 / 5xx counted).
//   4. push outbox by status; cron runs of the key-dependent jobs (stories cleanup, resweeps, push retry) by status.
// Exit 1 when it sees a 401/5xx from the database's function calls or a failed cron run in the window.
const { PROD_REF, STAGING_REF, tokenForRef } = require('../lib/supabaseTokens');

const API = 'https://api.supabase.com/v1';

async function logs(ref, token, sql, since, until) {
  const out = [];
  for (let s = new Date(since); s < until; s = new Date(s.getTime() + 24 * 3600e3)) {
    const e = new Date(Math.min(until.getTime(), s.getTime() + 24 * 3600e3));
    const u = new URL(`${API}/projects/${ref}/analytics/endpoints/logs`);
    u.searchParams.set('sql', sql); u.searchParams.set('iso_timestamp_start', s.toISOString()); u.searchParams.set('iso_timestamp_end', e.toISOString());
    const r = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
    const body = await r.json().catch(() => ({}));
    if (r.status !== 200 || body.error || !Array.isArray(body.result)) throw new Error(`logs API ${r.status}: ${JSON.stringify(body.error || body).slice(0, 200)}`);
    out.push(...body.result);
  }
  return out;
}

async function sql(ref, token, query) {
  const r = await fetch(`${API}/projects/${ref}/database/query/read-only`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
  const t = await r.text();
  if (!r.ok) throw new Error(`SQL ${r.status}: ${t.slice(0, 200)}`);
  return JSON.parse(t);
}

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function main() {
  const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
  const ref = { prod: PROD_REF, staging: STAGING_REF }[arg('target')];
  if (!ref) throw new Error('usage: --target=prod|staging --since=<ISO>');
  const since = new Date(arg('since'));
  if (Number.isNaN(since.getTime())) throw new Error('--since=<ISO time> required');
  if (Date.now() - since > 24 * 3600e3) throw new Error('logs are kept 24 h on this plan: --since must be within the last 24 h');
  const until = new Date();
  const token = tokenForRef(ref);
  let bad = 0;

  const gw = await logs(ref, token, `select substring(log_attributes['request.sb.apikey.apikey.hash'],1,8) h,
      substring(log_attributes['request.headers.user_agent'],1,36) ua,
      arrayStringConcat(arraySlice(splitByChar('.', log_attributes['request.headers.cf_connecting_ip']), 1, 2), '.') ip,
      log_attributes['request.method'] m,
      replaceRegexpAll(log_attributes['request.path'],'[0-9a-f-]{36}','<id>') p,
      log_attributes['response.status_code'] st, count(*) n, max(timestamp) last
    from logs where source = 'edge_logs'
      and (log_attributes['request.sb.apikey.apikey.prefix'] like 'sb_secret%' or log_attributes['request.sb.apikey.authorization.prefix'] like 'sb_secret%')
    group by h, ua, ip, m, p, st order by h, n desc limit 200`, since, until);
  console.log(`\n1. secret-key requests at the gateway since ${since.toISOString()} (hash | n | method path | status | caller | last)`);
  for (const r of gw) console.log(`   ${r.h} | ${r.n} | ${r.m} ${r.p} | ${r.st} | ${r.ua} ${r.ip} | ${String(r.last).slice(0, 19)}`);
  const hashes = [...new Set(gw.map((r) => r.h))];
  console.log(`   distinct secret-key hashes in use: ${hashes.join(', ') || 'none'}`);

  const net = await sql(ref, token, `select status_code, count(*) n, max(created)::timestamp(0) last
    from net._http_response where created >= ${lit(since.toISOString())} group by 1 order by 1`);
  console.log('\n2. database -> HTTP (pg_net) responses by status:', JSON.stringify(net));
  for (const r of net) if (r.status_code === 401 || r.status_code === 403 || r.status_code >= 500 || r.status_code === null) bad += Number(r.n);
  // Pushes the outbox marked 'queued' although send-push refused or failed them (lost, not retried): ids only, for re-queueing.
  const lost = await sql(ref, token, `select o.id, o.data->>'type' as type, o.updated_at::timestamp(0) as handed_off, r.status_code
    from public.push_outbox o join net._http_response r on r.id = o.net_request_id
    where o.updated_at >= ${lit(since.toISOString())} and o.status = 'queued' and (r.status_code is null or r.status_code >= 300)
    order by o.id`);
  console.log(`   pushes marked queued but refused/failed by send-push (LOST unless re-queued): ${lost.length ? JSON.stringify(lost) : 'none'}`);
  bad += lost.length;

  const fns = await logs(ref, token, `select log_attributes['function_id'] fid, extract(log_attributes['request.url'], '/functions/v1/([^/?]+)') fn,
      log_attributes['response.status_code'] st, count(*) n from logs where source = 'function_edge_logs' group by fid, fn, st order by fn, st`, since, until);
  console.log('\n3. edge function requests by status:');
  for (const r of fns) console.log(`   ${r.fn || r.fid} ${r.st} x${r.n}`);

  const outbox = await sql(ref, token, `select status, count(*) n from public.push_outbox where updated_at >= ${lit(since.toISOString())} group by 1 order by 1`);
  console.log('\n4. push outbox rows touched since then by status:', JSON.stringify(outbox));
  const cron = await sql(ref, token, `select j.jobname, d.status, count(*) n, max(d.start_time)::timestamp(0) last
    from cron.job_run_details d join cron.job j using (jobid)
    where d.start_time >= ${lit(since.toISOString())}
      and j.command ~ '(delete_expired_stories|resweep|retry_push_outbox)'
    group by 1, 2 order by 1, 2`);
  console.log('   key-dependent cron runs:', JSON.stringify(cron));
  for (const r of cron) if (r.status !== 'succeeded' && r.status !== 'running') bad += Number(r.n);

  console.log(bad ? `\nRESULT: ${bad} refused/failed calls or runs in the window: investigate before the next step` : '\nRESULT: no refused or failed key-dependent call in the window');
  process.exit(bad ? 1 : 0);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(2); });
