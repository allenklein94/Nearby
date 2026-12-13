// The deletion record OUTSIDE the database (owner, 2026-12-12: "a durable, encrypted deletion record maintained independently
// of the primary database"). One small object per deleted sign-in account in an S3-compatible bucket (Cloudflare R2, AWS S3,
// Supabase Storage's S3 endpoint, MinIO in tests). Shared by the mirror-deletions edge function (Deno), the restore script
// and the tests (Node), so all three use the same rules.
//
// Minimum information: the object NAME is a keyed hash (HMAC-SHA256) of the account id, so the bucket never holds an id; a
// restore recognises an account by hashing the ids in the restored copy with the same key. The object CONTENT is the
// deletion time, encrypted (AES-256-GCM). Both keys come from ONE secret, DELETION_RECORD_KEY (32 random bytes, base64),
// kept as an edge-function secret and in the owner's password manager (a restore after losing everything needs it).
// Nothing else is stored: no name, phone, email or reason.

const enc = new TextEncoder();
const dec = new TextDecoder();
const subtle = () => globalThis.crypto.subtle;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64ToBytes = (s) => Uint8Array.from(atob(String(s).trim()), (c) => c.charCodeAt(0));
const bytesToB64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)));

export const RECORD_PREFIX = 'deleted-accounts/v1/';
export const ENTRY_NAME = /^[0-9a-f]{64}$/;

async function hmacRaw(keyBytes, data) {
  const k = await subtle().importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await subtle().sign('HMAC', k, typeof data === 'string' ? enc.encode(data) : data));
}

/** The two working keys, derived from the one secret (so a leak of one use never gives the other). */
export async function recordKeys(secretB64) {
  const root = b64ToBytes(secretB64 || '');
  if (root.length < 32) throw new Error('DELETION_RECORD_KEY must be at least 32 random bytes (base64)');
  const nameKey = await hmacRaw(root, 'nearby deletion record: name v1');
  const sealRaw = await hmacRaw(root, 'nearby deletion record: seal v1');
  const sealKey = await subtle().importKey('raw', sealRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { nameKey, sealKey };
}

/** The object name for an account id (lower-case uuid in, 64 hex out). */
export async function entryName(keys, userId) {
  return hex(await hmacRaw(keys.nameKey, String(userId).toLowerCase()));
}

export async function sealEntry(keys, deletedAt) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const body = enc.encode(JSON.stringify({ v: 1, at: new Date(deletedAt).toISOString() }));
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, keys.sealKey, body));
  return JSON.stringify({ v: 1, iv: bytesToB64(iv), ct: bytesToB64(ct) });
}

export async function openEntry(keys, text) {
  const o = JSON.parse(text);
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: b64ToBytes(o.iv) }, keys.sealKey, b64ToBytes(o.ct));
  return JSON.parse(dec.decode(pt));
}

// ---- S3-compatible client (Signature V4, path-style URLs: works for R2, S3, Supabase Storage S3 and MinIO) ----
async function sha256Hex(data) { return hex(await subtle().digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data)); }
// (2026-12-13: the old form replaced the EMPTY string with '/' when keepSlash was false, so an empty query value such as
// '?lifecycle=' was signed as 'lifecycle=/'. Every call the mirror makes uses non-empty values: unaffected.)
const uriEncode = (s, keepSlash) => {
  const e = encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return keepSlash ? e.replace(/%2F/g, '/') : e;
};

/** config: { endpoint, region, bucket, accessKeyId, secretAccessKey } (endpoint like https://<account>.r2.cloudflarestorage.com) */
export function storeClient(config, fetchImpl = globalThis.fetch) {
  const { endpoint, region = 'auto', bucket, accessKeyId, secretAccessKey } = config || {};
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('deletion record store is not configured');
  const base = new URL(endpoint);
  async function request(method, key, { query = {}, body = '' } = {}) {
    const path = `${base.pathname.replace(/\/$/, '')}/${uriEncode(bucket)}${key ? `/${uriEncode(key, true)}` : ''}`;
    const qs = Object.keys(query).sort().map((k) => `${uriEncode(k)}=${uriEncode(String(query[k]))}`).join('&');
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
    const day = amzDate.slice(0, 8);
    const payloadHash = await sha256Hex(body);
    const host = base.host;
    const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
    const signed = Object.keys(headers).sort();
    const canonical = [method, path, qs, signed.map((h) => `${h}:${headers[h]}\n`).join(''), signed.join(';'), payloadHash].join('\n');
    const scope = `${day}/${region}/s3/aws4_request`;
    const toSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${await sha256Hex(canonical)}`;
    let k = await hmacRaw(enc.encode(`AWS4${secretAccessKey}`), day);
    for (const part of [region, 's3', 'aws4_request']) k = await hmacRaw(k, part);
    const sig = hex(await hmacRaw(k, toSign));
    const auth = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${sig}`;
    const h = { 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate, Authorization: auth };
    if (body) h['content-type'] = 'application/json';
    return fetchImpl(`${base.origin}${path}${qs ? `?${qs}` : ''}`, { method, headers: h, body: body || undefined });
  }
  const must = async (res, what) => { if (!res.ok) throw new Error(`${what}: HTTP ${res.status}`); return res; };
  return {
    _request: request, // signed request, for maintenance + tests only (e.g. a test removing an entry); the record never deletes
    async put(name, text) { await must(await request('PUT', RECORD_PREFIX + name, { body: text }), 'put'); },
    /** ONLY to undo a write-ahead entry whose deletion then failed (the account still exists). Never used otherwise. */
    async withdraw(name) { const r = await request('DELETE', RECORD_PREFIX + name); if (r.status !== 404) await must(r, 'withdraw'); },
    async exists(name) {
      const r = await request('HEAD', RECORD_PREFIX + name);
      if (r.status === 404) return false;
      await must(r, 'head'); return true;
    },
    async get(name) { return (await must(await request('GET', RECORD_PREFIX + name), 'get')).text(); },
    /** Every entry name. Throws on any failure: a partial list must never look complete. */
    async listNames() {
      const names = []; let token = null;
      do {
        const q = { 'list-type': '2', prefix: RECORD_PREFIX, 'max-keys': '1000' };
        if (token) q['continuation-token'] = token;
        const xml = await (await must(await request('GET', '', { query: q }), 'list')).text();
        for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
          const n = m[1].slice(RECORD_PREFIX.length);
          if (ENTRY_NAME.test(n)) names.push(n);
        }
        const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
        token = truncated ? (xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/) || [])[1] : null;
        if (truncated && !token) throw new Error('list: truncated without a continuation token');
      } while (token);
      return names;
    },
  };
}

