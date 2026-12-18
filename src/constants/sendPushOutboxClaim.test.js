import fs from 'fs';
import path from 'path';

// PUSH-1 (20270473): runs the REAL send-push handler (imports stubbed, like sendPushDeadToken.test.js). A hand-off carrying an
// outbox id is claimed before Expo is called; a repeat hand-off is refused (no duplicate push); a failed claim sends nothing;
// every outcome is noted for the database's settle sweep. A push without an outbox id behaves exactly as before.
const SRC = fs.readFileSync(path.join(__dirname, '../../supabase/functions/send-push/index.ts'), 'utf8')
  .split('\n').filter((l) => !l.startsWith('import ')).join('\n');
const KEY = 'service-key';

function load({ token = 'ExponentPushToken[a]', tokenThrows = false, claim = true, claimError = null, ticket = { status: 'ok', id: 't-1' }, expoStatus = 200, expoThrows = false } = {}) {
  const fetches = [];
  const rpcs = [];
  let handler;
  const chain = () => { const c = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: null }) }; return c; };
  const rpc = async (name, args) => {
    rpcs.push({ name, args });
    if (name === 'push_token_for_delivery') { if (tokenThrows) throw new Error('db down'); return { data: token, error: null }; }
    if (name === '_claim_push_send') return { data: claimError ? null : claim, error: claimError };
    return { data: null, error: null };
  };
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: KEY };
  class Res { constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; } json() { return JSON.parse(this.body); } }
  const fetchStub = async (url, opts) => {
    fetches.push({ url, body: JSON.parse(opts.body) });
    if (expoThrows) throw new Error('network down');
    return { ok: expoStatus < 400, status: expoStatus, json: async () => ({ data: ticket }) };
  };
  // eslint-disable-next-line no-new-func
  new Function('serve', 'createClient', 'sendEmail', 'Deno', 'Response', 'fetch', 'secretKey', SRC)(
    (h) => { handler = h; }, () => ({ from: chain, rpc }), async () => ({ sent: false }),
    { env: { get: (k) => env[k] } }, Res, fetchStub, () => KEY);
  const push = async (extra = {}) => {
    const res = await handler({ headers: { get: () => `Bearer ${KEY}` }, json: async () => ({ recipient_id: 'u-1', title: 'Hi', body: 'b', data: { type: 'message' }, ...extra }) });
    return { status: res.status, json: res.json() };
  };
  const notes = () => rpcs.filter((r) => r.name === '_note_push_send').map((r) => r.args);
  const expoCalls = () => fetches.filter((f) => f.url.includes('exp.host')).length;
  return { push, rpcs, notes, expoCalls };
}

describe('PUSH-1: outbox hand-offs are claimed before Expo and their outcome is noted', () => {
  it('first hand-off: claims, sends, notes expo_ok', async () => {
    const t = load();
    const { status } = await t.push({ outbox_id: 42 });
    expect(status).toBe(200);
    expect(t.rpcs[0]).toEqual({ name: '_claim_push_send', args: { outbox_id_param: 42 } });
    expect(t.expoCalls()).toBe(1);
    expect(t.notes()).toEqual([{ outbox_id_param: 42, outcome_param: 'expo_ok' }]);
  });
  it('a repeat hand-off of the same id never reaches Expo', async () => {
    const t = load({ claim: false });
    const { status, json } = await t.push({ outbox_id: 42 });
    expect(status).toBe(200);
    expect(json).toEqual({ ok: true, duplicate: true });
    expect(t.expoCalls()).toBe(0);
    expect(t.notes()).toEqual([]);
  });
  it('a claim that cannot be recorded sends nothing (503, the database retries)', async () => {
    const t = load({ claimError: { code: '57014' } });
    const { status } = await t.push({ outbox_id: 42 });
    expect(status).toBe(503);
    expect(t.expoCalls()).toBe(0);
  });
  it('Expo refusing inside a 200 is noted with its code, not as success', async () => {
    const t = load({ ticket: { status: 'error', details: { error: 'MessageRateExceeded' } } });
    await t.push({ outbox_id: 7 });
    expect(t.notes()).toEqual([{ outbox_id_param: 7, outcome_param: 'expo_error:MessageRateExceeded' }]);
  });
  it('a dead device is noted as device_not_registered (handled by 0421)', async () => {
    const t = load({ ticket: { status: 'error', details: { error: 'DeviceNotRegistered' } } });
    await t.push({ outbox_id: 7 });
    expect(t.notes()).toEqual([{ outbox_id_param: 7, outcome_param: 'device_not_registered' }]);
  });
  it('Expo answering non-2xx: noted + 502', async () => {
    const t = load({ expoStatus: 429 });
    const { status } = await t.push({ outbox_id: 7 });
    expect(status).toBe(502);
    expect(t.notes()).toEqual([{ outbox_id_param: 7, outcome_param: 'expo_http_429' }]);
  });
  it('Expo unreachable: noted (never retried by the database) + 500', async () => {
    const t = load({ expoThrows: true });
    const { status } = await t.push({ outbox_id: 7 });
    expect(status).toBe(500);
    expect(t.notes()).toEqual([{ outbox_id_param: 7, outcome_param: 'expo_unreachable' }]);
  });
  it('no push token: noted no_token, Expo not called', async () => {
    const t = load({ token: null });
    await t.push({ outbox_id: 7 });
    expect(t.expoCalls()).toBe(0);
    expect(t.notes()).toEqual([{ outbox_id_param: 7, outcome_param: 'no_token' }]);
  });
  it('no outbox id (older database, other callers): no claim, no note, sends as before', async () => {
    const t = load();
    await t.push();
    expect(t.rpcs.some((r) => r.name === '_claim_push_send' || r.name === '_note_push_send')).toBe(false);
    expect(t.expoCalls()).toBe(1);
  });
  it('a non-integer outbox id is ignored, never claimed', async () => {
    const t = load();
    await t.push({ outbox_id: '42; drop' });
    expect(t.rpcs.some((r) => r.name === '_claim_push_send')).toBe(false);
  });
  it('an error after the claim but before Expo: noted pre_send_error (the database retries it), Expo not called', async () => {
    const t = load({ tokenThrows: true });
    const { status } = await t.push({ outbox_id: 9 });
    expect(status).toBe(500);
    expect(t.expoCalls()).toBe(0);
    expect(t.notes()).toEqual([{ outbox_id_param: 9, outcome_param: 'pre_send_error' }]);
  });
  it('an error before any claim notes nothing', async () => {
    const t = load({ tokenThrows: true });
    await t.push();
    expect(t.notes()).toEqual([]);
  });
});
