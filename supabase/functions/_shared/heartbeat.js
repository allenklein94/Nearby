// What the external heartbeat counts as unhealthy (20270470). Pure, tested in Jest. Thresholds = 3 x each job's interval.
export function heartbeatProblems(h) {
  const p = [];
  const age = (v) => (v === null || v === undefined ? null : Number(v));
  const wd = age(h?.watchdog_last_ok_min);
  if (wd === null || wd > 45) p.push('watchdog_not_running');            // every 15 min
  const em = age(h?.alert_email_worker_last_ok_min);
  if (em === null || em > 10) p.push('alert_email_worker_not_running');  // every minute
  const due = age(h?.oldest_due_alert_email_min);
  if (due !== null && due > 30) p.push('alert_emails_stuck');
  if (Number(h?.alert_emails_failed_7d) > 0) p.push('alert_emails_failed');
  if (Number(h?.alert_emails_bounced_7d) > 0) p.push('alert_emails_bounced');
  if (Number(h?.incidents_nobody_told) > 0) p.push('incident_nobody_told');
  return p;
}
