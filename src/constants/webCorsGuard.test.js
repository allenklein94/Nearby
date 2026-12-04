// Browser access (CORS) for edge functions (owner, 2026-12-04, staging finding F1: only 2 of 36 functions answered a
// browser's preflight, so the business website couldn't send offers, post availability, save screened text, host
// gatherings or use the AI assistant). One rule, supabase/functions/_shared/webCors.js, used through serveWeb.ts by exactly
// the functions the website (App.web.js + docs/*.html) can call; every other function stays without browser access.
import fs from 'fs';
import path from 'path';
import {
  ALLOWED_REQUEST_HEADERS, BUILT_IN_WEB_ORIGINS, allowedWebOrigins, normalizeOrigin, withWebCors,
} from '../../supabase/functions/_shared/webCors.js';
import { ACTING_BUSINESS_HEADER } from '../services/actingBusiness';

const { websiteFunctions } = require('../../scripts/web-check/websiteFunctionReach');

const ROOT = path.join(__dirname, '..', '..');
const FN = path.join(ROOT, 'supabase/functions');
const SITE = 'https://allenklein94.github.io';
const DOMAIN = 'https://thisisnearby.com';
const EVIL = 'https://evil.example';

function req(method, { origin, auth, headers = {} } = {}) {
  const h = new Headers(headers);
  if (origin) h.set('Origin', origin);
  if (auth) h.set('Authorization', `Bearer ${auth}`);
  return new Request('https://x.supabase.co/functions/v1/f', { method, headers: h, body: method === 'POST' ? '{}' : undefined });
}

