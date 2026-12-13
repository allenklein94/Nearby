// 20270470 edge helpers: Resend (Svix) webhook signatures + what the external heartbeat counts as unhealthy; plus the wiring
// guards (send-push keeps the message id with an older-database fallback; both new functions run without a user JWT).
import fs from 'fs';
import path from 'path';
import { signWebhook, verifyWebhook, RESEND_EVENTS } from '../../supabase/functions/_shared/webhookSignature.js';
import { heartbeatProblems } from '../../supabase/functions/_shared/heartbeat.js';

const SECRET = `whsec_${Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')}`;
const NOW = 1_800_000_000;

describe('webhook signature (Resend / Svix)', () => {
  const body = '{"type":"email.bounced","data":{"email_id":"re_1"}}';
  test('a correctly signed, fresh event passes', async () => {
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW), body);
    await expect(verifyWebhook({ secret: SECRET, id: 'msg_1', timestamp: String(NOW), signatureHeader: `v1,${sig}`, body, nowSeconds: NOW }))
      .resolves.toEqual({ ok: true });
  });
  test('any one of several signatures may match (secret rotation)', async () => {
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW), body);
    await expect(verifyWebhook({ secret: SECRET, id: 'msg_1', timestamp: String(NOW), signatureHeader: `v1,AAAA v1,${sig}`, body, nowSeconds: NOW }))
      .resolves.toEqual({ ok: true });
  });
  test('a changed body, id or wrong secret is refused', async () => {
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW), body);
    const base = { secret: SECRET, id: 'msg_1', timestamp: String(NOW), signatureHeader: `v1,${sig}`, body, nowSeconds: NOW };
    await expect(verifyWebhook({ ...base, body: body.replace('bounced', 'delivered') })).resolves.toEqual({ ok: false, reason: 'bad_signature' });
    await expect(verifyWebhook({ ...base, id: 'msg_2' })).resolves.toEqual({ ok: false, reason: 'bad_signature' });
    const other = `whsec_${Buffer.from('another-secret-another-secret!!!').toString('base64')}`;
    await expect(verifyWebhook({ ...base, secret: other })).resolves.toEqual({ ok: false, reason: 'bad_signature' });
  });
  test('stale or future timestamps (replay) and missing pieces are refused', async () => {
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW - 301), body);
    await expect(verifyWebhook({ secret: SECRET, id: 'msg_1', timestamp: String(NOW - 301), signatureHeader: `v1,${sig}`, body, nowSeconds: NOW }))
      .resolves.toEqual({ ok: false, reason: 'stale' });
    await expect(verifyWebhook({ secret: SECRET, id: 'msg_1', timestamp: String(NOW), signatureHeader: null, body, nowSeconds: NOW }))
      .resolves.toEqual({ ok: false, reason: 'missing_headers' });
    await expect(verifyWebhook({ secret: '', id: 'msg_1', timestamp: String(NOW), signatureHeader: 'v1,x', body, nowSeconds: NOW }))
      .resolves.toEqual({ ok: false, reason: 'not_configured' });
  });
  test('only delivery outcomes are recorded (opens/clicks ignored)', () => {
    expect(RESEND_EVENTS).toEqual({ 'email.delivered': 'delivered', 'email.delivery_delayed': 'delivery_delayed',
      'email.bounced': 'bounced', 'email.complained': 'complained' });
  });
});

describe('external heartbeat', () => {
  const healthy = { watchdog_last_ok_min: 3, alert_email_worker_last_ok_min: 0, oldest_due_alert_email_min: null,
    alert_emails_failed_7d: 0, alert_emails_bounced_7d: 0, open_incidents: 1, incidents_nobody_told: 0 };
  test('healthy = no problems (an open incident alone is not a heartbeat failure)', () => {
    expect(heartbeatProblems(healthy)).toEqual([]);
  });
  test('each stop or loss is named', () => {
    expect(heartbeatProblems({ ...healthy, watchdog_last_ok_min: 46 })).toEqual(['watchdog_not_running']);
    expect(heartbeatProblems({ ...healthy, watchdog_last_ok_min: null })).toEqual(['watchdog_not_running']);
    expect(heartbeatProblems({ ...healthy, alert_email_worker_last_ok_min: 11 })).toEqual(['alert_email_worker_not_running']);
    expect(heartbeatProblems({ ...healthy, oldest_due_alert_email_min: 31 })).toEqual(['alert_emails_stuck']);
    expect(heartbeatProblems({ ...healthy, alert_emails_failed_7d: 1, alert_emails_bounced_7d: 2, incidents_nobody_told: 1 }))
      .toEqual(['alert_emails_failed', 'alert_emails_bounced', 'incident_nobody_told']);
  });
});

describe('wiring', () => {
  const root = path.join(__dirname, '../../');
  test('send-push keeps the Resend id and falls back on an older database (never leaves a row sending)', () => {
    const src = fs.readFileSync(path.join(root, 'supabase/functions/send-push/index.ts'), 'utf8');
    expect(src).toMatch(/provider_id_param: r\.id \?\? null/);
    expect(src).toMatch(/if \(noteError\) await admin\.rpc\('note_alert_email', note\)/);
  });
  test('resend-webhook and ops-heartbeat run without a user JWT on staging deploys, and each checks its own secret', () => {
    const deploy = fs.readFileSync(path.join(root, 'scripts/staging/functions-deploy.sh'), 'utf8');
    expect(deploy).toMatch(/ resend-webhook ops-heartbeat "/);
    expect(fs.readFileSync(path.join(root, 'supabase/functions/resend-webhook/index.ts'), 'utf8')).toMatch(/RESEND_WEBHOOK_SECRET/);
    expect(fs.readFileSync(path.join(root, 'supabase/functions/ops-heartbeat/index.ts'), 'utf8')).toMatch(/HEARTBEAT_TOKEN/);
  });
  test('the outside heartbeat workflow skips unconfigured targets and fails on anything but 200', () => {
    const wf = fs.readFileSync(path.join(root, '.github/workflows/ops-heartbeat.yml'), 'utf8');
    expect(wf).toMatch(/not configured: skipped/);
    expect(wf).toMatch(/if \[ "\$code" != "200" \]; then .*exit 1; fi/);
    expect(wf).toMatch(/permissions: \{\}/);
  });
});
