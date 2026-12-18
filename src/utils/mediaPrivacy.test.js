import fs from 'fs';
import path from 'path';
import { cleanMediaBytes, mediaKind } from './mediaPrivacy';

const SRC = path.join(__dirname, '..');
const L1 = (s) => Buffer.from(s, 'latin1');
const has = (b, s) => Buffer.from(b).includes(L1(s));
const seg = (m, body) => { const h = Buffer.from([0xff, m, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
// EXIF with an orientation and a marker standing for the GPS block; both byte orders
function exif(orientation, le) {
  const t = Buffer.alloc(26);
  t.write(le ? 'II' : 'MM', 0, 'latin1');
  const w16 = (v, o) => (le ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o));
  const w32 = (v, o) => (le ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o));
  w16(42, 2); w32(8, 4); w16(1, 8); w16(0x0112, 10); w16(3, 12); w32(1, 14); w16(orientation, 18);
  return Buffer.concat([L1('Exif\0\0'), t, L1('GPS 26.5901,-80.0400')]);
}
const u8 = (b) => new Uint8Array(b);
const box = (type, ...parts) => { const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? L1(p) : p))); const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8, 0); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]); };
const GPS = '+26.5901-080.0400/';

describe('photos', () => {
  const cover = fs.readFileSync(path.join(SRC, '../assets/covers/coffee.jpg'));
  test.each([[6, true], [6, false], [3, true], [1, false]])('JPEG: place, comments and XMP go; orientation %s stays (little-endian %s)', (o, le) => {
    const dirty = Buffer.concat([cover.subarray(0, 2), seg(0xe1, exif(o, le)), seg(0xe1, L1(`http://ns.adobe.com/xap/1.0/\0 ${GPS}`)), seg(0xfe, L1(GPS)), cover.subarray(2),
      cover.subarray(0, 2), seg(0xe1, exif(o, le))]); // a second embedded picture after the end, as phones add
    const { kind, bytes } = cleanMediaBytes(u8(dirty));
    expect(kind).toBe('jpeg');
    expect([has(bytes, '26.5901'), has(bytes, 'GPS')]).toEqual([false, false]);
    const clean = cleanMediaBytes(u8(cover)).bytes;
    // the picture itself is byte-identical; only the 36-byte orientation note is added when the photo needs turning
    expect(Buffer.from(bytes.subarray(bytes.length - clean.length + 2)).equals(Buffer.from(clean.subarray(2)))).toBe(true);
    expect(bytes.length - clean.length).toBe(o === 1 ? 0 : 36);
    if (o !== 1) expect([bytes[2], bytes[3], bytes[4] * 256 + bytes[5], bytes[31]]).toEqual([0xff, 0xe1, 34, o]);
    expect(Buffer.from(cleanMediaBytes(bytes).bytes).equals(Buffer.from(bytes))).toBe(true); // cleaning again changes nothing
  });
  test('PNG, WebP and GIF: the information blocks go, the picture stays', () => {
    const png = fs.readFileSync(path.join(SRC, '../assets/avatar-placeholder.png'));
    const chunk = (t, d) => { const h = Buffer.alloc(8); h.writeUInt32BE(d.length, 0); h.write(t, 4, 'latin1'); return Buffer.concat([h, d, Buffer.alloc(4)]); };
    const p = cleanMediaBytes(u8(Buffer.concat([png.subarray(0, 33), chunk('eXIf', L1(GPS)), chunk('iTXt', L1(GPS)), png.subarray(33)])));
    expect([p.kind, Buffer.from(p.bytes).equals(png)]).toEqual(['png', true]);

    const riff = (t, d) => { const h = Buffer.alloc(8); h.write(t, 0, 'latin1'); h.writeUInt32LE(d.length, 4); return Buffer.concat([h, d, Buffer.alloc(d.length & 1)]); };
    const body = Buffer.concat([L1('WEBP'), riff('VP8X', Buffer.from([0x0c, 0, 0, 0, 1, 0, 0, 1, 0, 0])), riff('VP8 ', L1('picture')), riff('EXIF', L1(GPS)), riff('XMP ', L1(GPS))]);
    const w = cleanMediaBytes(u8(riff('RIFF', body)));
    expect([w.kind, has(w.bytes, '26.5901'), has(w.bytes, 'picture'), w.bytes[20]]).toEqual(['webp', false, true, 0]);
    expect(Buffer.from(w.bytes).readUInt32LE(4)).toBe(w.bytes.length - 8);

    const sub = (s) => Buffer.concat([Buffer.from([s.length]), L1(s), Buffer.from([0])]);
    const loop = Buffer.concat([Buffer.from([0x21, 0xff, 11]), L1('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
    const image = Buffer.concat([Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2]), sub('D')]);
    const head = Buffer.concat([L1('GIF89a'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255])]);
    const g = cleanMediaBytes(u8(Buffer.concat([head, loop, Buffer.from([0x21, 0xfe]), sub(GPS), Buffer.from([0x21, 0xff, 11]), L1('XMP DataXMP'), sub(GPS), image, Buffer.from([0x3b])])));
    expect([g.kind, Buffer.from(g.bytes).equals(Buffer.concat([head, loop, image, Buffer.from([0x3b])]))]).toEqual(['gif', true]);
  });
  test('HEIC is recognised and never passed on as it is; unreadable files are refused', () => {
    expect(cleanMediaBytes(u8(box('ftyp', 'heic\0\0\0\0mif1')))).toEqual({ kind: 'heif', bytes: null });
    expect(cleanMediaBytes(u8(L1('not a picture at all')))).toEqual({ kind: 'unknown', bytes: null });
    expect(cleanMediaBytes(u8(cover.subarray(0, 5000))).bytes).toBeNull(); // cut off
    expect(mediaKind(null)).toBe('unknown');
  });
});