/**
 * Send every due outbox row (rpc = a function calling the database's service-role functions).
 * One entry per account; an existing entry is never overwritten (idempotent; a re-send after a crash is harmless).
 * Returns { sent, failed }. Each row's result is recorded, so a failure is retried by the next run.
 */
export async function sendDue({ rpc, store, keys, limit = 100 }) {
  const due = await rpc('deletion_records_due', { p_limit: limit });
  let sent = 0; let failed = 0;
  for (const row of due) {
    try {
      const name = await entryName(keys, row.user_id);
      if (!(await store.exists(name))) await store.put(name, await sealEntry(keys, row.deleted_at));
      await rpc('note_deletion_record', { p_user: row.user_id, p_ok: true, p_error: null });
      sent += 1;
    } catch (e) {
      failed += 1;
      await rpc('note_deletion_record', { p_user: row.user_id, p_ok: false, p_error: String(e && e.message || e).slice(0, 200) });
    }
  }
  return { sent, failed };
}

/**
 * Reconciliation: every deletion the database knows must be in the store. Missing ones (deleted from the bucket, lost by
 * the store, or never confirmed) are queued again. Returns { known, missing }.
 */
export async function reconcile({ rpc, store, keys }) {
  const known = await rpc('deletion_record_ids', {});
  const inStore = new Set(await store.listNames());
  const missing = [];
  for (const row of known) if (!inStore.has(await entryName(keys, row.user_id))) missing.push(row.user_id);
  await rpc('requeue_deletion_records', { p_users: missing }); // also records that a reconciliation ran
  return { known: known.length, missing: missing.length };
}

/** Restore side: which ids of the restored copy are in the outside record. Throws if the store can't be read in full. */
export async function deletedAmong({ store, keys, ids }) {
  const inStore = new Set(await store.listNames());
  const out = [];
  for (const id of ids) if (inStore.has(await entryName(keys, id))) out.push(id);
  return { matched: out, storeEntries: inStore.size };
}

/** The store settings from the environment, or null when the outside record is not configured (all five or nothing). */
export function storeConfigFromEnv(get) {
  const c = { endpoint: get('DELETION_STORE_ENDPOINT'), region: get('DELETION_STORE_REGION') || 'auto', bucket: get('DELETION_STORE_BUCKET'),
    accessKeyId: get('DELETION_STORE_ACCESS_KEY_ID'), secretAccessKey: get('DELETION_STORE_SECRET_ACCESS_KEY'), key: get('DELETION_RECORD_KEY') };
  const set = ['endpoint', 'bucket', 'accessKeyId', 'secretAccessKey', 'key'].filter((k) => c[k]);
  if (set.length === 0) return null;
  if (set.length < 5) throw new Error('deletion record store is partly configured'); // never silently skip the record
  return c;
}

/**
 * Write-ahead (owner, 2026-12-12 evening): the account's entry is written to the outside record BEFORE anything is deleted,
 * so losing the whole database right after a deletion can't bring the account back. Returns an undo for the case where the
 * deletion then fails (the account still exists). Throws when the entry can't be written: the caller deletes nothing.
 */
export async function writeAhead({ config, userId, now = new Date(), fetchImpl }) {
  const keys = await recordKeys(config.key);
  const store = storeClient(config, fetchImpl);
  const name = await entryName(keys, userId);
  const existed = await store.exists(name);
  if (!existed) await store.put(name, await sealEntry(keys, now.toISOString()));
  if (!(await store.exists(name))) throw new Error('deletion record entry not readable after writing');
  return { name, undo: async () => { if (!existed) await store.withdraw(name); } };
}
