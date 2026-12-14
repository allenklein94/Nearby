// scripts/infra/appstore-status.js: token shape, GET-only, credential file checks. No network, no real key.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const asc = require('./appstore-status');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const KEY_ID = 'ABCDE12345';
const ISSUER = '11111111-2222-3333-4444-555555555555';

function credDir(mode = 0o600) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'asc-'));
  fs.writeFileSync(path.join(d, 'appstore-readonly.json'), JSON.stringify({ keyId: KEY_ID, issuerId: ISSUER }), { mode });
  fs.writeFileSync(path.join(d, 'appstore-readonly-key.p8'), PEM, { mode });
  fs.chmodSync(path.join(d, 'appstore-readonly.json'), mode); fs.chmodSync(path.join(d, 'appstore-readonly-key.p8'), mode);
  return d;
}
const res = (json, status = 200) => ({ ok: status < 300, status, text: async () => JSON.stringify(json) });

test('ES256 token Apple accepts: header, claims, 10-minute life, valid signature', () => {
  const t = asc.signToken({ keyId: KEY_ID, issuerId: ISSUER, privateKeyPem: PEM, nowSec: 1000 });
  const [h, p, s] = t.split('.');
  expect(JSON.parse(Buffer.from(h, 'base64url'))).toEqual({ alg: 'ES256', kid: KEY_ID, typ: 'JWT' });
  expect(JSON.parse(Buffer.from(p, 'base64url'))).toEqual({ iss: ISSUER, iat: 1000, exp: 1600, aud: 'appstoreconnect-v1' });
  expect(crypto.verify('sha256', Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))).toBe(true);
});

test('only GET requests; output names builds; the token and key never appear in output or errors', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, method: opts.method, auth: opts.headers.Authorization });
    if (url.includes('/v1/apps?')) return res({ data: [{ id: '99', attributes: { name: 'Nearby', bundleId: 'com.allenklein.nearby' } }] });
    if (url.includes('/v1/builds')) return res({ data: [{ attributes: { version: '90', processingState: 'VALID', uploadedDate: '2026-12-10T10:00:00Z', expired: false, expirationDate: '2027-03-10T10:00:00Z' } }] });
    if (url.includes('appStoreVersions')) return res({ data: [{ attributes: { platform: 'IOS', versionString: '1.0', appStoreState: 'PREPARE_FOR_SUBMISSION' } }] });
    return res({}, 404);
  };
  const out = [];
  await asc.main({ fetchImpl, log: (l) => out.push(l), dir: credDir() });
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  expect(out.join('\n')).toMatch(/build 90: VALID/);
  const token = calls[0].auth.replace('Bearer ', '');
  expect(out.join('\n')).not.toContain(token);
  expect(out.join('\n')).not.toContain('PRIVATE KEY');
  const failing = async () => ({ ok: false, status: 401, text: async () => `bad token ${token}` });
  const e = await asc.main({ fetchImpl: failing, log: () => {}, dir: credDir() }).catch((x) => x);
  expect(e.message).toMatch(/HTTP 401/);
  expect(e.message).not.toContain(token);
});

test('credential files must exist and be owner-only', () => {
  expect(() => asc.readCredentials(credDir(0o644))).toThrow(/mode 600/);
  expect(() => asc.readCredentials(fs.mkdtempSync(path.join(os.tmpdir(), 'asc-empty-')))).toThrow(/owner creates/);
});

test('the client has no way to send anything but GET', () => {
  expect(asc.client.toString()).toMatch(/method: 'GET'/);
  expect(fs.readFileSync(path.join(__dirname, 'appstore-status.js'), 'utf8')).not.toMatch(/method: '(POST|PATCH|PUT|DELETE)'/);
});
