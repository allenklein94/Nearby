// 20270441: unscreened logo bytes never sit at a public address; only classified, approved bytes are published there.
import {
  logoPathFromUrl, readLogo, publishLogo, publishApprovedLogo, sha256Hex, LOGO_PUBLIC_BUCKET, LOGO_UPLOAD_BUCKET,
} from '../../supabase/functions/_shared/logoStaging';

const { webcrypto } = require('crypto');

const URL_BASE = 'https://ref.supabase.co';
const P = '11111111-2222-3333-4444-555555555555';
const png = (n) => new Uint8Array([137, 80, 78, 71, n]);

function fakeStorage(files = {}, { failDownload = false, failUpload = false } = {}) {
  const store = { ...files };
  const calls = [];
  return {
    store,
    calls,
    subtle: webcrypto.subtle,
    async download(bucket, path) {
      calls.push(['download', bucket, path]);
      if (failDownload) throw new Error('storage down');
      return store[`${bucket}/${path}`] ?? null;
    },
    async upload(bucket, path, bytes, contentType) {
      calls.push(['upload', bucket, path]);
      if (failUpload) throw new Error('storage down');
      const key = `${bucket}/${path}`;
      if (store[key]) return 'exists';
      store[key] = { bytes, contentType };
      return 'ok';
    },
  };
}

describe('logoPathFromUrl', () => {
  test('only this business folder, one plain file', () => {
    expect(logoPathFromUrl(URL_BASE, P, `${URL_BASE}/storage/v1/object/public/business-logos/${P}/logo-1.png`)).toBe(`${P}/logo-1.png`);
    expect(logoPathFromUrl(`${URL_BASE}/`, P, `${URL_BASE}/storage/v1/object/public/business-logos/${P}/logo-1.png`)).toBe(`${P}/logo-1.png`);
  });
  test.each([
    ['another business', `${URL_BASE}/storage/v1/object/public/business-logos/99999999-2222-3333-4444-555555555555/logo.png`],
    ['nested path', `${URL_BASE}/storage/v1/object/public/business-logos/${P}/a/logo.png`],
    ['traversal', `${URL_BASE}/storage/v1/object/public/business-logos/${P}/../x.png`],
    ['outside address', 'https://evil.example/logo.png'],
    ['other bucket', `${URL_BASE}/storage/v1/object/public/stories/${P}/logo.png`],
    ['hidden file', `${URL_BASE}/storage/v1/object/public/business-logos/${P}/.x`],
  ])('refuses %s', (_label, url) => {
    expect(logoPathFromUrl(URL_BASE, P, url)).toBeNull();
  });
});

describe('readLogo', () => {
  test('reads the private upload first and says it was staged', async () => {
    const s = fakeStorage({ [`${LOGO_UPLOAD_BUCKET}/${P}/l.png`]: { bytes: png(1), contentType: 'image/png' } });
    const r = await readLogo(s, `${P}/l.png`);
    expect(r.staged).toBe(true);
    expect(r.sha256).toBe(await sha256Hex(png(1), webcrypto.subtle));
  });
  test('falls back to a build <= 88 upload in the public bucket (not staged)', async () => {
    const s = fakeStorage({ [`${LOGO_PUBLIC_BUCKET}/${P}/l.png`]: { bytes: png(2), contentType: 'image/png' } });
    expect((await readLogo(s, `${P}/l.png`)).staged).toBe(false);
  });
  test('missing file = input problem, storage failure = retry', async () => {
    expect(await readLogo(fakeStorage(), `${P}/l.png`)).toEqual({ error: expect.any(String) });
    expect(await readLogo(fakeStorage({}, { failDownload: true }), `${P}/l.png`)).toEqual({ service: true });
  });
  test('wrong type, empty, too large refused', async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    for (const f of [{ bytes: png(1), contentType: 'image/svg+xml' }, { bytes: new Uint8Array(0), contentType: 'image/png' }, { bytes: big, contentType: 'image/png' }]) {
      expect((await readLogo(fakeStorage({ [`${LOGO_UPLOAD_BUCKET}/${P}/l.png`]: f }), `${P}/l.png`)).error).toBeTruthy();
    }
  });
});

