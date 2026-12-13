#!/usr/bin/env node
// Infrastructure-alert email recipients (20270468; owner 2026-12-13). Recipients get alert EMAILS only: no admin rights, no app.
//   node scripts/ops/alert-recipients.js status  --target=staging|prod   channels: admins with a push token, enabled addresses
//                                                                         (masked), email backlog, incidents nobody was told about
//   node scripts/ops/alert-recipients.js add <email> [note] --target=...
//   node scripts/ops/alert-recipients.js disable <email> --target=...     (kept as history; enable = add again)
// Staging: SUPABASE_ACCESS_TOKEN = the staging-scoped token. Production: status is read-only; add/disable need
// NEARBY_PROD_APPROVAL=alert-recipients:<add|disable>:<email> (the owner's per-change approval), like every production change.
const { runSqlOnRef } = require('../live-verify/lib/db.js');

const REFS = { staging: 'hxsioiiulubavhogzipo', prod: 'enmosvippabmuqslzrox' };
const args = process.argv.slice(2);
const target = (args.find((a) => a.startsWith('--target=')) || '').slice(9);
const [cmd, emailArg, ...rest] = args.filter((a) => !a.startsWith('--'));
const ref = REFS[target];
const mask = (e) => e.replace(/^(.).*?(@.*)$/, '$1***$2');
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

async function main() {
  if (!ref || !['status', 'add', 'disable'].includes(cmd)) throw new Error('usage: status|add <email> [note]|disable <email> --target=staging|prod');
  if (cmd === 'status') {
    const BASE = `select
      (select count(*) from profiles p where p.is_admin and exists (select 1 from private.push_tokens t where t.user_id = p.id)) admins_with_push,
      (select coalesce(json_agg(email order by email), '[]') from private.alert_email_recipients where enabled) recipients,
      (select count(*) from private.alert_email_outbox where status in ('queued','sending')) email_backlog,
      (select count(*) from private.alert_email_outbox where status = 'failed') email_failed,
      (select count(*) from private.screening_outages where unnotified_alerts > 0) incidents_nobody_told,
      (select function_url is not null from private.alert_email_settings) delivery_on`;
    const DELIVERY = `select
      (select count(*) from profiles p where p.is_admin and exists (select 1 from private.push_tokens t where t.user_id = p.id)) admins_with_push,
      (select coalesce(json_agg(email order by email), '[]') from private.alert_email_recipients where enabled) recipients,
      (select count(*) from private.alert_email_outbox where status in ('queued','sending')) email_backlog,
      (select count(*) from private.alert_email_outbox where status = 'failed') email_failed,
      (select count(*) from private.screening_outages where unnotified_alerts > 0) incidents_nobody_told,
      (select function_url is not null from private.alert_email_settings) delivery_on,
      (select count(*) from private.alert_email_outbox where delivery_event = 'delivered') email_delivered,
      (select count(*) from private.alert_email_outbox where delivery_event in ('bounced','complained')) email_bounced,
      (select count(*) from private.alert_email_outbox where status = 'sent' and delivery_event is null) email_accepted_unconfirmed`;
    // delivery columns exist from 20270470; before it, report without them
    const [r] = await runSqlOnRef(ref, DELIVERY).catch(() => runSqlOnRef(ref, BASE));
    r.recipients = (r.recipients || []).map(mask);
    console.log(JSON.stringify(r));
    if (!(Number(r.admins_with_push) > 0 && r.recipients.length > 0 && r.delivery_on)) {
      console.log('WARN: fewer than two working channels (need an admin with push AND an enabled address with delivery on)');
    }
    return;
  }
  const email = String(emailArg || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('a valid email address is required');
  if (target === 'prod' && process.env.NEARBY_PROD_APPROVAL !== `alert-recipients:${cmd}:${email}`) {
    throw new Error(`production change refused: needs NEARBY_PROD_APPROVAL=alert-recipients:${cmd}:${email} (owner approval)`);
  }
  const sql = cmd === 'add'
    ? `insert into private.alert_email_recipients (email, note) values (${lit(email)}, ${rest.length ? lit(rest.join(' ').slice(0, 200)) : 'null'})
       on conflict (email) do update set enabled = true returning email, enabled`
    : `update private.alert_email_recipients set enabled = false where email = ${lit(email)} returning email, enabled`;
  const out = await runSqlOnRef(ref, sql);
  console.log(out.length ? `${mask(out[0].email)} enabled=${out[0].enabled}` : 'no such recipient');
}
main().catch((e) => { console.error(`FAIL ${e.message}`); process.exit(1); });
