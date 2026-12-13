#!/usr/bin/env node
// Planned maintenance window for a monitored job (20270470; owner 2026-12-13). Inside the window a paused or stalled job does
// not alert; a FAILED run still does; when the window ends alerting resumes by itself. At most 24 h. Every window is logged.
//   node scripts/ops/job-maintenance.js status --target=staging|prod
//   node scripts/ops/job-maintenance.js start <job> <minutes> "<reason>" --target=...
//   node scripts/ops/job-maintenance.js end <job> --target=...
// Staging: SUPABASE_ACCESS_TOKEN = the staging-scoped token. Production: start/end need
// NEARBY_PROD_APPROVAL=job-maintenance:<start|end>:<job> (the owner's per-change approval).
const { runSqlOnRef } = require('../live-verify/lib/db.js');

const REFS = { staging: 'hxsioiiulubavhogzipo', prod: 'enmosvippabmuqslzrox' };
const args = process.argv.slice(2);
const target = (args.find((a) => a.startsWith('--target=')) || '').slice(9);
const [cmd, job, minutes, ...reason] = args.filter((a) => !a.startsWith('--'));
const ref = REFS[target];
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function main() {
  if (!ref || !['status', 'start', 'end'].includes(cmd)) throw new Error('usage: status | start <job> <minutes> "<reason>" | end <job> --target=staging|prod');
  if (cmd === 'status') {
    const rows = await runSqlOnRef(ref, `select jobname, maintenance_until, maintenance_reason from private.monitored_moderation_jobs
      where maintenance_until > now() order by 1`);
    console.log(rows.length ? JSON.stringify(rows) : 'no job in maintenance');
    return;
  }
  if (!/^[a-z0-9-]{1,60}$/.test(job || '')) throw new Error('a job name is required');
  if (target === 'prod' && process.env.NEARBY_PROD_APPROVAL !== `job-maintenance:${cmd}:${job}`) {
    throw new Error(`production change refused: needs NEARBY_PROD_APPROVAL=job-maintenance:${cmd}:${job} (owner approval)`);
  }
  const mins = cmd === 'end' ? 0 : Number(minutes);
  if (cmd === 'start' && !(Number.isInteger(mins) && mins > 0 && mins <= 1440)) throw new Error('minutes must be 1-1440');
  const [r] = await runSqlOnRef(ref, `select private.set_job_maintenance(${lit(job)}, ${mins}, ${cmd === 'end' ? 'null' : lit(reason.join(' '))}) as until`);
  console.log(cmd === 'end' ? `${job}: maintenance ended` : `${job}: maintenance until ${r.until}`);
}
main().catch((e) => { console.error(`FAIL ${e.message}`); process.exit(1); });