describe('videos (real clips)', () => {
  const clip = fs.readFileSync(path.join(__dirname, '__fixtures__/video/clip-30.0.mov'));
  const boxes = (b) => { const out = []; for (let at = 0; at + 8 <= b.length;) { const n = b.readUInt32BE(at); out.push({ type: b.toString('latin1', at + 4, at + 8), at, n }); if (!n) break; at += n; } return out; };
  const moov = boxes(clip).find((x) => x.type === 'moov');
  const withInfo = (...extra) => { const add = Buffer.concat(extra); const out = Buffer.concat([clip, add]); out.writeUInt32BE(moov.n + add.length, moov.at); return out; };
  test('the fixture ends with its movie box, so information can be added the way phones write it', () => expect(moov.at + moov.n).toBe(clip.length));
  test('Apple, Android, XMP and timed-track places go; every other byte, and the length, is unchanged', () => {
    const track = box('trak', box('mdia', box('hdlr', Buffer.alloc(4), '\0\0\0\0', 'meta', Buffer.alloc(12)), box('minf', GPS)));
    const dirty = withInfo(box('meta', box('keys', 'com.apple.quicktime.location.ISO6709'), box('ilst', GPS)), box('udta', box('\xa9xyz', GPS)), track, box('uuid', GPS));
    const { kind, bytes } = cleanMediaBytes(u8(dirty));
    expect([kind, bytes.length, has(dirty, '26.5901'), has(bytes, '26.5901'), has(bytes, 'location')]).toEqual(['video', dirty.length, true, false, false]);
    const clean = Buffer.from(cleanMediaBytes(u8(clip)).bytes);
    clean.writeUInt32BE(dirty.readUInt32BE(moov.at), moov.at);
    expect(Buffer.from(bytes.subarray(0, clip.length)).equals(clean)).toBe(true);
    for (const t of ['mdat', 'ftyp']) { const x = boxes(clip).find((y) => y.type === t); expect(Buffer.from(bytes.subarray(x.at, x.at + x.n)).equals(clip.subarray(x.at, x.at + x.n))).toBe(true); }
  });
  test('a video with no readable movie box is refused', () => {
    expect(cleanMediaBytes(u8(Buffer.concat([box('ftyp', 'qt  '), box('mdat', GPS)])))).toEqual({ kind: 'video', bytes: null });
    expect(cleanMediaBytes(u8(clip.subarray(0, clip.length - 50))).bytes).toBeNull();
  });
});

describe('every upload goes through it', () => {
  const files = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.js$/.test(f.name) && !/\.(test|journey|live)\.js$/.test(f.name)) files.push(p); } }(SRC));
  test('no file uploads picture or video bytes it read itself', () => {
    const uploaders = files.filter((f) => /\.upload\(/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f)).sort();
    expect(uploaders).toEqual(['services/businessFulfillment.js', 'services/chatMedia.js', 'services/extraPhotos.js', 'services/gatherings.js', 'services/idVerification.js', 'services/photos.js', 'services/stories.js', 'services/voiceNotes.js']);
    for (const f of uploaders.filter((x) => x !== 'services/voiceNotes.js')) { // voice notes: recorded in the app, no place inside
      const s = fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\/.*$/gm, '');
      expect([f, /mediaForUpload'/.test(s), /readAsStringAsync|\.blob\(\)/.test(s)]).toEqual([f, true, false]);
    }
  });
});
