// Cloudflare Worker: outside heartbeat (owner 2026-12-18). See wrangler.toml and README.md. Rules live in logic.js.
import { targetsFrom, targetConfig, interpret, decide, alertEmail, TIMEOUT_MS } from './logic.js';

async function checkOne(cfg) {
  try {
    const res = await fetch(cfg.url, { headers: { 'x-heartbeat-token': cfg.token }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    let body = null;
    try { body = await res.json(); } catch { body = null; }
    return interpret(res.status, body, null);
  } catch (e) {
    return interpret(0, null, e?.name === 'TimeoutError' ? 'Timeout' : (e?.name ?? 'error'));
  }
}

async function sendEmail(env, mail) {
  const to = String(env.ALERT_EMAIL_TO ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!env.RESEND_API_KEY || !to.length || !env.ALERT_EMAIL_FROM) return false;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.ALERT_EMAIL_FROM, to, subject: mail.subject, text: mail.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function runOnce(env, now = Date.now()) {
  const report = [];
  for (const name of targetsFrom(env)) {
    const cfg = targetConfig(env, name);
    if (!cfg.configured) { report.push({ name, skipped: cfg.reason }); continue; }
    const result = await checkOne(cfg);
    const key = `state:${name}`;
    let prev = null;
    try { prev = JSON.parse((await env.HEARTBEAT_STATE.get(key)) ?? 'null'); } catch { prev = null; }
    const d = decide(prev, result, now);
    let sent = null;
    let toStore = d.next;
    if (d.notify) {
      sent = await sendEmail(env, alertEmail(name, d.notify, result, now));
      if (!sent && d.onSendFailure) toStore = d.onSendFailure;
    }
    await env.HEARTBEAT_STATE.put(key, JSON.stringify(toStore));
    report.push({ name, ok: result.ok, code: result.code, problems: result.problems, notify: d.notify?.phase ?? null, sent });
  }
  return report;
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runOnce(env).then((r) => console.log(JSON.stringify(r))));
  },
  async fetch() {
    return new Response('Not found', { status: 404 });
  },
};
