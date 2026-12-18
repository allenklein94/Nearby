// Pure rules for the outside heartbeat Worker (owner 2026-12-18). No I/O: tested in Jest (workers/ops-heartbeat/logic.test.js).

export const FAILS_TO_OPEN = 2;                   // one bad answer (a deploy, a blip) never alerts
export const REMIND_EVERY_MS = 24 * 60 * 60 * 1000;
export const TIMEOUT_MS = 30_000;

export function targetsFrom(env) {
  return String(env?.TARGETS ?? '').split(',').map((t) => t.trim().toUpperCase()).filter((t) => /^[A-Z0-9_]+$/.test(t));
}

// Only configured targets are checked; a half-configured one is reported, never called.
export function targetConfig(env, name) {
  const url = env?.[`HEARTBEAT_URL_${name}`];
  const token = env?.[`HEARTBEAT_TOKEN_${name}`];
  if (!url && !token) return { name, configured: false, reason: 'not_configured' };
  if (!url || !token) return { name, configured: false, reason: 'half_configured' };
  if (!/^https:\/\//.test(url)) return { name, configured: false, reason: 'url_not_https' };
  return { name, configured: true, url, token };
}

// What one call means. Any non-200, a timeout or a network error is a failure; the body is read only for its problem names.
export function interpret(status, body, error) {
  if (error) return { ok: false, code: 0, problems: [String(error).includes('Timeout') || String(error).includes('abort') ? 'timeout' : 'unreachable'] };
  const problems = Array.isArray(body?.problems) ? body.problems.filter((p) => typeof p === 'string' && /^[a-z_]{1,60}$/.test(p)) : [];
  if (status === 200 && body?.ok === true) return { ok: true, code: 200, problems: [] };
  if (status === 401 || status === 403) return { ok: false, code: status, problems: ['heartbeat_token_refused'] };
  if (status === 503 && body?.error === 'not_configured') return { ok: false, code: status, problems: ['heartbeat_token_not_set_on_project'] };
  return { ok: false, code: status, problems: problems.length ? problems : ['http_' + status] };
}

export const EMPTY = Object.freeze({ fails: 0, openSince: null, lastAlertAt: null, lastProblems: [] });

// next state + which email to send (null = none). The caller persists `next` only when the email (if any) went out; on a failed
// send it persists `onSendFailure` instead, so the same email is attempted again on the next run.
export function decide(prev, result, now) {
  const p = { ...EMPTY, ...(prev ?? {}) };
  if (result.ok) {
    const next = { ...EMPTY };
    if (p.openSince) return { next, notify: { phase: 'recovered', since: p.openSince }, onSendFailure: { ...p, fails: 0 } };
    return { next, notify: null, onSendFailure: next };
  }
  const fails = p.fails + 1;
  if (!p.openSince) {
    if (fails < FAILS_TO_OPEN) return { next: { ...p, fails, lastProblems: result.problems }, notify: null, onSendFailure: null };
    const next = { fails, openSince: now, lastAlertAt: now, lastProblems: result.problems };
    return { next, notify: { phase: 'open', since: now }, onSendFailure: { ...p, fails, lastProblems: result.problems } };
  }
  if (now - p.lastAlertAt >= REMIND_EVERY_MS) {
    const next = { ...p, fails, lastAlertAt: now, lastProblems: result.problems };
    return { next, notify: { phase: 'reminder', since: p.openSince }, onSendFailure: { ...p, fails, lastProblems: result.problems } };
  }
  return { next: { ...p, fails, lastProblems: result.problems }, notify: null, onSendFailure: null };
}

const WHAT = {
  timeout: 'The heartbeat did not answer within 30 seconds.',
  unreachable: 'The heartbeat could not be reached.',
  heartbeat_token_refused: 'The heartbeat refused the Worker\'s token (HEARTBEAT_TOKEN changed on one side only?).',
  heartbeat_token_not_set_on_project: 'HEARTBEAT_TOKEN is not set on the project.',
  database_unreachable: 'The database did not answer the heartbeat within 10 seconds.',
  watchdog_not_running: 'The job watchdog has not run for over 45 minutes.',
  alert_email_worker_not_running: 'The alert email worker has not run for over 10 minutes.',
  alert_emails_stuck: 'Alert emails have been waiting for over 30 minutes.',
  alert_emails_failed: 'An alert email failed in the last 7 days.',
  alert_emails_bounced: 'An alert email bounced in the last 7 days.',
  incident_nobody_told: 'An open incident has alerts nobody received.',
};

// Email text: target name, phase, problem names and times only. Never the URL or token.
export function alertEmail(name, notify, result, now) {
  const when = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const label = name === 'PROD' ? 'Production' : name.charAt(0) + name.slice(1).toLowerCase();
  if (notify.phase === 'recovered') {
    return { subject: `[Nearby alert] ${label} heartbeat is healthy again`,
      text: `The outside heartbeat check of ${label} is answering normally again (failing since ${when(notify.since)}, healthy at ${when(now)}).` };
  }
  const lines = (result?.problems ?? []).map((p) => `- ${WHAT[p] ?? p}`);
  const head = notify.phase === 'reminder' ? 'is still failing' : 'is failing';
  return { subject: `[Nearby alert] ${label} heartbeat ${head}`,
    text: [`The outside heartbeat check of ${label} ${head} (since ${when(notify.since)}; last answer HTTP ${result?.code ?? 0} at ${when(now)}).`,
      '', ...lines, '',
      'Check the Supabase dashboard (database status, cron jobs). This email comes from the Cloudflare Worker nearby-ops-heartbeat,',
      'so it arrives even when the database cannot send alerts itself.'].join('\n') };
}
