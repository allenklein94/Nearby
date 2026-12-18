// Item 148 check 10 (found by reading expo-image-picker's native source, 2026-12-18): a photo or video can carry the exact place
// it was taken, and the picker does NOT remove it. iOS copies library videos byte for byte and returns HEIC photos as the
// original file even at quality < 1; Android copies the GPS tags back onto the photo it just compressed. Whoever receives
// the file can read them. So every upload goes through this one cleaner (services/mediaForUpload.js), on the phone, before
// anything leaves it. Pure: bytes in, bytes out; picture and sound data are never touched.
//   { kind, bytes }  = cleaned (kind 'jpeg' | 'png' | 'webp' | 'gif' | 'video')
//   { kind, bytes: null } = not cleanable here ('heif' = convert it to JPEG first; 'unknown' = unreadable: never upload it)

const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const u16 = (b, at) => (b[at] << 8) | b[at + 1];
const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b, at) => ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;

function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// EXIF orientation (1-8) of an APP1 payload starting at "Exif\0\0"; 1 when absent.
function orientationOf(b, at, end) {
  const t = at + 6;
  if (t + 8 > end) return 1;
  const le = b[t] === 0x49;
  const r16 = (p) => (le ? b[p] | (b[p + 1] << 8) : u16(b, p));
  const r32 = (p) => (le ? u32le(b, p) : u32(b, p));
  const ifd = t + r32(t + 4);
  if (ifd + 2 > end) return 1;
  for (let i = 0, n = r16(ifd); i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > end) return 1;
    if (r16(e) === 0x0112) { const v = r16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
  }
  return 1;
}

// A minimal EXIF block holding ONLY the orientation, so a portrait photo still shows upright.
const orientationSegment = (o) => Uint8Array.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);

function cleanJpeg(b) {
  const keep = [];
  let orientation = 1;
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1];
    if (m === 0xff) { at += 1; continue; } // fill byte
    if (m === 0xd9) { // end of the picture; anything after it (embedded second pictures with their own EXIF) is dropped
      keep.push(b.subarray(at, at + 2));
      const head = [b.subarray(0, 2)];
      if (orientation !== 1) head.push(orientationSegment(orientation));
      return join([...head, ...keep]);
    }
    if (at + 4 > b.length) return null;
    const end = at + 2 + u16(b, at + 2);
    if (end > b.length || end < at + 4) return null;
    if (m === 0xda) { // picture data: runs to the next real marker
      let p = end;
      while (p + 1 < b.length && !(b[p] === 0xff && b[p + 1] !== 0 && b[p + 1] !== 0xff && !(b[p + 1] >= 0xd0 && b[p + 1] <= 0xd7))) p += 1;
      if (p + 1 >= b.length) return null;
      keep.push(b.subarray(at, p));
      at = p;
      continue;
    }
    if (m === 0xe1 && ascii(b, at + 4, 4) === 'Exif' && orientation === 1) orientation = orientationOf(b, at + 4, end);
    const colour = m === 0xe0 || m === 0xee || (m === 0xe2 && ascii(b, at + 4, 11) === 'ICC_PROFILE'); // needed to draw it right
    if (colour || !((m >= 0xe0 && m <= 0xef) || m === 0xfe)) keep.push(b.subarray(at, end));
    at = end;
  }
  return null;
}

function cleanPng(b) {
  const keep = [b.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= b.length) {
    const end = at + 12 + u32(b, at);
    if (end > b.length) return null;
    const type = ascii(b, at + 4, 4);
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) keep.push(b.subarray(at, end));
    if (type === 'IEND') return join(keep);
    at = end;
  }
  return null;
}

function cleanWebp(b) {
  const keep = [];
  let at = 12;
  while (at + 8 <= b.length) {
    const size = u32le(b, at + 4);
    const end = at + 8 + size + (size & 1);
    if (at + 8 + size > b.length) return null;
    const type = ascii(b, at, 4);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = b.slice(at, Math.min(end, b.length));
      if (type === 'VP8X') chunk[8] &= ~0x0c; // no longer announces EXIF / XMP
      keep.push(chunk);
    }
    at = end;
  }
  if (!keep.length) return null;
  const out = join([b.slice(0, 12), ...keep]);
  const n = out.length - 8;
  out.set([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255], 4);
  return out;
}

