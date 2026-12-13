// Svix-style webhook signatures (Resend's webhooks; 20270470). Pure: WebCrypto only, runs in Deno and Node (Jest).
// Signed content = `${id}.${timestamp}.${rawBody}`, HMAC-SHA256 with the base64 secret after "whsec_"; the header holds one or
// more "v1,<base64>" separated by spaces. Timestamps more than 5 minutes from now are refused (replay window).
const enc = new TextEncoder();

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signWebhook(secret, id, timestamp, body) {
  const raw = String(secret || '').replace(/^whsec_/, '');
  const key = await crypto.subtle.importKey('raw', b64ToBytes(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${id}.${timestamp}.${body}`));
  return bytesToB64(new Uint8Array(sig));
}

// -> { ok: true } or { ok: false, reason }
/**
 * @param {{ secret: string, id: string | null, timestamp: string | null, signatureHeader: string | null, body: string,
 *   nowSeconds?: number }} args nowSeconds only in tests (default: the clock)
 */
export async function verifyWebhook({ secret, id, timestamp, signatureHeader, body, nowSeconds }) {
  if (!secret) return { ok: false, reason: 'not_configured' };
  if (!id || !timestamp || !signatureHeader) return { ok: false, reason: 'missing_headers' };
  const ts = Number(timestamp);
  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 300) return { ok: false, reason: 'stale' };
  let expected;
  try { expected = await signWebhook(secret, id, timestamp, body); } catch (_e) { return { ok: false, reason: 'bad_secret' }; }
  const given = String(signatureHeader).split(' ').map((p) => p.split(',')).filter(([v]) => v === 'v1').map(([, s]) => s);
  return given.some((s) => sameText(s, expected)) ? { ok: true } : { ok: false, reason: 'bad_signature' };
}

// Resend event type -> the outbox's delivery_event (others ignored)
export const RESEND_EVENTS = {
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delivery_delayed',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
};
