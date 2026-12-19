// The F11 audit must find a place wherever phones write one, and find none in what the app now uploads (utils/mediaPrivacy.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { auditBytes, auditFolder } = require('./media-metadata-audit');
const { cleanMediaBytes } = require('../../src/utils/mediaPrivacy');

const tiff = (le, withGps) => {
  const b = Buffer.alloc(80); const w16 = (v, p) => (le ? b.writeUInt16LE(v, p) : b.writeUInt16BE(v, p)); const w32 = (v, p) => (le ? b.writeUInt32LE(v, p) : b.writeUInt32BE(v, p));
  b.write(le ? 'II' : 'MM', 0, 'latin1'); w16(42, 2); w32(8, 4);
  w16(2, 8); // camera make, then the GPS directory
  w16(0x010f, 10); w16(2, 12); w32(4, 14); w32(0, 18);
  w16(withGps ? 0x8825 : 0x0131, 22); w16(4, 24); w32(1, 26); w32(40, 30);
  w16(1, 40); w16(2, 42); w16(5, 44); w32(3, 46); w32(60, 50);
  return b;
};
const seg = (m, body) => { const h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
const jpeg = (...parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0xd9])]);
const exif = (le, gps) => seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff(le, gps)]));
const box = (type, body) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]); };
const video = (...inner) => Buffer.concat([box('ftyp', Buffer.from('qt  \0\0\0\0', 'latin1')), box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), ...inner]))]);

test.each([
  ['JPEG, big-endian EXIF (iPhone)', jpeg(exif(false, true))],
  ['JPEG, little-endian EXIF (Android)', jpeg(exif(true, true))],
  ['JPEG, XMP text only', jpeg(seg(0xe1, Buffer.from('<x exif:GPSLatitude="26,35N"/>')))],
  ['video, Apple location key', video(box('meta', Buffer.from('com.apple.quicktime.location.ISO6709')))],
  ['video, older location box', video(box('udta', box('\u00a9xyz', Buffer.from('+26.5-080.0/'))))],
])('finds the place: %s; the app\'s upload cleaner leaves none', (_, bytes) => {
  expect(auditBytes(bytes).place).toBe(true);
  const cleaned = cleanMediaBytes(new Uint8Array(bytes)).bytes;
  expect(cleaned).toBeTruthy();
  expect(auditBytes(Buffer.from(cleaned))).toMatchObject({ place: false, device: false, time: false });
});

test('a camera name without a place is not reported as a place', () => {
  expect(auditBytes(jpeg(exif(false, false)))).toMatchObject({ kind: 'jpeg', place: false, device: true });
});

test('the report counts per bucket and names no path', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  fs.mkdirSync(path.join(root, 'chat-media/secret-person'), { recursive: true });
  fs.writeFileSync(path.join(root, 'chat-media/secret-person/a.jpg'), jpeg(exif(false, true)));
  fs.writeFileSync(path.join(root, 'chat-media/secret-person/b.jpg'), jpeg());
  const r = auditFolder(root); fs.rmSync(root, { recursive: true });
  expect(r.buckets['chat-media']).toMatchObject({ files: 2, withPlace: 1 });
  expect(r.carrying).toHaveLength(1);
  expect(JSON.stringify(r)).not.toMatch(/secret-person|a\.jpg/);
});