describe('publishLogo', () => {
  test('writes exactly the classified bytes to the public bucket', async () => {
    const s = fakeStorage();
    const sha = await sha256Hex(png(3), webcrypto.subtle);
    expect(await publishLogo(s, `${P}/l.png`, png(3), 'image/png', sha)).toEqual({ ok: true });
    expect(s.store[`${LOGO_PUBLIC_BUCKET}/${P}/l.png`].bytes).toEqual(png(3));
  });
  test('a retry with the same bytes is fine; a different file at the address is refused, never overwritten', async () => {
    const s = fakeStorage({ [`${LOGO_PUBLIC_BUCKET}/${P}/l.png`]: { bytes: png(9), contentType: 'image/png' } });
    expect(await publishLogo(s, `${P}/l.png`, png(9), 'image/png')).toEqual({ ok: true });
    expect((await publishLogo(s, `${P}/l.png`, png(4), 'image/png')).code).toBe('logo_mismatch');
    expect(s.store[`${LOGO_PUBLIC_BUCKET}/${P}/l.png`].bytes).toEqual(png(9));
  });
  test('bytes that differ from the classified hash are never published', async () => {
    const s = fakeStorage();
    expect((await publishLogo(s, `${P}/l.png`, png(5), 'image/png', 'f'.repeat(64))).code).toBe('logo_mismatch');
    expect(s.calls.some((c) => c[0] === 'upload')).toBe(false);
  });
  test('storage failure = retry', async () => {
    expect(await publishLogo(fakeStorage({}, { failUpload: true }), `${P}/l.png`, png(1), 'image/png')).toEqual({ service: true });
  });
});

describe('publishApprovedLogo (admin approved a held logo)', () => {
  test('publishes the private file when it still matches the approved hash', async () => {
    const s = fakeStorage({ [`${LOGO_UPLOAD_BUCKET}/${P}/l.png`]: { bytes: png(6), contentType: 'image/png' } });
    const sha256 = await sha256Hex(png(6), webcrypto.subtle);
    expect(await publishApprovedLogo(s, { partner_id: P, logo_path: `${P}/l.png`, sha256 })).toEqual({ ok: true });
    expect(s.store[`${LOGO_PUBLIC_BUCKET}/${P}/l.png`]).toBeTruthy();
  });
  test('a file that changed after approval, a missing hash or a missing file publishes nothing', async () => {
    const s = fakeStorage({ [`${LOGO_UPLOAD_BUCKET}/${P}/l.png`]: { bytes: png(7), contentType: 'image/png' } });
    expect((await publishApprovedLogo(s, { logo_path: `${P}/l.png`, sha256: 'a'.repeat(64) })).code).toBe('logo_mismatch');
    expect((await publishApprovedLogo(s, { logo_path: `${P}/l.png`, sha256: null })).code).toBe('not_approved');
    expect((await publishApprovedLogo(fakeStorage(), { logo_path: `${P}/x.png`, sha256: 'a'.repeat(64) })).code).toBe('logo_missing');
    expect(s.store[`${LOGO_PUBLIC_BUCKET}/${P}/l.png`]).toBeUndefined();
  });
  test('already public with the approved bytes = ok (idempotent)', async () => {
    const sha256 = await sha256Hex(png(8), webcrypto.subtle);
    const s = fakeStorage({ [`${LOGO_PUBLIC_BUCKET}/${P}/l.png`]: { bytes: png(8), contentType: 'image/png' } });
    expect(await publishApprovedLogo(s, { logo_path: `${P}/l.png`, sha256 })).toEqual({ ok: true, already: true });
  });
});

describe('wiring', () => {
  const fs = require('fs');
  const path = require('path');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
  test('the app uploads logos only to the private bucket', () => {
    const src = read('src/services/businessFulfillment.js');
    expect(src).not.toMatch(/from\('business-logos'\)\.upload/);
    expect(src).toMatch(/from\(LOGO_UPLOAD_BUCKET\)\.upload/);
  });
  test('the screening function publishes only after a low result, before the profile write', () => {
    const src = read('supabase/functions/screen-business-content/index.ts');
    const pub = src.indexOf("if (riskTier === 'low' && logoFile?.staged)");
    const write = src.indexOf("supabaseAsUser.rpc('update_business_profile'");
    expect(pub).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(pub);
    expect(src).toMatch(/classifyImage\(read\)/);
  });
});