// A stand-in for a function: refuses a missing token (like every signed-in function), sets its own wildcard header to
// prove the wrapper replaces it, and records each call.
function fakeFunction() {
  const calls = [];
  const handler = async (r) => {
    calls.push(r.method);
    if (!r.headers.get('Authorization')) {
      return new Response(JSON.stringify({ error: 'Missing auth' }), { status: 401, headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' } });
  };
  return { calls, handler };
}

describe('webCors: preflight', () => {
  test('an allowed website origin gets 204 with its exact origin, methods, headers; never credentials or *', async () => {
    const { calls, handler } = fakeFunction();
    for (const origin of BUILT_IN_WEB_ORIGINS) {
      const res = await withWebCors(handler)(req('OPTIONS', { origin }));
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(res.headers.get('Vary')).toBe('Origin');
      expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST');
      expect(res.headers.get('Access-Control-Allow-Headers')).toContain('authorization');
      expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    }
    expect(calls).toEqual([]); // the function itself never runs for a preflight
  });

  test('a foreign origin, a look-alike, "null" and a missing origin get 403 and no Access-Control-* header', async () => {
    const { calls, handler } = fakeFunction();
    for (const origin of [EVIL, 'https://thisisnearby.com.evil.example', 'http://thisisnearby.com', 'https://THISISNEARBY.com', 'null', 'http://localhost:8081', undefined]) {
      const res = await withWebCors(handler)(req('OPTIONS', { origin }));
      expect(res.status).toBe(403);
      expect([...res.headers.keys()].filter((k) => k.startsWith('access-control-'))).toEqual([]);
    }
    expect(calls).toEqual([]);
  });
});

describe('webCors: real requests', () => {
  test('allowed origin, signed in: the function runs; its own * is replaced by the exact origin', async () => {
    const { calls, handler } = fakeFunction();
    const res = await withWebCors(handler)(req('POST', { origin: DOMAIN, auth: 'token' }));
    expect(calls).toEqual(['POST']);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(DOMAIN);
    expect(res.headers.get('Content-Type')).toBe('application/json');
  });

  test('allowed origin, signed out: the function\'s own 401 stands (sign-in check unchanged) and the page can read it', async () => {
    const { calls, handler } = fakeFunction();
    const res = await withWebCors(handler)(req('POST', { origin: SITE }));
    expect(calls).toEqual(['POST']);
    expect(res.status).toBe(401);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
  });

  test('a foreign origin is refused before the function runs, signed in or not (no simple-request bypass)', async () => {
    const { calls, handler } = fakeFunction();
    for (const auth of [undefined, 'token']) {
      const res = await withWebCors(handler)(req('POST', { origin: EVIL, auth, headers: { 'Content-Type': 'text/plain' } }));
      expect(res.status).toBe(403);
      expect((await res.json()).hint).toBe('origin_not_allowed');
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  test('native apps and server calls (no Origin) are unchanged: function runs, same status and body, no CORS header added', async () => {
    const { calls, handler } = fakeFunction();
    const signedIn = await withWebCors(handler)(req('POST', { auth: 'token' }));
    const signedOut = await withWebCors(handler)(req('POST'));
    expect(calls).toEqual(['POST', 'POST']);
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toEqual({ ok: true });
    expect(signedOut.status).toBe(401);
    for (const r of [signedIn, signedOut]) expect(r.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  test('a function that throws answers 500, readable by an allowed page', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await withWebCors(async () => { throw new Error('boom'); })(req('POST', { origin: SITE, auth: 't' }));
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
  });

  test('the 426 update-required answer reaches an allowed page too', async () => {
    const res = await withWebCors(async () => new Response('{}', { status: 426 }))(req('POST', { origin: SITE, auth: 't' }));
    expect(res.status).toBe(426);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
  });
});

describe('webCors: extra origins (staging only)', () => {
  test('localhost http and exact https origins are accepted; anything wider is ignored', () => {
    const set = allowedWebOrigins('http://127.0.0.1:8787, http://localhost:8081 ,https://staging.example, *, http://evil.example, https://a.example/path, https://u:p@b.example, null, https://c.example/');
    expect([...set].sort()).toEqual([...BUILT_IN_WEB_ORIGINS, 'http://127.0.0.1:8787', 'http://localhost:8081', 'https://staging.example'].sort());
  });

  test('an extra origin is allowed only where it is configured', async () => {
    const { handler } = fakeFunction();
    expect((await withWebCors(handler, { extraOrigins: 'http://127.0.0.1:8787' })(req('OPTIONS', { origin: 'http://127.0.0.1:8787' }))).status).toBe(204);
    expect((await withWebCors(handler)(req('OPTIONS', { origin: 'http://127.0.0.1:8787' }))).status).toBe(403);
  });

  test('normalizeOrigin never yields a wildcard', () => {
    for (const v of ['*', '', ' ', 'null', 'ftp://x.example', 'https://*.example']) expect(normalizeOrigin(v)).toBeNull();
  });
});

describe('webCors: headers the website really sends are all allowed', () => {
  test('supabase-js\'s own list, functions-js x-region, and Nearby\'s version + acting-business headers', () => {
    const sdk = fs.readFileSync(require.resolve('@supabase/supabase-js/dist/cors.mjs'), 'utf8');
    const list = sdk.match(/SUPABASE_HEADERS = \[([\s\S]*?)\]/)[1].match(/"([^"]+)"/g).map((s) => s.slice(1, -1));
    expect(list.length).toBeGreaterThan(3);
    const ours = [...list, 'x-region', ACTING_BUSINESS_HEADER, 'x-nearby-build', 'x-nearby-platform'];
    for (const h of ours) expect(ALLOWED_REQUEST_HEADERS).toContain(h.toLowerCase());
  });
});

describe('which functions get browser access', () => {
  const all = fs.readdirSync(FN).filter((n) => !n.startsWith('_') && fs.existsSync(path.join(FN, n, 'index.ts')));
  const usesServeWeb = (n) => /import \{ serveWeb as serve \} from '\.\.\/_shared\/serveWeb\.ts'/.test(fs.readFileSync(path.join(FN, n, 'index.ts'), 'utf8'));
  const site = websiteFunctions();

  test('every function the website can call uses serveWeb', () => {
    expect(site.all.length).toBeGreaterThanOrEqual(15);
    expect(site.all.filter((n) => !usesServeWeb(n))).toEqual([]);
  });

  test('functions the website never calls (webhooks, cron, push, mobile-only) stay without browser access', () => {
    const extra = all.filter((n) => usesServeWeb(n) && !site.all.includes(n));
    expect(extra).toEqual([]);
    for (const internal of ['send-push', 'stripe-connect-webhook', 'sponsored-stripe-webhook', 'revenuecat-webhook', 'resweep-business-content', 'setup-review-account']) {
      expect(usesServeWeb(internal)).toBe(false);
    }
  });

  test('no function sets its own Access-Control-* header or a wildcard origin', () => {
    for (const n of all) {
      const src = fs.readFileSync(path.join(FN, n, 'index.ts'), 'utf8');
      expect([n, /Access-Control-/i.test(src)]).toEqual([n, false]);
    }
    const shared = fs.readdirSync(path.join(FN, '_shared')).filter((f) => f !== 'webCors.js');
    for (const f of shared) expect([f, /Access-Control-Allow-Origin/i.test(fs.readFileSync(path.join(FN, '_shared', f), 'utf8'))]).toEqual([f, false]);
  });

  test('serveWeb wraps the std server with the one rule and reads only the extra-origins setting', () => {
    const src = fs.readFileSync(path.join(FN, '_shared/serveWeb.ts'), 'utf8');
    expect(src).toMatch(/serve\(withWebCors\(handler, \{ extraOrigins: Deno\.env\.get\(EXTRA_ORIGINS_ENV\)/);
  });
});
