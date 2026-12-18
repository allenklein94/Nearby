// Outside heartbeat Worker (owner 2026-12-18): rules + one full run with fake fetch and KV. No network, no real secrets.
import { targetsFrom, targetConfig, interpret, decide, alertEmail, REMIND_EVERY_MS } from './src/logic.js';
import worker, { runOnce } from './src/index.js';

const T0 = Date.UTC(2026, 11, 18, 6, 0);
const MIN = 60_000;

function kv() {
  const m = new Map();
  return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, m };
}

function env(extra = {}) {
  return { TARGETS: 'PROD', HEARTBEAT_URL_PROD: 'https://example.supabase.co/functions/v1/ops-heartbeat',
    HEARTBEAT_TOKEN_PROD: 'tok-0123456789abcdef0123456789abcdef', RESEND_API_KEY: 're_test_key', ALERT_EMAIL_TO: 'a@example.com, b@example.com',
    ALERT_EMAIL_FROM: 'Nearby alerts <alerts@mail.thisisnearby.com>', HEARTBEAT_STATE: kv(), ...extra };
}

// fake network: heartbeat answers from `answers` (status/body or 'throw'/'timeout'); Resend answers `emailOk`
function net({ answers, emailOk = true }) {
  const calls = { heartbeat: [], emails: [] };
  global.fetch = jest.fn(async (url, init) => {
    if (url === 'https://api.resend.com/emails') {
      calls.emails.push(JSON.parse(init.body));
      return { ok: emailOk, status: emailOk ? 200 : 500, json: async () => ({}) };
    }
    calls.heartbeat.push({ url, headers: init.headers });
    const a = answers.shift();
    if (a === 'throw') throw new TypeError('network');
    if (a === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e; }
    return { ok: a.status === 200, status: a.status, json: async () => a.body };
  });
  return calls;
}

const OK = { status: 200, body: { ok: true, problems: [] } };
const BAD = { status: 503, body: { ok: false, problems: ['watchdog_not_running'] } };

describe('configuration', () => {
  test('targets are parsed; junk names dropped', () => {
    expect(targetsFrom({ TARGETS: 'staging, PROD,,bad name' })).toEqual(['STAGING', 'PROD']);
  });
  test('only a target with both secrets and an https address is called', () => {
    expect(targetConfig({}, 'PROD')).toEqual({ name: 'PROD', configured: false, reason: 'not_configured' });
    expect(targetConfig({ HEARTBEAT_URL_PROD: 'https://x' }, 'PROD').reason).toBe('half_configured');
    expect(targetConfig({ HEARTBEAT_URL_PROD: 'http://x', HEARTBEAT_TOKEN_PROD: 't' }, 'PROD').reason).toBe('url_not_https');
    expect(targetConfig({ HEARTBEAT_URL_PROD: 'https://x', HEARTBEAT_TOKEN_PROD: 't' }, 'PROD').configured).toBe(true);
  });
});

describe('what an answer means', () => {
  test('only 200 + ok:true is healthy', () => {
    expect(interpret(200, { ok: true }, null).ok).toBe(true);
    expect(interpret(200, { ok: false }, null).ok).toBe(false);
    expect(interpret(200, null, null).ok).toBe(false);
  });
  test('named failures', () => {
    expect(interpret(401, {}, null).problems).toEqual(['heartbeat_token_refused']);
    expect(interpret(503, { error: 'not_configured' }, null).problems).toEqual(['heartbeat_token_not_set_on_project']);
    expect(interpret(503, { problems: ['database_unreachable', 'x y <script>'] }, null).problems).toEqual(['database_unreachable']);
    expect(interpret(500, {}, null).problems).toEqual(['http_500']);
    expect(interpret(0, null, 'Timeout').problems).toEqual(['timeout']);
    expect(interpret(0, null, 'TypeError').problems).toEqual(['unreachable']);
  });
});

