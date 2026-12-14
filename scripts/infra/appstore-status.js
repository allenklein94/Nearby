#!/usr/bin/env node
// Read-only App Store Connect status (owner, 2026-12-14): which iOS builds exist, their processing state and TestFlight
// expiry, and the App Store version state. Replaces "owner checks App Store Connect" for build/TestFlight questions.
//
//   node scripts/infra/appstore-status.js            latest builds + App Store versions of com.allenklein.nearby
//
// Credential: an App Store Connect API key the OWNER creates (Users and Access > Integrations > Team Keys), lowest role
// that can read builds. Files (gitignored .claude/, mode 600 checked, never printed):
//   .claude/appstore-readonly.json   {"keyId": "...", "issuerId": "..."}   (identifiers, not secret)
//   .claude/appstore-readonly-key.p8 the private key Apple lets you download once
// Safeguards: the client can only send GET (any other method throws before a request); the signed token lives 10 minutes
// (Apple's maximum is 20); the key and token never appear in output or errors. Apple keys have no read-only scope of their
// own: GET-only is this script's limit, the key's role is Apple's.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BUNDLE_ID = 'com.allenklein.nearby';
const API = 'https://api.appstoreconnect.apple.com';
const DIR = process.env.NEARBY_ASC_DIR || '/workspaces/Nearby/.claude';
const TOKEN_MINUTES = 10;

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
function signToken({ keyId, issuerId, privateKeyPem, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!/^[A-Z0-9]{10}$/.test(keyId || '')) throw new Error('keyId must be the 10-character key ID');
  if (!/^[0-9a-f-]{36}$/i.test(issuerId || '')) throw new Error('issuerId must be the issuer UUID');
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iss: issuerId, iat: nowSec, exp: nowSec + TOKEN_MINUTES * 60, aud: 'appstoreconnect-v1' }));
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${payload}`), { key: privateKeyPem, dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64url(sig)}`;
}
function readCredentials(dir = DIR) {
  const files = { cfg: path.join(dir, 'appstore-readonly.json'), key: path.join(dir, 'appstore-readonly-key.p8') };
  for (const f of Object.values(files)) {
    if (!fs.existsSync(f)) throw new Error(`missing ${path.basename(f)}: the owner creates the App Store Connect key (see the walkthrough)`);
    const mode = (fs.statSync(f).mode & 0o777).toString(8);
    if (mode !== '600') throw new Error(`${path.basename(f)} must be mode 600 (is ${mode})`);
  }
  const { keyId, issuerId } = JSON.parse(fs.readFileSync(files.cfg, 'utf8'));
  return { keyId, issuerId, privateKeyPem: fs.readFileSync(files.key, 'utf8') };
}
function client(token, fetchImpl = fetch) {
  return async function get(p) {
    const r = await fetchImpl(API + p, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
    const text = await r.text();
    if (!r.ok) throw new Error(`GET ${p.split('?')[0]}: HTTP ${r.status}`);   // never echoes the body or the token
    return JSON.parse(text);
  };
}
async function main({ fetchImpl = fetch, log = console.log, dir = DIR } = {}) {
  const get = client(signToken(readCredentials(dir)), fetchImpl);
  const apps = await get(`/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&fields[apps]=name,bundleId`);
  const app = apps.data?.[0];
  if (!app) throw new Error(`no app with bundle id ${BUNDLE_ID} visible to this key`);
  log(`${app.attributes.name} (${app.attributes.bundleId})`);
  const builds = await get(`/v1/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=5&fields[builds]=version,uploadedDate,processingState,expired,expirationDate`);
  for (const b of builds.data || []) {
    const a = b.attributes;
    log(`build ${a.version}: ${a.processingState}, uploaded ${a.uploadedDate?.slice(0, 16)}, ${a.expired ? 'EXPIRED' : `TestFlight until ${a.expirationDate?.slice(0, 10)}`}`);
  }
  const versions = await get(`/v1/apps/${app.id}/appStoreVersions?limit=3&fields[appStoreVersions]=versionString,appStoreState,platform`);
  for (const v of versions.data || []) log(`App Store ${v.attributes.platform} ${v.attributes.versionString}: ${v.attributes.appStoreState}`);
}

if (require.main === module) main().catch((e) => { console.error(String(e.message)); process.exit(1); });
module.exports = { signToken, readCredentials, client, main, TOKEN_MINUTES };