function cleanGif(b) {
  if (b.length < 14) return null;
  let at = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0);
  const keep = [b.subarray(0, at)];
  const skipBlocks = (p) => { while (p < b.length && b[p] !== 0) p += b[p] + 1; return p + 1; };
  while (at < b.length) {
    if (b[at] === 0x3b) { keep.push(b.subarray(at, at + 1)); return join(keep); }
    let end;
    let drop = false;
    if (b[at] === 0x21) {
      end = skipBlocks(at + 2);
      drop = b[at + 1] === 0xfe || (b[at + 1] === 0xff && ascii(b, at + 3, 11) !== 'NETSCAPE2.0'); // keeps the loop setting
    } else if (b[at] === 0x2c) {
      end = skipBlocks(at + 10 + (b[at + 9] & 0x80 ? 3 * (2 << (b[at + 9] & 7)) : 0) + 1);
    } else return null;
    if (end > b.length) return null;
    if (!drop) keep.push(b.subarray(at, end));
    at = end;
  }
  return null;
}

// MP4 / MOV: the information boxes are overwritten with zeros and marked as free space. Nothing moves, so the picture and
// sound offsets stay right. Location lives in moov/meta (Apple), moov/udta (Android, older cameras) or a timed information track.
function cleanVideo(source) {
  const b = source.slice();
  let sawMovie = false;
  const blank = (box) => {
    b.set([0x66, 0x72, 0x65, 0x65], box.at + 4);
    b.fill(0, box.body, box.end);
  };
  const boxes = (from, to) => {
    const list = [];
    let at = from;
    while (at + 8 <= to) {
      let size = u32(b, at);
      let body = at + 8;
      if (size === 1) {
        if (at + 16 > to) return null;
        size = u32(b, at + 8) * 2 ** 32 + u32(b, at + 12);
        body = at + 16;
      } else if (size === 0) size = to - at;
      if (size < body - at || at + size > to) return at === from ? null : list.length && to - at < 8 ? list : null;
      list.push({ type: ascii(b, at + 4, 4), at, body, end: at + size });
      at += size;
    }
    return list;
  };
  const isInfoTrack = (trak) => {
    const mdia = (boxes(trak.body, trak.end) ?? []).find((x) => x.type === 'mdia');
    const hdlr = mdia && (boxes(mdia.body, mdia.end) ?? []).find((x) => x.type === 'hdlr');
    return Boolean(hdlr) && ascii(b, hdlr.body + 8, 4) === 'meta';
  };
  const top = boxes(0, b.length);
  if (!top) return null;
  const INFO = ['udta', 'meta', 'uuid'];
  for (const box of top) {
    if (INFO.includes(box.type)) blank(box);
    if (box.type !== 'moov') continue;
    sawMovie = true;
    // a QuickTime container may end with a 4-byte zero terminator, so a short tail is fine
    const inner = boxes(box.body, box.end);
    if (!inner) return null;
    for (const x of inner) {
      if (INFO.includes(x.type)) { blank(x); continue; }
      if (x.type !== 'trak') continue;
      if (isInfoTrack(x)) { blank(x); continue; }
      const parts = boxes(x.body, x.end);
      if (!parts) return null;
      for (const y of parts) if (INFO.includes(y.type)) blank(y);
    }
  }
  return sawMovie ? b : null;
}

export function mediaKind(b) {
  if (!b || b.length < 12) return 'unknown';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (u32(b, 0) === 0x89504e47) return 'png';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (ascii(b, 0, 4) === 'GIF8') return 'gif';
  const box = ascii(b, 4, 4);
  if (box === 'ftyp') return /^(hei|hev|mif1|msf1|avif|avis)/.test(ascii(b, 8, 4)) ? 'heif' : 'video';
  if (['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(box)) return 'video';
  return 'unknown';
}

const CLEAN = { jpeg: cleanJpeg, png: cleanPng, webp: cleanWebp, gif: cleanGif, video: cleanVideo };

export function cleanMediaBytes(bytes) {
  const kind = mediaKind(bytes);
  return { kind, bytes: CLEAN[kind] ? CLEAN[kind](bytes) : null };
}