describe('alert rules', () => {
  const bad = { ok: false, code: 503, problems: ['watchdog_not_running'] };
  const good = { ok: true, code: 200, problems: [] };
  test('one bad answer never alerts; the second opens', () => {
    const a = decide(null, bad, T0);
    expect(a.notify).toBeNull();
    const b = decide(a.next, bad, T0 + 5 * MIN);
    expect(b.notify).toEqual({ phase: 'open', since: T0 + 5 * MIN });
  });
  test('while open: silent, then one reminder a day', () => {
    const open = decide(decide(null, bad, T0).next, bad, T0 + 5 * MIN).next;
    expect(decide(open, bad, T0 + 10 * MIN).notify).toBeNull();
    expect(decide(open, bad, T0 + 5 * MIN + REMIND_EVERY_MS).notify.phase).toBe('reminder');
  });
  test('recovery once; a healthy blip before opening sends nothing', () => {
    const open = decide(decide(null, bad, T0).next, bad, T0 + 5 * MIN).next;
    const r = decide(open, good, T0 + 10 * MIN);
    expect(r.notify.phase).toBe('recovered');
    expect(decide(r.next, good, T0 + 15 * MIN).notify).toBeNull();
    expect(decide(decide(null, bad, T0).next, good, T0 + 5 * MIN).notify).toBeNull();
  });
  test('emails never contain the address or the token', () => {
    const m = alertEmail('PROD', { phase: 'open', since: T0 }, bad, T0);
    expect(m.subject).toBe('[Nearby alert] Production heartbeat is failing');
    expect(m.text).toMatch(/job watchdog has not run/);
    expect(m.text).not.toMatch(/supabase\.co|tok-/);
  });
});

describe('full runs (fake network + KV)', () => {
  test('outage -> one alert -> silence -> recovery, token sent only as a header', async () => {
    const e = env();
    const calls = net({ answers: [OK, BAD, BAD, BAD, OK, OK] });
    for (let i = 0; i < 6; i += 1) await runOnce(e, T0 + i * 5 * MIN);
    expect(calls.heartbeat).toHaveLength(6);
    expect(calls.heartbeat[0].headers['x-heartbeat-token']).toBe('tok-0123456789abcdef0123456789abcdef');
    expect(calls.heartbeat[0].url).not.toMatch(/tok-/);
    expect(calls.emails.map((m) => m.subject)).toEqual(['[Nearby alert] Production heartbeat is failing',
      '[Nearby alert] Production heartbeat is healthy again']);
    expect(calls.emails[0].to).toEqual(['a@example.com', 'b@example.com']);
    expect(JSON.stringify(calls.emails)).not.toMatch(/tok-|re_test_key/);
  });
  test('network errors and timeouts count as failures', async () => {
    const e = env();
    const calls = net({ answers: ['throw', 'timeout'] });
    await runOnce(e, T0); const r = await runOnce(e, T0 + 5 * MIN);
    expect(r[0].problems).toEqual(['timeout']);
    expect(calls.emails).toHaveLength(1);
  });
  test('a failed alert email is attempted again next run (open and recovery)', async () => {
    const e = env();
    let calls = net({ answers: [BAD, BAD, BAD], emailOk: false });
    for (let i = 0; i < 3; i += 1) await runOnce(e, T0 + i * 5 * MIN);
    expect(calls.emails).toHaveLength(2);                       // runs 2 and 3 both tried to open
    calls = net({ answers: [BAD], emailOk: true });
    await runOnce(e, T0 + 15 * MIN);                            // opens now
    expect(calls.emails.map((m) => m.subject)).toEqual(['[Nearby alert] Production heartbeat is failing']);
    const c2 = net({ answers: [OK], emailOk: false });
    await runOnce(e, T0 + 20 * MIN);                            // recovery email fails -> stays open
    const c3 = net({ answers: [OK], emailOk: true });
    await runOnce(e, T0 + 25 * MIN);                            // recovery retried and sent
    expect(c2.emails.map((m) => m.subject)).toEqual(['[Nearby alert] Production heartbeat is healthy again']);
    expect(c3.emails.map((m) => m.subject)).toEqual(['[Nearby alert] Production heartbeat is healthy again']);
  });
  test('an unconfigured target is skipped, never called', async () => {
    const calls = net({ answers: [] });
    const r = await runOnce({ TARGETS: 'STAGING', HEARTBEAT_STATE: kv() }, T0);
    expect(r).toEqual([{ name: 'STAGING', skipped: 'not_configured' }]);
    expect(calls.heartbeat).toHaveLength(0);
  });
  test('the Worker has no HTTP entry and runs on its cron', async () => {
    expect((await worker.fetch()).status).toBe(404);
    const e = env(); net({ answers: [OK] });
    let p; await worker.scheduled({}, e, { waitUntil: (x) => { p = x; } }); await p;
    expect(JSON.parse(await e.HEARTBEAT_STATE.get('state:PROD')).fails).toBe(0);
  });
  test('wrangler.toml: 5-minute cron, no workers.dev address, no secrets in the file', () => {
    const t = require('fs').readFileSync(require('path').join(__dirname, 'wrangler.toml'), 'utf8');
    expect(t).toMatch(/crons = \["\*\/5 \* \* \* \*"\]/);
    expect(t).toMatch(/workers_dev = false/);
    expect(t).not.toMatch(/^\s*routes?\s*=|^\s*\[\[routes\]\]|HEARTBEAT_TOKEN_[A-Z]+ *=|RESEND_API_KEY *=/m);
  });
});
