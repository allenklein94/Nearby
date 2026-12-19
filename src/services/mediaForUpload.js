// The ONE way a photo or video becomes upload bytes (item 148 check 10; rules in utils/mediaPrivacy.js): the place, time and
// device details inside the file are removed on the phone first. A file that can't be read or cleaned is never uploaded:
// the caller gets null and shows its own "couldn't read" message. Guard: utils/mediaPrivacy.test.js.
import * as FileSystem from 'expo-file-system/legacy';
import { cleanMediaBytes } from '../utils/mediaPrivacy';

const TYPES = {
  jpeg: { contentType: 'image/jpeg', ext: 'jpg' },
  png: { contentType: 'image/png', ext: 'png' },
  webp: { contentType: 'image/webp', ext: 'webp' },
  gif: { contentType: 'image/gif', ext: 'gif' },
  video: { contentType: 'video/quicktime', ext: 'mov' },
};

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// fetch(uri).blob() gives empty files on iOS for local files, so native reads go through base64.
async function readBytes(uri) {
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: 'base64' });
  return base64 ? base64ToBytes(base64) : null;
}

// Where offers and logos are stored, WebP and GIF are allowed too; chat, profile and gathering photos take JPEG and PNG only.
export const BUSINESS_PICTURES = ['jpeg', 'png', 'webp', 'gif'];

// Phone: { bytes, contentType, ext } or null. A picture not in `accept` (HEIC = an iPhone's normal photo) becomes JPEG, which
// every phone and the photo check can read.
export async function readMediaForUpload(uri, { video = false, accept = ['jpeg', 'png'] } = {}) {
  const raw = await readBytes(uri);
  if (!raw) return null;
  let { kind, bytes } = cleanMediaBytes(raw);
  if (!video && kind !== 'video' && (!bytes || !accept.includes(kind))) {
    const ImageManipulator = require('expo-image-manipulator');
    let converted = null;
    try {
      const out = await ImageManipulator.manipulateAsync(uri, [], { compress: 0.8, format: ImageManipulator.SaveFormat.JPEG });
      converted = await readBytes(out.uri);
    } catch { /* not a picture the phone can open: refused below, in the caller's own words */ }
    ({ kind, bytes } = converted ? cleanMediaBytes(converted) : { kind: 'unknown', bytes: null });
  }
  if (!bytes || (kind === 'video') !== video) return null;
  return { bytes, ...TYPES[kind] };
}

// Website: the picker already gives a blob: address a plain fetch can read. { blob, contentType, ext } or null.
export async function readWebMediaForUpload(uri) {
  const blob = await (await fetch(uri)).blob();
  if (!blob?.size) return null;
  const { kind, bytes } = cleanMediaBytes(new Uint8Array(await blob.arrayBuffer()));
  if (!bytes) return null;
  const contentType = kind === 'video' && blob.type ? blob.type : TYPES[kind].contentType;
  const ext = kind === 'video' ? contentType.split('/')[1]?.split(';')[0] || 'mp4' : TYPES[kind].ext;
  return { blob: new Blob([bytes], { type: contentType }), contentType, ext };
}
