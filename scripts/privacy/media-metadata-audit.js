#!/usr/bin/env node
// Which stored photos and videos still carry the place they were taken (owner F11, 2026-12-19)? READ-ONLY, on a folder of
// files: no network, no credential, nothing changed. The folder is the Storage part of a backup (objects/<bucket>/<path>), either
// the decrypted nearby-backup archive in RAM or prod-storage-backup.sh's own RAM folder.
//   node scripts/privacy/media-metadata-audit.js <folder>/objects
// Prints counts per bucket and, for a file that carries a place, its bucket + a short hash of its path. Never a coordinate,
// path, account id or device name.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// An EXIF block (TIFF header at `t`): does its GPS directory hold a latitude? Also camera make/model and capture time.
function readTiff(b, t) {
  const found = { place: false, device: false, time: false };
  if (t + 8 > b.length) return found;
  const le = b.toString('latin1', t, t + 2) === 'II';
  if (!le && b.toString('latin1', t, t + 2) !== 'MM') return found;
  const r16 = (p) => (p + 2 <= b.length ? (le ? b.readUInt16LE(p) : b.readUInt16BE(p)) : 0);
  const r32 = (p) => (p + 4 <= b.length ? (le ? b.readUInt32LE(p) : b.readUInt32BE(p)) : 0);
  if (r16(t + 2) !== 42) return found;
  const entries = (ifd) => { const n = r16(ifd); return n > 500 ? [] : Array.from({ length: n }, (_, i) => ({ tag: r16(ifd + 2 + i * 12), count: r32(ifd + 6 + i * 12), value: r32(ifd + 10 + i * 12) })); };
  for (const e of entries(t + r32(t + 4))) {
    if (e.tag === 0x010f || e.tag === 0x0110) found.device = true;
    if (e.tag === 0x0132) found.time = true;
    if (e.tag === 0x8769 && entries(t + e.value).some((x) => x.tag === 0x9003)) found.time = true;
    if (e.tag === 0x8825 && entries(t + e.value).some((x) => (x.tag === 2 || x.tag === 4) && x.count > 0)) found.place = true;
  }
  return found;
}

function auditBytes(b) {
  const out = { kind: 'other', place: false, device: false, time: false };
  if (!b.length) return { ...out, kind: 'empty' };
  const box = b.toString('latin1', 4, 8);
  if (b[0] === 0xff && b[1] === 0xd8) out.kind = 'jpeg';
  else if (b.toString('latin1', 1, 4) === 'PNG') out.kind = 'png';
  else if (b.toString('latin1', 8, 12) === 'WEBP') out.kind = 'webp';
  else if (box === 'ftyp' && /^(hei|hev|mif1|msf1|avif)/.test(b.toString('latin1', 8, 12))) out.kind = 'heic';
  else if (box === 'ftyp' && /^M4A/.test(b.toString('latin1', 8, 12))) out.kind = 'audio';
  else if (['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(box)) out.kind = 'video';
  // every EXIF header anywhere in the file (also the embedded second picture an iPhone JPEG can hold, and HEIC's Exif item)
  const tiffs = out.kind === 'png' ? [] : null;
  if (tiffs) { const at = b.indexOf('eXIf', 0, 'latin1'); if (at > 0) tiffs.push(at + 4); }
  else for (let at = b.indexOf('Exif\0\0', 0, 'latin1'); at !== -1; at = b.indexOf('Exif\0\0', at + 6, 'latin1')) (out.tiffs ||= []).push(at + 6);
  for (const t of tiffs || out.tiffs || []) { const f = readTiff(b, t); for (const k of ['place', 'device', 'time']) out[k] ||= f[k]; }
  delete out.tiffs;
  // XMP text (any format) and the video location boxes: Apple's key, the older \u00a9xyz box, 3GPP 'loci'
  if (b.includes('GPSLatitude', 0, 'latin1')) out.place = true;
  if (out.kind === 'video' || out.kind === 'audio') {
    if (b.includes('com.apple.quicktime.location', 0, 'latin1') || b.includes('\u00a9xyz', 0, 'latin1') || b.includes('loci\0\0\0\0', 0, 'latin1')) out.place = true;
    if (b.includes('com.apple.quicktime.model', 0, 'latin1') || b.includes('\u00a9mod', 0, 'latin1')) out.device = true;
  }
  return out;
}

function* files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p); else if (e.isFile()) yield p;
  }
}

function auditFolder(root) {
  const buckets = {}; const carrying = [];
  for (const f of files(root)) {
    const rel = path.relative(root, f); const bucket = rel.split(path.sep)[0];
    const r = auditBytes(fs.readFileSync(f));
    const s = (buckets[bucket] ||= { files: 0, withPlace: 0, withDevice: 0, withTime: 0, kinds: {} });
    s.files += 1; s.kinds[r.kind] = (s.kinds[r.kind] || 0) + 1;
    if (r.place) { s.withPlace += 1; carrying.push({ bucket, kind: r.kind, ref: crypto.createHash('sha256').update(rel).digest('hex').slice(0, 10) }); }
    if (r.device) s.withDevice += 1;
    if (r.time) s.withTime += 1;
  }
  return { buckets, carrying };
}

module.exports = { auditBytes, auditFolder };
if (require.main === module) {
  const root = process.argv[2];
  if (!root || !fs.existsSync(root)) { console.error('usage: media-metadata-audit.js <folder with one sub-folder per bucket>'); process.exit(2); }
  const r = auditFolder(root);
  const n = Object.values(r.buckets).reduce((a, s) => a + s.files, 0);
  if (!n) { console.error('FAIL: no files found (an empty folder is not "no locations")'); process.exit(2); }
  console.log(JSON.stringify(r, null, 1)); console.log(`${n} files, ${r.carrying.length} carry a place`);
}
