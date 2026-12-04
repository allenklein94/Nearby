// Browser access (CORS) for the edge functions the business WEBSITE calls (owner, 2026-12-04, staging finding F1).
// Pure: no Deno, no network, so the same code runs in every function (through serveWeb.ts) and in Jest.
//
// What it does, and what it never does:
//   - A browser asks first (OPTIONS preflight). Only a page served from one of Nearby's own website addresses gets a yes
//     (204 + the Access-Control-* headers); any other page gets 403 and no Access-Control-* header, so its browser refuses.
//   - Every answer to an allowed page carries Access-Control-Allow-Origin = that exact page origin (never "*") + Vary: Origin.
//   - A real request carrying an Origin that is not allowed is refused (403) BEFORE the function runs: a foreign page can't
//     reach a function by a "simple" request that skips the preflight (e.g. text/plain POST).
//   - A request with NO Origin (the phone apps, the server's own calls, curl) is unchanged: no CORS header added, nothing
//     refused here. CORS is a browser rule; it adds no access. Sign-in checks, RLS and business ownership checks stay inside
//     each function, exactly as before: this file runs before them and never skips them.
//   - Credentials are never allowed (no Access-Control-Allow-Credentials): the website sends its sign-in token in the
//     Authorization header, never a cookie.

// Nearby's own website addresses (GitHub Pages today, the custom domain after the cutover). Exact origins only.
export const BUILT_IN_WEB_ORIGINS = Object.freeze([
  'https://thisisnearby.com',
  'https://www.thisisnearby.com',
  'https://allenklein94.github.io',
]);

// Extra origins for a NON-production project only (staging's local website export). Production never sets this.
export const EXTRA_ORIGINS_ENV = 'NEARBY_WEB_EXTRA_ORIGINS';

// Request headers the website really sends to a function: supabase-js's own list (@supabase/supabase-js/cors: authorization,
// x-client-info, apikey, content-type, x-retry-count) + functions-js's x-region + Nearby's own (build/platform 20270434,
// acting business 20270426). The guard test fails if supabase-js adds a header that is missing here.
export const ALLOWED_REQUEST_HEADERS = Object.freeze([
  'authorization',
  'apikey',
  'content-type',
  'x-client-info',
  'x-region',
  'x-retry-count',
  'x-nearby-build',
  'x-nearby-platform',
  'x-nearby-business',
]);

export const ALLOWED_METHODS = Object.freeze(['POST', 'GET', 'OPTIONS']);
export const PREFLIGHT_MAX_AGE_SECONDS = 600;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// One origin as a browser sends it: scheme://host[:port], nothing else. https anywhere; http only for this machine.
export function normalizeOrigin(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.includes('*') || text === 'null') return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.username || url.password) return null;
  if (url.pathname !== '/' || url.search || url.hash) return null;
  if (text.endsWith('/')) return null; // a browser never sends a trailing slash: refuse look-alikes in config
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.origin;
  return null;
}

// The allowed set: built-in + the extra list (comma separated). A malformed extra entry is ignored, never widened.
export function allowedWebOrigins(extra) {
  const set = new Set(BUILT_IN_WEB_ORIGINS);
  for (const part of String(extra || '').split(',')) {
    const o = normalizeOrigin(part);
    if (o) set.add(o);
  }
  return set;
}

export function isAllowedOrigin(origin, allowed) {
  // Exact string match against what the browser sent (case included): a browser always sends the serialized origin.
  return typeof origin === 'string' && allowed.has(origin);
}

function originHeaders(origin) {
  return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
}

export function preflightHeaders(origin) {
  return {
    ...originHeaders(origin),
    'Access-Control-Allow-Methods': ALLOWED_METHODS.join(', '),
    'Access-Control-Allow-Headers': ALLOWED_REQUEST_HEADERS.join(', '),
    'Access-Control-Max-Age': String(PREFLIGHT_MAX_AGE_SECONDS),
  };
}

function refused() {
  return new Response(JSON.stringify({ error: 'This address is not allowed to call Nearby.', hint: 'origin_not_allowed' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', Vary: 'Origin' },
  });
}

// The function's own answer, with any Access-Control-* header it set replaced by the one decision made here.
function decorate(response, origin) {
  const headers = new Headers(response.headers);
  for (const name of [...headers.keys()]) {
    if (name.toLowerCase().startsWith('access-control-')) headers.delete(name);
  }
  if (origin) {
    for (const [k, v] of Object.entries(originHeaders(origin))) {
      if (k === 'Vary') {
        const prior = headers.get('Vary');
        headers.set('Vary', prior && !/\borigin\b/i.test(prior) ? `${prior}, Origin` : prior || 'Origin');
      } else headers.set(k, v);
    }
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Wraps a function's request handler. `extraOrigins` = the project's NEARBY_WEB_EXTRA_ORIGINS value (serveWeb.ts reads it).
export function withWebCors(handler, { extraOrigins } = {}) {
  const allowed = allowedWebOrigins(extraOrigins);
  return async (req, ...rest) => {
    const origin = req.headers.get('Origin');
    if (req.method === 'OPTIONS') {
      if (origin && isAllowedOrigin(origin, allowed)) return new Response(null, { status: 204, headers: preflightHeaders(origin) });
      return new Response(null, { status: 403, headers: { Vary: 'Origin' } });
    }
    if (origin && !isAllowedOrigin(origin, allowed)) return refused();
    let response;
    try {
      response = await handler(req, ...rest);
    } catch (err) {
      // Same outcome as the server's default for an uncaught error (500), but readable by an allowed page.
      console.error(err);
      response = new Response(JSON.stringify({ error: 'Something went wrong.' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      });
    }
    return decorate(response, origin || null);
  };
}
